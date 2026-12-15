// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateLocalData } from "./local-migration";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "multica-local-import-"));
  directories.push(root);
  const old = join(root, "Multica");
  const local = join(root, "Multica Local");
  const home = join(root, "home");
  await mkdir(join(old, "project-file-grants"), { recursive: true });
  await mkdir(join(home, ".multica"), { recursive: true });
  await writeFile(join(old, "project-file-grants", "grant.json"), '{"root":"/projects"}');
  await writeFile(join(home, ".multica", "desktop.json"), '{"apiUrl":"https://example.test"}');
  return { root, old, local, home };
}

describe("Multica Local data import", () => {
  it("copies project grants and config once and retains the original data", async () => {
    const { root, old, local, home } = await fixture();
    await migrateLocalData(root, local, home);
    expect(await readFile(join(local, "project-file-grants", "grant.json"), "utf8"))
      .toBe(await readFile(join(old, "project-file-grants", "grant.json"), "utf8"));
    expect(await readFile(join(home, ".multica", "desktop-local.json"), "utf8"))
      .toBe(await readFile(join(home, ".multica", "desktop.json"), "utf8"));
    await writeFile(join(local, "project-file-grants", "grant.json"), "local edits");
    await migrateLocalData(root, local, home);
    expect(await readFile(join(local, "project-file-grants", "grant.json"), "utf8")).toBe("local edits");
  });
  it("retries an interrupted import without overwriting local settings", async () => {
    const { root, old, local, home } = await fixture();
    const state = join(old, "project-versions", "key", "grant");
    await mkdir(state, { recursive: true });
    await writeFile(join(state, "state.json"), JSON.stringify({ transaction: { stage: "/old/sync-1" } }));
    await writeFile(join(home, ".multica", "desktop-local.json"), "local settings");
    await expect(migrateLocalData(root, local, home)).rejects.toThrow("Finish project sync");
    await writeFile(join(state, "state.json"), '{"base":"commit"}');
    await migrateLocalData(root, local, home);
    expect(await readFile(join(local, "project-versions", "key", "grant", "state.json"), "utf8"))
      .toBe('{"base":"commit"}');
    expect(await readFile(join(home, ".multica", "desktop-local.json"), "utf8")).toBe("local settings");
  });
});
