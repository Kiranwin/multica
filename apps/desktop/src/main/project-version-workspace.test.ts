// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emptyCanvasDocument, isCanvasFileCard, parseCanvasDocument, type CanvasCommand } from "../shared/project-canvas";
import { canvasDigest, CanvasUndoSession } from "./project-canvas-undo";
import { cleanupProjectHistoryPreviews, ProjectVersionWorkspace } from "./project-version-workspace";
import { ProjectVersionRemote } from "./project-version-remote";

let dir: string;
let root: string;
let storage: string;
let workspace: ProjectVersionWorkspace;
const canvas = () => join(root, "pairoar/canvas/main.json");
const fileCards = async () => {
  const result = await workspace.current();
  if (!result.ok) throw new Error(result.error);
  return result.view.cards.filter(isCanvasFileCard);
};
beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), "project-canvas-")));
  root = join(dir, "project");
  await mkdir(root);
  storage = join(dir, "state");
  workspace = new ProjectVersionWorkspace(root, storage);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

it("keeps file identity through app moves, external renames and replacement saves", async () => {
  const source = join(dir, "part.txt");
  await writeFile(source, "original");
  await workspace.importFiles([source], { x: 24, y: 90 });
  const [original] = await fileCards();
  await workspace.current({ type: "cards.color", ids: [original!.id], color: "purple" });
  await copyFile(source, join(root, "duplicate.txt"));
  await workspace.move("part.txt", "pieces/current.txt");
  await expect(workspace.move("pieces/current.txt", "duplicate.txt")).rejects.toThrow("exists");
  await rename(join(root, "pieces/current.txt"), join(root, "outside-rename.txt"));
  expect((await fileCards())[0]).toMatchObject({
    id: original!.id,
    fileId: original!.fileId,
    name: "outside-rename.txt",
    color: "purple",
  });
  await writeFile(join(root, "temporary"), "edited");
  await rename(join(root, "temporary"), join(root, "outside-rename.txt"));
  expect((await fileCards())[0]!.fileId).toBe(original!.fileId);
  await rm(join(root, "outside-rename.txt"));
  expect((await fileCards())[0]!.missing).toBe(true);
  await workspace.relink(original!.id, "duplicate.txt");
  expect((await fileCards())[0]).toMatchObject({
    name: "duplicate.txt",
    missing: false,
    fileId: original!.fileId,
    color: "purple",
  });
  const duplicate = await workspace.importFiles([join(root, "duplicate.txt")], { x: 999, y: 999 });
  expect(duplicate.cardIds).toEqual([original!.id]);
  expect(await fileCards()).toMatchObject([{ id: original!.id, position: { x: 24, y: 90 } }]);
});

it("backs up a V1 project document before starting an empty V2 canvas and preserves unknown versions", async () => {
  const raw = JSON.stringify({ version: 1, topics: [{ id: randomUUID() }], cards: [], refs: [], urls: [], lines: [] });
  await mkdir(join(root, "pairoar/canvas"), { recursive: true });
  await writeFile(canvas(), raw);
  await expect(workspace.current()).resolves.toMatchObject({ ok: true, view: { cards: [], lines: [] } });
  expect(JSON.parse(await readFile(canvas(), "utf8"))).toEqual(emptyCanvasDocument());
  const backups = (await readdir(storage)).filter((name) => name.startsWith("canvas-v1-"));
  expect(backups).toHaveLength(1);
  expect(await readFile(join(storage, backups[0]!), "utf8")).toBe(raw);

  const unknown = JSON.stringify({ version: 3, cards: [], lines: [] });
  await writeFile(canvas(), unknown);
  await expect(workspace.changes()).rejects.toThrow("Unsupported project canvas");
  expect(await readFile(canvas(), "utf8")).toBe(unknown);
});

