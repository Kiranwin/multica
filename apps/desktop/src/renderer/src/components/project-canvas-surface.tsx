import { useState, type DragEvent, type ReactNode, type RefObject } from "react";
import { toast } from "sonner";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { ContextMenuSeparator, ContextMenuShortcut, ContextMenuItem, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@multica/ui/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { CornerDownRight, Download, ExternalLink, FileSearch, FolderOpen, GitBranch, History, Link2, ListTree, LocateFixed, Minimize2, Pencil, Pin, SquarePen, Trash2, Ellipsis, FileText, Folder, Globe, Hash, Palette, Plus, Settings2 } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { CANVAS_COLORS, CANVAS_LIMITS, layoutParent, isCanvasFileCard, type CanvasAddCommand, type CanvasCardView, type CanvasColor, type CanvasCommand, type CanvasCommandResult, type CanvasHistoryState, type Point } from "../../../shared/project-canvas";
import type { ProjectFileTree } from "../../../shared/project-files";
import { CanvasFilePicker, CanvasNoteDialog, CanvasRemoveFileDialog, CanvasStickyNoteDialog, CanvasUrlDialog } from "./project-canvas-dialogs";
import { selectionIds } from "./project-canvas-interaction";
import { projectFileDragType } from "./project-file-model";
import { canvasPosition, type CanvasViewport, type CanvasEdge } from "./project-canvas-gesture";
import { canvasColorValue, cardDefaultSize, cardRect } from "./project-canvas-model";
import type { HistoryFile } from "./project-canvas-versions";
import { ProjectCanvas, type CanvasDisplayCard, type CanvasDisplayLine, type CanvasSelection, type ProjectCanvasHandle } from "./project-canvas";
import type { FolderLocatedAction, FolderMoreAction } from "./project-canvas-projection";
import { useProjectCanvasSettingsStore } from "../stores/project-canvas-settings-store";

type Attachment = { sourceId: string; edge: CanvasEdge };
type Editor = { kind: "note" | "sticky-note" | "url"; id?: string; position?: Point; attachment?: Attachment; open: boolean };
type Picker = { filter: "all" | "folder" | "file"; excludeId?: string; attachment?: Attachment; open: boolean };

export function ProjectCanvasSurface({
  canvas, projectId, projectName, tree, view, allCards, busy, selected, onSelect, command, onBrowseFolder, onOpenFile, onDropFiles,
  initialViewport, onViewportChange, onCollapseAll, onToggleFolder, expanded, moreFolders, onExpandFolderMore, locatedFiles, onLocateFileCard, onEnterBranch, onFileHistory, onAddFile, onCopyReference, nextInsertionPosition, toolbarStart, toolbarEnd, breadcrumb, search, history, onReferenceChanged,
}: {
  canvas: RefObject<ProjectCanvasHandle | null>;
  projectId: string;
  projectName: string;
  allCards: readonly CanvasCardView[];
  tree: ProjectFileTree;
  view: { cards: readonly CanvasDisplayCard[]; lines: readonly CanvasDisplayLine[] };
  busy: boolean;
  selected: CanvasSelection | null;
  onSelect: (selection: CanvasSelection | null) => void;
  command: (command: CanvasCommand, focusAdded?: boolean) => Promise<CanvasCommandResult | null>;
  onBrowseFolder: (id: string) => void;
  onToggleFolder: (id: string) => void;
  expanded: ReadonlySet<string>;
  initialViewport?: CanvasViewport;
  onViewportChange?: (viewport: CanvasViewport) => void;
  onCollapseAll?: () => void;
  moreFolders: readonly FolderMoreAction[];
  onExpandFolderMore: (id: string) => void;
  locatedFiles: readonly FolderLocatedAction[];
  onLocateFileCard: (id: string) => void;
  onEnterBranch: (id: string) => void;
  onFileHistory: (file: HistoryFile) => void;
  onAddFile: (id: string, position: Point) => void;
  onCopyReference: (cardId: string) => void;
  nextInsertionPosition: () => Point;
  toolbarStart: ReactNode;
  toolbarEnd: ReactNode;
  breadcrumb: ReactNode;
  search: ReactNode;
  history?: CanvasHistoryState;
  onOpenFile: (card: Extract<CanvasDisplayCard, { kind: "file" }>) => void;
  onDropFiles: (files: File[], position: Point, behavior?: "reference" | "copy") => void;
  onReferenceChanged?: () => void;
}) {
  const { t } = useT("projects");
  const autoAvoidCollisions = useProjectCanvasSettingsStore((state) => state.autoAvoidCollisions);
  const externalDropBehavior = useProjectCanvasSettingsStore((state) => state.externalDropBehavior);
  const filenameDisplay = useProjectCanvasSettingsStore((state) => state.filenameDisplay);
  const followAttachedNotes = useProjectCanvasSettingsStore((state) => state.followAttachedNotes);
  const setAutoAvoidCollisions = useProjectCanvasSettingsStore((state) => state.setAutoAvoidCollisions);
  const setExternalDropBehavior = useProjectCanvasSettingsStore((state) => state.setExternalDropBehavior);
  const setFilenameDisplay = useProjectCanvasSettingsStore((state) => state.setFilenameDisplay);
  const setFollowAttachedNotes = useProjectCanvasSettingsStore((state) => state.setFollowAttachedNotes);
  const [dialog, setDialog] = useState<Editor>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [picker, setPicker] = useState<Picker>();
  const [removeFile, setRemoveFile] = useState<{
    card: Extract<CanvasDisplayCard, { kind: "file" }>;
    open: boolean;
  }>();
  const [customColorIds, setCustomColorIds] = useState<readonly string[]>();
  const [customColor, setCustomColor] = useState("#3b82f6");
  const selectedCard = selected?.kind === "card" ? view.cards.find((card) => card.id === selected.id) : undefined;
  const { cardIds, lineIds } = selectionIds(selected);
  const removableCards = cardIds.filter((id) => view.cards.some((card) => card.id === id && !card.temporary));
  const removableLines = lineIds.filter((id) => view.lines.some((line) => line.id === id && !line.temporary));
  const editing = dialog?.id ? view.cards.find((card) => card.id === dialog.id) : undefined;
  const closeDialog = () => setDialog((current) => current && { ...current, open: false });
  const closePicker = () => setPicker((current) => current && { ...current, open: false });
  const colorLabel = t(($) => $.file_canvas.canvas_view.color);
  const colorOptions = [null, ...CANVAS_COLORS].map((color) => ({
    color, value: color ?? "default",
    label: color ? t(($) => $.file_canvas.canvas_view.colors[color]) : t(($) => $.file_canvas.canvas_view.default_color),
  }));
  const activeColor = view.cards.find(({ id }) => id === removableCards[0])?.color ?? "default";
  const sameColor = removableCards.every((id) => (view.cards.find((card) => card.id === id)?.color ?? "default") === activeColor);

  function setColor(ids: readonly string[], color: CanvasColor | null) {
    if (!busy) void command({ type: "cards.color", ids, color });
  }

  function closeRemoval() {
    setRemoveFile((current) => current && { ...current, open: false });
  }

  function removeSelection(ids: readonly string[], lines: readonly string[]) {
    if (busy) return;
    const card = ids.length === 1 && !lines.length ? view.cards.find(({ id }) => id === ids[0]) : undefined;
    if (card?.kind === "file" && !card.temporary) {
      setRemoveFile({ card, open: true });
      return;
    }
    void command({ type: "selection.remove", cardIds: ids, lineIds: lines });
    onSelect(null);
  }

  function addCard(next: CanvasAddCommand, attachment: Attachment | undefined, focusAdded?: boolean) {
    return command(attachment ? {
      type: "card.attach", sourceId: attachment.sourceId, lineId: crypto.randomUUID(), card: next,
    } : next, focusAdded);
  }

  function attachmentPosition(attachment: Attachment, kind: CanvasCardView["kind"], image = false, occupied = allCards) {
    return canvas.current?.adjacentPosition(attachment.sourceId, attachment.edge, cardDefaultSize(kind, image), occupied);
  }

  async function pickFiles(entryIds: string[], attachment?: Attachment) {
    const position = nextInsertionPosition();
    let occupied = allCards;
    for (const entryId of entryIds) {
      const entry = tree.entries.find((entry) => entry.id === entryId);
      if (!entry) continue;
      const id = crypto.randomUUID();
      const placed = attachment ? attachmentPosition(attachment, entry.kind === "folder" ? "folder" : "file", entry.kind === "image", occupied) : { ...position };
      if (!placed) return;
      const result = await addCard({ type: "file.add", id, entryId, position: placed }, attachment, !attachment);
      if (!result?.ok) continue;
      occupied = result.view.cards;
      if (result.cardId === id) position.y = Math.min(position.y + 200, CANVAS_LIMITS.coordinate);
    }
  }
  function attachmentItems(card: CanvasDisplayCard, edge: CanvasEdge, connect: () => void, context: boolean) {
    const attachment = { sourceId: card.id, edge };
    const excludeId = isCanvasFileCard(card) ? card.entryId ?? undefined : undefined;
    const actions = [
      { Icon: Hash, label: t(($) => $.file_canvas.canvas_view.new_card), run: () => setDialog({ kind: "note", attachment, open: true }) },
      { Icon: SquarePen, label: t(($) => $.file_canvas.canvas_view.new_sticky_note), run: () => setDialog({ kind: "sticky-note", attachment, open: true }) },
      { Icon: FileText, label: t(($) => $.file_canvas.canvas_view.reference_file), run: () => setPicker({ filter: "file", excludeId, attachment, open: true }) },
      { Icon: Folder, label: t(($) => $.file_canvas.canvas_view.reference_folder), run: () => setPicker({ filter: "folder", excludeId, attachment, open: true }) },
      { Icon: Globe, label: t(($) => $.file_canvas.canvas_view.add_url), run: () => setDialog({ kind: "url", attachment, open: true }) },
      { Icon: Link2, label: t(($) => $.file_canvas.canvas_view.connect_card), run: connect },
    ];
    const Item = context ? ContextMenuItem : DropdownMenuItem;
    return actions.map(({ Icon, label, run }) => <Item key={label} disabled={busy} onClick={run}><Icon aria-hidden="true" />{label}</Item>);
  }

  function pinCard(card: CanvasDisplayCard, position: Point, keepLink: boolean) {
    if (busy || !card.temporary || !isCanvasFileCard(card) || !card.entryId) return;
    const add = { type: "file.add" as const, id: crypto.randomUUID(), position, entryId: card.entryId };
    if (!keepLink) return void command(add);
    const parent = view.cards.find((item) => item.id === card.directoryParentId);
    if (parent?.kind !== "folder" || !parent.entryId) return;
    void command({ type: "file.pin-linked", card: add, lineId: crypto.randomUUID(), parent: parent.temporary
      ? { type: "file.add", entryId: parent.entryId, id: crypto.randomUUID(), position: parent.position }
      : parent.id });
  }

  function activate(card: CanvasDisplayCard) {
    if (card.kind === "note") setDialog({ kind: "note", id: card.id, open: true });
    else if (card.kind === "sticky-note") setDialog({ kind: "sticky-note", id: card.id, open: true });
    else if (card.kind === "external-file" || card.kind === "external-folder") {
      void window.desktopAPI.projectCanvas.openReference(projectId, card.referenceId).catch(() => toast.error(t(($) => $.file_canvas.canvas_view.missing_file)));
    }
    else if (card.kind === "url") void window.desktopAPI.openExternal(card.url);
    else if (card.kind === "folder") {
      if (!card.entryId) return;
      onToggleFolder(card.id);
    } else if (card.kind === "file") onOpenFile(card);
  }

  function dropEntry(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(projectFileDragType) || (event.target as Element).closest("[data-canvas-controls]")) return;
    event.preventDefault();
    let source: unknown;
    try {
      source = JSON.parse(event.dataTransfer.getData(projectFileDragType));
    } catch {
      return;
    }
    if (!Array.isArray(source) || source[0] !== projectId || typeof source[1] !== "string") return;
    const position = canvas.current?.clientToWorld({ x: event.clientX, y: event.clientY });
    if (position) onAddFile(source[1], canvasPosition(position));
  }

  return (
    <>
      <div className="relative flex min-h-0 flex-1 flex-col" onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(projectFileDragType) || (event.target as Element).closest("[data-canvas-controls]")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "link";
      }} onDrop={dropEntry}>
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 max-w-full flex-col items-start gap-2">
            <div className="pointer-events-auto flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border bg-card p-1 shadow-surface" data-canvas-controls="">
              {toolbarStart && <>{toolbarStart}<span aria-hidden="true" className="mx-1 h-4 border-l" /></>}
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger disabled={busy} render={<Button type="button" variant="ghost" size="sm" />}>
                  <Plus aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.add)}
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onClick={() => setPicker({ filter: "all", open: true })}>{t(($) => $.file_canvas.canvas_view.add_files)}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog({ kind: "note", open: true })}>{t(($) => $.file_canvas.canvas_view.new_card)}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog({ kind: "sticky-note", open: true })}>{t(($) => $.file_canvas.canvas_view.new_sticky_note)}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setDialog({ kind: "url", open: true })}>{t(($) => $.file_canvas.canvas_view.add_url)}</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void command({ type: "project-title.add", id: crypto.randomUUID(), position: nextInsertionPosition() }, true)}>
                    {t(($) => $.file_canvas.canvas_view.project_title)}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {search}
            </div>
            {breadcrumb && <div className="pointer-events-auto max-w-full" data-canvas-controls="">{breadcrumb}</div>}
          </div>
          <div className="pointer-events-auto ml-auto flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border bg-card p-1 shadow-surface" data-canvas-controls="">
            {toolbarEnd}
            <Button type="button" variant="ghost" size="icon-sm" disabled={busy} onClick={() => setSettingsOpen(true)}
                aria-label={t(($) => $.file_canvas.canvas_view.settings)} title={t(($) => $.file_canvas.canvas_view.settings)}>
              <Settings2 aria-hidden="true" />
            </Button>
            <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
              <DialogContent aria-describedby={undefined} className="w-full max-w-sm">
                <DialogHeader><DialogTitle className="text-body">{t(($) => $.file_canvas.canvas_view.settings)}</DialogTitle></DialogHeader>
                <div className="grid gap-5">
                  <fieldset className="grid gap-2">
                    <legend className="text-label font-medium">{t(($) => $.file_canvas.canvas_view.filename_display)}</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {(["compact", "full"] as const).map((value) => <button key={value} type="button" aria-pressed={filenameDisplay === value}
                        className={`rounded-md border px-3 py-2 text-label transition-colors ${filenameDisplay === value ? "border-brand bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                        onClick={() => setFilenameDisplay(value)}>{t(($) => $.file_canvas.canvas_view.filename_modes[value])}</button>)}
                    </div>
                  </fieldset>
                  <div className="grid gap-3">
                    <label className="flex cursor-pointer items-center gap-3 text-label">
                      <Checkbox checked={autoAvoidCollisions} onCheckedChange={(checked) => setAutoAvoidCollisions(checked === true)} />
                      {t(($) => $.file_canvas.canvas_view.avoid_collisions)}
                    </label>
                    <label className="flex cursor-pointer items-center gap-3 text-label">
                      <Checkbox checked={followAttachedNotes} onCheckedChange={(checked) => setFollowAttachedNotes(checked === true)} />
                      {t(($) => $.file_canvas.canvas_view.follow_attached_notes)}
                    </label>
                  </div>
                  <fieldset className="grid gap-2">
                    <legend className="text-label font-medium">{t(($) => $.file_canvas.canvas_view.external_drop_behavior)}</legend>
                    <div className="grid gap-2">
                      {(["reference", "copy", "ask"] as const).map((value) => <button key={value} type="button" aria-pressed={externalDropBehavior === value}
                        className={`rounded-md border px-3 py-2 text-left text-label transition-colors ${externalDropBehavior === value ? "border-brand bg-accent text-foreground" : "text-muted-foreground hover:text-foreground"}`}
                        onClick={() => setExternalDropBehavior(value)}>{t(($) => $.file_canvas.canvas_view.external_drop_options[value])}</button>)}
                    </div>
                  </fieldset>
                </div>
              </DialogContent>
            </Dialog>
            {removableCards.length > 0 && <DropdownMenu modal={false}>
              <DropdownMenuTrigger disabled={busy} render={<Button type="button" variant="ghost" size="icon-sm" />}
                aria-label={colorLabel} title={colorLabel}>
                <Palette aria-hidden="true" style={sameColor && activeColor !== "default" ? { color: canvasColorValue(activeColor) } : undefined} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuRadioGroup value={sameColor ? activeColor : ""} aria-label={colorLabel} className="grid grid-cols-5 gap-1">
                  {colorOptions.map(({ color, value, label }) => (
                    <DropdownMenuRadioItem key={value} value={value} aria-label={label} title={label}
                      className="size-8 justify-center p-0 [&>svg]:hidden" onClick={() => setColor(removableCards, color)}>
                      <CanvasColorSwatch color={color} selected={sameColor && activeColor === value} />
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuItem className="mt-1 border-t pt-2" onClick={() => setColor(removableCards, null)}>{t(($) => $.file_canvas.canvas_view.default_color)}</DropdownMenuItem>
                <DropdownMenuItem onClick={() => { setCustomColorIds(removableCards); setCustomColor("#3b82f6"); }}>
                  {t(($) => $.file_canvas.canvas_view.custom_color)}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
            {(removableCards.length > 0 || removableLines.length > 0) && <DropdownMenu modal={false}>
              <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" />}
                aria-label={t(($) => $.file_canvas.canvas_view.selection_actions)} title={t(($) => $.file_canvas.canvas_view.selection_actions)}>
                <Ellipsis aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {selectedCard && !selectedCard.temporary && <>
                  {(selectedCard.kind === "note" || selectedCard.kind === "sticky-note" || selectedCard.kind === "url") && <DropdownMenuItem disabled={busy} onClick={() => setDialog({ kind: selectedCard.kind, id: selectedCard.id, open: true })}>
                    {t(($) => $.file_canvas.canvas_view.edit_card)}
                  </DropdownMenuItem>}
                  <DropdownMenuItem onClick={() => onEnterBranch(selectedCard.id)}>{t(($) => $.file_canvas.canvas_view.show_branch)}</DropdownMenuItem>
                </>}
                <DropdownMenuItem disabled={busy} onClick={() => removeSelection(removableCards, removableLines)}>{t(($) => $.file_canvas.canvas_view.remove_from_canvas)}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
          {busy && <span role="status" className="sr-only">{t(($) => $.file_canvas.canvas_view.saving)}</span>}
        </div>
        <ProjectCanvas ref={canvas} projectId={projectId} projectName={projectName} cards={view.cards} lines={view.lines} selected={selected} onSelect={onSelect}
          initialViewport={initialViewport} onViewportChange={onViewportChange} onCollapseAll={onCollapseAll}
          onPin={pinCard} onToggleFolder={onToggleFolder} expandedFolders={expanded} moreFolders={moreFolders} onExpandFolderMore={onExpandFolderMore}
          locatedFiles={locatedFiles} onLocateFileCard={onLocateFileCard}
          modalOpen={Boolean(settingsOpen || removeFile?.open || picker?.open || dialog?.open)} history={busy ? undefined : history} onRemove={removeSelection} onActivate={activate} onCommand={(next) => command(next)} onDropFiles={onDropFiles} onCreate={(kind, position) => setDialog({ kind, position, open: true })} autoAvoidCollisions={autoAvoidCollisions}
          fullFileNames={filenameDisplay === "full"} onCopyReference={onCopyReference}
          renderAttachMenu={(card, edge, connect) => (
            <DropdownMenuContent side={edge} align="center" data-canvas-controls="">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t(($) => $.file_canvas.canvas_view.attach)}</DropdownMenuLabel>
                {attachmentItems(card, edge, connect, false)}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          )}
          renderCardMenuItems={(card, sizes, connect) => {
            const file = isCanvasFileCard(card) ? card : undefined;
            const folder = file?.kind === "folder";
            const external = card.kind === "external-file" || card.kind === "external-folder";
            const layout = layoutParent(card);
            const mac = window.desktopAPI?.appInfo?.os === "macos";
            const entryId = file?.entryId;
            const primary = card.kind === "note" || card.kind === "sticky-note" || card.kind === "project-title";
            const pin = (linked: boolean) => {
              const position = attachmentPosition({ sourceId: card.id, edge: "right" }, card.kind, card.kind === "file" && card.fileKind === "image");
              if (position) pinCard(card, position, linked);
            };
            return <>
              {file && <>
                <ContextMenuItem disabled={file.missing || (folder && !entryId)} onClick={() => activate(card)}>
                  {folder ? <FolderOpen aria-hidden="true" /> : <ExternalLink aria-hidden="true" />}
                  {folder ? t(($) => expanded.has(card.id) ? $.file_canvas.canvas_view.collapse_folder : $.file_canvas.canvas_view.expand_folder)
                    : t(($) => $.file_canvas.canvas_view.launch_file)}
                  <ContextMenuShortcut>↵</ContextMenuShortcut>
                </ContextMenuItem>
                {mac && <ContextMenuItem disabled={file.missing} onClick={() => void window.desktopAPI.projectCanvas.open(projectId, entryId ?? file.fileId, true)
                  .catch(() => toast.error(t(($) => $.file_canvas.canvas_view.missing_file)))}>
                  <FileSearch aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.reveal_file)}
                </ContextMenuItem>}
                {folder && entryId && <ContextMenuItem onClick={() => onBrowseFolder(entryId)}>
                  <ListTree aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.show_directory)}
                </ContextMenuItem>}
                {!card.temporary && !folder && <ContextMenuItem onClick={() => onFileHistory({ id: file.fileId, name: file.name })}>
                  <History aria-hidden="true" />{t(($) => $.file_canvas.versions.history)}
                </ContextMenuItem>}
              </>}
              {card.temporary ? <>
                <ContextMenuSeparator />
                <ContextMenuItem disabled={busy} onClick={() => pin(false)}><Pin aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.pin_card)}</ContextMenuItem>
                <ContextMenuItem disabled={busy} onClick={() => pin(true)}><Link2 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.pin_linked)}</ContextMenuItem>
              </> : <>
                {(card.kind === "note" || card.kind === "sticky-note" || card.kind === "url") && <ContextMenuItem disabled={busy}
                  onClick={() => setDialog({ kind: card.kind, id: card.id, open: true })}>
                  <Pencil aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.edit_card)}
                  {card.kind !== "url" && <ContextMenuShortcut>↵</ContextMenuShortcut>}
                </ContextMenuItem>}
                {external && <>
                  <ContextMenuItem onClick={() => activate(card)}><ExternalLink aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.open_reference)}<ContextMenuShortcut>↵</ContextMenuShortcut></ContextMenuItem>
                  {card.kind === "external-file" && <ContextMenuItem disabled={busy || card.missing} onClick={() => onCopyReference(card.id)}>
                    <Download aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.external_drop_options.copy)}
                  </ContextMenuItem>}
                  <ContextMenuItem onClick={() => void window.desktopAPI.projectCanvas.relinkReference(projectId, card.referenceId).then((linked) => {
                    if (linked) onReferenceChanged?.();
                  }).catch(() => toast.error(t(($) => $.file_canvas.versions.error)))}>
                    <FileSearch aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.relink_reference)}
                  </ContextMenuItem>
                </>}
                {card.kind !== "project-title" && <ContextMenuSeparator />}
                <ContextMenuSub>
                  <ContextMenuSubTrigger disabled={busy}><CornerDownRight aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.attach)}</ContextMenuSubTrigger>
                  <ContextMenuSubContent>{attachmentItems(card, "right", connect, true)}</ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuItem disabled={busy} onClick={connect}>
                  <Link2 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.connect_card)}<ContextMenuShortcut>L</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuItem disabled={busy} onClick={() => setDialog({ kind: "sticky-note", attachment: { sourceId: card.id, edge: "right" }, open: true })}>
                  <SquarePen aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.new_sticky_note)}
                </ContextMenuItem>
                <ContextMenuSeparator />
                {card.kind === "note" && cardRect(card).height > 40 && <ContextMenuItem disabled={busy} onClick={() => void command({ type: "card.resize", id: card.id, size: { width: cardRect(card).width, height: 40 } })}>
                  <Minimize2 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.one_line)}
                </ContextMenuItem>}
                <ContextMenuSub>
                  <ContextMenuSubTrigger disabled={busy}><Palette aria-hidden="true" />{colorLabel}
                    <span className="ml-auto size-3 rounded-full border" style={{ backgroundColor: card.color ? canvasColorValue(card.color) : undefined }} />
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent>
                    <ContextMenuRadioGroup value={card.color ?? "default"} aria-label={colorLabel} className="grid grid-cols-5 gap-1">
                      {colorOptions.map(({ color, value, label }) => (
                        <ContextMenuRadioItem key={value} value={value} closeOnClick aria-label={label} title={label}
                          className="size-8 justify-center p-0 [&>svg]:hidden" onClick={() => setColor([card.id], color)}>
                          <CanvasColorSwatch color={color} selected={card.color === value} />
                        </ContextMenuRadioItem>
                      ))}
                    </ContextMenuRadioGroup>
                    <ContextMenuItem onClick={() => setColor([card.id], null)}>{t(($) => $.file_canvas.canvas_view.default_color)}</ContextMenuItem>
                    <ContextMenuItem onClick={() => { setCustomColorIds([card.id]); setCustomColor(card.color?.startsWith("#") ? card.color : "#3b82f6"); }}>
                      {t(($) => $.file_canvas.canvas_view.custom_color)}
                    </ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuSub>
                {sizes}
                {layout && !layout.following && <ContextMenuItem disabled={busy} onClick={() => void command({ type: "card.layout.restore", id: card.id })}>
                  <LocateFixed aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.restore_layout)}
                </ContextMenuItem>}
                <ContextMenuItem onClick={() => onEnterBranch(card.id)}><GitBranch aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.show_branch)}</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" disabled={busy} onClick={() => removeSelection([card.id], [])}>
                  <Trash2 aria-hidden="true" />{t(($) => primary ? $.file_canvas.canvas_view.delete_card : $.file_canvas.canvas_view.remove_from_canvas)}
                  <ContextMenuShortcut>{mac ? "⌘⌫" : "Del"}</ContextMenuShortcut>
                </ContextMenuItem>
              </>}
            </>;
          }} />
      </div>
      {removeFile && <CanvasRemoveFileDialog open={removeFile.open} name={removeFile.card.name}
        canDelete={!removeFile.card.missing} busy={busy} onClose={closeRemoval}
        onExited={() => setRemoveFile(undefined)} onSubmit={async (deleteFromDisk) => {
          const id = removeFile.card.id;
          const result = await command(deleteFromDisk ? { type: "file.delete", cardId: id }
            : { type: "selection.remove", cardIds: [id], lineIds: [] });
          if (!result?.ok) return;
          onSelect(null);
          closeRemoval();
        }} />}
      {picker && <CanvasFilePicker open={picker.open} entries={tree.entries} filter={picker.filter} excludeId={picker.excludeId} busy={busy}
        onClose={closePicker} onExited={() => setPicker(undefined)} onPick={(ids) => { void pickFiles(ids, picker.attachment); }} />}
      <Dialog open={Boolean(customColorIds)} onOpenChange={(open) => { if (!open) setCustomColorIds(undefined); }}>
        <DialogContent className="w-full max-w-xs">
          <DialogHeader><DialogTitle className="text-body">{t(($) => $.file_canvas.canvas_view.custom_color)}</DialogTitle></DialogHeader>
          <label className="flex items-center gap-3 text-label">
            <Input type="color" className="h-10 w-14 p-1" value={customColor} onChange={(event) => setCustomColor(event.target.value)} />
            <Input aria-label={t(($) => $.file_canvas.canvas_view.custom_color)} value={customColor} onChange={(event) => {
              if (/^#[\da-f]{0,6}$/i.test(event.target.value)) setCustomColor(event.target.value);
            }} />
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCustomColorIds(undefined)}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="button" size="sm" disabled={!customColorIds || !/^#[\da-f]{6}$/i.test(customColor)} onClick={() => {
              if (customColorIds && isHexColor(customColor)) setColor(customColorIds, customColor);
              setCustomColorIds(undefined);
            }}>{t(($) => $.file_canvas.canvas_view.save)}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialog?.kind === "note" && <CanvasNoteDialog open={dialog.open} initial={editing?.kind === "note" ? editing : undefined} busy={busy}
        onClose={closeDialog} onExited={() => setDialog(undefined)} onSubmit={async (text, color) => {
          if (dialog.id) return (await command({ type: "note.edit", id: dialog.id, text, color }))?.ok === true;
          const { attachment } = dialog;
          const position = attachment ? attachmentPosition(attachment, "note") : dialog.position ?? nextInsertionPosition();
          if (!position) return false;
          return (await addCard({ type: "note.add", id: crypto.randomUUID(), position, text, color }, attachment, !attachment && !dialog.position))?.ok === true;
        }} />}
      {dialog?.kind === "sticky-note" && <CanvasStickyNoteDialog open={dialog.open} initial={editing?.kind === "sticky-note" ? editing : undefined} busy={busy}
        onClose={closeDialog} onExited={() => setDialog(undefined)} onSubmit={async (title, text, color) => {
          if (dialog.id) return (await command({ type: "sticky-note.edit", id: dialog.id, title, text, color }))?.ok === true;
          const { attachment } = dialog;
          const position = attachment ? attachmentPosition(attachment, "sticky-note") : dialog.position ?? nextInsertionPosition();
          if (!position) return false;
          const add = { type: "sticky-note.add" as const, id: crypto.randomUUID(), position, title, text, color, followSource: followAttachedNotes };
          return (await addCard(add, attachment, !attachment && !dialog.position))?.ok === true;
        }} />}
      {dialog?.kind === "url" && <CanvasUrlDialog open={dialog.open} initial={editing?.kind === "url" ? editing : undefined} busy={busy}
        onClose={closeDialog} onExited={() => setDialog(undefined)} onSubmit={async (title, url) => {
          if (dialog.id) return (await command({ type: "url.edit", id: dialog.id, title, url }))?.ok === true;
          const { attachment } = dialog;
          const position = attachment ? attachmentPosition(attachment, "url") : dialog.position ?? nextInsertionPosition();
          if (!position) return false;
          return (await addCard({ type: "url.add", id: crypto.randomUUID(), position, title, url }, attachment, !attachment && !dialog.position))?.ok === true;
        }} />}
    </>
  );
}

function CanvasColorSwatch({ color, selected = false }: { color: CanvasColor | null; selected?: boolean }) {
  return <span aria-hidden="true" className={`grid size-6 shrink-0 place-items-center rounded-full border border-border ${selected ? "ring-2 ring-brand ring-offset-1 ring-offset-background" : ""}`}
    style={color ? { backgroundColor: canvasColorValue(color) } : { background: "linear-gradient(135deg, transparent 46%, var(--destructive) 47% 53%, transparent 54%)" }}>
    {selected && <span className="size-1.5 rounded-full bg-white shadow-surface" />}
  </span>;
}

function isHexColor(value: string): value is CanvasColor {
  return /^#[\da-f]{6}$/i.test(value);
}
