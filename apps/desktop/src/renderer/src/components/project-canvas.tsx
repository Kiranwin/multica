import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { AnimatePresence } from "motion/react";
import { useT } from "@multica/views/i18n";
import { Button } from "@multica/ui/components/ui/button";
import { ContextMenu, ContextMenuSeparator, ContextMenuContent, ContextMenuItem, ContextMenuRadioGroup, ContextMenuRadioItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from "@multica/ui/components/ui/context-menu";
import { Minimize2, Hash, Globe, SquarePen, Maximize2, RotateCcw, Tag, Unlink, Rows3, LocateFixed, Minus, Plus, Scan } from "@multica/ui/icons";
import { CANVAS_LIMITS, CANVAS_LINE_STYLES, type CanvasCardView, type CanvasCommand, type CanvasHistoryState, type CanvasLine, type CanvasSize, type Point } from "../../../shared/project-canvas";
import {
  canvasPosition, centerViewport, connectionCurve, defaultViewport, edgePoint, facingEdges, fitViewport, nearestEdge,
  rectBounds, toWorld, zoomAt, adjacentCardPosition, type CanvasEdge, type CanvasViewport,
} from "./project-canvas-gesture";
import { selectionIds, useCanvasInteraction } from "./project-canvas-interaction";
import { canvasColorValue, cardDefaultSize, cardRect, isImageCard } from "./project-canvas-model";
import { CanvasCardTile } from "./project-canvas-card";
import { CanvasLineLabelDialog } from "./project-canvas-line-label";
import { folderColumnGap, type FolderLocatedAction, type FolderMoreAction } from "./project-canvas-projection";

export type CanvasDisplayCard = CanvasCardView & {
  temporary?: true;
  directoryParentId?: string;
  /** Supply the saved position when position includes a view-only layout offset. */
  documentPosition?: Point;
};
export type CanvasDisplayLine = CanvasLine & { temporary?: true };
export type CanvasSelection =
  | { kind: "card" | "line"; id: string }
  | { kind: "multiple"; cardIds: readonly string[]; lineIds: readonly string[] };

export interface ProjectCanvasHandle {
  clientToWorld: (point: Point) => Point;
  /** Fit all currently projected cards after their parent has rendered. */
  fit: () => void;
  adjacentPosition: (sourceId: string, edge: CanvasEdge, size: CanvasSize, hidden: readonly CanvasCardView[]) => Point | undefined;
  /** Bring visible cards into view without changing the selection. */
  focusCards: (ids: readonly string[], onlyWhenClipped?: boolean) => void;
  getViewport: () => CanvasViewport;
  setViewport: (view: CanvasViewport) => void;
}

export interface ProjectCanvasProps {
  ref?: Ref<ProjectCanvasHandle>;
  projectId: string;
  projectName?: string;
  cards: readonly CanvasDisplayCard[];
  lines: readonly CanvasDisplayLine[];
  readOnly?: boolean;
  selected: CanvasSelection | null;
  onSelect: (selection: CanvasSelection | null) => void;
  onActivate: (card: CanvasDisplayCard) => void;
  history?: CanvasHistoryState;
  onRemove?: (cardIds: readonly string[], lineIds: readonly string[]) => void;
  onCommand: (command: CanvasCommand) => void | Promise<unknown>;
  onPin?: (card: CanvasDisplayCard, position: Point, keepLink: boolean) => void;
  onCopyReference?: (cardId: string) => void;
  onDropFiles?: (files: File[], position: Point) => void;
  onCreate?: (kind: "note" | "sticky-note" | "url", position: Point) => void;
  modalOpen?: boolean;
  initialViewport?: CanvasViewport;
  onViewportChange?: (viewport: CanvasViewport) => void;
  onCollapseAll?: () => void;
  expandedFolders?: ReadonlySet<string>;
  onToggleFolder?: (id: string) => void;
  moreFolders?: readonly FolderMoreAction[];
  onExpandFolderMore?: (id: string) => void;
  locatedFiles?: readonly FolderLocatedAction[];
  onLocateFileCard?: (id: string) => void;
  renderAttachMenu?: (card: CanvasDisplayCard, edge: CanvasEdge, connect: () => void) => ReactNode;
  renderCardMenuItems?: (card: CanvasDisplayCard, sizes: ReactNode, connect: () => void) => ReactNode;
  autoAvoidCollisions?: boolean;
  fullFileNames?: boolean;
}

type Menu =
  | { kind: "card"; card: CanvasDisplayCard; fitHeight: number }
  | { kind: "line"; line: CanvasDisplayLine }
  | { kind: "canvas"; position: Point };

const selectedPath = "project-canvas-branch stroke-brand";

export function ProjectCanvas({ ref, projectId, projectName = "", cards, lines, readOnly, selected, onSelect, onActivate, onCommand, onPin, onCopyReference, onRemove, history, onDropFiles, onCreate, modalOpen, initialViewport, onViewportChange, onCollapseAll, expandedFolders, onToggleFolder, moreFolders = [], onExpandFolderMore, locatedFiles = [], onLocateFileCard, renderAttachMenu, renderCardMenuItems, autoAvoidCollisions = true, fullFileNames = false }: ProjectCanvasProps) {
  const { t, i18n } = useT("projects");
  const gradientPrefix = useId();
  const root = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState(initialViewport ?? defaultViewport);
  const fitted = useRef(Boolean(initialViewport));
  const lastView = useRef(viewport);
  useEffect(() => {
    if (!onViewportChange || !fitted.current) return;
    lastView.current = viewport;
    const timer = window.setTimeout(() => onViewportChange(viewport), 180);
    return () => window.clearTimeout(timer);
  }, [viewport, onViewportChange]);
  useEffect(() => {
    if (!onViewportChange) return;
    const save = () => { if (fitted.current) onViewportChange(lastView.current); };
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [onViewportChange]);
  const [menu, setMenu] = useState<Menu>();
  const [editingLine, setEditingLine] = useState<CanvasDisplayLine>();
  const [editingLabel, setEditingLabel] = useState(false);
  const byCard = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const rects = useMemo(() => new Map(cards.map((card) => [card.id, cardRect(card, undefined, fullFileNames)])), [cards, fullFileNames]);
  const interaction = useCanvasInteraction({ cards: byCard, lines, rects, viewport, setViewport, selected, readOnly, onSelect, onActivate, onCommand, onRemove, history, onPin });
  const { draft, edit, gesture } = interaction;
  const { cardIds, lineIds } = selectionIds(draft?.kind === "box" ? draft.selected : selected);
  const selectedCards = new Set(cardIds);
  const selectedLines = new Set(lineIds);
  const relatedLines = new Set(lineIds);
  const relatedCards = new Set(cardIds);
  const emphasize = Boolean(selected && !draft && !interaction.panning);
  if (emphasize) {
    for (const line of lines) {
      if (!selectedLines.has(line.id) && !selectedCards.has(line.sourceId) && !selectedCards.has(line.targetId)) continue;
      relatedLines.add(line.id);
      relatedCards.add(line.sourceId);
      relatedCards.add(line.targetId);
    }
  }
  const moving = draft?.kind === "move" || draft?.kind === "resize" ? draft : edit;
  const currentRect = (id: string) => moving?.rects.get(id) ?? rects.get(id);

  function applyViewport(view: CanvasViewport) {
    fitted.current = true;
    setViewport(view);
  }

  function fit() {
    const element = root.current;
    if (!element || gesture.current || !element.clientWidth || !element.clientHeight) return;
    applyViewport(fitViewport(rects.values(), element.clientWidth, element.clientHeight) ?? defaultViewport);
  }

  function clientToWorld(point: Point) {
    const bounds = root.current?.getBoundingClientRect();
    return toWorld({ x: point.x - (bounds?.left ?? 0), y: point.y - (bounds?.top ?? 0) }, viewport);
  }

  function focusCards(ids: readonly string[], onlyWhenClipped = false) {
    const element = root.current;
    const bounds = rectBounds(ids.flatMap((id) => rects.get(id) ?? []));
    if (!element || gesture.current || !bounds || !element.clientWidth || !element.clientHeight) return;
    const { clientWidth: width, clientHeight: height } = element;
    if (onlyWhenClipped && viewport.x + bounds.x * viewport.zoom >= 16 &&
      viewport.y + bounds.y * viewport.zoom >= 56 &&
      viewport.x + (bounds.x + bounds.width) * viewport.zoom <= width - 16 &&
      viewport.y + (bounds.y + bounds.height) * viewport.zoom <= height - 40) return;
    const fittedZoom = fitViewport([bounds], width, height)?.zoom ?? viewport.zoom;
    const zoom = onlyWhenClipped ? Math.min(viewport.zoom, fittedZoom) : fittedZoom;
    applyViewport(centerViewport(bounds, width, height, zoom));
  }

  useImperativeHandle(ref, () => ({
    clientToWorld,
    fit,
    adjacentPosition: (sourceId, edge, size, hidden) => {
      const source = currentRect(sourceId);
      if (!source) return undefined;
      const obstacles = [...rects.values(), ...hidden.flatMap((card) => {
        const visible = rects.get(card.id);
        return visible?.x === card.position.x && visible.y === card.position.y ? [] : [cardRect(card)];
      })];
      return adjacentCardPosition(source, edge, size, obstacles);
    },
    focusCards,
    getViewport: () => ({ ...viewport }),
    setViewport: applyViewport,
  }));

  useLayoutEffect(() => {
    const element = root.current;
    if (fitted.current || !element || !rects.size) return;
    function initialFit() {
      if (!element || fitted.current) return;
      const view = fitViewport(rects.values(), element.clientWidth, element.clientHeight);
      if (view) {
        fitted.current = true;
        setViewport(view);
      }
    }
    initialFit();
    if (fitted.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(initialFit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [rects]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    function wheel(event: WheelEvent) {
      if (!element || (event.target as Element).closest("[data-canvas-controls]")) return;
      event.preventDefault();
      if (gesture.current) return;
      fitted.current = true;
      const bounds = element.getBoundingClientRect();
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      const anchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      setViewport((view) => {
        if (event.ctrlKey || event.metaKey) return zoomAt(view, anchor, view.zoom * Math.exp(-event.deltaY * units * 0.002));
        const x = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
        const y = event.shiftKey && !event.deltaX ? 0 : event.deltaY;
        return { ...view, x: view.x - x * units, y: view.y - y * units };
      });
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [gesture]);

  function changeZoom(factor?: number) {
    const element = root.current;
    if (!element || gesture.current) return;
    applyViewport(zoomAt(viewport, { x: element.clientWidth / 2, y: element.clientHeight / 2 }, factor ? viewport.zoom * factor : 1));
  }

  const trees = new Map<string, number[]>();
  function addRow(id: string, y: number) {
    const rows = trees.get(id);
    if (rows) rows.push(y);
    else trees.set(id, [y]);
  }
  function rowPosition(row: FolderMoreAction | FolderLocatedAction) {
    const parent = currentRect(row.folderId);
    const origin = rects.get(row.folderId);
    if (!origin || !parent) return { left: row.x, top: row.y };
    return { left: row.x + parent.x - origin.x, top: row.y + parent.y - origin.y };
  }
  for (const row of locatedFiles) addRow(row.folderId, rowPosition(row).top + 20);
  const renderedLines = lines.flatMap((line) => {
    const from = currentRect(line.sourceId);
    const to = currentRect(line.targetId);
    if (!from || !to) return [];
    if (line.temporary) {
      const row = draft?.kind === "move" && draft.pin?.id === line.targetId ? rects.get(line.targetId)! : to;
      addRow(line.sourceId, row.y + row.height / 2);
      return [];
    }
    const [source, target] = facingEdges(from, to);
    const start = edgePoint(from, source);
    const end = edgePoint(to, target);
    const sourceColor = byCard.get(line.sourceId)?.color;
    const targetColor = byCard.get(line.targetId)?.color;
    const color = sourceColor ?? targetColor;
    const gradient = sourceColor && targetColor && sourceColor !== targetColor && (start.x !== end.x || start.y !== end.y)
      ? { id: `${gradientPrefix}-${line.id}`, source: canvasColorValue(sourceColor), target: canvasColorValue(targetColor) }
      : undefined;
    const paint = gradient ? { "--canvas-line-gradient": `url(#${gradient.id})` }
      : color ? { "--canvas-accent": canvasColorValue(color) } : undefined;
    return [{ line, color, paint: paint as CSSProperties | undefined, gradient, start, end, ...connectionCurve(start, end, source, target) }];
  });
  const source = draft?.kind === "connect" ? currentRect(draft.id) : undefined;
  const target = draft?.kind === "connect" && draft.targetId ? currentRect(draft.targetId) : undefined;
  const targetEdge = draft?.kind === "connect" && target ? nearestEdge(target, draft.point) : undefined;
  const preview = source && draft?.kind === "connect" ? connectionCurve(edgePoint(source, draft.edge),
    target && targetEdge ? edgePoint(target, targetEdge) : draft.point, draft.edge, targetEdge) : undefined;
  const pin = draft?.kind === "move" ? draft.pin : undefined;
  const origin = pin && rects.get(pin.id);
  const drop = pin && currentRect(pin.id);
  const canvasStyle = { backgroundPosition: `${viewport.x % 20}px ${viewport.y % 20}px, 0 0` };
  const zoomLabel = new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: viewport.zoom < 0.1 ? 2 : 0 }).format(viewport.zoom);

  return (
    <>
      <ContextMenu onOpenChange={(open, details) => { if (open && gesture.current) details.cancel(); }}>
        <ContextMenuTrigger render={
          <div ref={root} tabIndex={0} aria-label={t(($) => $.file_canvas.canvas)}
            className="project-file-dots project-canvas-viewport relative isolate min-h-0 flex-1 touch-none overflow-clip"
            data-pan-ready={interaction.spaceHeld || undefined} data-panning={interaction.panning || undefined}
            style={canvasStyle} {...interaction.handlers}
            onPointerDown={(event) => {
              fitted.current = true;
              interaction.handlers.onPointerDown(event);
            }}
            onContextMenuCapture={(event) => {
              const element = event.target as Element;
              if (gesture.current || !event.currentTarget.contains(element) || element.closest("[data-canvas-controls]")) return;
              const cardElement = element.closest<HTMLElement>("[data-canvas-card]");
              const card = byCard.get(cardElement?.dataset.canvasCard ?? "");
              const lineId = element.closest("[data-canvas-line]")?.getAttribute("data-canvas-line");
              const line = lines.find((item) => item.id === lineId && !item.temporary);
              if (card && cardElement) {
                const name = cardElement.querySelector<HTMLElement>("[data-canvas-filename]");
                let fitHeight = cardDefaultSize(card.kind, isImageCard(card)).height;
                if (card.kind === "sticky-note") {
                  const body = cardElement.querySelector<HTMLElement>("[data-sticky-body]");
                  if (body) fitHeight = Math.min(CANVAS_LIMITS.size.max, Math.max(fitHeight, body.scrollHeight + 78));
                } else if (name) {
                  const measure = name.cloneNode(true) as HTMLElement;
                  measure.className = "invisible absolute left-0 top-0 min-w-0 whitespace-pre-wrap break-words font-medium";
                  measure.style.width = `${name.clientWidth}px`;
                  measure.style.maxHeight = "none";
                  if (card.kind === "note") {
                    measure.textContent = card.text;
                    measure.style.width = `${Math.max(40, cardElement.clientWidth - 50)}px`;
                  }
                  cardElement.append(measure);
                  fitHeight = Math.min(CANVAS_LIMITS.size.max, Math.max(fitHeight, Math.ceil(measure.scrollHeight + (card.kind === "file" || card.kind === "note" ? 24 : 16))));
                  measure.remove();
                }
                if (!selectedCards.has(card.id)) onSelect({ kind: "card", id: card.id });
                setMenu({ kind: "card", card, fitHeight });
              } else if (line && !readOnly) {
                setMenu({ kind: "line", line });
                if (!selectedLines.has(line.id)) onSelect({ kind: "line", id: line.id });
              } else {
                setMenu({ kind: "canvas", position: canvasPosition(clientToWorld({ x: event.clientX, y: event.clientY })) });
              }
            }}
            onDragOver={(event) => {
              if (!readOnly && onDropFiles && event.dataTransfer.types.includes("Files")) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "copy";
              }
            }}
            onDrop={(event) => {
              if (readOnly || !onDropFiles || !event.dataTransfer.files.length) return;
              event.preventDefault();
              onDropFiles(Array.from(event.dataTransfer.files), canvasPosition(clientToWorld({ x: event.clientX, y: event.clientY })));
            }}>
            {!cards.length && <p className="pointer-events-none absolute inset-0 grid place-items-center p-8 text-center text-body text-muted-foreground">{t(($) => $.file_canvas.canvas_view.empty_canvas)}</p>}
            <div className="pointer-events-none absolute inset-0 origin-top-left" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
              <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full overflow-visible">
                <defs>
                  {renderedLines.map(({ gradient, start, end }) => gradient && (
                    <linearGradient key={gradient.id} id={gradient.id} gradientUnits="userSpaceOnUse" x1={start.x} y1={start.y} x2={end.x} y2={end.y}>
                      <stop offset="0%" stopColor={gradient.source} />
                      <stop offset="100%" stopColor={gradient.target} />
                    </linearGradient>
                  ))}
                </defs>
                {[...trees].map(([id, rows]) => {
                  const parent = currentRect(id);
                  if (!parent) return null;
                  const x = parent.x + parent.width;
                  const y = parent.y + parent.height / 2;
                  const trunk = x + folderColumnGap / 2;
                  const top = Math.min(y, ...rows);
                  const bottom = Math.max(y, ...rows);
                  const branches = rows.map((row) => {
                    const radius = Math.sign(y - row) * Math.min(8, Math.abs(y - row));
                    return `M${trunk} ${row + radius} Q${trunk} ${row} ${trunk + 8} ${row} H${x + folderColumnGap}`;
                  });
                  const path = `M${x} ${y} H${trunk} M${trunk} ${Math.min(y, top + 8)} V${Math.max(y, bottom - 8)} ${branches.join(" ")}`;
                  return <path key={id} d={path} vectorEffect="non-scaling-stroke" fill="none" className="stroke-muted-foreground/60" strokeWidth={1.25} strokeDasharray="4 4" strokeLinecap="round" />;
                })}
                {renderedLines.map(({ line, color, path, paint }) => (
                  <g key={line.id}>
                    <path d={path} vectorEffect="non-scaling-stroke" className="project-canvas-branch project-canvas-emphasis"
                      data-color={color ?? undefined} style={paint}
                      data-dimmed={emphasize && !relatedLines.has(line.id) || undefined}
                      data-related={emphasize && relatedLines.has(line.id) || undefined}
                      strokeDasharray={line.style === "dashed" ? "7 5" : undefined} />
                    <path d={path} data-canvas-line={line.id} vectorEffect="non-scaling-stroke" className="project-canvas-line-hit" />
                  </g>
                ))}
                {preview && <path d={preview.path} vectorEffect="non-scaling-stroke" strokeDasharray="5 4" className={selectedPath} />}
                {draft?.kind === "move" && draft.guides.map(({ axis, position, from, to }) => (
                  <line key={axis} x1={axis === "x" ? position : from} x2={axis === "x" ? position : to}
                    y1={axis === "y" ? position : from} y2={axis === "y" ? position : to} vectorEffect="non-scaling-stroke" className="stroke-brand" strokeDasharray="3 3" />
                ))}
              </svg>
              {renderedLines.map(({ line, midpoint }) => {
                const style = { left: midpoint.x, top: midpoint.y };
                const labelClass = "project-canvas-emphasis absolute z-10 max-w-40 -translate-x-1/2 -translate-y-1/2 truncate rounded-md border bg-card px-2 text-caption";
                const dimmed = emphasize && !relatedLines.has(line.id) || undefined;
                return <button key={line.id} type="button" data-canvas-line={line.id} aria-label={line.label || t(($) => $.file_canvas.canvas_view.links)}
                  className={`${labelClass} ${line.label ? "pointer-events-auto" : "pointer-events-none opacity-0 focus-visible:opacity-100"} aria-pressed:bg-accent`}
                  style={style} data-dimmed={line.label ? dimmed : undefined} aria-pressed={selectedLines.has(line.id)}
                  onClick={(event) => { if (event.detail === 0) interaction.selectItem("line", line.id, event.shiftKey); }}>{line.label ?? "·"}</button>;
              })}
              {origin && drop && <>
                <div className="absolute rounded-lg border border-dashed bg-muted/50" style={{ left: origin.x, top: origin.y, width: origin.width, height: origin.height }} />
                <span className="absolute z-30 whitespace-nowrap rounded-md bg-popover px-2 py-1 text-caption text-popover-foreground shadow-surface" style={{ left: drop.x, top: drop.y + drop.height + 6 }}>
                  {t(($) => interaction.keepLink ? $.file_canvas.canvas_view.pin_linked : $.file_canvas.canvas_view.pin_card)}
                </span>
              </>}
              <AnimatePresence initial={false}>
                {cards.map((card) => (
                  <CanvasCardTile key={card.id} projectId={projectId} projectName={projectName} card={card} rect={currentRect(card.id)!}
                    zoom={viewport.zoom} selected={selectedCards.has(card.id)} readOnly={readOnly}
                    dimmed={emphasize && !card.temporary && !relatedCards.has(card.id)} related={emphasize && relatedCards.has(card.id)}
                    folderExpanded={expandedFolders?.has(card.id) ?? false}
                    onToggleFolder={!readOnly && card.kind === "folder" && card.entryId && onToggleFolder ? () => onToggleFolder(card.id) : undefined}
                    connecting={draft?.kind === "connect" || Boolean(interaction.linkSource)} connectionTarget={draft?.kind === "connect" && draft.targetId === card.id}
                    onToggleFollow={card.kind === "sticky-note" && card.attachment ? () => onCommand({ type: "sticky-note.follow", id: card.id, following: !card.attachment!.following }) : undefined}
                    onCopyReference={card.kind === "external-file" && !card.temporary && !readOnly && onCopyReference ? () => onCopyReference(card.id) : undefined}
                    renderAttachMenu={!readOnly && renderAttachMenu ? (edge) => renderAttachMenu(card, edge, () => interaction.startConnection(card.id)) : undefined}
                    onActivate={() => onActivate(card)}
                    onSelect={(additive) => interaction.selectItem("card", card.id, additive)} />
                ))}
              </AnimatePresence>
              {moreFolders.map((row) => (
                <Button key={row.folderId} type="button" variant="ghost" size="sm" data-canvas-controls=""
                  aria-label={t(($) => $.file_canvas.canvas_view.expand_more, { count: row.remaining })}
                  className="pointer-events-auto absolute z-20 h-8 w-[220px] justify-start border border-dashed bg-card/80 px-3 text-caption text-muted-foreground hover:text-foreground"
                  style={rowPosition(row)} onClick={() => onExpandFolderMore?.(row.folderId)}>
                  {t(($) => $.file_canvas.canvas_view.expand_more, { count: row.remaining })}
                </Button>
              ))}
              {locatedFiles.map((row) => (
                <Button key={`${row.folderId}:${row.cardId}`} type="button" variant="ghost" size="sm" data-canvas-controls=""
                  aria-label={t(($) => $.file_canvas.canvas_view.locate_existing_file, { name: row.name })}
                  className="pointer-events-auto absolute z-20 h-10 w-[220px] justify-start border border-dashed bg-card/70 px-3 text-caption text-muted-foreground hover:bg-accent hover:text-foreground"
                  style={rowPosition(row)} onClick={() => onLocateFileCard?.(row.cardId)}>
                  <LocateFixed aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{row.name}</span>
                  <span className="ml-auto shrink-0">{t(($) => $.file_canvas.canvas_view.locate)}</span>
                </Button>
              ))}
              {draft?.kind === "box" && <div aria-hidden="true" className="pointer-events-none absolute z-30 bg-primary/10 outline-solid outline-primary" data-canvas-marquee=""
                style={{ left: draft.rect.x, top: draft.rect.y, width: draft.rect.width, height: draft.rect.height, outlineWidth: 1 / viewport.zoom }} />}
            </div>
            {interaction.linkSource && <div role="status" className="pointer-events-none absolute bottom-14 left-1/2 z-40 -translate-x-1/2 rounded-lg border bg-card px-3 py-2 text-label shadow-surface">
              {t(($) => $.file_canvas.canvas_view.choose_target)}
            </div>}
            <div className="absolute bottom-3 left-3 z-40 flex items-center gap-0.5 rounded-md border bg-card p-0.5 shadow-surface" data-canvas-controls=""
              onContextMenu={(event) => event.stopPropagation()}>
              <Button type="button" variant="ghost" size="icon-sm" title={t(($) => $.file_canvas.zoom_out)} aria-label={t(($) => $.file_canvas.zoom_out)} onClick={() => changeZoom(1 / 1.25)}><Minus aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="sm" className="min-w-12 tabular-nums" title={t(($) => $.file_canvas.reset_zoom)} aria-label={t(($) => $.file_canvas.reset_zoom)} onClick={() => changeZoom()}>{zoomLabel}</Button>
              <Button type="button" variant="ghost" size="icon-sm" title={t(($) => $.file_canvas.zoom_in)} aria-label={t(($) => $.file_canvas.zoom_in)} onClick={() => changeZoom(1.25)}><Plus aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon-sm" title={t(($) => $.file_canvas.fit_canvas)} aria-label={t(($) => $.file_canvas.fit_canvas)} onClick={fit}><Scan aria-hidden="true" /></Button>
              <Button type="button" variant="ghost" size="icon-sm" title={t(($) => $.file_canvas.canvas_view.focus_selection)} aria-label={t(($) => $.file_canvas.canvas_view.focus_selection)}
                disabled={!cardIds.length && !lineIds.length} onClick={() => focusCards(cardIds.length ? cardIds : [...relatedCards])}><LocateFixed aria-hidden="true" /></Button>
            </div>
          </div>
        } />
        <ContextMenuContent className="min-w-56 max-w-xs [&_[role=menuitem]]:min-h-8" finalFocus={() => editingLabel || modalOpen ? false : root.current}>
          {menu?.kind === "line" && !readOnly && <>
            <ContextMenuItem onClick={() => { setEditingLine(menu.line); setEditingLabel(true); }}><Tag aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.line_label)}</ContextMenuItem>
            <ContextMenuSub>
              <ContextMenuSubTrigger><Rows3 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.line_style)}</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuRadioGroup value={menu.line.style ?? "solid"} aria-label={t(($) => $.file_canvas.canvas_view.line_style)}>
                  {CANVAS_LINE_STYLES.map((style) => (
                    <ContextMenuRadioItem key={style} value={style} closeOnClick onClick={() => onCommand({ type: "line.style", id: menu.line.id, style })}>
                      {t(($) => $.file_canvas.canvas_view.line_styles[style])}
                    </ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuItem onClick={() => {
              onCommand({ type: "selection.remove", cardIds: [], lineIds: [menu.line.id] });
              if (selected?.kind === "line" && selected.id === menu.line.id) onSelect(null);
            }}><Unlink aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.remove_link)}</ContextMenuItem>
          </>}
          {menu?.kind === "card" && !readOnly && renderCardMenuItems?.(menu.card, <>
            <ContextMenuItem disabled={readOnly || menu.card.temporary} onClick={() => {
              const rect = rects.get(menu.card.id);
              if (!rect) return;
              const current = new Map(cards.filter((card) => !card.temporary).flatMap((card) => {
                const bounds = rects.get(card.id);
                return bounds ? [[card.id, { card, rect: bounds }] as const] : [];
              }));
              const target = current.get(menu.card.id);
              if (!target) return;
              current.set(menu.card.id, { ...target, rect: { ...target.rect, height: menu.fitHeight } });
              const affected = new Set([menu.card.id]);
              const ordered = [...current.values()].sort((left, right) => left.rect.y - right.rect.y || left.rect.x - right.rect.x);
              if (autoAvoidCollisions) {
                for (const candidate of ordered) {
                  if (candidate.card.id === menu.card.id || candidate.rect.y < target.rect.y) continue;
                  const blockers = [...affected].flatMap((id) => {
                    const blocker = current.get(id)?.rect;
                    if (!blocker || blocker.x >= candidate.rect.x + candidate.rect.width ||
                      blocker.x + blocker.width <= candidate.rect.x || blocker.y + blocker.height <= candidate.rect.y) return [];
                    return [blocker];
                  });
                  if (!blockers.length) continue;
                  const y = Math.max(...blockers.map((blocker) => blocker.y + blocker.height)) + 16;
                  current.set(candidate.card.id, { ...candidate, rect: { ...candidate.rect, y } });
                  affected.add(candidate.card.id);
                }
              }
              const updates = [...affected].flatMap((id) => {
                const original = rects.get(id);
                const next = current.get(id)?.rect;
                const card = current.get(id)?.card;
                if (!original || !next || !card || (original.height === next.height && original.y === next.y)) return [];
                const saved = card.documentPosition ?? card.position;
                return [{ id, size: { width: next.width, height: next.height }, position: { ...saved, y: saved.y + next.y - original.y } }];
              });
              if (updates.length) onCommand({ type: "cards.resize", cards: updates });
            }}><Maximize2 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.fit_size)}</ContextMenuItem>
            {menu.card.size && <ContextMenuItem disabled={readOnly || menu.card.temporary} onClick={() => {
              const size = cardDefaultSize(menu.card.kind, isImageCard(menu.card));
              onCommand({ type: "card.resize", id: menu.card.id, size });
            }}><RotateCcw aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.default_size)}</ContextMenuItem>}
          </>, () => interaction.startConnection(menu.card.id))}
          {menu?.kind === "canvas" && !readOnly && onCreate && <>
            <ContextMenuItem onClick={() => onCreate("note", menu.position)}><Hash aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.new_card)}</ContextMenuItem>
            <ContextMenuItem onClick={() => onCreate("sticky-note", menu.position)}><SquarePen aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.new_sticky_note)}</ContextMenuItem>
            <ContextMenuItem onClick={() => onCreate("url", menu.position)}><Globe aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.add_url)}</ContextMenuItem>
            {onCollapseAll && Boolean(expandedFolders?.size) && <>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={onCollapseAll}><Minimize2 aria-hidden="true" />{t(($) => $.file_canvas.canvas_view.collapse_all)}</ContextMenuItem>
            </>}
          </>}
        </ContextMenuContent>
      </ContextMenu>
      <CanvasLineLabelDialog line={editingLine} open={editingLabel && !readOnly} onClose={() => setEditingLabel(false)} onSave={onCommand} />
    </>
  );
}
