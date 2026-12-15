import { createHash, randomUUID } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { ProjectManifest } from "@multica/core/api/schemas";
import {
  applyCanvasCommand,
  CANVAS_LIMITS,
  emptyCanvasDocument,
  isCanvasFileCard,
  isCanvasId,
  isCanvasPoint,
  isProjectRelativePath,
  parseCanvasDocument,
  type CanvasCommand,
  type CanvasDocument,
  type CanvasError,
  type CanvasCommandResult,
  type CanvasDropResult,
  type CanvasFileCard,
  type CanvasView,
  type Point,
} from "../shared/project-canvas";
import {
  canvasDigest,
  createCanvasBackup,
  isActiveCanvasBackup,
  removeCanvasBackup,
  type CanvasFileBackup,
  type CanvasUndoSession,
} from "./project-canvas-undo";
import { checkedPath, classify } from "./project-files-store";
import type { ProjectVersionRemote } from "./project-version-remote";

type Entry = ProjectManifest["entries"][number];
type DiskEntry = Entry & { inode: string; changed: string };
type SyncAction = { path: string; existed: boolean; directory: boolean; backup?: string; modifiedAt?: number };
type FileChange = {
  file: CanvasFileBackup;
  direction: "delete" | "restore";
  after: string;
};
type State = {
  base: string;
  entries: Entry[];
  index: DiskEntry[];
  canvasRevision?: string;
  fileChange?: FileChange;
  transaction?: { stage: string; actions: SyncAction[] };
};
const canvasPath = "pairoar/canvas/main.json";
const historyPreviewMaxAge = 30 * 24 * 60 * 60 * 1000;
const emptyState = (): State => ({ base: "", entries: [], index: [] });
const hash = (text: string) => createHash("sha1").update(text).digest("hex");
const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
const inode = (info: { dev: bigint; ino: bigint; birthtimeNs: bigint }) => `${info.dev}/${info.ino}/${info.birthtimeNs}`;
const portableKey = (path: string) => path.normalize("NFC").toLowerCase();

export async function cleanupProjectHistoryPreviews(root: string, now = Date.now()) {
  async function clean(directory: string, depth: number): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (absent(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = join(directory, entry.name);
      if (entry.name.startsWith("version-")) {
        const info = await stat(path);
        if (now - info.mtimeMs > historyPreviewMaxAge)
          await rm(path, { recursive: true, force: true });
      } else if (depth > 0) {
        await clean(path, depth - 1);
      }
    }
    if (directory !== root && (await readdir(directory)).length === 0)
      await rm(directory, { force: true });
  }

  await clean(root, 4);
}

class CanvasFileConflict extends Error {}

class SyncConflict extends Error {
  constructor(readonly path: string) {
    super(path);
  }
}
function validPath(path: string) {
  return isProjectRelativePath(path) && Buffer.byteLength(path) <= 4096;
}

function updateFileCard(card: CanvasFileCard, entry: Entry): CanvasFileCard {
  if (card.path === entry.path && card.fileId === entry.id) return card;
  const base = { id: card.id, position: card.position, size: card.size, layout: card.layout, fileId: entry.id, path: entry.path, ...(card.color !== undefined && { color: card.color }) };
  if (entry.directory) return { ...base, kind: "folder" };
  const fileKind = classify(entry.path);
  if (fileKind === "image" && card.kind === "file" && card.fileKind === "image") {
    return { ...card, ...base };
  }
  return { ...base, kind: "file", fileKind };
}

