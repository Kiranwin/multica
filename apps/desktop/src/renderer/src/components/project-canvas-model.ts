import { PALETTE_PRESETS } from "@multica/core/appearance";
import { CANVAS_COLORS, CANVAS_COMPACT_CARD_SIZE, CANVAS_LIMITS, type CanvasCardView, type CanvasColor, type CanvasSize, type Point } from "../../../shared/project-canvas";

export const canvasColors: Readonly<Record<(typeof CANVAS_COLORS)[number], string>> = {
  blue: `var(--palette-blue, ${PALETTE_PRESETS.blue})`,
  green: `var(--palette-green, ${PALETTE_PRESETS.green})`,
  amber: `var(--palette-yellow, ${PALETTE_PRESETS.yellow})`,
  orange: `var(--palette-orange, ${PALETTE_PRESETS.orange})`,
  red: `var(--palette-red, ${PALETTE_PRESETS.red})`,
  pink: `var(--palette-pink, ${PALETTE_PRESETS.pink})`,
  purple: `var(--palette-purple, ${PALETTE_PRESETS.purple})`,
  indigo: `var(--palette-indigo, ${PALETTE_PRESETS.indigo})`,
  cyan: `var(--palette-teal, ${PALETTE_PRESETS.teal})`,
  gray: `var(--palette-gray, ${PALETTE_PRESETS.gray})`,
};

export function canvasColorValue(color: CanvasColor): string {
  return CANVAS_COLORS.some((preset) => preset === color) ? canvasColors[color as (typeof CANVAS_COLORS)[number]] : color;
}

export interface Rect extends Point, CanvasSize {}

export function isImageCard(card: CanvasCardView): card is Extract<CanvasCardView, { kind: "file"; fileKind: "image" }> {
  return card.kind === "file" && card.fileKind === "image";
}

export function cardName(card: CanvasCardView, projectName: string): string {
  switch (card.kind) {
    case "project-title": return projectName;
    case "note": return card.text;
    case "sticky-note": return card.title;
    case "external-file":
    case "external-folder": return card.name;
    case "url": return card.title;
    default: return card.name;
  }
}

export function cardDefaultSize(kind: CanvasCardView["kind"], image = false): CanvasSize {
  if (image) return { width: 200, height: 176 };
  if (kind === "project-title") return { width: 272, height: 84 };
  if (kind === "sticky-note") return { width: 220, height: 120 };
  return CANVAS_COMPACT_CARD_SIZE;
}

export function cardRect(card: CanvasCardView, expandedWidth?: number, fullFileNames = false): Rect {
  const image = isImageCard(card);
  const size = card.size;
  const defaults = cardDefaultSize(card.kind, image);
  if (size) return { ...card.position, ...size };
  const width = Math.max(defaults.width, expandedWidth ?? 0);
  const height = fullFileNames && (card.kind === "file" || card.kind === "folder")
    ? Math.max(defaults.height, estimateFileNameHeight(card.name, width))
    : defaults.height;
  return { ...card.position, width, height };
}

function estimateFileNameHeight(name: string, width: number) {
  const availableWidth = Math.max(40, width - 56);
  let rows = 1;
  let rowWidth = 0;
  for (const character of name) {
    const characterWidth = /[\p{Script=Han}\p{Extended_Pictographic}]/u.test(character) ? 14 : 7;
    if (character === "\n" || rowWidth + characterWidth > availableWidth) {
      rows++;
      rowWidth = character === "\n" ? 0 : characterWidth;
    } else {
      rowWidth += characterWidth;
    }
  }
  return Math.min(CANVAS_LIMITS.size.max, rows * 18 + 12);
}

export function nextCardPosition(cards: readonly CanvasCardView[]): Point {
  const bottom = cards.reduce((y, card) => {
    const rect = cardRect(card);
    return Math.max(y, rect.y + rect.height);
  }, 8);
  return { x: 32, y: Math.min(bottom + 24, CANVAS_LIMITS.coordinate) };
}
