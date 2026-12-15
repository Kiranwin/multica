import { createHash } from "node:crypto";
import { basename, extname, join, relative, sep } from "node:path";
import { lstat, realpath } from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from "electron";
import { PROJECT_CANVAS_IPC } from "../shared/project-files";
import { isCanvasId, type CanvasCommand, type CanvasExternalReferenceCard, type Point } from "../shared/project-canvas";
import { classify, type createProjectFilesStore } from "./project-files-store";
import { CanvasUndoSession } from "./project-canvas-undo";
import { ProjectVersionWorkspace } from "./project-version-workspace";
import { ProjectVersionRemote } from "./project-version-remote";

const PROJECT_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const documentExtensions = new Set(
  ".sldprt .sldasm .slddrw .step .stp .iges .igs .dwg .dxf .stl .pdf .doc .docx .xls .xlsx .ppt .pptx .odt .ods .txt .md .csv .png .jpg .jpeg .webp .gif .bmp .avif .tif .tiff .rtf .json .yaml .yml .toml .tsv .rst .log .go .rs .java .cpp .hpp .swift .kt .sql".split(
    " ",
  ),
);
type Scope = { userId: string; workspaceSlug: string };
export function setupProjectCanvas(
  getScope: (window: BrowserWindow) => Scope | null,
  files: ReturnType<typeof createProjectFilesStore>,
  apiUrl: () => string,
) {
  function request(event: IpcMainInvokeEvent, projectId: unknown) {
    if (
      typeof projectId !== "string" ||
      !PROJECT_ID.test(projectId) ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame
    )
      return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    const scope = window && getScope(window);
    if (!window || !scope) return null;
    const key = createHash("sha256")
      .update(JSON.stringify([scope.userId, scope.workspaceSlug, projectId.toLowerCase()]))
      .digest("hex");
    return { key, ...scope, projectId: projectId.toLowerCase() };
  }
  type Session = {
    key: string;
    grantId?: string;
    undo: CanvasUndoSession;
    closed: boolean;
    running: number;
  };
  const sessions = new Map<number, Map<string, Session>>();
  const externalReferences = new Map<string, Map<string, string>>();
  async function referencePaths(key: string) {
    const cached = externalReferences.get(key);
    if (cached) return cached;
    const path = join(app.getPath("userData"), "project-canvas-references", `${key}.json`);
    const { readFile } = await import("node:fs/promises");
    const saved = await readFile(path, "utf8").then((raw) => JSON.parse(raw) as Record<string, string>).catch(() => ({}));
    const references = new Map(Object.entries(saved));
    externalReferences.set(key, references);
    return references;
  }
  async function saveReferencePaths(key: string, references: Map<string, string>) {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const directory = join(app.getPath("userData"), "project-canvas-references");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, `${key}.json`), JSON.stringify(Object.fromEntries(references)), { mode: 0o600 });
  }
  async function withReferenceStatus<T extends { cards: { kind: string; referenceId?: string; missing?: boolean; modifiedAt?: number }[] }>(view: T, key: string): Promise<T> {
    const references = await referencePaths(key);
    const cards = await Promise.all(view.cards.map(async (card) => {
      if ((card.kind !== "external-file" && card.kind !== "external-folder") || !card.referenceId) return card;
      const path = references.get(card.referenceId);
      if (!path) return { ...card, missing: true };
      try {
        const info = await lstat(path);
        const expectedDirectory = card.kind === "external-folder";
        const exists = expectedDirectory ? info.isDirectory() : info.isFile();
        return { ...card, missing: !exists, ...(exists && !expectedDirectory && { modifiedAt: info.mtimeMs }) };
      } catch {
        return { ...card, missing: true };
      }
    }));
    return { ...view, cards };
  }
  async function close(session: Session) {
    session.closed = true;
    if (!session.running) await session.undo.clear();
  }
  function senderSessions(event: IpcMainInvokeEvent) {
    const senderId = event.sender.id;
    let current = sessions.get(senderId);
    if (current) return current;
    current = new Map();
    sessions.set(senderId, current);
    const owned = current;
    const closeAll = () => {
      for (const session of owned.values()) void close(session);
      owned.clear();
    };
    event.sender.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) closeAll();
    });
    event.sender.on("render-process-gone", closeAll);
    event.sender.once("destroyed", () => {
      sessions.delete(senderId);
      closeAll();
    });
    return current;
  }
  type Target = NonNullable<ReturnType<typeof request>> & { checkSession(): void };
  function handle<T extends unknown[], R>(
    channel: string,
    fn: (workspace: ProjectVersionWorkspace, target: Target, undo: CanvasUndoSession | undefined, ...args: T) => Promise<R>,
    useSession?: "open" | "required",
  ) {
    ipcMain.handle(channel, async (event, id: unknown, ...args: unknown[]) => {
      const target = request(event, id);
      if (!target) return null;
      const sessionId = useSession ? args.shift() : undefined;
      if (useSession && !isCanvasId(sessionId)) return null;
      let session: Session | undefined;
      if (typeof sessionId === "string") {
        const owned = senderSessions(event);
        session = owned.get(sessionId);
        if (!session && useSession === "open") {
          session = { key: target.key, undo: new CanvasUndoSession(), closed: false, running: 0 };
          owned.set(sessionId, session);
        }
        if (!session || session.key !== target.key) return null;
      }
      return files.withGrant(target.key, async (grant) => {
        const checkScope = () => {
          if (event.sender.isDestroyed() || request(event, id)?.key !== target.key)
            throw new Error("Project session changed");
        };
        checkScope();
        if (session) {
          if (session.closed || (session.grantId && session.grantId !== grant.id)) return null;
          session.grantId = grant.id;
          session.running++;
        }
        const checkSession = () => {
          checkScope();
          if (session?.closed) throw new Error("Project canvas closed");
        };
        try {
          await files.ensureScan(target.key);
          checkSession();
          const workspace = new ProjectVersionWorkspace(
            grant.root,
            join(app.getPath("userData"), "project-versions", target.key, grant.id),
            () => files.entryIdsByPath(target.key),
            checkSession,
            join(app.getPath("temp"), app.getName(), "project-history", target.key, grant.id),
          );
          const result = await fn(workspace, { ...target, checkSession }, session?.undo, ...args as T);
          return !session?.closed && request(event, id)?.key === target.key ? result : null;
        } finally {
          if (session && --session.running === 0 && session.closed) await session.undo.clear();
        }
      });
    });
  }
  ipcMain.handle(PROJECT_CANVAS_IPC.close, async (event, id: unknown, sessionId: unknown) => {
    // Closing an old route still works after the window has switched workspace or signed out.
    if (typeof id !== "string" || !PROJECT_ID.test(id) || !isCanvasId(sessionId) ||
      !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return;
    const owned = senderSessions(event);
    const session = owned.get(sessionId);
    if (!session) return;
    owned.delete(sessionId);
    await close(session);
  });
  function remote(target: Target, token: unknown) {
    if (typeof token !== "string" || !token) throw new Error("Sign in to access project versions");
    return new ProjectVersionRemote(apiUrl(), target.projectId, target.workspaceSlug, token);
  }
  async function openDocument(path: string) {
    if (!documentExtensions.has(extname(path).toLowerCase()))
      throw new Error("Unsupported external document type");
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  }
  handle(PROJECT_CANVAS_IPC.get, async (w, _target, undo) => {
    const result = await w.current(undefined, undefined, undo);
    return result.ok ? withReferenceStatus(result.view, _target.key) : null;
  }, "open");
  handle(PROJECT_CANVAS_IPC.mutate, async (w, target, undo, cmd: CanvasCommand) => {
    if (!cmd || typeof cmd !== "object") return { ok: false, error: "invalid_command" };
    const result = await w.current(cmd, (id) => {
      const entry = files.entries(target.key, [id]).get(id);
      return entry && relative(w.root, entry.path).split(sep).join("/");
    }, undo, () => files.scan(target.key));
    return result.ok ? { ...result, view: await withReferenceStatus(result.view, target.key) } : result;
  }, "required");
  handle(PROJECT_CANVAS_IPC.move, async (w, target, _undo, entry: string, destination: string) => {
    const item = files.entries(target.key, [entry]).get(entry);
    if (!item) throw new Error("Select a project file");
    await w.move(relative(w.root, item.path).split(sep).join("/"), destination);
  });
  handle(PROJECT_CANVAS_IPC.relink, async (w, target, _undo, cardId: string, entry: string) => {
    const item = files.entries(target.key, [entry]).get(entry);
    if (!item) throw new Error("Select a project file");
    await w.relink(cardId, relative(w.root, item.path).split(sep).join("/"));
  });
  handle(PROJECT_CANVAS_IPC.drop, async (w, target, undo, paths: string[], position: Point, behavior: "reference" | "copy") => {
    if (behavior !== "reference") return w.importFiles(paths, position, () => files.scan(target.key), undo);
    const references = await referencePaths(target.key);
    const current = await w.current(undefined, undefined, undo);
    const existingCards = new Map(current.ok ? current.view.cards.flatMap((card) =>
      card.kind === "external-file" || card.kind === "external-folder" ? [[card.referenceId, card.id] as const] : []) : []);
    const cards: CanvasExternalReferenceCard[] = [];
    const cardIds: string[] = [];
    for (const source of paths) {
      const resolved = await realpath(source);
      const info = await lstat(resolved);
      if (!info.isFile() && !info.isDirectory()) continue;
      const existing = [...references].find(([, value]) => value === resolved);
      const referenceId = existing?.[0] ?? crypto.randomUUID();
      references.set(referenceId, resolved);
      const existingCardId = existing ? existingCards.get(referenceId) : undefined;
      if (existingCardId) {
        cardIds.push(existingCardId);
        continue;
      }
      const name = basename(resolved);
      const card: CanvasExternalReferenceCard = info.isDirectory()
        ? { id: crypto.randomUUID(), kind: "external-folder", referenceId, name, position: { x: position.x, y: position.y + cards.length * 56 } }
        : { id: crypto.randomUUID(), kind: "external-file", referenceId, name, fileKind: classify(name), position: { x: position.x, y: position.y + cards.length * 56 } };
      cards.push(card);
      cardIds.push(card.id);
    }
    await saveReferencePaths(target.key, references);
    if (!cards.length) return { view: current.ok ? current.view : { cards: [], lines: [] }, cardIds };
    const result = await w.current({ type: "external.add", cards }, undefined, undo);
    if (!result.ok) throw new Error(result.error);
    return { view: await withReferenceStatus(result.view, target.key), cardIds };
  }, "required");
  handle(PROJECT_CANVAS_IPC.copyReference, async (w, target, undo, cardId: unknown) => {
    if (!isCanvasId(cardId)) return { ok: false, error: "invalid_command" };
    const current = await w.current(undefined, undefined, undo);
    if (!current.ok) return { ok: false, error: current.error };
    const card = current.view.cards.find((item) => item.id === cardId);
    if (!card || card.kind !== "external-file") return { ok: false, error: "missing_card" };
    const references = await referencePaths(target.key);
    const path = references.get(card.referenceId);
    if (!path) return { ok: false, error: "missing_file" };
    const imported = await w.importFiles([path], card.position, () => files.scan(target.key), undo);
    const removed = await w.current({ type: "selection.remove", cardIds: [card.id], lineIds: [] }, undefined, undo);
    if (!removed.ok) return removed;
    references.delete(card.referenceId);
    await saveReferencePaths(target.key, references);
    return {
      ok: true,
      view: await withReferenceStatus(removed.view, target.key),
      cardId: imported.cardIds[0],
      filesChanged: true,
    };
  }, "required");
  handle(PROJECT_CANVAS_IPC.changes, (w) => w.changes());
  handle(PROJECT_CANVAS_IPC.submit, (w, t, _undo, token: unknown, message: string) =>
    w.submit(remote(t, token), message),
  );
  handle(PROJECT_CANVAS_IPC.sync, (w, t, _undo, token: unknown) => w.sync(remote(t, token), async () => {
    for (const owned of sessions.values()) {
      for (const session of owned.values()) if (session.key === t.key) await session.undo.clear();
    }
  }));
  handle(PROJECT_CANVAS_IPC.open, async (w, target, _undo, id: unknown, reveal?: unknown) => {
    if (typeof id !== "string") throw new Error("Invalid entry");
    const scanned = files.entries(target.key, [id]).get(id);
    if (!scanned && !isCanvasId(id)) throw new Error("Invalid entry");
    const scanPath = scanned && relative(w.root, scanned.path).split(sep).join("/");
    const path = await w.currentPath(id, scanPath);
    target.checkSession();
    if (reveal === true) shell.showItemInFolder(path);
    else await openDocument(path);
  });
  ipcMain.handle(PROJECT_CANVAS_IPC.openReference, async (event, id: unknown, referenceId: unknown) => {
    const target = request(event, id);
    if (!target || typeof referenceId !== "string") return;
    const path = (await referencePaths(target.key)).get(referenceId);
    if (!path) throw new Error("External reference is not linked");
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
  });
  ipcMain.handle(PROJECT_CANVAS_IPC.relinkReference, async (event, id: unknown, referenceId: unknown) => {
    const target = request(event, id);
    if (!target || typeof referenceId !== "string") return false;
    const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender)!, { properties: ["openFile", "openDirectory"] });
    if (result.canceled || !result.filePaths[0]) return false;
    const references = await referencePaths(target.key);
    references.set(referenceId, await realpath(result.filePaths[0]));
    await saveReferencePaths(target.key, references);
    for (const owned of sessions.values()) {
      for (const session of owned.values()) if (session.key === target.key) await session.undo.clear();
    }
    return true;
  });
  ipcMain.handle(PROJECT_CANVAS_IPC.externalReferences, async (event, id: unknown) => {
    const target = request(event, id);
    if (!target) return [];
    const workspace = await files.withGrant(target.key, async (grant) => new ProjectVersionWorkspace(
      grant.root,
      join(app.getPath("userData"), "project-versions", target.key, grant.id),
      () => files.entryIdsByPath(target.key),
    ));
    const current = await workspace.current();
    return current.ok ? current.view.cards.flatMap((card) =>
      card.kind === "external-file" || card.kind === "external-folder" ? [card.name] : []) : [];
  });
  handle(
    PROJECT_CANVAS_IPC.history,
    async (w, t, _undo, token: unknown, commit: string, entry: unknown, whole: unknown) => {
      if (entry !== undefined && !isCanvasId(entry)) throw new Error("Invalid historical entry");
      const result = await w.history(remote(t, token), commit, entry, whole === true);
      t.checkSession();
      if (result.path) {
        if (whole === true) {
          const error = await shell.openPath(result.path);
          if (error) throw new Error(error);
        } else await openDocument(result.path);
      }
      return result.view ?? null;
    },
  );
}