function validate(manifest: ProjectManifest) {
  const paths = new Map<string, Entry>();
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const e of manifest.entries) {
    const name = portableKey(e.path);
    if (
      !validPath(e.path) ||
      !isCanvasId(e.id) ||
      ids.has(e.id) ||
      names.has(name) ||
      !Number.isSafeInteger(e.size) ||
      e.size < 0 ||
      e.size > 2 ** 32 ||
      (e.directory ? e.object !== "" || e.size !== 0 : !/^[0-9a-f]{40}$/.test(e.object))
    )
      throw new Error(`Invalid project entry: ${e.path}`);
    paths.set(e.path, e);
    ids.add(e.id);
    names.add(name);
  }
  if (paths.size > 100_000 || !paths.has(canvasPath) || paths.get(canvasPath)?.directory)
    throw new Error("Invalid project manifest");
  for (const path of paths.keys())
    if (path.includes("/") && !paths.get(path.slice(0, path.lastIndexOf("/")))?.directory)
      throw new Error(`Missing project folder: ${path}`);
  return manifest;
}
async function atomicWrite(path: string, data: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
async function ensureDirs(root: string, path: string) {
  await checkedPath(root, [], true);
  const parts: string[] = [];
  for (const part of path.split("/").filter(Boolean)) {
    parts.push(part);
    try {
      await mkdir(join(root, ...parts), { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    await checkedPath(root, parts, true);
  }
}
async function digestFile(root: string, path: string, copyTo?: string) {
  const parts = path.split("/");
  const source = await checkedPath(root, parts, false);
  const file = await open(
    source,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > 2n ** 32n) throw new Error(`Unsupported file: ${path}`);
    const digest = createHash("sha1").update(`blob ${before.size}\0`);
    const stream = file.createReadStream({ autoClose: false });
    if (copyTo) {
      await pipeline(
        stream,
        new Transform({
          transform(chunk, _encoding, cb) {
            digest.update(chunk);
            cb(null, chunk);
          },
        }),
        createWriteStream(copyTo, { flags: "wx", mode: 0o600 }),
      );
    } else {
      for await (const chunk of stream) digest.update(chunk);
    }
    const after = await stat(await checkedPath(root, parts, false), { bigint: true });
    if (
      before.ino !== after.ino ||
      before.dev !== after.dev ||
      before.ctimeNs !== after.ctimeNs ||
      before.size !== after.size
    )
      throw new Error(`File changed during capture: ${path}`);
    return {
      object: digest.digest("hex"),
      size: Number(before.size),
      inode: inode(before),
      changed: String(before.ctimeNs),
      mode: Number(before.mode & 0o777n),
      mtime: Number(before.mtimeNs) / 1_000_000,
    };
  } finally {
    await file.close();
  }
}

/** All operations for one grant run inside the file store's serialized grant callback. */
export class ProjectVersionWorkspace {
  constructor(
    readonly root: string,
    private storage: string,
    private scanIds: () => ReadonlyMap<string, string> = () => new Map(),
    private checkSession: () => void = () => {},
    private previewStorage = storage,
  ) {
    const local = relative(root, storage);
    if (!isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`))
      throw new Error("Choose a project folder outside the application data directory hierarchy");
  }
  private async state(): Promise<State> {
    let state: State;
    try {
      state = JSON.parse(await readFile(join(this.storage, "state.json"), "utf8"));
    } catch (error) {
      if (absent(error)) state = emptyState();
      else throw error;
    }
    if (state.transaction) state = await this.rollbackSync(state);
    if (state.fileChange) state = await this.recoverFileChange(state);
    for (const name of await readdir(this.storage).catch(() => [])) {
      const directory = join(this.storage, name);
      if (name.startsWith("sync-") || (name.startsWith("undo-") && !isActiveCanvasBackup(directory))) {
        await rm(directory, { recursive: true, force: true });
      }
    }
    return state;
  }
  private async save(state: State) {
    await mkdir(this.storage, { recursive: true, mode: 0o700 });
    await atomicWrite(join(this.storage, "state.json"), JSON.stringify(state));
  }
  private async rollbackSync(state: State): Promise<State> {
    const transaction = state.transaction!;
    const stage = resolve(transaction.stage);
    if (dirname(stage) !== resolve(this.storage) || !basename(stage).startsWith("sync-"))
      throw new Error("Invalid project sync recovery journal");
    for (const action of [...transaction.actions].reverse()) {
      if (!validPath(action.path) || (action.backup && basename(action.backup) !== action.backup))
        throw new Error("Invalid project sync recovery entry");
      const target = join(this.root, ...action.path.split("/"));
      let present = true;
      try {
        await checkedPath(this.root, action.path.split("/"), action.directory);
      } catch (error) {
        if (absent(error)) present = false;
        else if ((error as NodeJS.ErrnoException).code === "ENOTDIR") present = false;
        else throw error;
      }
      if (!action.existed) {
        if (present) {
          if (action.directory) {
            try {
              await rmdir(target);
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
            }
          } else await unlink(target);
        }
        continue;
      }
      if (action.directory) {
        if (!present) await ensureDirs(this.root, action.path);
        continue;
      }
      if (!action.backup) throw new Error("Missing project sync recovery data");
      await ensureDirs(this.root, dirname(action.path));
      const temp = `${target}.${randomUUID()}.restore`;
      await copyFile(join(stage, action.backup), temp, constants.COPYFILE_EXCL);
      try {
        if (action.modifiedAt !== undefined) await utimes(temp, new Date(), new Date(action.modifiedAt));
        await rename(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    }
    const restored = { ...state };
    delete restored.transaction;
    await this.save(restored);
    await rm(stage, { recursive: true, force: true });
    return restored;
  }
  private async inventory(previous: DiskEntry[], seed: Entry[] = [], allowUnsupported = false, ignoredPaths = new Set<string>()) {
    const entries: DiskEntry[] = [];
    const seen = new Set<string>();
    async function visit(root: string, parts: string[]) {
      const dir = await checkedPath(root, parts, true);
      const before = await stat(dir, { bigint: true });
      for (const name of (await readdir(dir)).sort()) {
        if (name.toLowerCase() === ".git" || /^~\$|^\.~lock\..*#$/.test(name)) continue;
        const next = [...parts, name];
        const path = next.join("/");
        if (ignoredPaths.has(path)) continue;
        const folded = portableKey(path);
        if (!validPath(path) || seen.has(folded)) {
          if (allowUnsupported) continue;
          throw new Error(`Unsupported or conflicting project path: ${path}`);
        }
        if (entries.length >= 100_000) throw new Error(`Too many project entries: ${path}`);
        seen.add(folded);
        const info = await lstat(join(dir, name), { bigint: true });
        if (!info.isFile() && !info.isDirectory()) {
          if (allowUnsupported) continue;
          throw new Error(`Unsupported project entry: ${path}`);
        }
        entries.push({
          path,
          directory: info.isDirectory(),
          inode: inode(info),
          changed: String(info.ctimeNs),
          object: "",
          size: Number(info.isFile() ? info.size : 0),
          ...(info.isFile() && { modified_at_ms: Math.trunc(Number(info.mtimeNs) / 1_000_000) }),
          id: "",
        });
        if (info.isDirectory()) await visit(root, next);
      }
      const after = await stat(await checkedPath(root, parts, true), { bigint: true });
      if (before.ino !== after.ino || before.mtimeNs !== after.mtimeNs)
        throw new Error(`Directory changed during capture: ${dir}`);
    }
    await visit(this.root, []);
    const paths = new Map(previous.map((e) => [e.path, e] as [string, Entry]));
    const targetIds = new Map(seed.map((e) => [e.path, e]));
    const inodes = new Map<string, DiskEntry | null>();
    const counts = new Map<string, number>();
    for (const e of previous) inodes.set(e.inode, inodes.has(e.inode) ? null : e);
    for (const e of entries) counts.set(e.inode, (counts.get(e.inode) ?? 0) + 1);
    const used = new Set<string>();
    for (const e of entries) {
      const seeded = targetIds.get(e.path);
      if (seeded && seeded.directory === e.directory) {
        e.id = seeded.id;
        used.add(e.id);
      }
    }
    for (const e of entries) {
      if (e.id) continue;
      const old = inodes.get(e.inode);
      if (old && counts.get(e.inode) === 1 && !used.has(old.id)) {
        e.id = old.id;
        used.add(old.id);
      }
    }
    for (const e of entries)
      if (!e.id) {
        const old = paths.get(e.path);
        e.id = old && old.directory === e.directory && !used.has(old.id) ? old.id : randomUUID();
        used.add(e.id);
      }
    return entries;
  }
  private async writeCanvas(doc: CanvasDocument) {
    await ensureDirs(this.root, "pairoar/canvas");
    this.checkSession();
    await atomicWrite(join(this.root, canvasPath), JSON.stringify(doc));
  }
  private async backupV1(raw: string) {
    await mkdir(this.storage, { recursive: true, mode: 0o700 });
    const path = join(this.storage, `canvas-v1-${hash(raw)}.json`);
    await atomicWrite(path, raw);
  }
  private async readCanvas(migrate = true) {
    let raw: string;
    try {
      raw = await readFile(await checkedPath(this.root, canvasPath.split("/"), false), "utf8");
    } catch (error) {
      if (!absent(error)) throw error;
      return emptyCanvasDocument();
    }
    const data: unknown = JSON.parse(raw);
    if (migrate && typeof data === "object" && data !== null && "version" in data && data.version === 1) {
      this.checkSession();
      await this.backupV1(raw);
      const doc = emptyCanvasDocument();
      await this.writeCanvas(doc);
      return doc;
    }
    return parseCanvasDocument(data);
  }
  private reconcileCanvas(doc: CanvasDocument, index: DiskEntry[], adopt: boolean) {
    const byId = new Map(index.map((entry) => [entry.id, entry]));
    if (adopt) {
      // A fresh grant of a copied project can recover IDs from the canvas at their recorded paths.
      const byPath = new Map(index.map((entry) => [entry.path, entry]));
      const paths = new Set<string>();
      const ambiguous = new Set<string>();
      for (const card of doc.cards) {
        if (!isCanvasFileCard(card)) continue;
        if (paths.has(card.path)) ambiguous.add(card.path);
        paths.add(card.path);
      }
      for (const card of doc.cards) {
        if (!isCanvasFileCard(card) || ambiguous.has(card.path) || byId.has(card.fileId)) continue;
        const entry = byPath.get(card.path);
        if (!entry || entry.path === canvasPath || entry.directory !== (card.kind === "folder")) continue;
        byId.delete(entry.id);
        entry.id = card.fileId;
        byId.set(entry.id, entry);
      }
    }
    const cards = doc.cards.map((card) => {
      const entry = isCanvasFileCard(card) ? byId.get(card.fileId) : undefined;
      return entry && isCanvasFileCard(card) ? updateFileCard(card, entry) : card;
    });
    return cards.some((card, i) => card !== doc.cards[i]) ? { ...doc, cards } : doc;
  }
  async current(
    command?: CanvasCommand,
    resolvePath: (id: string) => string | undefined = () => undefined,
    undo?: CanvasUndoSession,
    refreshScan?: () => Promise<unknown>,
  ): Promise<CanvasCommandResult> {
    const state = await this.state();
    const index = await this.inventory(state.index, [], true);
    const stored = await this.readCanvas();
    const observed = await undo?.observe(stored, state.canvasRevision ?? "") ?? stored;
    const before = this.reconcileCanvas(observed, index, state.index.length === 0);
    if (command?.type === "history.undo" || command?.type === "history.redo") {
      return this.applyHistory(command.type === "history.undo" ? "undo" : "redo", undo, state, index, stored, before, refreshScan);
    }
    if (command?.type === "file.delete") {
      return this.deleteFile(command.cardId, undo, state, index, stored, before, refreshScan);
    }
    let doc = before;
    let cardId: string | undefined;
    if (command !== undefined) {
      const result = applyCanvasCommand(doc, command, (id) => {
        const path = resolvePath(id);
        if (!path || path === canvasPath) return undefined;
        const entry = index.find((item) => item.path === path);
        return entry && { fileId: entry.id, path: entry.path, kind: entry.directory ? "folder" : classify(entry.path) };
      });
      if (!result.ok) return this.failure(result.error, before, index, undo);
      doc = result.document;
      cardId = result.cardId;
    }
    this.checkSession();
    await this.save({ ...state, index });
    if (doc !== observed) {
      if (canvasDigest(await this.readCanvas(false)) !== canvasDigest(stored)) throw new Error("Project canvas changed");
      await this.writeCanvas(doc);
    }
    await undo?.record(before, doc);
    undo?.accept(doc);
    return { ok: true, view: this.sessionView(doc, index, undo), ...(cardId && { cardId }) };
  }
  private async availableFileTarget(file: CanvasFileBackup) {
    const parts = file.path.split("/");
    const name = parts.pop()!;
    const parent = await checkedPath(this.root, parts, true).catch(() => { throw new CanvasFileConflict(); });
    if ((await readdir(parent)).some((entry) => portableKey(entry) === portableKey(name))) throw new CanvasFileConflict();
    return join(parent, name);
  }
  private async matchingFile(file: CanvasFileBackup) {
    const actual = await digestFile(this.root, file.path).catch(() => { throw new CanvasFileConflict(); });
    if (actual.inode !== file.inode || actual.object !== file.object) throw new CanvasFileConflict();
    return actual;
  }
  private async unlinkMatchingFile(file: CanvasFileBackup, changed: string) {
    const path = await checkedPath(this.root, file.path.split("/"), false).catch(() => { throw new CanvasFileConflict(); });
    const info = await lstat(path, { bigint: true });
    if (inode(info) !== file.inode || String(info.ctimeNs) !== changed) throw new CanvasFileConflict();
    await unlink(path);
  }
  private restoreTemp(file: CanvasFileBackup) {
    return join(this.root, dirname(file.path), `.multica-${basename(file.directory)}.tmp`);
  }
  private async removeRestoreTemp(file: CanvasFileBackup) {
    // A renamed or replaced parent must not redirect cleanup outside the grant.
    const parent = await checkedPath(this.root, file.path.split("/").slice(0, -1), true).catch(() => null);
    if (parent) await rm(this.restoreTemp(file), { force: true });
  }
  private async stageRestore(file: CanvasFileBackup) {
    const temp = this.restoreTemp(file);
    await checkedPath(this.root, file.path.split("/").slice(0, -1), true);
    const content = await digestFile(file.directory, "file", temp);
    if (content.object !== file.object) throw new Error("Project file recovery data changed");
    await chmod(temp, file.mode);
    await utimes(temp, file.mtime / 1000, file.mtime / 1000);
    return inode(await lstat(temp, { bigint: true }));
  }
  private async recoverFileChange(state: State): Promise<State> {
    const change = state.fileChange!;
    const { file, direction } = change;
    if ((direction !== "delete" && direction !== "restore") || !validPath(file.path) ||
      portableKey(file.path) === portableKey(canvasPath) || !isCanvasId(file.fileId) ||
      dirname(resolve(file.directory)) !== resolve(this.storage) || !basename(file.directory).startsWith("undo-")) {
      throw new Error("Invalid project file recovery journal");
    }
    // The atomic canvas write is the commit point. Before it, reverse our filesystem change.
    const current = await this.readCanvas(false).catch(() => null);
    const committed = current !== null && canvasDigest(current) === change.after;
    let index = state.index;
    if (committed) {
      index = await this.fileIndex(index, file, direction);
    } else if (direction === "delete") {
      const target = join(this.root, file.path);
      const existing = await lstat(target, { bigint: true }).catch((error) => {
        if (!absent(error)) throw error;
      });
      if (!existing) {
        await this.availableFileTarget(file);
        await this.removeRestoreTemp(file);
        await this.stageRestore(file);
        await this.publishRestore(file);
      } else if (inode(existing) !== file.inode && (await digestFile(this.root, file.path)).object !== file.object) {
        throw new Error(`Project file recovery path is occupied: ${file.path}`);
      }
      await this.removeRestoreTemp(file);
      index = await this.fileIndex(index, file, "restore");
    } else {
      const target = join(this.root, file.path);
      const existing = await lstat(target, { bigint: true }).catch((error) => {
        if (!absent(error)) throw error;
      });
      // The staged inode is recorded before publishing it. A later file at the same path is unrelated.
      if (existing && inode(existing) === file.inode) {
        const matching = await this.matchingFile(file);
        await this.unlinkMatchingFile(file, matching.changed);
      }
    }
    await this.removeRestoreTemp(file);
    const recovered = { ...state, index };
    delete recovered.fileChange;
    await this.save(recovered);
    return recovered;
  }
  private async publishRestore(file: CanvasFileBackup) {
    const target = await this.availableFileTarget(file);
    await link(this.restoreTemp(file), target).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new CanvasFileConflict();
      throw error;
    });
  }
  private fileIndex(index: DiskEntry[], file: CanvasFileBackup, direction: "delete" | "restore") {
    const previous = index.filter((entry) => entry.id !== file.fileId && entry.path !== file.path);
    const seed = direction === "restore" ? [{ id: file.fileId, path: file.path, directory: false, size: 0, object: "" }] : [];
    const tempPath = relative(this.root, this.restoreTemp(file)).split(sep).join("/");
    return this.inventory(previous, seed, true, new Set([tempPath]));
  }
  private async changeFile(state: State, stored: CanvasDocument, next: CanvasDocument, file: CanvasFileBackup,
    direction: "delete" | "restore", changed?: string): Promise<DiskEntry[]> {
    const before = canvasDigest(stored);
    const after = canvasDigest(next);
    if (direction === "restore") await this.availableFileTarget(file);
    const change: FileChange = { file: { ...file }, direction, after };
    const journal = { ...state, fileChange: change };
    this.checkSession();
    if (canvasDigest(await this.readCanvas(false)) !== before) throw new Error("Project canvas changed");
    await this.save(journal);
    let published = false;
    let canvasSaved = false;
    try {
      if (direction === "restore") {
        change.file.inode = await this.stageRestore(file);
        await this.save(journal);
        this.checkSession();
        await this.publishRestore(file);
      } else {
        await this.unlinkMatchingFile(file, changed!);
      }
      published = true;
      await this.removeRestoreTemp(file);
      const index = await this.fileIndex(state.index, file, direction);
      this.checkSession();
      if (canvasDigest(await this.readCanvas(false)) !== before) throw new Error("Project canvas changed");
      await this.writeCanvas(next);
      canvasSaved = true;
      await this.save({ ...state, index });
      file.inode = change.file.inode;
      return index;
    } catch (error) {
      if (published) {
        const recovered = await this.recoverFileChange(journal);
        if (canvasSaved) {
          file.inode = change.file.inode;
          return recovered.index;
        }
        if (direction === "delete") {
          const restored = recovered.index.find((entry) => entry.id === file.fileId);
          if (restored) file.inode = restored.inode;
        }
      } else {
        await this.removeRestoreTemp(file);
        await this.save(state);
      }
      throw error;
    }
  }
  private failure(error: CanvasError, doc: CanvasDocument, index: DiskEntry[], undo?: CanvasUndoSession, path?: string): CanvasCommandResult {
    return { ok: false, error, view: this.sessionView(doc, index, undo), ...(path && { path }) };
  }
  private async deleteFile(cardId: string, undo: CanvasUndoSession | undefined, state: State, index: DiskEntry[],
    stored: CanvasDocument, before: CanvasDocument, refreshScan?: () => Promise<unknown>): Promise<CanvasCommandResult> {
    if (!undo) return this.failure("history_unavailable", before, index);
    const card = before.cards.find((item) => item.id === cardId);
    if (!card || card.kind !== "file") return this.failure("missing_card", before, index, undo);
    const entry = index.find((item) => item.id === card.fileId);
    if (!entry || entry.directory || portableKey(entry.path) === portableKey(canvasPath)) {
      return this.failure("missing_file", before, index, undo);
    }
    const result = applyCanvasCommand(before, { type: "selection.remove", cardIds: [cardId], lineIds: [] });
    if (!result.ok) return result;
    const directory = await createCanvasBackup(this.storage);
    let recorded = false;
    try {
      const original = await digestFile(this.root, entry.path, join(directory, "file"));
      if (original.inode !== entry.inode) throw new CanvasFileConflict();
      const { object, inode, mode, mtime, changed } = original;
      const file = { directory, path: entry.path, fileId: entry.id, object, inode, mode, mtime };
      index = await this.changeFile({ ...state, index }, stored, result.document, file, "delete", changed);
      await undo.record(before, result.document, file);
      recorded = true;
      await refreshScan?.();
      return { ok: true, view: this.sessionView(result.document, index, undo), filesChanged: true };
    } catch (error) {
      if (error instanceof CanvasFileConflict) return this.failure("file_conflict", before, index, undo, entry.path);
      throw error;
    } finally {
      if (!recorded) await removeCanvasBackup(directory);
    }
  }
  private async applyHistory(direction: "undo" | "redo", undo: CanvasUndoSession | undefined, state: State,
    index: DiskEntry[], stored: CanvasDocument, current: CanvasDocument, refreshScan?: () => Promise<unknown>): Promise<CanvasCommandResult> {
    const step = undo?.peek(direction);
    if (!undo || !step) return this.failure("history_unavailable", current, index, undo);
    const snapshot = direction === "undo" ? step.before : step.after;
    const next = this.reconcileCanvas(snapshot, index, false);
    if (step.file) {
      const file = step.file;
      try {
        if (direction === "undo" && index.some((entry) => entry.id === file.fileId)) throw new CanvasFileConflict();
        const matching = direction === "redo" ? await this.matchingFile(file) : undefined;
        index = await this.changeFile({ ...state, index }, stored, next, file, direction === "undo" ? "restore" : "delete", matching?.changed);
      } catch (error) {
        if (error instanceof CanvasFileConflict) return this.failure("file_conflict", current, index, undo, file.path);
        throw error;
      }
    } else {
      await this.save({ ...state, index });
      if (canvasDigest(await this.readCanvas(false)) !== canvasDigest(stored)) throw new Error("Project canvas changed");
      this.checkSession();
      await this.writeCanvas(next);
    }
    undo.complete(direction, next);
    if (step.file) await refreshScan?.();
    return { ok: true, view: this.sessionView(next, index, undo), ...(step.file && { filesChanged: true }) };
  }
  private sessionView(doc: CanvasDocument, index: DiskEntry[], undo?: CanvasUndoSession): CanvasView {
    return { ...this.view(doc, index), ...(undo && { history: undo.status }) };
  }
  private view(doc: CanvasDocument, entries: Entry[], historical = false): CanvasView {
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const scan = historical ? null : this.scanIds();
    return {
      lines: doc.lines,
      cards: doc.cards.map((card) => {
        if (!isCanvasFileCard(card)) return card;
        const entry = byId.get(card.fileId);
        const path = entry?.path ?? card.path;
        const entryId = entry ? scan?.get(join(this.root, path).toLowerCase()) ?? (historical ? entry.id : null) : null;
        const modifiedAt = entry?.modified_at_ms;
        return { ...card, name: basename(path), entryId, missing: !entry,
          ...(card.kind === "file" && modifiedAt !== undefined && { modifiedAt }),
        };
      }),
    };
  }
  private async capture(state: State, stage?: string) {
    let index = await this.inventory(state.index);
    const stored = await this.readCanvas();
    const doc = this.reconcileCanvas(stored, index, state.index.length === 0);
    if (doc !== stored || !index.some((e) => e.path === canvasPath)) {
      await this.save({ ...state, index });
      await this.writeCanvas(doc);
    }
    index = await this.inventory(index);
    for (const e of index)
      if (!e.directory) {
        const { object, size } = await digestFile(this.root, e.path, stage && join(stage, e.id));
        Object.assign(e, { object, size });
      }
    const end = new Map((await this.inventory(index)).map((e) => [e.path, e]));
    for (const e of index) {
      const found = end.get(e.path);
      if (e.inode !== found?.inode || e.changed !== found.changed || e.size !== found.size)
        throw new Error(`File changed during capture: ${e.path}`);
      end.delete(e.path);
    }
    if (end.size) throw new Error(`File added during capture: ${end.keys().next().value}`);
    const canvas = index.find((entry) => entry.path === canvasPath)!;
    const raw = await readFile(stage ? join(stage, canvas.id) : await checkedPath(this.root, canvasPath.split("/"), false));
    if (createHash("sha1").update(`blob ${raw.length}\0`).update(raw).digest("hex") !== canvas.object) {
      throw new Error(`File changed during capture: ${canvasPath}`);
    }
    parseCanvasDocument(JSON.parse(raw.toString("utf8")));
    const entries = index.map(({ inode: _inode, changed: _changed, ...e }) => e);
    return { manifest: validate({ entries }), index };
  }
  async changes() {
    const state = await this.state();
    const { manifest, index } = await this.capture(state);
    await this.save({ ...state, index });
    const old = new Map(state.entries.map((e) => [e.id, e]));
    const changes: string[] = [];
    for (const e of manifest.entries) {
      const prior = old.get(e.id);
      old.delete(e.id);
      if (!prior) changes.push(`+ ${e.path}`);
      else if (prior.path !== e.path) changes.push(`${prior.path} → ${e.path}`);
      else if (prior.object !== e.object) changes.push(`~ ${e.path}`);
    }
    for (const e of old.values()) changes.push(`− ${e.path}`);
    return changes;
  }
  async submit(remote: ProjectVersionRemote, message: string) {
    if (!message.trim() || Buffer.byteLength(message) > 1000 || /[\r\n\0]/.test(message))
      throw new Error("Invalid project version message");
    const state = await this.state();
    await this.save(state);
    const stage = await mkdtemp(join(this.storage, "submit-"));
    try {
      const { manifest, index } = await this.capture(state, stage);
      await this.save({ ...state, index });
      const operation = hash(JSON.stringify([this.storage, state.base, message, manifest]));
      const objects = new Map(manifest.entries.filter((e) => !e.directory).map((e) => [e.object, e]));
      for (const object of await remote.prepare(manifest)) {
        const e = objects.get(object);
        if (!e) throw new Error("Server requested an unknown file");
        await remote.upload(object, join(stage, e.id), e.size);
      }
      this.checkSession();
      const base = await remote.submit(manifest, state.base, operation, message);
      await this.save({ ...state, base, index, entries: manifest.entries });
      return base;
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  private async fetchFile(remote: ProjectVersionRemote, commit: string, e: Entry, dir: string) {
    await remote.download(commit, e.id, join(dir, e.id));
    const content = await digestFile(dir, e.id);
    if (content.object !== e.object || content.size !== e.size)
      throw new Error(`Incomplete project file: ${e.path}`);
  }
  async history(remote: ProjectVersionRemote, commit: string, entryId?: string, whole = false) {
    const { entries } = validate(await remote.manifest(commit));
    const e = entryId
      ? entries.find((item) => item.id === entryId)
      : entries.find((item) => item.path === canvasPath);
    if (!e || e.directory) throw new Error("File is absent from this version");
    await mkdir(this.previewStorage, { recursive: true, mode: 0o700 });
    await cleanupProjectHistoryPreviews(this.previewStorage);
    await cleanupProjectHistoryPreviews(this.storage);
    const dir = await mkdtemp(join(await realpath(this.previewStorage), "version-"));
    try {
      if (whole) {
        const copy = join(dir, "project");
        await mkdir(copy);
        for (const item of entries) {
          if (item.directory) {
            await ensureDirs(copy, item.path);
            continue;
          }
          await this.fetchFile(remote, commit, item, dir);
          if (item.path === canvasPath) parseCanvasDocument(JSON.parse(await readFile(join(dir, item.id), "utf8")));
          await ensureDirs(copy, item.path.split("/").slice(0, -1).join("/"));
          const source = join(dir, item.id);
          if (item.modified_at_ms !== undefined) await utimes(source, new Date(), new Date(item.modified_at_ms));
          await rename(source, join(copy, item.path));
        }
        return { path: copy };
      }
      await this.fetchFile(remote, commit, e, dir);
      if (!entryId) {
        const view = this.view(parseCanvasDocument(JSON.parse(await readFile(join(dir, e.id), "utf8"))), entries, true);
        await rm(dir, { recursive: true });
        return { view };
      }
      const path = join(dir, basename(e.path));
      if (path !== join(dir, e.id)) await rename(join(dir, e.id), path);
      return { path };
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
  }
  async move(path: string, destination: string) {
    if (
      !validPath(path) ||
      !validPath(destination) ||
      [canvasPath, "pairoar", "pairoar/canvas"].includes(path) ||
      destination === canvasPath
    )
      throw new Error("Invalid project path");
    const state = await this.state();
    const index = await this.inventory(state.index, [], true);
    const entry = index.find((e) => e.path === path);
    if (!entry || entry.directory) throw new Error("Select a project file");
    if (index.some((e) => portableKey(e.path) === portableKey(destination)))
      throw new Error("Destination already exists");
    await ensureDirs(this.root, destination.split("/").slice(0, -1).join("/"));
    const source = await checkedPath(this.root, path.split("/"), false);
    const target = join(this.root, destination);
    await link(source, target);
    await unlink(source);
    entry.path = destination;
    await this.save({ ...state, index });
    await this.current();
  }
  async relink(cardId: string, path: string) {
    const state = await this.state();
    const index = await this.inventory(state.index, [], true);
    const doc = this.reconcileCanvas(await this.readCanvas(), index, state.index.length === 0);
    const card = doc.cards.find((item) => item.id === cardId);
    const entry = index.find((item) => item.path === path);
    if (!card || !isCanvasFileCard(card) || !entry || entry.path === canvasPath ||
      entry.directory !== (card.kind === "folder") || index.some((item) => item.id === card.fileId) ||
      doc.cards.some((item) => isCanvasFileCard(item) && item.fileId === entry.id)) {
      throw new Error("Cannot relink this file");
    }
    entry.id = card.fileId;
    const next = updateFileCard(card, entry);
    this.checkSession();
    await this.save({ ...state, index });
    await this.writeCanvas({ ...doc, cards: doc.cards.map((item) => item.id === cardId ? next : item) });
  }
  async importFiles(
    paths: string[], position: Point, refreshScan: () => Promise<unknown> = async () => {}, undo?: CanvasUndoSession,
  ): Promise<CanvasDropResult> {
    if (!Array.isArray(paths) || paths.length > 1000 || !isCanvasPoint(position)) throw new Error("Invalid drop");
    const state = await this.state();
    const index = await this.inventory(state.index, [], true);
    const stored = await this.readCanvas();
    const observed = await undo?.observe(stored, state.canvasRevision ?? "") ?? stored;
    const before = this.reconcileCanvas(observed, index, state.index.length === 0);
    let doc = before;
    const reserved = new Set(index.map((entry) => portableKey(entry.path)));
    const targets = new Map<string, string>();
    const copies: { path: string; temp: string; linked: boolean }[] = [];
    const cardIds: string[] = [];
    let next = index;
    let committed = false;
    let indexSaved = false;
    try {
      for (const source of paths) {
        if (typeof source !== "string" || !isAbsolute(source) || !(await lstat(source)).isFile()) {
          throw new Error("Drop regular files only");
        }
        const real = await realpath(source);
        let path = relative(this.root, real).split(sep).join("/");
        if (path.startsWith("../") || isAbsolute(path)) {
          path = basename(source);
          if (targets.has(real)) continue;
          if (!validPath(path) || reserved.has(portableKey(path))) {
            throw new Error(`Destination already exists or is invalid: ${path}`);
          }
          const temp = join(this.root, `.${randomUUID()}.tmp`);
          copies.push({ path, temp, linked: false });
          const { mtime } = await digestFile(dirname(real), basename(real), temp);
          await utimes(temp, new Date(), new Date(mtime));
          reserved.add(portableKey(path));
        }
        if (!validPath(path) || path === canvasPath) throw new Error(`Invalid project path: ${path}`);
        targets.set(real, path);
      }
      this.checkSession();
      for (const copy of copies) {
        await link(copy.temp, join(this.root, copy.path));
        copy.linked = true;
      }
      // The private hard-link sources stay available for rollback until the canvas is saved.
      next = copies.length ? await this.inventory(index, [], true, new Set(copies.map((copy) => basename(copy.temp)))) : index;
      const byPath = new Map(next.map((entry) => [entry.path, entry]));
      let added = 0;
      for (const path of new Set(targets.values())) {
        const entry = byPath.get(path);
        if (!entry || entry.directory) throw new Error(`File is missing: ${path}`);
        const result = applyCanvasCommand(doc, {
          type: "file.add", id: randomUUID(), entryId: entry.id,
          position: { x: position.x, y: Math.min(position.y + added * 200, CANVAS_LIMITS.coordinate) },
        }, () => ({ fileId: entry.id, path, kind: classify(path) }));
        if (!result.ok) throw new Error(result.error);
        if (result.document !== doc) added++;
        doc = result.document;
        cardIds.push(result.cardId!);
      }
      this.checkSession();
      await this.save({ ...state, index: next });
      indexSaved = true;
      if (doc !== observed) await this.writeCanvas(doc);
      committed = true;
    } catch (error) {
      if (indexSaved) await this.save(state);
      throw error;
    } finally {
      for (const { path, temp, linked } of copies) {
        try {
          if (linked && !committed) {
            const original = await lstat(temp, { bigint: true });
            const target = join(this.root, path);
            const current = await lstat(target, { bigint: true }).catch((error) => {
              if (!absent(error)) throw error;
            });
            if (current?.ino === original.ino && current.dev === original.dev) await unlink(target);
          }
        } finally {
          await rm(temp, { force: true });
        }
      }
    }
    // Undoing an import removes its reference. The copy remains in the project folder.
    await undo?.record(before, doc);
    undo?.accept(doc);
    await refreshScan();
    return { view: this.sessionView(doc, next, undo), cardIds };
  }
  async currentPath(id: string, scanPath?: string) {
    const state = await this.state();
    const index = await this.inventory(state.index, [], true);
    const entry = index.find((item) => scanPath ? item.path === scanPath : item.id === id);
    if (!entry || entry.path === canvasPath) throw new Error("File is missing");
    return checkedPath(this.root, entry.path.split("/"), entry.directory);
  }
  async sync(remote: ProjectVersionRemote, onApplied?: () => Promise<void>) {
    const state = await this.state();
    const commit = await remote.latest();
    if (!commit || state.base === commit) return [];
    const { entries } = validate(await remote.manifest(commit));
    const local = await this.inventory(state.index);
    const localByPath = new Map(local.map((e) => [e.path, e]));
    const oldByPath = new Map(state.entries.map((e) => [e.path, e]));
    const targets = new Map(entries.map((e) => [e.path, e]));
    const conflicts: string[] = [];
    const localById = new Map(local.map((e) => [e.id, e]));
    const nextById = new Map(entries.map((e) => [e.id, e]));
    for (const old of state.entries) {
      const here = localById.get(old.id);
      const next = nextById.get(old.id);
      if (
        here &&
        here.path !== old.path &&
        (!next || (next.path !== here.path && (next.path !== old.path || next.object !== old.object)))
      )
        conflicts.push(here.path);
    }
    const writes: Entry[] = [];
    const deletes: Entry[] = [];
    for (const path of new Set([...oldByPath.keys(), ...targets.keys()])) {
      const old = oldByPath.get(path);
      const next = targets.get(path);
      const here = localByPath.get(path);
      if (old && next && old.object === next.object && old.directory === next.directory) continue;
      if (here && !here.directory) Object.assign(here, await digestFile(this.root, path));
      if (here?.directory === next?.directory && here?.object === next?.object) continue;
      if (
        here?.object !== old?.object ||
        here?.directory !== old?.directory ||
        (old && next && old.directory !== next.directory)
      ) {
        conflicts.push(path);
        continue;
      }
      if (next) writes.push(next);
      else if (here) deletes.push(here);
    }
    const localNames = new Map(local.map((e) => [portableKey(e.path), e.path]));
    for (const e of writes) {
      const other = localNames.get(portableKey(e.path));
      if (other && other !== e.path) conflicts.push(other);
    }
    for (const e of writes) {
      let parent = dirname(e.path);
      while (parent !== ".") {
        if (
          (localByPath.has(parent) && !localByPath.get(parent)?.directory) ||
          (oldByPath.get(parent)?.directory && !localByPath.get(parent)?.directory)
        )
          conflicts.push(parent);
        parent = dirname(parent);
      }
    }
    if (conflicts.length) return [...new Set(conflicts)];
    await this.save(state);
    const stage = await mkdtemp(join(this.storage, "sync-"));
    let journalState: State | undefined;
    let journalActive = false;
    try {
      for (const e of writes)
        if (!e.directory) {
          await this.fetchFile(remote, commit, e, stage);
          if (e.path === canvasPath) parseCanvasDocument(JSON.parse(await readFile(join(stage, e.id), "utf8")));
        }
      this.checkSession();
      const latest = await this.inventory(local, [], true);
      const latestByPath = new Map(latest.map((e) => [e.path, e]));
      for (const e of writes) {
        const before = localByPath.get(e.path);
        const now = latestByPath.get(e.path);
        if (before?.directory !== now?.directory) throw new SyncConflict(e.path);
        if (before && !before.directory) {
          if ((await digestFile(this.root, e.path)).object !== before.object) throw new SyncConflict(e.path);
        }
        if (!before && now) throw new SyncConflict(e.path);
      }
      for (const e of deletes) {
        const now = latestByPath.get(e.path);
        if (now?.directory !== e.directory) throw new SyncConflict(e.path);
        if (now?.directory && latest.some((item) => item.path.startsWith(`${e.path}/`)))
          throw new SyncConflict(e.path);
        if (now && !now.directory && (await digestFile(this.root, e.path)).object !== e.object)
          throw new SyncConflict(e.path);
      }
      const actions: SyncAction[] = [];
      for (const e of [...writes, ...deletes]) {
        const existing = latestByPath.get(e.path);
        let backup: string | undefined;
        if (existing && !existing.directory) {
          backup = `backup-${randomUUID()}`;
          await digestFile(this.root, e.path, join(stage, backup));
        }
        actions.push({
          path: e.path,
          existed: Boolean(existing),
          directory: existing?.directory ?? e.directory,
          ...(backup && { backup, modifiedAt: existing?.modified_at_ms }),
        });
      }
      journalState = { ...state, transaction: { stage, actions } };
      await this.save(journalState);
      journalActive = true;
      for (const e of writes) {
        this.checkSession();
        if (e.directory) {
          await ensureDirs(this.root, e.path);
          continue;
        }
        await ensureDirs(this.root, e.path.split("/").slice(0, -1).join("/"));
        const target = join(this.root, e.path);
        const temp = join(dirname(target), `.${randomUUID()}.tmp`);
        try {
          await copyFile(join(stage, e.id), temp, constants.COPYFILE_EXCL);
          if (e.modified_at_ms !== undefined) await utimes(temp, new Date(), new Date(e.modified_at_ms));
          if (
            latestByPath.has(e.path) &&
            (await digestFile(this.root, e.path)).object !== localByPath.get(e.path)?.object
          )
            throw new SyncConflict(e.path);
          if (latestByPath.has(e.path)) await rename(temp, target);
          else await link(temp, target);
        } finally {
          await rm(temp, { force: true });
        }
      }
      for (const e of deletes.sort((a, b) => b.path.length - a.path.length)) {
        this.checkSession();
        const path = await checkedPath(this.root, e.path.split("/"), e.directory);
        if (e.directory) {
          try {
            await rmdir(path);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY") throw error;
          }
        } else {
          if ((await digestFile(this.root, e.path)).object !== e.object) throw new SyncConflict(e.path);
          await unlink(path);
        }
      }
      const index = await this.inventory(local, entries);
      await this.save({ base: commit, entries, index, canvasRevision: randomUUID() });
      journalActive = false;
      await onApplied?.();
      await rm(stage, { recursive: true, force: true });
      return [];
    } catch (error) {
      if (journalActive && journalState) {
        await this.rollbackSync(journalState);
        journalActive = false;
        if (error instanceof SyncConflict) return [error.path];
      }
      throw error;
    } finally {
      if (!journalActive) await rm(stage, { recursive: true, force: true });
    }
  }
}
