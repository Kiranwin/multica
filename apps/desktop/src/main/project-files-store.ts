import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, opendir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, extname, isAbsolute, join, resolve } from "node:path";
import type { ProjectFileEntry, ProjectFileGrant, ProjectFileKind, ProjectFilesAPI } from "../shared/project-files";

const MAX_ENTRIES = 750;
const MAX_VISITS = 3000;
const MAX_DEPTH = 9;
const SKIP = new Set(["node_modules", "__pycache__"]);
const TEXT = new Set("txt md markdown rst adoc csv tsv json jsonc yaml yml toml xml html css scss js jsx mjs cjs ts tsx py go rs java c h cpp hpp rb swift kt sh sql ini conf log".split(" "));
const IMAGES = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
  ["gif", "image/gif"], ["webp", "image/webp"], ["bmp", "image/bmp"], ["avif", "image/avif"],
]);
const DOCUMENTS = new Set("pdf doc docx xls xlsx ppt pptx rtf odt ods odp".split(" "));
const MAX_TEXT = 128 * 1024;
const MAX_MEDIA = 8 * 1024 * 1024;
const MAX_THUMBNAIL_SOURCE = 2 * 1024 * 1024;

interface Grant extends ProjectFileGrant { root: string }
interface IndexedEntry extends ProjectFileEntry { parts: string[] }
interface Snapshot { grantId: string; root: string; entries: Map<string, IndexedEntry> }

function extension(name: string) {
  return extname(name).slice(1).toLowerCase();
}

export function classify(name: string): Exclude<ProjectFileKind, "folder"> {
  const ext = extension(name);
  if (IMAGES.has(ext)) return "image";
  if (TEXT.has(ext) || /^(README|LICENSE|NOTICE|Makefile|Dockerfile)$/i.test(name)) return "text";
  return DOCUMENTS.has(ext) ? "document" : "other";
}

// Every component must still be a real descendant of the approved canonical root.
// Do not even traverse symlinks that point back inside it.
export async function checkedPath(root: string, parts: readonly string[], directory: boolean) {
  let path = root;
  if (await realpath(root) !== root || !(await lstat(root)).isDirectory()) throw new Error("Invalid root");
  for (let i = 0; i < parts.length; i++) {
    path = join(path, parts[i]!);
    const info = await lstat(path);
    if ((directory || i < parts.length - 1) ? !info.isDirectory() : !info.isFile()) {
      throw new Error("Invalid entry");
    }
  }
  if (await realpath(path) !== path) throw new Error("Invalid path");
  return path;
}

async function indexDirectory(root: string, grantId: string) {
  const entries = new Map<string, IndexedEntry>();
  const queue: { parts: string[]; parentId: string | null }[] = [{ parts: [], parentId: null }];
  let visits = 0;
  let limited = false;
  for (const { parts, parentId } of queue) {
    if (parts.length >= MAX_DEPTH) {
      limited = true;
      continue;
    }
    try {
      const path = await checkedPath(root, parts, true);
      const dir = await opendir(path);
      try {
        await checkedPath(root, parts, true);
      } catch (error) {
        await dir.close();
        throw error;
      }
      const children: IndexedEntry[] = [];
      for await (const child of dir) {
        if (++visits > MAX_VISITS || entries.size + children.length >= MAX_ENTRIES) {
          limited = true;
          break;
        }
        if (child.name.startsWith(".") || SKIP.has(child.name) || (!child.isDirectory() && !child.isFile())) continue;
        const childParts = [...parts, child.name];
        const id = createHash("sha256").update(grantId).update(JSON.stringify(childParts)).digest("hex");
        const info = child.isFile() ? await lstat(join(path, child.name)).catch(() => null) : null;
        if (child.isFile() && !info?.isFile()) continue;
        children.push({ id, parentId, name: child.name, kind: child.isDirectory() ? "folder" : classify(child.name), parts: childParts,
          ...(info && { modifiedAt: Math.trunc(info.mtimeMs) }),
        });
      }
      children.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, undefined, { numeric: true }));
      for (const entry of children) {
        entries.set(entry.id, entry);
        if (entry.kind === "folder") queue.push({ parts: entry.parts, parentId: entry.id });
      }
      if (visits >= MAX_VISITS || entries.size >= MAX_ENTRIES) {
        limited ||= queue.some((item) => item.parts.length > parts.length) || entries.size >= MAX_ENTRIES;
        break;
      }
    } catch {
      if (parts.length === 0) return null;
      limited = true;
    }
  }
  return { entries, limited };
}

