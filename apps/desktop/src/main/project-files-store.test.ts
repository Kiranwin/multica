// @vitest-environment node
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProjectFilesStore } from "./project-files-store";

let fixture: string;
let root: string;
let store: ReturnType<typeof createProjectFilesStore>;

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), "project-files-"));
  root = join(fixture, "Project");
  await mkdir(join(root, "Plans"), { recursive: true });
  store = createProjectFilesStore(join(fixture, "grants"), vi.fn(() => "data:image/png;base64,AAAA"));
});

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true });
});

describe("project files grants", () => {
  it("uses the path thumbnail provider for large PNG files", async () => {
    const path = join(root, "large.png");
    await writeFile(path, Buffer.alloc(2 * 1024 * 1024 + 1));
    await store.authorize("large", root);
    const tree = await store.scan("large");
    const image = tree!.entries.find((entry) => entry.name === "large.png")!;
    const fromPath = vi.fn().mockResolvedValue("data:image/png;base64,thumbnail");
    const pathStore = createProjectFilesStore(join(fixture, "path-grants"), vi.fn(() => null), fromPath);
    await pathStore.authorize("large", root);
    const pathTree = await pathStore.scan("large");
    const pathImage = pathTree!.entries.find((entry) => entry.name === image.name)!;

    expect(await pathStore.preview("large", pathImage.id, true)).toEqual({ kind: "image", url: "data:image/png;base64,thumbnail" });
    expect(fromPath).toHaveBeenCalledWith(expect.stringMatching(/Project\/large\.png$/));
  });

  it("indexes only the chosen tree and does not reveal absolute paths", async () => {
    await writeFile(join(root, "Plans", "notes.md"), "Project notes");
    await writeFile(join(root, ".env"), "hidden");
    await writeFile(join(fixture, "outside.txt"), "out of scope");
    if (process.platform !== "win32") await symlink(join(fixture, "outside.txt"), join(root, "link.txt"));
    expect(await store.scan("account-project")).toBeNull();
    const grant = await store.authorize("account-project", root);
    expect(grant).toEqual({ id: expect.any(String), name: "Project" });
    const tree = await store.scan("account-project");
    expect(tree?.limited).toBe(false);
    expect(tree?.entries.map((entry) => entry.name)).toEqual(["Plans", "notes.md"]);
    const [folder, note] = tree!.entries;
    expect(note).toEqual({ id: expect.any(String), parentId: folder!.id, name: "notes.md", kind: "text", modifiedAt: expect.any(Number) });
    expect(await store.preview("account-project", note!.id, false)).toEqual({ kind: "text", text: "Project notes", truncated: false });
    expect(await store.preview("different-account-project", note!.id, false)).toEqual({ kind: "unavailable" });
    await store.forget("account-project");
    expect(await store.scan("account-project")).toBeNull();
    expect(await store.preview("account-project", note!.id, false)).toEqual({ kind: "unavailable" });
    expect(await store.get("account-project")).toBeNull();
  });

  it.skipIf(process.platform === "win32")("rechecks entries after scanning instead of following a replacement symlink", async () => {
    const path = join(root, "Plans", "draft.txt");
    const outside = join(fixture, "outside.txt");
    await writeFile(path, "draft");
    await writeFile(outside, "out of scope");
    await store.authorize("p", root);
    const tree = await store.scan("p");
    const id = tree!.entries.find((entry) => entry.name === "draft.txt")!.id;
    await rm(path);
    await symlink(outside, path);
    expect(await store.preview("p", id, false)).toEqual({ kind: "unavailable" });
  });

  it("invalidates the prior index when linking a replacement folder", async () => {
    await writeFile(join(root, "draft.txt"), "draft");
    await store.authorize("p", root);
    const tree = await store.scan("p");
    const id = tree!.entries.find((entry) => entry.name === "draft.txt")!.id;
    const replacement = join(fixture, "Replacement");
    await mkdir(replacement);
    await store.authorize("p", replacement);
    expect(await store.preview("p", id, false)).toEqual({ kind: "unavailable" });
    expect(await store.scan("p")).toEqual({ limited: false, entries: [] });
  });
});
