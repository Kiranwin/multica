import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import type { CanvasView } from "../../../shared/project-canvas";
import type { ProjectFileTree } from "../../../shared/project-files";
import { ProjectFileCanvas } from "./project-file-canvas";
const tree: ProjectFileTree = { limited: false, entries: [
  { id: "plans", name: "Plans", kind: "folder", parentId: null },
  { id: "brief", name: "Project brief.md", kind: "text", parentId: "plans" },
  { id: "report", name: "Final report.pdf", kind: "document", parentId: null },
] };
const emptyCanvas: CanvasView = { cards: [], lines: [] };
const preview = vi.fn();
const mutate = vi.fn();

function mount(canvas: CanvasView = emptyCanvas, files = tree) {
  const get = vi.fn().mockResolvedValue(canvas);
  vi.stubGlobal("desktopAPI", { projectFiles: { preview }, projectCanvas: { get, close: vi.fn().mockResolvedValue(undefined), mutate } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>
    <I18nProvider locale="en" resources={RESOURCES}>
      <ProjectFileCanvas
        tree={files}
        projectId="11111111-1111-4111-8111-111111111111"
        rootName="Deliverables" projectName="Planning"
        revision={1}
        workspaceId="workspace"
        userId="user"
      />
    </I18nProvider>
  </QueryClientProvider>);
}

beforeEach(() => {
  preview.mockReset().mockResolvedValue({ kind: "text", text: "Review next Tuesday", truncated: false });
});
afterEach(() => vi.unstubAllGlobals());

describe("project file canvas", () => {
  it("keeps the canvas visible while browsing and collapses the sidebar", async () => {
    mount();
    const toggle = await screen.findByRole("button", { name: "Directory", expanded: false });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    const directory = within(await screen.findByRole("complementary"));
    expect(await screen.findByText("Nothing on the canvas yet")).toBeInTheDocument();
    fireEvent.click(directory.getByRole("button", { name: "Directory" }));
    expect(directory.getByRole("button", { name: "Directory" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Plans" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Final report.pdf" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    fireEvent.click(screen.getByRole("button", { name: "Thumbnails" }));
    expect(screen.getByRole("button", { name: "Thumbnails" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Project brief.md" })).toBeInTheDocument();
    expect(screen.getByText("Nothing on the canvas yet")).toBeInTheDocument();
    fireEvent.click(directory.getByRole("button", { name: "Close project sidebar" }));
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("complementary", { hidden: true })).toHaveAttribute("inert");
  });

  it("finds nested files by name, filters by type, and previews the selected file", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Directory", expanded: false }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search files" }), { target: { value: "brief !draft" } });
    const type = screen.getByRole("combobox", { name: "File type" });
    fireEvent.change(type, { target: { value: "document" } });
    expect(screen.getByText("No matching files.")).toBeInTheDocument();
    fireEvent.change(type, { target: { value: "text" } });
    fireEvent.click(screen.getByText("Project brief.md", { selector: "span" }));
    expect(await screen.findByText("Review next Tuesday")).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", "brief");
  });

  it("drills into a folder in the directory view", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Directory", expanded: false }));
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    expect(screen.getByRole("button", { name: "Project brief.md" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Final report.pdf" })).not.toBeInTheDocument();
  });
});