it("persists positions, sizes, and labeled lines and preserves the rest of the board on an ID edit", async () => {
  const a = randomUUID();
  const b = randomUUID();
  const c = randomUUID();
  const line = randomUUID();
  const position = { x: 20, y: 40 };
  const size = { width: 240, height: 160 };
  for (const id of [a, b, c]) await workspace.current({ type: "note.add", id, position, text: id, color: null });
  await workspace.current({ type: "card.resize", id: a, size });
  await workspace.current({ type: "line.add", id: line, sourceId: a, targetId: b, label: "reference" });
  const restarted = new ProjectVersionWorkspace(root, storage);
  const saved = parseCanvasDocument(JSON.parse(await readFile(canvas(), "utf8")));
  expect(saved.cards[0]).toMatchObject({ id: a, position, size });
  expect(saved.lines).toEqual([{ id: line, sourceId: a, targetId: b, label: "reference" }]);
  const moved = { x: -160, y: 25 };
  await restarted.current({ type: "cards.move", moves: [{ id: b, position: moved }, { id: c, position: moved }] });
  const after = JSON.parse(await readFile(canvas(), "utf8"));
  expect(after.cards).toMatchObject([{ id: a, position, size }, { id: b, position: moved }, { id: c, position: moved }]);
  expect(after.lines).toEqual(saved.lines);
});

it("leaves existing files and canvas untouched when a multi-file drop fails", async () => {
  const a = join(dir, "incoming.txt");
  const b = join(dir, "existing.txt");
  const occupied = join(root, "existing.txt");
  await writeFile(a, "incoming");
  await writeFile(b, "other");
  await writeFile(occupied, "keep me");
  await expect(workspace.importFiles([a, b], { x: 10, y: 10 })).rejects.toThrow("Destination already exists");
  expect(await readdir(root)).toEqual(["existing.txt"]);
  expect(await readFile(occupied, "utf8")).toBe("keep me");
  expect(await fileCards()).toEqual([]);
});

it("collects deep files, empty folders and entries beyond the browser limit", async () => {
  const deep = Array.from({ length: 12 }, (_, i) => `level${i}`).join("/");
  await mkdir(join(root, deep), { recursive: true });
  for (let i = 0; i < 755; i++) await mkdir(join(root, `folder${i}`));
  await writeFile(join(root, deep, "deep.txt"), "saved");
  await mkdir(join(root, ".git"));
  await writeFile(join(root, "~$word.docx"), "lock");
  const changes = await workspace.changes();
  expect(changes).toContain(`+ ${deep}/deep.txt`);
  expect(changes).toContain("+ folder754");
  expect(changes.join("\n")).not.toMatch(/\.git|~\$/);
  await writeFile(join(root, "CON.txt"), "invalid");
  await expect(workspace.changes()).rejects.toThrow("CON.txt");
}, 30000);

