import { useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import { layoutDescendants, type CanvasCommand, type Point } from "../../../shared/project-canvas";
import type { CanvasDisplayCard, CanvasDisplayLine, CanvasSelection, ProjectCanvasProps } from "./project-canvas";
import {
  rectFromPoints, rectsIntersect, resizeFromCorner, snapMovement, toWorld,
  type AlignmentGuide, type CanvasCorner, type CanvasEdge, type CanvasViewport, type MoveOrigin,
} from "./project-canvas-gesture";
import type { Rect } from "./project-canvas-model";

const DRAG_THRESHOLD = 4;
const EDGE_ZONE = 44;
const EDGE_SPEED = 780;
const noIds: readonly string[] = [];

export function selectionIds(selection: CanvasSelection | null) {
  if (selection?.kind === "multiple") return { cardIds: selection.cardIds, lineIds: selection.lineIds };
  return {
    cardIds: selection?.kind === "card" ? [selection.id] : noIds,
    lineIds: selection?.kind === "line" ? [selection.id] : noIds,
  };
}

function makeSelection(cardIds: readonly string[], lineIds: readonly string[]): CanvasSelection | null {
  if (!cardIds.length && !lineIds.length) return null;
  if (cardIds.length + lineIds.length > 1) return { kind: "multiple", cardIds, lineIds };
  return cardIds.length ? { kind: "card", id: cardIds[0]! } : { kind: "line", id: lineIds[0]! };
}

function toggleId(ids: readonly string[], id: string) {
  return ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id];
}

interface GestureStart {
  pointerId: number;
  capture: Element;
  start: Point;
  viewport: CanvasViewport;
  offset: Point;
  moved: boolean;
  pan: Point;
}

type Intent =
  | { kind: "pan" }
  | { kind: "box"; previous: CanvasSelection | null }
  | { kind: "move"; origins: ReadonlyMap<string, MoveOrigin>; stationary: readonly Rect[]; click: CanvasSelection | null; roots: Set<string>; branch: boolean; pin?: CanvasDisplayCard }
  | { kind: "resize"; id: string; origin: MoveOrigin; corner: CanvasCorner }
  | { kind: "connect"; id: string; edge: CanvasEdge };
type Gesture = GestureStart & Intent;

type Draft =
  | { kind: "box"; rect: Rect; selected: CanvasSelection | null }
  | { kind: "move"; rects: ReadonlyMap<string, Rect>; delta: Point; guides: AlignmentGuide[]; pin?: CanvasDisplayCard }
  | { kind: "resize"; rects: ReadonlyMap<string, Rect>; rect: Rect }
  | { kind: "connect"; id: string; edge: CanvasEdge; point: Point; targetId?: string };

type Edit = Extract<Draft, { kind: "move" | "resize" }>;

function pointAt(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY };
}