export function createProjectFilesStore(
  storage: string,
  makeThumbnail: (buffer: Buffer) => string | null,
  makeThumbnailFromPath?: (path: string) => Promise<string | null>,
) {
  const snapshots = new Map<string, Snapshot>();
  const scans = new Map<string, Promise<Awaited<ReturnType<ProjectFilesAPI["scan"]>>>>();
  const revisions = new Map<string, number>();
  const writes = new Map<string, Promise<unknown>>();
  let activePreviews = 0;

  function mutate<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const action = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
    writes.set(key, action);
    const finish = () => { if (writes.get(key) === action) writes.delete(key); };
    void action.then(finish, finish);
    return action;
  }

  async function readGrant(key: string): Promise<Grant | null> {
    try {
      const value: unknown = JSON.parse(await readFile(join(storage, `${key}.json`), "utf8"));
      if (value && typeof value === "object" && "root" in value && "id" in value && "name" in value &&
        typeof value.root === "string" && isAbsolute(value.root) && resolve(value.root) === value.root &&
        typeof value.id === "string" && typeof value.name === "string") {
        return { root: value.root, id: value.id, name: value.name };
      }
    } catch {
      // No saved grant, or it can no longer be read.
    }
    return null;
  }

  function invalidate(key: string) {
    revisions.set(key, (revisions.get(key) ?? 0) + 1);
    snapshots.delete(key);
    scans.delete(key);
  }

  function scan(key: string): ReturnType<ProjectFilesAPI["scan"]> {
    const pending = scans.get(key);
    if (pending) return pending;
    const revision = revisions.get(key);
    const next = (async () => {
      const grant = await readGrant(key);
      const tree = grant && await indexDirectory(grant.root, grant.id);
      if (revisions.get(key) !== revision) return null;
      snapshots.delete(key);
      if (!tree || !grant) return null;
      snapshots.set(key, { grantId: grant.id, root: grant.root, entries: tree.entries });
      if (snapshots.size > 32) snapshots.delete(snapshots.keys().next().value!);
      return { limited: tree.limited, entries: Array.from(tree.entries.values(), ({ parts: _parts, ...entry }) => entry) };
    })();
    scans.set(key, next);
    const finish = () => { if (scans.get(key) === next) scans.delete(key); };
    void next.then(finish, finish);
    return next;
  }

  return {
    withGrant<T>(key: string, fn: (grant: Grant) => Promise<T>) {
      return mutate(key, async () => {
        const grant = await readGrant(key);
        if (!grant) throw new Error("Project folder is not linked");
        await checkedPath(grant.root, [], true);
        return fn(grant);
      });
    },
    async ensureScan(key: string) {
      if (!snapshots.has(key)) await scan(key);
    },
    async get(key: string): Promise<ProjectFileGrant | null> {
      const grant = await readGrant(key);
      return grant ? { id: grant.id, name: grant.name } : null;
    },
    async authorize(key: string, pickedByDialog: string): Promise<ProjectFileGrant> {
      const root = await realpath(pickedByDialog);
      await checkedPath(root, [], true);
      const id = randomUUID();
      const name = basename(root) || root;
      return mutate(key, async () => {
        await mkdir(storage, { recursive: true, mode: 0o700 });
        const scratch = join(storage, `${id}.tmp`);
        try {
          await writeFile(scratch, JSON.stringify({ id, name, root }), { flag: "wx", mode: 0o600 });
          await rename(scratch, join(storage, `${key}.json`));
        } finally {
          await rm(scratch, { force: true });
        }
        invalidate(key);
        return { id, name };
      });
    },
    async forget(key: string) {
      await mutate(key, async () => {
        await rm(join(storage, `${key}.json`), { force: true });
        invalidate(key);
      });
    },
    /**
     * Absolute paths for scanned entry IDs, resolved into project-relative paths
     * by the version workspace. Paths stay in the main process; the renderer only ever holds
     * the entry ids.
     */
    entries(key: string, ids: readonly string[]) {
      const snapshot = snapshots.get(key);
      const found = new Map<string, { path: string; name: string; kind: ProjectFileKind }>();
      if (!snapshot) return found;
      for (const id of ids) {
        const entry = snapshot.entries.get(id);
        if (entry) found.set(id, { path: join(snapshot.root, ...entry.parts), name: entry.name, kind: entry.kind });
      }
      return found;
    },
    /**
     * Lowercased absolute path to the current scan's entry id, so a stored
     * reference can be resolved (or reported missing) after a rescan.
     */
    entryIdsByPath(key: string) {
      const snapshot = snapshots.get(key);
      const found = new Map<string, string>();
      if (!snapshot) return found;
      for (const entry of snapshot.entries.values()) {
        found.set(join(snapshot.root, ...entry.parts).toLowerCase(), entry.id);
      }
      return found;
    },
    scan,
    async preview(key: string, id: string, thumbnail: boolean): ReturnType<ProjectFilesAPI["preview"]> {
      const snapshot = snapshots.get(key);
      const entry = snapshot?.entries.get(id);
      if (!entry || activePreviews >= 8) return { kind: "unavailable" };
      const ext = extension(entry.name);
      const mime = IMAGES.get(ext);
      const pdf = ext === "pdf";
      const text = entry.kind === "text";
      if (thumbnail ? !mime : !mime && !pdf && !text) return { kind: "unsupported" };
      activePreviews++;
      try {
        const grant = await readGrant(key);
        if (!grant || snapshot?.grantId !== grant.id) return { kind: "unavailable" };
        const path = await checkedPath(grant.root, entry.parts, false);
        const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
        try {
          const info = await file.stat();
          const current = await lstat(await checkedPath(grant.root, entry.parts, false));
          if (!info.isFile() || current.dev !== info.dev || current.ino !== info.ino) return { kind: "unavailable" };
          if (thumbnail && makeThumbnailFromPath) {
            const url = await makeThumbnailFromPath(path);
            if (url) return { kind: "image", url };
          }
          const limit = text ? MAX_TEXT : thumbnail ? MAX_THUMBNAIL_SOURCE : MAX_MEDIA;
          if (!text && info.size > limit) return { kind: "too_large" };
          const buffer = Buffer.alloc(Math.min(info.size, limit));
          const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
          if (snapshots.get(key)?.grantId !== grant.id) return { kind: "unavailable" };
          const content = buffer.subarray(0, bytesRead);
          if (mime) {
            const url = thumbnail ? makeThumbnail(content) : `data:${mime};base64,${content.toString("base64")}`;
            return url ? { kind: "image", url } : { kind: "unsupported" };
          }
          if (pdf && content.subarray(0, 5).toString() === "%PDF-") return { kind: "pdf", bytes: Uint8Array.from(content) };
          if (text && !content.includes(0)) return { kind: "text", text: content.toString("utf8"), truncated: info.size > limit };
          return { kind: "unsupported" };
        } finally {
          await file.close();
        }
      } catch {
        return { kind: "unavailable" };
      } finally {
        activePreviews--;
      }
    },
  };
}
