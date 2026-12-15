import { createHash } from "node:crypto";
import { isAbsolute, join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeImage, type IpcMainInvokeEvent } from "electron";
import { PROJECT_FILES_IPC } from "../shared/project-files";
import { createProjectFilesStore } from "./project-files-store";

const PROJECT_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const ENTRY_ID = /^[\da-f]{64}$/;

type Scope = { userId: string; workspaceSlug: string };

export function setupProjectFiles(getScope: (window: BrowserWindow) => Scope | null) {
  const makeThumbnail = (image: Electron.NativeImage) => {
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    return (width > 320 || height > 200
      ? image.resize(width / height > 320 / 200 ? { width: 320 } : { height: 200 })
      : image).toDataURL();
  };
  const store = createProjectFilesStore(join(app.getPath("userData"), "project-file-grants"), (buffer) => makeThumbnail(nativeImage.createFromBuffer(buffer)), async (path) => {
    try {
      return makeThumbnail(await nativeImage.createThumbnailFromPath(path, { width: 320, height: 200 }));
    } catch {
      return null;
    }
  });
  const picking = new Set<BrowserWindow>();

  function request(event: IpcMainInvokeEvent, projectId: unknown) {
    if (typeof projectId !== "string" || !PROJECT_ID.test(projectId) ||
      !event.senderFrame || event.senderFrame !== event.sender.mainFrame) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    const scope = window && getScope(window);
    if (!window || !scope) return null;
    const key = createHash("sha256").update(JSON.stringify([scope.userId, scope.workspaceSlug, projectId.toLowerCase()])).digest("hex");
    return { key, window };
  }

  ipcMain.handle(PROJECT_FILES_IPC.get, (event, projectId: unknown) => {
    const target = request(event, projectId);
    return target ? store.get(target.key) : null;
  });
  ipcMain.handle(PROJECT_FILES_IPC.choose, async (event, projectId: unknown, suggestedPath: unknown) => {
    const target = request(event, projectId);
    if (!target || picking.has(target.window)) return null;
    picking.add(target.window);
    try {
      const defaultPath = typeof suggestedPath === "string" && suggestedPath.length <= 4096 &&
        !suggestedPath.includes("\0") && isAbsolute(suggestedPath) ? suggestedPath : undefined;
      // A project resource may suggest a location; only the native picker can authorize it.
      const result = await dialog.showOpenDialog(target.window, { properties: ["openDirectory"], defaultPath });
      if (result.canceled || !result.filePaths[0] || request(event, projectId)?.key !== target.key) return null;
      return await store.authorize(target.key, result.filePaths[0]);
    } catch {
      throw new Error("Could not link project folder");
    } finally {
      picking.delete(target.window);
    }
  });
  ipcMain.handle(PROJECT_FILES_IPC.scan, async (event, projectId: unknown) => {
    const target = request(event, projectId);
    if (!target) return null;
    const result = await store.scan(target.key);
    return request(event, projectId)?.key === target.key ? result : null;
  });
  ipcMain.handle(PROJECT_FILES_IPC.preview, async (event, projectId: unknown, entryId: unknown, thumbnail: unknown) => {
    const target = request(event, projectId);
    if (!target || typeof entryId !== "string" || !ENTRY_ID.test(entryId)) return { kind: "unavailable" };
    const result = await store.preview(target.key, entryId, thumbnail === true);
    return request(event, projectId)?.key === target.key ? result : { kind: "unavailable" };
  });
  ipcMain.handle(PROJECT_FILES_IPC.forget, async (event, projectId: unknown) => {
    const target = request(event, projectId);
    if (!target) return;
    try {
      await store.forget(target.key);
    } catch {
      throw new Error("Could not unlink project folder");
    }
  });

  return store;
}
