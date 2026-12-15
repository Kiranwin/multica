import type { CSSProperties, ReactNode } from "react";
import { motion, useIsPresent } from "motion/react";
import { useReducedMotion } from "@multica/core/appearance";
import { UI_EASE_IN, UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { DropdownMenu, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { ChevronRight, Download, ExternalLink, Hash, Pin, PinOff, Plus } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { isCanvasFileCard } from "../../../shared/project-canvas";
import type { CanvasDisplayCard } from "./project-canvas";
import { canvasCorners, canvasEdges, type CanvasEdge } from "./project-canvas-gesture";
import { canvasColorValue, cardName, isImageCard, type Rect } from "./project-canvas-model";
import { FileGlyph, FileThumbnail } from "./project-file-preview";

export function CanvasCardTile({
  projectId, projectName, card, rect, zoom, selected, readOnly, dimmed, related, connecting, connectionTarget, onActivate, onSelect, folderExpanded, onToggleFolder, renderAttachMenu, onToggleFollow, onCopyReference,
}: {
  projectId: string;
  projectName: string;
  card: CanvasDisplayCard;
  rect: Rect;
  zoom: number;
  selected: boolean;
  readOnly?: boolean;
  dimmed: boolean;
  related: boolean;
  connecting: boolean;
  connectionTarget: boolean;
  onActivate: () => void;
  onSelect: (additive: boolean) => void;
  folderExpanded: boolean;
  onToggleFolder?: () => void;
  renderAttachMenu?: (edge: CanvasEdge) => ReactNode;
  onToggleFollow?: () => void;
  onCopyReference?: () => void;
}) {
  const { t, i18n } = useT("projects");
  const reduceMotion = useReducedMotion();
  const present = useIsPresent();
  const image = isImageCard(card);
  const note = card.kind === "note";
  const stickyNote = card.kind === "sticky-note";
  const externalReference = card.kind === "external-file" || card.kind === "external-folder";
  const compactNote = note && rect.height < 72;
  const compactFile = isCanvasFileCard(card) && !image;
  const canEdit = !readOnly && !card.temporary;
  const projectTitle = card.kind === "project-title";
  const label = cardName(card, projectName) || t(($) => $.file_canvas.canvas_view.new_card);
  const [noteTitle, ...noteBody] = note ? card.text.trim().split(/\r?\n/) : [];
  const title = noteTitle?.replace(/^#+\s+/u, "") || (note ? t(($) => $.file_canvas.canvas_view.new_card) : label);
  const modified = card.kind === "file" || card.kind === "external-file" || note || stickyNote ? card.modifiedAt : undefined;
  const accent = card.color ? canvasColorValue(card.color) : undefined;
  const attachLabel = t(($) => $.file_canvas.canvas_view.attach);
  const folderAction = t(($) => folderExpanded ? $.file_canvas.canvas_view.collapse_folder : $.file_canvas.canvas_view.expand_folder);
  return (
    <motion.div inert={!present} aria-hidden={!present || undefined} data-canvas-card={card.id} data-selected={selected || undefined} data-connecting={connecting || undefined}
      className={`project-canvas-tile pointer-events-auto absolute z-20 ${compactFile && !reduceMotion ? "transition-[width] duration-150 ease-ui-out motion-reduce:transition-none" : ""}`}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, "--canvas-handle-size": `${Math.min(Math.min(rect.width, rect.height) / 3, 14 / zoom)}px`, "--canvas-accent": accent } as CSSProperties}
      initial={reduceMotion ? false : { opacity: 0, x: card.temporary ? -8 : 0 }} animate={{ opacity: 1, x: 0 }}
      exit={card.temporary && !reduceMotion ? { opacity: 0, x: -8, transition: { duration: UI_MOTION_DURATION.micro, ease: UI_EASE_IN } } : undefined}
      transition={{ duration: reduceMotion ? 0 : UI_MOTION_DURATION.fast, ease: UI_EASE_OUT }}>
      <button type="button" data-canvas-card-button="" data-canvas-connect-target={connectionTarget || undefined}
        data-dimmed={dimmed || undefined} data-related={related || undefined}
        className={`project-canvas-emphasis project-canvas-card-body relative flex size-full flex-col items-stretch overflow-hidden rounded-lg border bg-card text-left text-card-foreground shadow-surface aria-pressed:border-brand data-canvas-connect-target:border-brand data-canvas-connect-target:ring-2 data-canvas-connect-target:ring-brand ${card.temporary ? "border-dashed" : ""}`}
        data-kind={card.kind} data-color={card.color ?? undefined} aria-label={label} title={label} aria-pressed={selected}
        onDragStart={(event) => event.preventDefault()}
        onClick={(event) => { if (event.detail === 0) onSelect(!card.temporary && (event.shiftKey || event.metaKey || event.ctrlKey)); }}
        onDoubleClick={onActivate}>
        {image && (card.entryId && !readOnly ? (
          <FileThumbnail key={card.entryId} projectId={projectId} entry={{ id: card.entryId, kind: "image", name: card.name, parentId: null }} className="min-h-0 flex-1" />
        ) : (
          <span className="grid min-h-0 flex-1 place-items-center bg-muted text-muted-foreground"><FileGlyph kind="image" className="size-8" /></span>
        ))}
        {projectTitle ? (
          <span className="relative grid min-h-0 flex-1 place-items-center px-9 text-title font-semibold">
            <Hash aria-hidden="true" className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-(--canvas-card-accent)" />
            <span className="line-clamp-2 text-center break-words">{label}</span>
          </span>
        ) : note ? (
          <span className={`flex min-h-0 flex-1 items-center overflow-hidden px-3 text-body ${compactNote || modified === undefined ? "py-2" : "py-3"}`}>
            <span className="flex max-h-full min-w-0 items-start gap-2 overflow-hidden text-left">
              <Hash aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-(--canvas-card-accent)" />
              <span data-canvas-filename="" className="min-w-0 break-words">
                <span className={compactNote ? "block truncate font-medium" : "block whitespace-pre-wrap font-medium"}>{title}</span>
                {!compactNote && noteBody.length > 0 && <span className="mt-1 block whitespace-pre-wrap text-muted-foreground">{noteBody.join("\n")}</span>}
              </span>
            </span>
          </span>
        ) : stickyNote ? (
          <span className="project-canvas-sticky-note relative flex min-h-0 flex-1 flex-col overflow-hidden px-3 pt-7 pb-4 text-left">
            {!card.attachment && <span aria-hidden="true" className="project-canvas-sticky-pin" />}
            <span className="truncate text-label font-semibold">{card.title}</span>
            <span className="project-canvas-sticky-rule" aria-hidden="true" />
            <span data-sticky-body="" className="mt-1 min-h-0 flex-1 overflow-hidden whitespace-pre-wrap break-words text-label text-muted-foreground">{card.text}</span>
          </span>
        ) : image ? (
          <span className="shrink-0 px-3 py-1.5 text-center text-body font-medium">
            <span className="line-clamp-2 break-words">{label}</span>
          </span>
        ) : (
          <span className={`flex min-h-0 flex-1 items-center gap-2 px-3 text-left text-label ${onToggleFolder ? "pr-10" : ""}`}>
            {card.kind === "url" ? <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
              : <FileGlyph kind={card.kind === "file" ? card.fileKind : card.kind === "external-file" ? card.fileKind : "folder"} name={card.kind === "file" || card.kind === "external-file" ? card.name : undefined} />}
            {externalReference && <ExternalLink aria-hidden="true" className="-ml-3 size-2.5 self-end text-brand" />}
            <span data-canvas-filename=""
              className={`min-w-0 flex-1 font-medium ${compactFile && rect.height > 40 ? "whitespace-pre-wrap break-words" : "truncate"}`}>{label}</span>
            {((isCanvasFileCard(card) && card.missing) || (externalReference && card.missing)) && <span className="ml-auto shrink-0 text-caption text-muted-foreground">{t(($) => $.file_canvas.canvas_view.missing_file)}</span>}
          </span>
        )}
        {modified !== undefined && <CanvasModifiedTime value={modified} locale={i18n.language} overlay={!image} />}
      </button>
      {onCopyReference && <button type="button" data-canvas-controls="" disabled={card.kind === "external-file" && card.missing}
        aria-label={t(($) => $.file_canvas.canvas_view.external_drop_options.copy)}
        title={t(($) => $.file_canvas.canvas_view.external_drop_options.copy)}
        className="project-canvas-reference-copy absolute right-0 bottom-[calc(100%+4px)] z-30 inline-flex items-center gap-1 rounded-md border border-border bg-surface-raised px-2 py-1 text-micro font-medium text-foreground shadow-surface transition-opacity duration-150 ease-ui-out motion-reduce:transition-none"
        onClick={onCopyReference}>
        <Download aria-hidden="true" className="size-3" />
        {t(($) => $.file_canvas.canvas_view.external_drop_options.copy)}
      </button>}
      {stickyNote && card.attachment && onToggleFollow && <button type="button" data-canvas-controls=""
        aria-label={card.attachment.following ? t(($) => $.file_canvas.canvas_view.unpin_note) : t(($) => $.file_canvas.canvas_view.pin_note)}
        title={card.attachment.following ? t(($) => $.file_canvas.canvas_view.unpin_note) : t(($) => $.file_canvas.canvas_view.pin_note)}
        className="project-canvas-sticky-pin-button absolute top-1 left-1/2 z-30 grid size-6 -translate-x-1/2 place-items-center rounded-md text-muted-foreground hover:text-foreground"
        onClick={onToggleFollow}>
        {card.attachment.following ? <Pin aria-hidden="true" className="size-3.5" /> : <PinOff aria-hidden="true" className="size-3.5" />}
      </button>}
      {onToggleFolder && <button type="button" data-canvas-controls="" title={folderAction} aria-label={folderAction} aria-expanded={folderExpanded}
        className="project-canvas-emphasis absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        data-dimmed={dimmed || undefined} onClick={onToggleFolder}>
        <ChevronRight aria-hidden="true" className={`size-4 transition-transform duration-200 ease-ui-out motion-reduce:transition-none ${folderExpanded ? "rotate-90" : ""}`} />
      </button>}
      {canEdit && canvasEdges.map((edge) => (
        <div key={edge} className="project-canvas-edge" data-edge={edge}>
          <span aria-hidden="true" className="project-canvas-handle" data-canvas-handle={edge} />
          {renderAttachMenu && <DropdownMenu modal={false}>
            <DropdownMenuTrigger aria-label={attachLabel} title={attachLabel} tabIndex={selected ? 0 : -1}
              render={<button type="button" className="project-canvas-attach" data-canvas-controls="" />}>
              <Plus aria-hidden="true" />
            </DropdownMenuTrigger>
            {renderAttachMenu(edge)}
          </DropdownMenu>}
        </div>
      ))}
      {canEdit && selected && canvasCorners.map((corner) => <span key={corner} aria-hidden="true" className="project-canvas-corner" data-canvas-corner={corner} />)}
    </motion.div>
  );
}

function CanvasModifiedTime({ value, locale, overlay }: { value: number; locale: string; overlay: boolean }) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const short = `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return <time dateTime={date.toISOString()} title={date.toLocaleString(locale)}
    className={`project-canvas-card-time max-w-full truncate px-1.5 text-micro text-muted-foreground tabular-nums ${overlay ? "absolute right-0 bottom-0" : "shrink-0 self-end"}`}>{short}</time>;
}
