// @vitest-environment node
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, it, vi } from "vitest";
import { isCanvasFileCard } from "../shared/project-canvas";
import { ProjectVersionRemote } from "./project-version-remote";
import { ProjectVersionWorkspace } from "./project-version-workspace";

// Supply a newly created, empty project on a disposable local server.
const fixture = process.env.MULTICA_PROJECT_VERSION_FIXTURE;
it.skipIf(!fixture)(
  "submits, synchronizes and opens two generations across independent devices",
  async () => {
    const { host, project, workspace, token } = JSON.parse(await readFile(fixture!, "utf8"));
    const remote = new ProjectVersionRemote(host, project, workspace, token);
    const privateRoot = await realpath(await mkdtemp(join(tmpdir(), "project-versions-")));
    const a = join(privateRoot, "A"),
      b = join(privateRoot, "B");
    const previews = join(privateRoot, "previews");
    const previewAlias = join(privateRoot, "preview-alias");
    const device = (root: string) => new ProjectVersionWorkspace(
      root, `${root}-state`, undefined, undefined, process.platform === "win32" ? previews : previewAlias,
    );
    const note = randomUUID();
    const line = randomUUID();
    const position = { x: -50, y: 160 };
    const first = Buffer.alloc(16 << 20, 0xa5),
      second = Buffer.alloc(16 << 20, 0x5a);
    const bytes = async (path: string, expected: Buffer) =>
      expect((await readFile(path)).equals(expected)).toBe(true);
    try {
      await mkdir(join(a, "零件"), { recursive: true });
      await mkdir(join(a, "空目录"));
      await mkdir(join(a, "pairoar/canvas"), { recursive: true });
      await mkdir(b);
      await mkdir(previews);
      if (process.platform !== "win32") await symlink(previews, previewAlias, "dir");
      await writeFile(join(a, "说明.txt"), "说明");
      await writeFile(join(a, "零件/轴.SLDPRT"), first);
      const workspaceA = device(a);
      const addedCard = await workspaceA.importFiles([join(a, "零件/轴.SLDPRT")], position);
      const card = addedCard.cardIds[0]!;
      await workspaceA.current({ type: "note.add", id: note, position: { x: -200, y: 20 }, text: "说明", color: "blue" });
      await workspaceA.current({ type: "line.add", id: line, sourceId: note, targetId: card, label: "初审" });
      const upload = vi.spyOn(remote, "upload");
      upload.mockRejectedValueOnce(new Error("disconnected"));
      await expect(device(a).submit(remote, "周一送审")).rejects.toThrow("disconnected");
      expect(await remote.latest()).toBeUndefined();
      const send = remote.submit.bind(remote);
      const publish = vi.spyOn(remote, "submit");
      publish.mockImplementationOnce(async (...args) => {
        await send(...args);
        throw new Error("lost response");
      });
      await expect(device(a).submit(remote, "周一送审")).rejects.toThrow("lost response");
      const monday = await remote.latest();
      expect(await device(a).submit(remote, "周一送审")).toBe(monday);
      expect(await device(b).sync(remote)).toEqual([]);
      await bytes(join(b, "零件/轴.SLDPRT"), first);
      const snapshot = JSON.parse(await readFile(join(a, "pairoar/canvas/main.json"), "utf8"));
      const id = snapshot.cards[0].fileId;
      expect(JSON.parse(await readFile(join(b, "pairoar/canvas/main.json"), "utf8")).lines).toEqual(
        snapshot.lines,
      );
      await rename(join(a, "零件/轴.SLDPRT"), join(a, "零件/加长轴.SLDPRT"));
      await writeFile(join(a, "零件/加长轴.SLDPRT"), second);
      await workspaceA.current({ type: "line.edit", id: line, label: "二审" });
      expect(await device(b).sync(remote)).toEqual([]);
      await bytes(join(b, "零件/轴.SLDPRT"), first);
      await writeFile(join(a, "二审.txt"), "new");
      const tuesday = await device(a).submit(remote, "周二二审");
      expect(tuesday).not.toBe(monday);
      await writeFile(join(b, "本地.txt"), "draft");
      await device(b).current({ type: "line.edit", id: line, label: "本地连线" });
      expect(await device(b).sync(remote)).toContain("pairoar/canvas/main.json");
      const editedBoard = JSON.parse(await readFile(join(b, "pairoar/canvas/main.json"), "utf8"));
      expect(editedBoard.lines[0].label).toBe("本地连线");
      await device(b).current({ type: "line.edit", id: line, label: "初审" });
      await expect(device(b).submit(remote, "过期")).rejects.toThrow("409");
      await writeFile(join(b, "零件/轴.SLDPRT"), "local review");
      expect(await device(b).sync(remote)).toContain("零件/轴.SLDPRT");
      expect(await readFile(join(b, "零件/轴.SLDPRT"), "utf8")).toBe("local review");
      await writeFile(join(b, "零件/轴.SLDPRT"), first);
      const badDownload = vi.spyOn(remote, "download");
      badDownload.mockImplementationOnce(async (_commit, _entry, path) => {
        await writeFile(path, "partial");
      });
      await expect(device(b).sync(remote)).rejects.toThrow("Incomplete project file");
      await bytes(join(b, "零件/轴.SLDPRT"), first);
      badDownload.mockRestore();
      expect(await device(b).sync(remote)).toEqual([]);
      expect(await readFile(join(b, "本地.txt"), "utf8")).toBe("draft");
      const current = await device(b).currentPath(id);
      expect(basename(current)).toBe("加长轴.SLDPRT");
      await bytes(current, second);
      const downloads = vi.spyOn(remote, "download");
      const old = await device(b).history(remote, monday!, id);
      expect(downloads).toHaveBeenCalledTimes(1);
      expect(basename(old.path!)).toBe("轴.SLDPRT");
      await bytes(old.path!, first);
      await writeFile(old.path!, "edited historical copy");
      const history = await device(b).history(remote, monday!);
      expect(history.view?.lines).toEqual(snapshot.lines);
      const fromCanvas = await device(b).history(remote, monday!, history.view!.cards.find(isCanvasFileCard)!.entryId!);
      await bytes(fromCanvas.path!, first);
      await bytes(await device(b).currentPath(id), second);
      const whole = await device(b).history(remote, monday!, undefined, true);
      await bytes(join(whole.path!, "零件/轴.SLDPRT"), first);
      const added = (await remote.manifest(tuesday)).entries.find((e) => e.path === "二审.txt")!;
      const fileVersions = await fetch(`${host}/api/projects/${project}/versions?entry=${added.id}`, {
        headers: { Authorization: `Bearer ${token}`, "X-Workspace-Slug": workspace },
      });
      expect((await fileVersions.json()).versions.map((v: { commit: string }) => v.commit)).toEqual([
        tuesday,
      ]);
      const listed = await fetch(`${host}/api/projects/${project}/versions`, {
        headers: { Authorization: `Bearer ${token}`, "X-Workspace-Slug": workspace },
      });
      expect((await listed.json()).versions.map((v: { message: string }) => v.message)).toEqual([
        "周二二审",
        "周一送审",
      ]);
    } finally {
      await rm(privateRoot, { recursive: true, force: true });
    }
  },
  60000,
);
