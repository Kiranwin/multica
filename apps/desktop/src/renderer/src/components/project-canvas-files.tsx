import { useMemo, useRef, useState } from "react";
import { Ellipsis, FilePlus2, Folder, LayoutGrid, List, LocateFixed, Search } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { useT } from "@multica/views/i18n";
import { isCanvasFileCard, type CanvasView } from "../../../shared/project-canvas";
import type { ProjectFileEntry } from "../../../shared/project-files";
import { CanvasNameDialog } from "./project-canvas-dialogs";
import { fileKinds, filterProjectFiles, folderTrail, projectFileDragType, type FileFilter, type buildFileIndex } from "./project-file-model";
import { FileGlyph, FileThumbnail, ProjectFilePreviewDialog } from "./project-file-preview";

export function ProjectCanvasFiles({
  projectId, rootName, revision, entries, index, folderId, onBrowseFolder, canvas, busy, readOnly, onAdd, onLocate, onEdit, onHistory,
}: {
  projectId: string;
  rootName: string;
  revision: number;
  entries: readonly ProjectFileEntry[];
  index: ReturnType<typeof buildFileIndex>;
  folderId: string | null;
  onBrowseFolder: (id: string | null) => void;
  canvas?: CanvasView;
  busy: boolean;
  readOnly: boolean;
  onAdd: (id: string) => void;
  onLocate: (cardId: string) => void;
  onEdit: (run: () => Promise<void>) => Promise<void>;
  onHistory: (file: { id: string; name: string }) => void;
}) {
  const { t, i18n } = useT("projects");
  const [view, setView] = useState<"directory" | "thumbnails">("directory");
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<FileFilter>("all");
  const [preview, setPreview] = useState<string>();
  const [previewOpen, setPreviewOpen] = useState(false);
  const [menuEntryId, setMenuEntryId] = useState<string | null>(null);
  const [moving, setMoving] = useState<ProjectFileEntry>();
  const trigger = useRef<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const trail = folderTrail(index.byId, folderId);
  const parent = trail.at(-1)?.id ?? null;
  const filtering = Boolean(search.trim()) || kind !== "all";
  const visible = filterProjectFiles(filtering ? entries : index.children.get(parent) ?? [], search, kind, i18n.language);
  const menuEntry = menuEntryId ? index.byId.get(menuEntryId) : undefined;
  const cards = useMemo(() => canvas?.cards.filter(isCanvasFileCard) ?? [], [canvas]);
  const cardsByEntry = useMemo(() => new Map(cards.map((card) => [card.entryId, card])), [cards]);
  const missingFiles = cards.filter((card) => card.kind === "file" && card.missing);
  const menuCard = cardsByEntry.get(menuEntryId);

  function browse(id: string | null) {
    setSearch("");
    setKind("all");
    onBrowseFolder(id);
    scroll.current?.scrollTo?.(0, 0);
  }

  function select(item: ProjectFileEntry, element: HTMLElement) {
    if (item.kind === "folder") browse(item.id);
    else {
      trigger.current = element;
      setPreview(item.id);
      setPreviewOpen(true);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 px-3 pb-2">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border bg-card px-2 text-muted-foreground">
          <Search aria-hidden="true" className="size-3.5 shrink-0" />
          <input className="min-w-0 flex-1 bg-transparent text-label text-foreground" aria-label={t(($) => $.file_canvas.search)} placeholder={t(($) => $.file_canvas.search)} value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        {([["directory", List], ["thumbnails", LayoutGrid]] as const).map(([mode, Icon]) => (
          <Button key={mode} variant={view === mode ? "secondary" : "ghost"} size="icon-sm" onClick={() => { setView(mode); scroll.current?.scrollTo?.(0, 0); }} aria-pressed={view === mode} aria-label={t(($) => $.file_canvas[mode])} title={t(($) => $.file_canvas[mode])}>
            <Icon aria-hidden="true" />
          </Button>
        ))}
      </div>
      <div className="flex shrink-0 items-center justify-between gap-1 border-b px-3 pb-2">
        <nav className="flex min-w-0 items-center overflow-auto" aria-label={t(($) => $.file_canvas.directory)}>
          {[null, ...trail].map((item, i) => (
            <Button key={item?.id ?? "root"} variant="ghost" size="sm" aria-current={i === trail.length ? "location" : undefined} onClick={() => browse(item?.id ?? null)}>
              {item ? <span className="text-muted-foreground">/</span> : <Folder aria-hidden="true" />}
              <span className="max-w-28 truncate">{item?.name ?? rootName}</span>
            </Button>
          ))}
        </nav>
        <select className="h-8 max-w-24 shrink-0 rounded-md border bg-card px-1 text-label" aria-label={t(($) => $.file_canvas.type)} value={kind} onChange={(event) => setKind(event.target.value as FileFilter)}>
          {(["all", ...fileKinds] as const).map((item) => <option key={item} value={item}>{t(($) => $.file_canvas.kinds[item])}</option>)}
        </select>
      </div>
      <div ref={scroll} className="min-h-0 flex-1 overflow-auto" tabIndex={0} aria-label={t(($) => $.file_canvas.title)}>
        {!visible.length ? <p className="m-4 text-center text-label text-muted-foreground">{t(($) => filtering ? $.file_canvas.no_results : $.file_canvas.empty_folder)}</p> : (
          <DropdownMenu onOpenChange={(open, details) => {
            if (open) setMenuEntryId(details.trigger?.getAttribute("data-entry-id") ?? null);
          }}>
            <ul className={view === "thumbnails" ? "grid grid-cols-2 gap-2 p-2" : "grid gap-1 p-2"}>
              {visible.map((item) => {
                const tile = view === "thumbnails";
                const card = cardsByEntry.get(item.id);
                const action = card ? t(($) => $.file_canvas.canvas_view.locate_file, { name: item.name }) : t(($) => $.file_canvas.canvas_view.add_file_to_canvas, { name: item.name });
                const moreLabel = t(($) => $.file_canvas.canvas_view.file_actions, { name: item.name });
                return (
                  <li key={item.id} className={tile ? "min-w-0 rounded-md border bg-card" : "flex min-w-0 items-center rounded-md pr-1 hover:bg-accent"}>
                    <button type="button" title={item.name} className={tile ? "flex w-full flex-col overflow-hidden rounded-md text-left hover:bg-accent" : "flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left"} onClick={(event) => select(item, event.currentTarget)}
                      draggable={!readOnly && Boolean(canvas)} onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "link";
                        event.dataTransfer.setData(projectFileDragType, JSON.stringify([projectId, item.id]));
                      }}>
                      {tile ? <FileThumbnail key={`${item.id}:${revision}`} projectId={projectId} entry={item} /> : <FileGlyph kind={item.kind} name={item.name} />}
                      <span className={tile ? "block w-full truncate px-2 py-2 text-label" : "min-w-0 flex-1 text-label"}>
                        <span className="block truncate">{item.name}</span>
                        {!tile && filtering && <span className="block truncate text-caption text-muted-foreground">{folderTrail(index.byId, item.parentId).map((folder) => folder.name).join(" / ")}</span>}
                      </span>
                    </button>
                    {!readOnly && <div className={tile ? "flex justify-end gap-0.5 px-1 pb-1" : "flex shrink-0 items-center gap-0.5"}>
                      <Button type="button" variant={card ? "secondary" : "ghost"} size={tile ? "icon-sm" : "sm"} aria-label={action} title={action}
                        disabled={!canvas || busy} onClick={() => card ? onLocate(card.id) : onAdd(item.id)}>
                        {card ? <LocateFixed aria-hidden="true" /> : <FilePlus2 aria-hidden="true" />}
                        {!tile && (card ? t(($) => $.file_canvas.canvas_view.locate) : t(($) => $.file_canvas.canvas_view.add))}
                      </Button>
                      {item.kind !== "folder" && <DropdownMenuTrigger data-entry-id={item.id} aria-label={moreLabel} title={moreLabel}
                        render={<Button variant="ghost" size="icon-sm" />}><Ellipsis aria-hidden="true" /></DropdownMenuTrigger>}
                    </div>}
                  </li>
                );
              })}
            </ul>
            <DropdownMenuContent align="end" className="max-w-xs">
              {menuEntry && menuEntry.kind !== "folder" && (
                <>
                  <DropdownMenuItem disabled={busy} onClick={() => setMoving(menuEntry)}>{t(($) => $.file_canvas.versions.move)}</DropdownMenuItem>
                  {menuCard && <DropdownMenuItem onClick={() => onHistory({ id: menuCard.fileId, name: menuCard.name })}>{t(($) => $.file_canvas.versions.history)}</DropdownMenuItem>}
                  {missingFiles.map((card) => (
                    <DropdownMenuItem key={card.id} disabled={busy} onClick={() => { void onEdit(() => window.desktopAPI.projectCanvas.relink(projectId, card.id, menuEntry.id)); }}>
                      {t(($) => $.file_canvas.versions.relink)} · {card.name}
                    </DropdownMenuItem>
                  ))}
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <CanvasNameDialog open={Boolean(moving)} title={t(($) => $.file_canvas.versions.move)}
        initialValue={moving ? [...folderTrail(index.byId, moving.parentId).map(({ name }) => name), moving.name].join("/") : ""}
        onClose={() => setMoving(undefined)} onSubmit={(path) => {
          if (moving) void onEdit(() => window.desktopAPI.projectCanvas.move(projectId, moving.id, path)).then(() => setMoving(undefined), () => {});
        }} />
      <ProjectFilePreviewDialog projectId={projectId} entry={preview ? index.byId.get(preview) : undefined} revision={revision}
        open={previewOpen && !!preview && index.byId.has(preview)} onClose={() => setPreviewOpen(false)} onClosed={() => setPreview(undefined)} trigger={trigger} />
    </div>
  );
}
