import { cp, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const projectDirectories = [
  "project-file-grants",
  "project-canvases",
  "project-canvas-references",
  "project-versions",
];

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

// Run under the application lock before any project store or daemon opens.
// Stage each copy beside its destination so a retry can skip completed imports.
export async function migrateLocalData(appData: string, userData: string, home: string) {
  const marker = join(userData, ".local-import-v1");
  if (await exists(marker)) return;
  await mkdir(userData, { recursive: true, mode: 0o700 });
  const config = join(home, ".multica");
  const imports = [
    ...projectDirectories.map((name) => [join(appData, "Multica", name), join(userData, name)]),
    [join(config, "desktop.json"), join(config, "desktop-local.json")],
    [join(config, "desktop_prefs.json"), join(config, "desktop-local_prefs.json")],
  ];
  for (const [source, destination] of imports) {
    if (await exists(destination) || !(await exists(source))) continue;
    const staging = `${destination}.local-import-tmp`;
    await rm(staging, { recursive: true, force: true });
    await cp(source, staging, {
      recursive: true,
      filter: async (path) => {
        const stat = await lstat(path);
        if (!stat.isFile() && !stat.isDirectory()) return false;
        // Recovery journals refer to absolute paths owned by the old client.
        if (basename(path) === "state.json" && JSON.parse(await readFile(path, "utf8")).transaction) {
          throw new Error("Finish project sync in Multica and close it before importing.");
        }
        return true;
      },
    });
    await rename(staging, destination);
  }
  await writeFile(marker, "1\n", { mode: 0o600 });
}
