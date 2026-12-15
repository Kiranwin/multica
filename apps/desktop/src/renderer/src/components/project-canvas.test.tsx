import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { ProjectCanvasSurface } from "./project-canvas-surface";

it("adds a plain-text note with a color from the normal canvas toolbar", async () => {
  const command = vi.fn().mockResolvedValue({ ok: true, view: { cards: [], lines: [] } });
  render(<I18nProvider locale="en" resources={RESOURCES}>
    <ProjectCanvasSurface canvas={{ current: null }} projectId="project" projectName="Planning" allCards={[]} tree={{ entries: [], limited: false }} view={{ cards: [], lines: [] }} selected={null}
      busy={false} onSelect={vi.fn()} command={command} onBrowseFolder={vi.fn()} onOpenFile={vi.fn()} onDropFiles={vi.fn()} onToggleFolder={vi.fn()} expanded={new Set()} onEnterBranch={vi.fn()}
      onFileHistory={vi.fn()} onAddFile={vi.fn()} onCopyReference={vi.fn()} nextInsertionPosition={() => ({ x: 32, y: 32 })} toolbarStart={null} toolbarEnd={null} search={null} breadcrumb={null} moreFolders={[]} onExpandFolderMore={vi.fn()} locatedFiles={[]} onLocateFileCard={vi.fn()} />
  </I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Add" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "New card" }));
  const dialog = within(await screen.findByRole("dialog", { name: "New card" }));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: "**Review**" } });
  fireEvent.change(dialog.getByRole("combobox", { name: "Color" }), { target: { value: "blue" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(command).toHaveBeenCalledExactlyOnceWith({ type: "note.add", id: expect.any(String), position: { x: 32, y: 32 }, text: "**Review**", color: "blue" }, true);
});

it("opens the canvas settings panel from the toolbar", async () => {
  render(<I18nProvider locale="en" resources={RESOURCES}>
    <ProjectCanvasSurface canvas={{ current: null }} projectId="project" projectName="Planning" allCards={[]} tree={{ entries: [], limited: false }} view={{ cards: [], lines: [] }} selected={null}
      busy={false} onSelect={vi.fn()} command={vi.fn()} onBrowseFolder={vi.fn()} onOpenFile={vi.fn()} onDropFiles={vi.fn()} onToggleFolder={vi.fn()} expanded={new Set()} onEnterBranch={vi.fn()}
      onFileHistory={vi.fn()} onAddFile={vi.fn()} onCopyReference={vi.fn()} nextInsertionPosition={() => ({ x: 32, y: 32 })} toolbarStart={null} toolbarEnd={null} search={null} breadcrumb={null} moreFolders={[]} onExpandFolderMore={vi.fn()} locatedFiles={[]} onLocateFileCard={vi.fn()} />
  </I18nProvider>);

  fireEvent.click(screen.getByRole("button", { name: "Whiteboard settings" }));

  const dialog = await screen.findByRole("dialog", { name: "Whiteboard settings" });
  expect(within(dialog).getByText("File name display")).toBeInTheDocument();
  expect(within(dialog).getByRole("button", { name: "Copy into project" })).toBeInTheDocument();
});