it("rolls back an interrupted sync from its on-disk journal", async () => {
  await mkdir(join(root, "parts"), { recursive: true });
  await writeFile(join(root, "parts/shaft.txt"), "original bytes");
  await mkdir(storage, { recursive: true });
  const stage = await mkdtemp(join(storage, "sync-"));
  await writeFile(join(stage, "backup-shaft"), "original bytes");
  await writeFile(join(root, "parts/shaft.txt"), "partially applied version");
  await mkdir(join(root, "incoming"));
  await writeFile(join(root, "incoming/plate.txt"), "partial new file");
  await writeFile(
    join(storage, "state.json"),
    JSON.stringify({
      base: "",
      entries: [],
      index: [],
      transaction: {
        stage,
        actions: [
          { path: "incoming", existed: false, directory: true },
          { path: "incoming/plate.txt", existed: false, directory: false },
          { path: "parts/shaft.txt", existed: true, directory: false, backup: "backup-shaft" },
        ],
      },
    }),
  );
  const restarted = new ProjectVersionWorkspace(root, storage);
  await restarted.current();
  expect(await readFile(join(root, "parts/shaft.txt"), "utf8")).toBe("original bytes");
  await expect(readFile(join(root, "incoming/plate.txt"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(join(storage, "state.json"), "utf8")).resolves.not.toContain("transaction");
  await expect(readFile(join(stage, "backup-shaft"))).rejects.toMatchObject({ code: "ENOENT" });
});

it("removes expired historical preview directories and keeps recent ones", async () => {
  const previews = join(dir, "project-versions", "account", "grant");
  const expired = join(previews, "version-expired", "project");
  const recent = join(previews, "version-recent", "part.SLDPRT");
  await mkdir(expired, { recursive: true });
  await mkdir(join(previews, "version-recent"), { recursive: true });
  await writeFile(join(expired, "large-part.SLDPRT"), "expired");
  await writeFile(recent, "recent");
  const now = Date.now();
  const old = new Date(now - 31 * 24 * 60 * 60 * 1000);
  await utimes(join(previews, "version-expired"), old, old);

  await cleanupProjectHistoryPreviews(join(dir, "project-versions"), now);

  await expect(readFile(join(expired, "large-part.SLDPRT"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(recent, "utf8")).resolves.toBe("recent");
});

it("undoes one saved whiteboard change at a time and preserves redo across no-ops", async () => {
  const session = new CanvasUndoSession();
  const run = (command: CanvasCommand) => workspace.current(command, undefined, session);
  const position = { x: 20, y: 40 };
  const a = randomUUID();
  const b = randomUUID();
  const edge = randomUUID();
  await run({ type: "note.add", id: a, text: "a", color: null, position });
  await run({ type: "note.add", id: b, text: "b", color: null, position });
  await run({ type: "cards.move", moves: [{ id: a, position: { x: 400, y: 5 } }, { id: b, position: { x: 300, y: 7 } }] });
  const size = { width: 222, height: 155 };
  await run({ type: "card.resize", id: a, size });
  await run({ type: "note.edit", id: a, text: "revised", color: "blue" });
  await run({ type: "line.add", id: edge, sourceId: a, targetId: b, label: "initial" });
  await run({ type: "line.edit", id: edge, label: "updated" });
  await run({ type: "selection.remove", cardIds: [a, b], lineIds: [] });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ ok: true, view: {
    cards: [{ id: a, text: "revised", size }, { id: b }],
    lines: [{ id: edge, label: "updated" }], history: { canUndo: true, canRedo: true },
  } });
  await run({ type: "line.edit", id: edge, label: "updated" });
  await expect(run({ type: "history.redo" })).resolves.toMatchObject({ ok: true, view: { cards: [], lines: [], history: { canRedo: false } } });
  await run({ type: "history.undo" });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ view: { lines: [{ label: "initial" }] } });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ view: { lines: [] } });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ view: { cards: [{ text: "a", color: null }, { id: b }] } });
  await run({ type: "history.undo" });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ view: { cards: [{ position }, { position }] } });
  await run({ type: "note.edit", id: b, text: "different edit", color: null });
  await expect(run({ type: "history.redo" })).resolves.toMatchObject({ ok: false, error: "history_unavailable", view: { history: { canRedo: false } } });
});

async function fileWithConnection() {
  const path = "part.txt";
  const target = join(root, path);
  await writeFile(target, "original file bytes", { mode: 0o640 });
  const imported = await workspace.importFiles([target], { x: 24, y: 90 });
  const card = imported.view.cards.find(isCanvasFileCard)!;
  const noteId = randomUUID();
  const lineId = randomUUID();
  await workspace.current({ type: "note.add", id: noteId, text: "note", color: null, position: { x: 0, y: 0 } });
  await workspace.current({ type: "line.add", id: lineId, sourceId: card.id, targetId: noteId, label: "drawing" });
  return { card, lineId, target, path };
}

it("keeps the file for card-only removal and restores file bytes, identity, and links after disk deletion", async () => {
  const { card, lineId, target, path } = await fileWithConnection();
  const session = new CanvasUndoSession();
  const run = (command: CanvasCommand) => workspace.current(command, undefined, session);
  await run({ type: "selection.remove", cardIds: [card.id], lineIds: [] });
  expect(await readFile(target, "utf8")).toBe("original file bytes");
  await run({ type: "history.undo" });
  await expect(run({ type: "file.delete", cardId: card.id })).resolves.toMatchObject({
    ok: true, filesChanged: true, view: { cards: [{ kind: "note" }], lines: [], history: { canUndo: true } },
  });
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(target, "replacement file");
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ ok: false, error: "file_conflict", path, view: { history: { canUndo: true } } });
  expect(await readFile(target, "utf8")).toBe("replacement file");
  await rm(target);
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ ok: true, filesChanged: true,
    view: { cards: [card, { kind: "note" }], lines: [{ id: lineId }], history: { canRedo: true } },
  });
  expect(await readFile(target, "utf8")).toBe("original file bytes");
  expect((await stat(target)).mode & 0o777).toBe(0o640);
  expect(await workspace.currentPath(card.fileId)).toBe(target);
  await expect(run({ type: "history.redo" })).resolves.toMatchObject({ ok: true, view: { lines: [] } });
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  await run({ type: "history.undo" });
  expect(await readFile(target, "utf8")).toBe("original file bytes");
  await writeFile(target, "edited after undo");
  await expect(run({ type: "history.redo" })).resolves.toMatchObject({ ok: false, error: "file_conflict", path });
  expect(await readFile(target, "utf8")).toBe("edited after undo");
  await run({ type: "note.add", id: randomUUID(), text: "new edit", color: null, position: { x: 0, y: 0 } });
  expect((await readdir(storage)).filter((name) => name.startsWith("undo-"))).toEqual([]);
  await run({ type: "file.delete", cardId: card.id });
  expect((await readdir(storage)).filter((name) => name.startsWith("undo-"))).toHaveLength(1);
  await session.clear();
  expect((await readdir(storage)).filter((name) => name.startsWith("undo-"))).toEqual([]);
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
});

