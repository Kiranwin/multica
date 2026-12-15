import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CanvasDocument, CanvasHistoryState } from "../shared/project-canvas";

export type CanvasFileBackup = {
  directory: string;
  path: string;
  fileId: string;
  object: string;
  mode: number;
  mtime: number;
  // Set again after each successful restore. Redo must never delete a replacement.
  inode: string;
};

type Step = { before: CanvasDocument; after: CanvasDocument; file?: CanvasFileBackup };
const activeBackups = new Set<string>();

export function canvasDigest(document: CanvasDocument) {
  return createHash("sha256").update(JSON.stringify(document)).digest("hex");
}

export async function createCanvasBackup(storage: string) {
  await mkdir(storage, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(storage, "undo-"));
  activeBackups.add(directory);
  return directory;
}

export async function removeCanvasBackup(directory: string) {
  activeBackups.delete(directory);
  // Recovery owns the copy until the journal has been settled, even after the view closes.
  try {
    const raw = await readFile(join(dirname(directory), "state.json"), "utf8").catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return "{}";
    });
    if (JSON.parse(raw).fileChange?.file.directory !== directory) await rm(directory, { recursive: true, force: true });
  } catch {
    // Retry cleanup the next time this workspace is opened.
  }
}

export function isActiveCanvasBackup(directory: string) {
  return activeBackups.has(directory);
}

export class CanvasUndoSession {
  private undo: Step[] = [];
  private redo: Step[] = [];
  private current?: { document: CanvasDocument; digest: string; revision: string };

  get status(): CanvasHistoryState {
    return { canUndo: this.undo.length > 0, canRedo: this.redo.length > 0 };
  }

  async observe(document: CanvasDocument, revision: string) {
    const digest = canvasDigest(document);
    if (this.current?.digest === digest && this.current.revision === revision) return this.current.document;
    await this.clear();
    this.current = { document, digest, revision };
    return document;
  }

  async clear() {
    const obsolete = [...this.undo, ...this.redo];
    this.undo = [];
    this.redo = [];
    this.current = undefined;
    await this.discard(obsolete);
  }

  private async discard(steps: Step[]) {
    await Promise.all(steps.flatMap(({ file }) => file ? [removeCanvasBackup(file.directory)] : []));
  }

  accept(document: CanvasDocument) {
    if (this.current) this.current = { ...this.current, document, digest: canvasDigest(document) };
  }

  async record(before: CanvasDocument, after: CanvasDocument, file?: CanvasFileBackup) {
    if (before === after || canvasDigest(before) === canvasDigest(after)) return;
    const obsolete = this.redo;
    this.redo = [];
    this.undo.push({ before, after, file });
    this.accept(after);
    await this.discard(obsolete);
  }

  peek(direction: "undo" | "redo") {
    return this[direction].at(-1);
  }

  complete(direction: "undo" | "redo", document: CanvasDocument) {
    const step = this[direction].pop()!;
    this[direction === "undo" ? "redo" : "undo"].push(step);
    this.accept(document);
  }
}
