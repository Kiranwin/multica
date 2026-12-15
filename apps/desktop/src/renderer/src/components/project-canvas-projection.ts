import { layoutParent, type CanvasView } from "../../../shared/project-canvas";
import type { ProjectFileEntry } from "../../../shared/project-files";
import type { CanvasDisplayCard, CanvasDisplayLine } from "./project-canvas";
import { cardRect, type Rect } from "./project-canvas-model";

export interface CanvasBranch {
  rootId: string;
  added: ReadonlySet<string>;
}

export interface FolderMoreAction {
  folderId: string;
  x: number;
  y: number;
  remaining: number;
}

export interface FolderLocatedAction {
  folderId: string;
  cardId: string;
  name: string;
  x: number;
  y: number;
}

function connectedCards(view: CanvasView, rootId: string) {
  const neighbors = new Map<string, string[]>();
  for (const { sourceId, targetId } of view.lines) {
    for (const [from, to] of [[sourceId, targetId], [targetId, sourceId]] as const) {
      const adjacent = neighbors.get(from);
      if (adjacent) adjacent.push(to);
      else neighbors.set(from, [to]);
    }
  }
  const visited = new Set([rootId]);
  for (const id of visited) {
    for (const neighbor of neighbors.get(id) ?? []) visited.add(neighbor);
  }
  return visited;
}

export const folderColumnGap = 64;
const rowGap = 12;
export const folderPageSize = 10;

function childCard(parent: Extract<CanvasDisplayCard, { kind: "folder" }>, entry: ProjectFileEntry): CanvasDisplayCard {
  const base = {
    id: `child:${parent.id}:${entry.id}`, position: { x: 0, y: 0 }, temporary: true as const, directoryParentId: parent.id,
    fileId: entry.id, path: `${parent.path}/${entry.name}`, name: entry.name, entryId: entry.id, missing: false,
  };
  return entry.kind === "folder" ? { ...base, kind: "folder" } : { ...base, kind: "file", fileKind: entry.kind, modifiedAt: entry.modifiedAt };
}

// Find the nearest free vertical interval in this column, including negative world coordinates.
function freeTop(area: Rect, obstacles: readonly Rect[]) {
  const nearby = obstacles.filter((rect) => rect.x < area.x + area.width + rowGap && rect.x + rect.width + rowGap > area.x)
    .sort((a, b) => a.y - b.y);
  let below = area.y;
  for (const rect of nearby) {
    if (rect.y >= below + area.height + rowGap) break;
    below = Math.max(below, rect.y + rect.height + rowGap);
  }
  if (below === area.y) return below;
  let above = area.y;
  for (const rect of nearby.reverse()) {
    if (rect.y + rect.height + rowGap > above) above = Math.min(above, rect.y - area.height - rowGap);
  }
  return below - area.y <= area.y - above ? below : above;
}

export function projectCanvasView(
  view: CanvasView,
  branch: CanvasBranch | null,
  expanded: ReadonlySet<string>,
  children: ReadonlyMap<string | null, readonly ProjectFileEntry[]>,
  visibleCounts: ReadonlyMap<string, number> = new Map(),
  fullNames = false,
): { cards: readonly CanvasDisplayCard[]; lines: readonly CanvasDisplayLine[]; moreFolders: readonly FolderMoreAction[]; locatedFiles: readonly FolderLocatedAction[] } {
  const connected = branch && connectedCards(view, branch.rootId);
  const formal = branch ? view.cards.filter(({ id }) => connected?.has(id) || branch.added.has(id)) : view.cards;
  const visible = new Set(formal.map(({ id }) => id));
  const lines: CanvasDisplayLine[] = branch ? view.lines.filter(({ sourceId, targetId }) => visible.has(sourceId) && visible.has(targetId)) : [...view.lines];
  const cards: CanvasDisplayCard[] = [...formal];
  const moreFolders: FolderMoreAction[] = [];
  const locatedFiles: FolderLocatedAction[] = [];
  const formalFiles = new Map(view.cards.filter((card) => card.kind === "file" || card.kind === "folder").map((card) => [card.entryId, card]));
  const queue = formal.filter((card): card is Extract<CanvasDisplayCard, { kind: "folder" }> =>
    card.kind === "folder" && Boolean(card.entryId) && expanded.has(card.id));
  if (!queue.length) return { cards, lines, moreFolders, locatedFiles };
  const flexible = formal.filter((card) => layoutParent(card)?.following && !expanded.has(card.id));
  const movable = new Set(flexible.map((card) => card.id));
  const occupied = formal.filter((card) => !movable.has(card.id)).map((card) => cardRect(card, undefined, fullNames));
  const fixedCount = occupied.length;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

  while (queue.length) {
    const parent = queue.shift()!;
    const entries = [...(children.get(parent.entryId!) ?? [])].sort((left, right) => {
      if (left.kind === "folder" && right.kind !== "folder") return -1;
      if (left.kind !== "folder" && right.kind === "folder") return 1;
      return collator.compare(left.name, right.name);
    });
    if (!entries.length) continue;

    const count = Math.min(entries.length, visibleCounts.get(parent.id) ?? folderPageSize);
    const rows = entries.slice(0, count).map((entry) => {
      const child = childCard(parent, entry);
      const existing = formalFiles.get(entry.id);
      return { child, existing, entry, height: existing ? 40 : cardRect(child, undefined, fullNames).height };
    });
    const height = rows.reduce((total, row) => total + row.height + rowGap, 0) + (count < entries.length ? 32 : -rowGap);
    const source = cardRect(parent, undefined, fullNames);
    const x = source.x + source.width + folderColumnGap;
    const group = { x, y: source.y + (source.height - height) / 2, width: 220, height };
    group.y = freeTop(group, occupied);
    occupied.push(group);
    let y = group.y;
    for (const { child, existing, entry, height } of rows) {
      if (existing) {
        locatedFiles.push({ folderId: parent.id, cardId: existing.id, name: entry.name, x, y });
      } else {
        child.position = { x, y };
        cards.push(child);
        lines.push({ id: `line:${child.id}`, sourceId: parent.id, targetId: child.id, label: null, temporary: true });
        if (child.kind === "folder" && expanded.has(child.id)) queue.push(child);
      }
      y += height + rowGap;
    }
    if (count < entries.length) moreFolders.push({ folderId: parent.id, x, y, remaining: entries.length - count });
  }
  const groups = occupied.slice(fixedCount);
  for (const card of flexible) {
    const rect = cardRect(card, undefined, fullNames);
    if (freeTop(rect, groups) === rect.y) {
      occupied.push(rect);
      continue;
    }
    const y = freeTop(rect, occupied);
    const moved = { ...rect, y };
    occupied.push(moved);
    groups.push(moved);
    cards[cards.indexOf(card)] = { ...card, position: { x: rect.x, y }, documentPosition: card.position };
  }
  return { cards, lines, moreFolders, locatedFiles };
}