it("rolls back from the physical delete and restore when the canvas session changes before saving", async () => {
  const { card, lineId, target } = await fileWithConnection();
  const session = new CanvasUndoSession();
  let remaining: number | undefined = 1;
  const interrupted = new ProjectVersionWorkspace(root, storage, undefined, () => {
    if (remaining === 0) throw new Error("Session closed during file change");
    if (remaining !== undefined) remaining--;
  });
  await expect(interrupted.current({ type: "file.delete", cardId: card.id }, undefined, session))
    .rejects.toThrow("Session closed during file change");
  expect(await readFile(target, "utf8")).toBe("original file bytes");
  expect(await workspace.currentPath(card.fileId)).toBe(target);
  await expect(workspace.current(undefined, undefined, session)).resolves.toMatchObject({ view: {
    cards: [card, { kind: "note" }], lines: [{ id: lineId }], history: { canUndo: false, canRedo: false },
  } });
  expect((await readdir(storage)).filter((name) => name.startsWith("undo-"))).toEqual([]);

  await workspace.current({ type: "file.delete", cardId: card.id }, undefined, session);
  remaining = 2;
  await expect(interrupted.current({ type: "history.undo" }, undefined, session)).rejects.toThrow("Session closed during file change");
  await expect(readFile(target)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(workspace.current({ type: "history.undo" }, undefined, session)).resolves.toMatchObject({ ok: true });
  expect(await readFile(target, "utf8")).toBe("original file bytes");
});

it("clears stale undo before it can overwrite another canvas or a synchronized revision", async () => {
  const session = new CanvasUndoSession();
  const position = { x: 0, y: 0 };
  const id = randomUUID();
  await workspace.current({ type: "note.add", id, text: "first session", color: null, position }, undefined, session);
  const otherSession = new CanvasUndoSession();
  await expect(workspace.current({ type: "history.undo" }, undefined, otherSession)).resolves.toMatchObject({ ok: false, error: "history_unavailable" });
  await workspace.current({ type: "note.edit", id, text: "different session", color: null }, undefined, otherSession);
  await expect(workspace.current({ type: "history.undo" }, undefined, session)).resolves.toMatchObject({
    ok: false, error: "history_unavailable", view: { cards: [{ text: "different session" }] },
  });
  await workspace.current({ type: "note.edit", id, text: "another edit", color: null }, undefined, session);
  const stateFile = join(storage, "state.json");
  const state = JSON.parse(await readFile(stateFile, "utf8"));
  const readManifest = () => state.index.map(({ inode: _inode, changed: _changed, ...entry }: {
    inode: string; changed: string; path: string; id: string; directory: boolean; object: string; size: number;
  }) => entry);
  const revision = await readFile(canvas());
  const manifest = readManifest();
  const savedCanvas = manifest.find((entry: { path: string }) => entry.path === "pairoar/canvas/main.json");
  savedCanvas.object = createHash("sha1").update(`blob ${revision.length}\0`).update(revision).digest("hex");
  await writeFile(stateFile, JSON.stringify({ ...state, entries: manifest }));
  const remote = new ProjectVersionRemote("http://localhost", "project", "workspace", "test");
  vi.spyOn(remote, "latest").mockResolvedValue("a".repeat(40));
  vi.spyOn(remote, "manifest").mockResolvedValue({ entries: manifest });
  await expect(workspace.sync(remote)).resolves.toEqual([]);
  await expect(workspace.current({ type: "history.undo" }, undefined, session)).resolves.toMatchObject({
    ok: false, error: "history_unavailable", view: { cards: [{ text: "another edit" }] },
  });
});

it("recovers a delete after restart when the file was removed before the canvas write", async () => {
  const { card, lineId, target, path } = await fileWithConnection();
  const storageFile = join(storage, "state.json");
  const state = JSON.parse(await readFile(storageFile, "utf8"));
  const before = parseCanvasDocument(JSON.parse(await readFile(canvas(), "utf8")));
  const directory = await mkdtemp(join(storage, "undo-"));
  const copy = join(directory, "file");
  const info = await stat(target, { bigint: true });
  await copyFile(target, copy);
  const bytes = await readFile(copy);
  await writeFile(storageFile, JSON.stringify({ ...state, fileChange: {
    direction: "delete",
    after: canvasDigest({ ...before, cards: before.cards.filter(({ id }) => id !== card.id), lines: [] }),
    file: { directory, path, fileId: card.fileId, mode: 0o640, mtime: Number(info.mtimeNs) / 1_000_000,
      inode: `${info.dev}/${info.ino}/${info.birthtimeNs}`,
      object: createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex"),
    },
  } }));
  await rm(target);
  const restarted = new ProjectVersionWorkspace(root, storage);
  await expect(restarted.current()).resolves.toMatchObject({ view: { cards: [card, { kind: "note" }], lines: [{ id: lineId }] } });
  expect(await readFile(target)).toEqual(bytes);
  await expect(readFile(copy)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readFile(storageFile, "utf8")).resolves.not.toContain("fileChange");
});

it("undoes an attached note and its connection together and keeps text edit times through style changes", async () => {
  const session = new CanvasUndoSession();
  const run = (command: CanvasCommand) => workspace.current(command, undefined, session);
  const sourceId = randomUUID();
  const noteId = randomUUID();
  const lineId = randomUUID();
  const position = { x: 30, y: 20 };
  await run({ type: "project-title.add", id: sourceId, position });
  await expect(run({ type: "card.attach", sourceId, lineId, card: { type: "note.add", id: noteId, position, text: "Draft", color: null } })).resolves.toMatchObject({
    ok: true, view: { cards: [{ id: sourceId }, { id: noteId, modifiedAt: expect.any(Number) }], lines: [{ id: lineId }] },
  });
  await expect(run({ type: "history.undo" })).resolves.toMatchObject({ ok: true, view: { cards: [{ id: sourceId }], lines: [] } });
  await run({ type: "history.redo" });
  const before = parseCanvasDocument(JSON.parse(await readFile(canvas(), "utf8"))).cards[1]!;
  expect(before.kind).toBe("note");
  await run({ type: "note.edit", id: noteId, text: "Draft", color: "blue" });
  await run({ type: "cards.move", moves: [{ id: noteId, position: { x: 90, y: 20 } }] });
  if (before.kind !== "note") throw new Error("Expected a note");
  expect(parseCanvasDocument(JSON.parse(await readFile(canvas(), "utf8"))).cards[1]).toMatchObject({ modifiedAt: before.modifiedAt });
  const now = vi.spyOn(Date, "now").mockReturnValue(before.modifiedAt! + 60_000);
  try {
    await expect(run({ type: "note.edit", id: noteId, text: "Revised", color: "blue" })).resolves.toMatchObject({
      ok: true, view: { cards: [{ id: sourceId }, { id: noteId, modifiedAt: before.modifiedAt! + 60_000 }] },
    });
  } finally {
    now.mockRestore();
  }
});

it("uses the file's filesystem modification time even when imported into the project", async () => {
  const source = join(dir, "notes.txt");
  const modified = new Date("2026-01-02T03:04:05.000Z");
  await writeFile(source, "Contents");
  await utimes(source, modified, modified);
  await expect(workspace.importFiles([source], { x: 24, y: 90 })).resolves.toMatchObject({
    view: { cards: [{ kind: "file", modifiedAt: modified.getTime() }] },
  });
});
