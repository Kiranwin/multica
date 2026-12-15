import { createStore } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "@multica/core/platform";
import { MIN_ZOOM, MAX_ZOOM, type CanvasViewport } from "../components/project-canvas-gesture";

interface Navigation {
  expanded: string[];
  counts: [string, number][];
  viewport?: CanvasViewport;
}

function validView(value: unknown): value is Navigation {
  if (!value || typeof value !== "object") return false;
  const { expanded, counts, viewport } = value as Partial<Navigation>;
  return Array.isArray(expanded) && expanded.every((id) => typeof id === "string") &&
    Array.isArray(counts) && counts.every((pair) => Array.isArray(pair) && typeof pair[0] === "string" &&
      Number.isSafeInteger(pair[1]) && pair[1] > 0) &&
    (viewport === undefined || (viewport !== null && Number.isFinite(viewport.x) && Number.isFinite(viewport.y) &&
      Number.isFinite(viewport.zoom) && viewport.zoom >= MIN_ZOOM && viewport.zoom <= MAX_ZOOM));
}

export function createCanvasViewStore(scope: string) {
  return createStore<Navigation>()(persist<Navigation>(() => ({ expanded: [], counts: [] }), {
    name: `multica-canvas-view:${scope}`,
    storage: createJSONStorage(() => defaultStorage),
    merge: (saved, initial) => validView(saved) ? saved : initial,
  }));
}
