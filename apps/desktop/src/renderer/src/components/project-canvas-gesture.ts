import { CANVAS_LIMITS, type CanvasSize, type Point } from "../../../shared/project-canvas";
import type { Rect } from "./project-canvas-model";

export interface CanvasViewport extends Point { zoom: number }
export type CanvasEdge = "top" | "right" | "bottom" | "left";
export type CanvasCorner = "nw" | "ne" | "sw" | "se";

export const canvasEdges: readonly CanvasEdge[] = ["top", "right", "bottom", "left"];
export const canvasCorners: readonly CanvasCorner[] = ["nw", "ne", "sw", "se"];
export const defaultViewport: CanvasViewport = { x: 0, y: 0, zoom: 1 };

export const MIN_ZOOM = 0.000001;
export const MAX_ZOOM = 4;
const FIT_PADDING = 48;
const SNAP_DISTANCE = 6;
const SNAP_NEIGHBORHOOD = 120;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function canvasPosition(point: Point): Point {
  const limit = CANVAS_LIMITS.coordinate;
  return { x: clamp(point.x, -limit, limit), y: clamp(point.y, -limit, limit) };
}

export function toWorld(point: Point, view: CanvasViewport): Point {
  return { x: (point.x - view.x) / view.zoom, y: (point.y - view.y) / view.zoom };
}

export function zoomAt(view: CanvasViewport, anchor: Point, requested: number): CanvasViewport {
  const zoom = clamp(requested, MIN_ZOOM, MAX_ZOOM);
  const point = toWorld(anchor, view);
  return { x: anchor.x - point.x * zoom, y: anchor.y - point.y * zoom, zoom };
}

export function fitViewport(rects: Iterable<Rect>, width: number, height: number): CanvasViewport | undefined {
  const bounds = rectBounds(rects);
  if (!bounds || !width || !height) return;
  const zoom = clamp(Math.min((Math.max(1, width - 2 * FIT_PADDING)) / bounds.width, (Math.max(1, height - 2 * FIT_PADDING)) / bounds.height, 1), MIN_ZOOM, 1);
  return centerViewport(bounds, width, height, zoom);
}

