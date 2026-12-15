import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { toast } from "sonner";
import type { CanvasView } from "../../../shared/project-canvas";
import type { ProjectFileTree } from "../../../shared/project-files";
import { ProjectFileCanvas } from "./project-file-canvas";
import { projectFileDragType } from "./project-file-model";

const projectId = "11111111-1111-4111-8111-111111111111";
const tree: ProjectFileTree = { limited: false, entries: [
  { id: "plans", name: "Plans", kind: "folder", parentId: null },
  { id: "brief", name: "Project brief.md", kind: "text", parentId: "plans" },
  { id: "report", name: "Final report.pdf", kind: "document", parentId: null },
] };
const emptyCanvas: CanvasView = { cards: [], lines: [] };
const get = vi.fn();
const mutate = vi.fn();
const preview = vi.fn();
const openExternal = vi.fn();
const open = vi.fn();

function mountCanvas(view: CanvasView = emptyCanvas) {
  get.mockResolvedValue(view);
  vi.stubGlobal("desktopAPI", { openExternal, projectFiles: { preview }, projectCanvas: { get, close: vi.fn().mockResolvedValue(undefined), mutate, open } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <I18nProvider locale="en" resources={RESOURCES}>
      <ProjectFileCanvas tree={tree} revision={1} rootName="Deliverables" projectName="Planning" projectId={projectId} workspaceId="workspace" userId="user" />
    </I18nProvider>
  </QueryClientProvider>);
}

beforeEach(() => {
  get.mockReset();
  open.mockReset().mockResolvedValue(undefined);
  openExternal.mockReset().mockResolvedValue(undefined);
  preview.mockReset();
  mutate.mockReset().mockResolvedValue({ ok: true, view: emptyCanvas });
  vi.spyOn(toast, "error").mockImplementation(() => "toast-error");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("V2 project file workflow", () => {
  it("locates an existing formal card from the directory without writing to the canvas", async () => {
    const card = { kind: "file", fileKind: "document", id: "report-card", fileId: "stable-report", path: "Final report.pdf", name: "Final report.pdf", entryId: "report", missing: false, position: { x: 10, y: 20 } } as const;
    mountCanvas({ ...emptyCanvas, cards: [card] });
    fireEvent.click(await screen.findByRole("button", { name: "Directory", expanded: false }));
    fireEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: "Locate Final report.pdf on the canvas" }));
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: card.name })).toHaveAttribute("aria-pressed", "true");
    expect(mutate).not.toHaveBeenCalled();
  });

  it.each(["Directory", "Thumbnails"])("references a scanned folder from %s without entering it", async (mode) => {
    mountCanvas();
    fireEvent.click(await screen.findByRole("button", { name: "Directory", expanded: false }));
    fireEvent.click(within(await screen.findByRole("complementary")).getByRole("button", { name: mode }));
    fireEvent.click(screen.getByRole("button", { name: "Add Plans to canvas" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith(projectId, expect.any(String), expect.objectContaining({
      type: "file.add", entryId: "plans", position: { x: 32, y: 32 },
    })));
    fireEvent.click(screen.getByRole("button", { name: "Directory", expanded: false }));
    expect(screen.getByRole("navigation", { name: "Directory" })).not.toHaveTextContent("Plans");
    expect(preview).not.toHaveBeenCalled();
  });

  it("includes scanned folders in the general picker", async () => {
    mountCanvas();
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add files" }));
    const picker = within(await screen.findByRole("dialog"));
    fireEvent.click(picker.getByRole("checkbox", { name: "Plans" }));
    fireEvent.click(picker.getByRole("button", { name: "Add files" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith(projectId, expect.any(String), expect.objectContaining({ type: "file.add", entryId: "plans" })));
  });

  it("selects the existing card after a sidebar drop and opens the current scan entry on double-click and Space", async () => {
    const card = { kind: "file", fileKind: "document", id: "report-card", fileId: "stable-report", path: "Final report.pdf", name: "Final report.pdf", entryId: "report", missing: false, position: { x: 10, y: 20 } } as const;
    const view = { ...emptyCanvas, cards: [card] };
    mountCanvas(view);
    mutate.mockResolvedValue({ ok: true, view, cardId: card.id });
    fireEvent.click(await screen.findByRole("button", { name: "Directory", expanded: false }));
    const aside = await screen.findByRole("complementary");
    const entry = within(aside).getByRole("button", { name: card.name });
    await screen.findByText(card.name, { selector: "[data-canvas-filename]" });
    const board = screen.getByLabelText("Canvas", { selector: ".project-canvas-viewport" });
    const payload = new Map<string, string>();
    const dataTransfer = {
      types: [projectFileDragType], files: [], effectAllowed: "", dropEffect: "",
      setData: (format: string, value: string) => payload.set(format, value),
      getData: (format: string) => payload.get(format),
    };
    fireEvent.dragStart(entry, { dataTransfer });
    expect(dataTransfer.effectAllowed).toBe("link");
    expect(payload.get(projectFileDragType)).toBe(JSON.stringify([projectId, card.entryId]));
    fireEvent.dragOver(board, { dataTransfer });
    expect(dataTransfer.dropEffect).toBe("link");
    const dropped = new MouseEvent("drop", { bubbles: true, clientX: 123, clientY: 456 });
    Object.defineProperty(dropped, "dataTransfer", { value: dataTransfer });
    fireEvent(board, dropped);
    await waitFor(() => expect(mutate).toHaveBeenCalledExactlyOnceWith(projectId, expect.any(String), {
      type: "file.add", id: expect.any(String), entryId: "report", position: { x: 123, y: 456 },
    }));
    const file = await within(screen.getByLabelText("Canvas", { selector: ".project-canvas-viewport" })).findByRole("button", { name: card.name });
    await waitFor(() => expect(file).toHaveAttribute("aria-pressed", "true"));
    expect(file.closest("[data-canvas-card]")).toHaveStyle({ left: "10px", top: "20px" });
    fireEvent.doubleClick(file);
    fireEvent.keyDown(file, { key: " " });
    fireEvent.keyUp(file, { key: " " });
    expect(open.mock.calls).toEqual([[projectId, "report"], [projectId, "report"]]);
  });

  it("expands an existing folder on the canvas without writing temporary objects", async () => {
    mountCanvas({ ...emptyCanvas, cards: [{ id: "folder-card", fileId: "stable-folder", path: "Plans", position: { x: 0, y: 0 }, entryId: "plans", kind: "folder", name: "Plans", missing: false }] });
    await screen.findByText("Plans", { selector: "[data-canvas-filename]" });
    const board = within(screen.getByLabelText("Canvas", { selector: ".project-canvas-viewport" }));
    const folder = board.getByRole("button", { name: "Plans" });
    fireEvent.doubleClick(folder);
    const child = board.getByRole("button", { name: "Project brief.md" });
    expect(child.closest("[data-canvas-card]")?.querySelector("[data-canvas-handle]")).toBeNull();
    fireEvent.doubleClick(child);
    expect(open).toHaveBeenCalledWith(projectId, "brief");
    fireEvent.doubleClick(folder);
    expect(board.queryByRole("button", { name: "Project brief.md" })).not.toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("validates and saves a URL and opens it only on activation", async () => {
    mountCanvas();
    const card = { kind: "url", id: "website", position: { x: 32, y: 32 }, title: "Reference site", url: "https://example.org/" } as const;
    mutate.mockResolvedValue({ ok: true, view: { ...emptyCanvas, cards: [card] } });
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Add URL" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Add URL" }));
    fireEvent.change(dialog.getByRole("textbox", { name: "Title" }), { target: { value: " Reference site " } });
    const address = dialog.getByRole("textbox", { name: "URL" });
    fireEvent.change(address, { target: { value: "file:///notes" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("HTTP or HTTPS");
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.change(address, { target: { value: " HTTPS://example.org " } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledWith(projectId, expect.any(String), {
      type: "url.add", id: expect.any(String), position: card.position, title: card.title, url: card.url,
    }));
    expect(openExternal).not.toHaveBeenCalled();
    fireEvent.doubleClick(await screen.findByRole("button", { name: card.title }));
    expect(openExternal).toHaveBeenCalledWith(card.url);
  });
});