function sameRect(a: Rect | undefined, b: Rect) {
  return a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function useCanvasInteraction({
  cards, lines, rects, viewport, setViewport, selected, readOnly, onSelect, onActivate, onCommand, onRemove, history, onPin,
}: Pick<ProjectCanvasProps, "selected" | "readOnly" | "onSelect" | "onActivate" | "onCommand" | "onRemove" | "history" | "onPin"> & {
  cards: ReadonlyMap<string, CanvasDisplayCard>;
  lines: readonly CanvasDisplayLine[];
  rects: ReadonlyMap<string, Rect>;
  viewport: CanvasViewport;
  setViewport: (view: CanvasViewport) => void;
}) {
  const gesture = useRef<Gesture>(null);
  const edgeFrame = useRef<number>(null);
  const lastPointer = useRef<{ point: Point; root: HTMLDivElement; target: Element }>(null);
  const space = useRef<{ dragged: boolean }>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [linkSource, setLinkSource] = useState<string>();
  const [keepLink, setKeepLink] = useState(false);
  const [panning, setPanning] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const [pending, setPending] = useState<Edit>();
  const byLine = useMemo(() => new Map(lines.map((line) => [line.id, line])), [lines]);
  const edit = pending && [...pending.rects].some(([id, rect]) => !sameRect(rects.get(id), rect)) ? pending : undefined;

  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId === gesture.current?.pointerId) cancelGesture();
  }

  function release(active: Gesture) {
    gesture.current = null;
    if (edgeFrame.current !== null) cancelAnimationFrame(edgeFrame.current);
    edgeFrame.current = null;
    lastPointer.current = null;
    if (active.capture.hasPointerCapture?.(active.pointerId)) active.capture.releasePointerCapture(active.pointerId);
    setPanning(false);
    setDraft(undefined);
  }

  function cancelGesture() {
    const active = gesture.current;
    if (!active) return;
    if (active.kind === "pan") setViewport(active.viewport);
    release(active);
  }

  function releaseSpace() {
    space.current = null;
    setSpaceHeld(false);
  }

  useEffect(() => {
    function blur() {
      const active = gesture.current;
      if (active) release(active);
      releaseSpace();
    }
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("blur", blur);
      if (edgeFrame.current !== null) cancelAnimationFrame(edgeFrame.current);
    };
  }, []);

  function startConnection(id: string) {
    onSelect({ kind: "card", id });
    setLinkSource(id);
  }

  function finishConnection(card?: CanvasDisplayCard) {
    if (!linkSource) return;
    setLinkSource(undefined);
    if (readOnly || !cards.has(linkSource) || !card || card.temporary || card.id === linkSource) return;
    onCommand({ type: "line.add", id: crypto.randomUUID(), sourceId: linkSource, targetId: card.id, label: null });
  }

  function selectItem(kind: "line" | "card", id: string, additive: boolean) {
    const { cardIds, lineIds } = selectionIds(selected);
    onSelect(additive ? kind === "card" ? makeSelection(toggleId(cardIds, id), lineIds) : makeSelection(cardIds, toggleId(lineIds, id)) : { kind, id });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current || (event.button !== 0 && event.button !== 1)) return;
    const target = event.target as Element;
    const root = event.currentTarget;
    if (!root.contains(target) || target.closest("[data-canvas-controls]")) return;
    const cardElement = target.closest<HTMLElement>("[data-canvas-card]");
    const card = cards.get(cardElement?.dataset.canvasCard ?? "");
    if (linkSource && cards.has(linkSource) && event.button === 0 && !space.current) {
      event.preventDefault();
      finishConnection(card);
      return;
    }
    const lineElement = target.closest("[data-canvas-line]");
    const line = byLine.get(lineElement?.getAttribute("data-canvas-line") ?? "");
    const handle = target.closest<HTMLElement>("[data-canvas-handle]");
    const corner = target.closest<HTMLElement>("[data-canvas-corner]");
    const rect = card && rects.get(card.id);
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    const { cardIds } = selectionIds(selected);
    let intent: Intent | undefined;
    if (event.button === 1 || space.current) {
      if (space.current) space.current.dragged = true;
      intent = { kind: "pan" };
      setPanning(true);
    } else if (card && rect) {
      const wasSelected = cardIds.includes(card.id);
      const canEdit = !readOnly && !card.temporary && !pending;
      if (canEdit && handle) {
        intent = { kind: "connect", id: card.id, edge: handle.dataset.canvasHandle as CanvasEdge };
      } else if (canEdit && corner && wasSelected) {
        intent = { kind: "resize", id: card.id, origin: { rect, documentPosition: card.documentPosition ?? card.position }, corner: corner.dataset.canvasCorner as CanvasCorner };
      } else if (event.metaKey || event.ctrlKey || (!canEdit && !(card.temporary && onPin && !readOnly && !pending))) {
        selectItem("card", card.id, additive && !card.temporary);
      } else {
        const branch = event.shiftKey && !card.temporary;
        if (!wasSelected && !branch) onSelect({ kind: "card", id: card.id });
        const roots = new Set(wasSelected && !branch && !card.temporary ? cardIds : [card.id]);
        const ids = layoutDescendants(cards.values(), roots, branch);
        // Projection emits each directory parent before its children.
        if (!card.temporary) {
          for (const row of cards.values()) {
            if (row.directoryParentId && ids.has(row.directoryParentId)) ids.add(row.id);
          }
        }
        const origins = new Map<string, MoveOrigin>();
        const stationary: Rect[] = [];
        for (const [id, bounds] of rects) {
          const item = cards.get(id);
          if (ids.has(id) && item) origins.set(id, { rect: bounds, documentPosition: item.documentPosition ?? item.position });
          else stationary.push(bounds);
        }
        const click = wasSelected && selected?.kind === "multiple" ? { kind: "card" as const, id: card.id } : null;
        if (card.temporary) setKeepLink(event.shiftKey);
        intent = { kind: "move", origins, stationary, roots, branch, click, pin: card.temporary ? card : undefined };
      }
    } else if (line) {
      if (!line.temporary) selectItem("line", line.id, additive);
    } else {
      intent = { kind: "box", previous: additive ? selected : null };
      if (!additive) onSelect(null);
    }
    event.preventDefault();
    const focus = intent?.kind === "pan" ? root : target.closest<HTMLButtonElement>("button[data-canvas-line]") ?? cardElement?.querySelector("button");
    (focus ?? root).focus({ preventScroll: true });
    if (!intent) return;
    const capture = intent.kind === "move" ? (focus ?? root) : root;
    const bounds = root.getBoundingClientRect();
    gesture.current = { ...intent, pointerId: event.pointerId, capture, start: pointAt(event), viewport, offset: { x: bounds.left, y: bounds.top }, moved: false, pan: { x: 0, y: 0 } };
    capture.setPointerCapture?.(event.pointerId);
  }

  function calculate(active: Gesture, pointer: NonNullable<typeof lastPointer.current>): Draft | undefined {
    const { start, viewport: view, offset } = active;
    const screenDelta = { x: pointer.point.x - start.x, y: pointer.point.y - start.y };
    if (!active.moved && Math.hypot(screenDelta.x, screenDelta.y) < DRAG_THRESHOLD) return;
    active.moved = true;
    const delta = { x: (screenDelta.x - active.pan.x) / view.zoom, y: (screenDelta.y - active.pan.y) / view.zoom };
    const point = toWorld({ x: pointer.point.x - offset.x - active.pan.x, y: pointer.point.y - offset.y - active.pan.y }, view);
    switch (active.kind) {
      case "pan":
        setViewport({ ...view, x: view.x + screenDelta.x, y: view.y + screenDelta.y });
        return;
      case "box": {
        const rect = rectFromPoints(toWorld({ x: start.x - offset.x, y: start.y - offset.y }, view), point);
        const { cardIds, lineIds } = selectionIds(active.previous);
        const ids = new Set(cardIds);
        for (const [id, cardRect] of rects) {
          if (!cards.get(id)?.temporary && rectsIntersect(rect, cardRect)) ids.add(id);
        }
        return { kind: "box", rect, selected: makeSelection([...ids], lineIds) };
      }
      case "move": {
        const snapped = snapMovement(active.origins, active.stationary, delta, view.zoom);
        const bounds = new Map<string, Rect>();
        for (const [id, { rect }] of active.origins) bounds.set(id, { ...rect, x: rect.x + snapped.delta.x, y: rect.y + snapped.delta.y });
        return { kind: "move", rects: bounds, pin: active.pin, ...snapped };
      }
      case "resize": {
        const rect = resizeFromCorner(active.origin, active.corner, delta);
        return { kind: "resize", rect, rects: new Map([[active.id, rect]]) };
      }
      case "connect": {
        const hit = document.elementFromPoint ? document.elementFromPoint(pointer.point.x, pointer.point.y) : pointer.target;
        const element = hit?.closest<HTMLElement>("[data-canvas-card]");
        const id = element?.dataset.canvasCard;
        const target = id && pointer.root.contains(element) ? cards.get(id) : undefined;
        const valid = target && !target.temporary && target.id !== active.id;
        return { kind: "connect", id: active.id, edge: active.edge, point, targetId: valid ? target.id : undefined };
      }
    }
  }

  function edgeVelocity(position: number, start: number, end: number) {
    const zone = Math.min(EDGE_ZONE, (end - start) / 2);
    if (zone <= 0 || position < start - zone || position > end + zone) return 0;
    if (position < start + zone) return Math.min(1, (start + zone - position) / zone) ** 2;
    if (position > end - zone) return -(Math.min(1, (position - end + zone) / zone) ** 2);
    return 0;
  }

  function edgeMotion({ point, root }: NonNullable<typeof lastPointer.current>) {
    const { left, right, top, bottom } = root.getBoundingClientRect();
    return { x: edgeVelocity(point.x, left, right), y: edgeVelocity(point.y, top, bottom) };
  }

  function startEdgePan(active: Gesture, pointer: NonNullable<typeof lastPointer.current>) {
    if ((active.kind !== "move" && active.kind !== "connect") || !active.moved || edgeFrame.current !== null) return;
    const velocity = edgeMotion(pointer);
    if (!velocity.x && !velocity.y) return;
    let previous = performance.now();
    function frame(time: number) {
      edgeFrame.current = null;
      const last = lastPointer.current;
      if (gesture.current !== active || !last) return;
      const velocity = edgeMotion(last);
      if (!velocity.x && !velocity.y) return;
      const distance = EDGE_SPEED * Math.max(0, Math.min(time - previous, 32)) / 1000;
      previous = time;
      active.pan.x += velocity.x * distance;
      active.pan.y += velocity.y * distance;
      const next = calculate(active, last);
      const view = active.viewport;
      setViewport({ ...view, x: view.x + active.pan.x, y: view.y + active.pan.y });
      if (next) setDraft(next);
      edgeFrame.current = requestAnimationFrame(frame);
    }
    edgeFrame.current = requestAnimationFrame(frame);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    const pointer = { point: pointAt(event), root: event.currentTarget, target: event.target as Element };
    if (active.kind === "move" && active.pin) setKeepLink(event.shiftKey);
    lastPointer.current = pointer;
    const next = calculate(active, pointer);
    if (next) setDraft(next);
    startEdgePan(active, pointer);
  }

  function saveEdit(next: Edit, command: CanvasCommand) {
    const result = onCommand(command);
    if (result) {
      setPending(next);
      void result.then(() => setPending(undefined), () => setPending(undefined));
    }
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current;
    if (!active || event.pointerId !== active.pointerId) return;
    const next = calculate(active, { point: pointAt(event), root: event.currentTarget, target: event.target as Element });
    release(active);
    if (active.kind === "move" && !active.moved) {
      if (active.branch) selectItem("card", [...active.roots][0]!, true);
      else if (active.click) onSelect(active.click);
    }
    if (next?.kind === "box") onSelect(next.selected);
    if (readOnly) return;
    if (next?.kind === "move" && active.kind === "move" && (next.delta.x || next.delta.y)) {
      if (active.pin) {
        const drop = next.rects.get(active.pin.id);
        if (drop && !active.stationary.some((rect) => rectsIntersect(rect, drop))) {
          onPin?.(active.pin, { x: drop.x, y: drop.y }, event.shiftKey);
        }
        return;
      }
      const moves = [...active.origins].filter(([id]) => active.roots.has(id)).map(([id, { documentPosition }]) => ({
        id, position: { x: documentPosition.x + next.delta.x, y: documentPosition.y + next.delta.y },
      }));
      if (moves.length && moves.every(({ id }) => cards.has(id) && !cards.get(id)?.temporary)) {
        saveEdit(next, { type: "cards.move", moves, ...(active.branch && { includeBranch: true }) });
      }
    }
    if (next?.kind === "resize" && active.kind === "resize" && !sameRect(active.origin.rect, next.rect) && cards.has(active.id)) {
      const { x, y, width, height } = next.rect;
      const origin = active.origin;
      const position = { x: origin.documentPosition.x + (x - origin.rect.x), y: origin.documentPosition.y + (y - origin.rect.y) };
      saveEdit(next, { type: "card.resize", id: active.id, size: { width, height }, position });
    }
    if (next?.kind === "connect" && next.targetId && cards.has(next.id)) {
      const { id, targetId } = next;
      if (lines.some((line) => !line.temporary && ((line.sourceId === id && line.targetId === targetId) || (line.sourceId === targetId && line.targetId === id)))) return;
      onCommand({ type: "line.add", id: crypto.randomUUID(), sourceId: id, targetId, label: null });
    }
  }

  function keyboardTarget(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as Element;
    return event.currentTarget.contains(target) && (target === event.currentTarget || target.matches("[data-canvas-card-button], button[data-canvas-line]"));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!keyboardTarget(event)) return;
    if (event.key === "Shift") setKeepLink(true);
    if (event.key === "Escape" && linkSource) {
      event.preventDefault();
      event.stopPropagation();
      setLinkSource(undefined);
      return;
    }
    if (!gesture.current && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      const focused = (event.target as Element).closest<HTMLElement>("[data-canvas-card]")?.dataset.canvasCard;
      const id = focused ?? (selected?.kind === "card" ? selected.id : undefined);
      const card = id && cards.get(id);
      if (card && event.key === "Enter") {
        event.preventDefault();
        if (!event.repeat) {
          if (linkSource) finishConnection(card);
          else onActivate(card);
        }
        return;
      }
      if (card && !card.temporary && !readOnly && event.key.toLowerCase() === "l") {
        event.preventDefault();
        if (!event.repeat) startConnection(card.id);
        return;
      }
    }
    if (!readOnly && !gesture.current && !event.altKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
      if (history) {
        event.preventDefault();
        if (!event.repeat && (event.shiftKey ? history.canRedo : history.canUndo)) {
          void onCommand({ type: event.shiftKey ? "history.redo" : "history.undo" });
        }
      }
    } else if (event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      if (!event.repeat && !space.current) {
        space.current = { dragged: !!gesture.current };
        setSpaceHeld(true);
      }
    } else if (event.key === "Escape" && (gesture.current || space.current)) {
      event.preventDefault();
      event.stopPropagation();
      cancelGesture();
      releaseSpace();
    } else if ((event.key === "Delete" || event.key === "Backspace") && !event.altKey && !readOnly && !gesture.current) {
      const { cardIds, lineIds } = selectionIds(selected);
      const removableCards = cardIds.filter((id) => cards.has(id) && !cards.get(id)?.temporary);
      const removableLines = lineIds.filter((id) => byLine.has(id) && !byLine.get(id)?.temporary);
      if (!removableCards.length && !removableLines.length) return;
      event.preventDefault();
      if (!event.repeat) {
        if (onRemove) onRemove(removableCards, removableLines);
        else {
          onCommand({ type: "selection.remove", cardIds: removableCards, lineIds: removableLines });
          onSelect(null);
        }
      }
    }
  }

  function onKeyUp(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Shift") setKeepLink(false);
    if (event.key !== " " || !space.current) return;
    const { dragged } = space.current;
    releaseSpace();
    if (!keyboardTarget(event)) return;
    event.preventDefault();
    if (dragged) return;
    const { cardIds, lineIds } = selectionIds(selected);
    const focused = (event.target as Element).closest<HTMLElement>("[data-canvas-card]")?.dataset.canvasCard;
    const id = focused ?? (cardIds.length === 1 && !lineIds.length ? cardIds[0] : undefined);
    const card = id ? cards.get(id) : undefined;
    if (card && card.kind !== "note") onActivate(card);
  }

  return {
    draft, edit, panning, keepLink, startConnection, linkSource: linkSource && cards.has(linkSource) ? linkSource : undefined, spaceHeld, selectItem, gesture,
    handlers: {
      onPointerDown, onPointerMove, onPointerUp,
      onPointerCancel: cancelPointer, onLostPointerCapture: cancelPointer,
      onKeyDown, onKeyUp,
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        releaseSpace();
      },
    },
  };
}