export function centerViewport(rect: Rect, width: number, height: number, zoom: number): CanvasViewport {
  return { x: width / 2 - (rect.x + rect.width / 2) * zoom, y: height / 2 - (rect.y + rect.height / 2) * zoom, zoom };
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

export function rectsIntersect(a: Rect, b: Rect, padding = 0) {
  return a.x <= b.x + b.width + padding && a.x + a.width + padding >= b.x &&
    a.y <= b.y + b.height + padding && a.y + a.height + padding >= b.y;
}

export function rectBounds(rects: Iterable<Rect>): Rect | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  if (!Number.isFinite(left)) return;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface AlignmentGuide { axis: "x" | "y"; position: number; from: number; to: number }

export interface MoveOrigin { rect: Rect; documentPosition: Point }

type Axis = "x" | "y";
const extent = { x: "width", y: "height" } as const;

function axisAnchors(rect: Rect, axis: Axis) {
  const size = rect[extent[axis]];
  return [rect[axis], rect[axis] + size / 2, rect[axis] + size];
}

export function snapMovement(
  origins: ReadonlyMap<string, MoveOrigin>, stationary: readonly Rect[], delta: Point, zoom: number,
): { delta: Point; guides: AlignmentGuide[] } {
  const limit = CANVAS_LIMITS.coordinate;
  const min = { x: -Infinity, y: -Infinity };
  const max = { x: Infinity, y: Infinity };
  for (const { documentPosition } of origins.values()) {
    min.x = Math.max(min.x, -limit - documentPosition.x);
    max.x = Math.min(max.x, limit - documentPosition.x);
    min.y = Math.max(min.y, -limit - documentPosition.y);
    max.y = Math.min(max.y, limit - documentPosition.y);
  }
  const adjusted = { x: clamp(delta.x, min.x, max.x), y: clamp(delta.y, min.y, max.y) };
  const guides: AlignmentGuide[] = [];
  const candidates = [...origins.values()].map(({ rect }) => ({ ...rect, x: rect.x + adjusted.x, y: rect.y + adjusted.y }));
  const bounds = rectBounds(candidates);
  if (!bounds) return { delta: adjusted, guides };
  const nearby = stationary.filter((rect) => rectsIntersect(bounds, rect, SNAP_NEIGHBORHOOD / zoom));
  for (const axis of ["x", "y"] as const) {
    const cross = axis === "x" ? "y" : "x";
    let closest = SNAP_DISTANCE / zoom;
    let correction = 0;
    let guide: AlignmentGuide | undefined;
    for (const moving of candidates) {
      const anchors = axisAnchors(moving, axis);
      for (const other of nearby) {
        if (!rectsIntersect(moving, other, SNAP_NEIGHBORHOOD / zoom)) continue;
        for (const position of axisAnchors(other, axis)) {
          for (const anchor of anchors) {
            const offset = position - anchor;
            const snapped = adjusted[axis] + offset;
            if (Math.abs(offset) >= closest || snapped < min[axis] || snapped > max[axis]) continue;
            closest = Math.abs(offset);
            correction = offset;
            guide = { axis, position, from: Math.min(moving[cross], other[cross]), to: Math.max(moving[cross] + moving[extent[cross]], other[cross] + other[extent[cross]]) };
          }
        }
      }
    }
    adjusted[axis] += correction;
    if (guide) guides.push(guide);
  }
  return { delta: adjusted, guides };
}

export function resizeFromCorner(origin: MoveOrigin, corner: CanvasCorner, delta: Point): Rect {
  const { rect, documentPosition } = origin;
  const { max } = CANVAS_LIMITS.size;
  const west = corner.endsWith("w");
  const north = corner.startsWith("n");
  function size(axis: Axis, reverse: boolean) {
    const min = CANVAS_LIMITS.size.min;
    const originalSize = rect[extent[axis]];
    if (!reverse) return clamp(originalSize + delta[axis], min, max);
    const limit = CANVAS_LIMITS.coordinate;
    return clamp(originalSize - delta[axis], Math.max(min, documentPosition[axis] + originalSize - limit),
      Math.min(max, documentPosition[axis] + originalSize + limit));
  }
  const width = size("x", west);
  const height = size("y", north);
  return { width, height, x: west ? rect.x + rect.width - width : rect.x, y: north ? rect.y + rect.height - height : rect.y };
}

export function edgePoint(rect: Rect, edge: CanvasEdge): Point {
  return {
    x: rect.x + rect.width * (edge === "left" ? 0 : edge === "right" ? 1 : 0.5),
    y: rect.y + rect.height * (edge === "top" ? 0 : edge === "bottom" ? 1 : 0.5),
  };
}

export function adjacentCardPosition(source: Rect, edge: CanvasEdge, size: CanvasSize, obstacles: readonly Rect[]): Point {
  const gap = 36;
  const horizontal = edge === "left" || edge === "right";
  const reverse = edge === "left" || edge === "top";
  const axis = horizontal ? "x" : "y";
  const cross = horizontal ? "y" : "x";
  const length = (axis: keyof Point) => axis === "x" ? "width" : "height";
  const outward = reverse ? source[axis] - size[length(axis)] - gap : source[axis] + source[length(axis)] + gap;
  const centered = source[cross] + (source[length(cross)] - size[length(cross)]) / 2;
  const ideal = horizontal ? { x: outward, y: centered } : { x: centered, y: outward };

  function firstFree(along: keyof Point, across: keyof Point, sign: number): Point {
    let distance = sign * ideal[along];
    const blocked = obstacles.flatMap((rect) => {
      if (ideal[across] + size[length(across)] + gap <= rect[across] ||
        ideal[across] >= rect[across] + rect[length(across)] + gap) return [];
      const start = rect[along] - size[length(along)] - gap;
      const end = rect[along] + rect[length(along)] + gap;
      return [sign < 0 ? [-end, -start] as const : [start, end] as const];
    }).sort(([start], [next]) => start - next);
    for (const [start, end] of blocked) {
      if (distance <= start) break;
      distance = Math.max(distance, end);
    }
    return { ...ideal, [along]: distance * sign };
  }

  const distance = (point: Point) => Math.abs(point.x - ideal.x) + Math.abs(point.y - ideal.y);
  const candidates = [firstFree(axis, cross, reverse ? -1 : 1), firstFree(cross, axis, 1), firstFree(cross, axis, -1)];
  const nearest = candidates.filter((point) => Math.max(Math.abs(point.x), Math.abs(point.y)) <= CANVAS_LIMITS.coordinate)
    .sort((a, b) => distance(a) - distance(b))[0];
  return nearest ?? canvasPosition(candidates[0]!);
}

export function facingEdges(from: Rect, to: Rect): [CanvasEdge, CanvasEdge] {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const horizontal = Math.abs(dx) - (from.width + to.width) / 2;
  const vertical = Math.abs(dy) - (from.height + to.height) / 2;
  if ((horizontal >= vertical && horizontal >= 0) || (horizontal < 0 && vertical < 0 && Math.abs(dx) >= Math.abs(dy))) {
    return dx < 0 ? ["left", "right"] : ["right", "left"];
  }
  return dy < 0 ? ["top", "bottom"] : ["bottom", "top"];
}

export function nearestEdge(rect: Rect, point: Point): CanvasEdge {
  const distances = [point.y - rect.y, rect.x + rect.width - point.x, rect.y + rect.height - point.y, point.x - rect.x];
  return canvasEdges[distances.indexOf(Math.min(...distances))]!;
}

function extend(point: Point, edge: CanvasEdge, length: number): Point {
  return {
    x: point.x + (edge === "left" ? -length : edge === "right" ? length : 0),
    y: point.y + (edge === "top" ? -length : edge === "bottom" ? length : 0),
  };
}

export function connectionCurve(start: Point, end: Point, source: CanvasEdge, target?: CanvasEdge) {
  const distance = Math.min(128, Math.hypot(end.x - start.x, end.y - start.y) * 0.42);
  const a = extend(start, source, distance);
  const b = target ? extend(end, target, distance) : end;
  return {
    path: `M${start.x},${start.y} C${a.x},${a.y} ${b.x},${b.y} ${end.x},${end.y}`,
    midpoint: { x: (start.x + 3 * a.x + 3 * b.x + end.x) / 8, y: (start.y + 3 * a.y + 3 * b.y + end.y) / 8 },
  };
}
