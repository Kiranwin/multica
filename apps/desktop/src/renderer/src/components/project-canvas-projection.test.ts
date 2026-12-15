// @vitest-environment node
import { expect, it } from "vitest";
import type { CanvasCardView, CanvasView } from "../../../shared/project-canvas";
import { projectCanvasView } from "./project-canvas-projection";
import { buildFileIndex } from "./project-file-model";

const folder: CanvasCardView = {
  kind: "folder", id: "folder", fileId: "stable-folder", path: "Plans", name: "Plans", entryId: "plans",
  missing: false, position: { x: 0, y: 0 },
};
const note = (id: string, x: number, y: number): CanvasCardView => ({
  kind: "note", id, text: id, color: null, position: { x, y },
});
const { children } = buildFileIndex([
  { id: "first", parentId: "plans", kind: "image", name: "Diagram.png" },
  { id: "second", parentId: "plans", kind: "text", name: "Notes.txt" },
]);
const view: CanvasView = {
  cards: [folder, note("under-folder", 0, 110), note("under-note", 0, 280), note("elsewhere", 800, 110)],
  lines: [
    { id: "a", sourceId: "under-folder", targetId: "folder", label: null },
    { id: "b", sourceId: "under-folder", targetId: "under-note", label: null },
  ],
};

it("places folder children to the right in one vertical column", () => {
  const result = projectCanvasView(view, null, new Set([folder.id]), children);
  expect(result.cards.slice(0, 4).map((card) => [card.id, card.position.y, card.documentPosition?.y])).toEqual([
    ["folder", 0, undefined], ["under-folder", 110, undefined], ["under-note", 280, undefined], ["elsewhere", 110, undefined],
  ]);
  expect(result.cards.slice(4).map((card) => [card.temporary, card.position])).toEqual([
    [true, { x: 284, y: -94 }], [true, { x: 284, y: 94 }],
  ]);
  expect(result.lines.slice(2)).toEqual(result.cards.slice(4).map(({ id }) => ({
    id: `line:${id}`, sourceId: folder.id, targetId: id, label: null, temporary: true,
  })));
  expect(projectCanvasView(view, null, new Set(), children)).toMatchObject({ cards: view.cards, lines: view.lines, moreFolders: [] });
  expect(view.cards[1]!.position.y).toBe(110);
  expect(view.lines).toHaveLength(2);
});

it("shows ten children at first and exposes the remaining count", () => {
  const entries = Array.from({ length: 12 }, (_, index) => ({
    id: `file-${index + 1}`, parentId: "plans", kind: "document" as const, name: `File ${index + 1}.pdf`,
  }));
  const { children: indexed } = buildFileIndex(entries);
  const firstPage = projectCanvasView({ cards: [folder], lines: [] }, null, new Set([folder.id]), indexed);
  expect(firstPage.cards.filter((card) => card.temporary)).toHaveLength(10);
  expect(firstPage.moreFolders).toEqual([{ folderId: folder.id, x: 284, y: 264, remaining: 2 }]);

  const secondPage = projectCanvasView({ cards: [folder], lines: [] }, null, new Set([folder.id]), indexed, new Map([[folder.id, 20]]));
  expect(secondPage.cards.filter((card) => card.temporary)).toHaveLength(12);
  expect(secondPage.moreFolders).toHaveLength(0);
});

it("expands nested folders independently to the right", () => {
  const entries = [
    { id: "nested", parentId: "plans", kind: "folder" as const, name: "Subfolder" },
    { id: "nested-file", parentId: "nested", kind: "document" as const, name: "Nested.pdf" },
  ];
  const { children: indexed } = buildFileIndex(entries);
  const childFolderId = "child:folder:nested";
  const result = projectCanvasView({ cards: [folder], lines: [] }, null, new Set([folder.id, childFolderId]), indexed);
  const nestedFile = result.cards.find((card) => (card.kind === "file" || card.kind === "folder") && card.name === "Nested.pdf");
  expect(nestedFile?.position.x).toBeGreaterThan(result.cards.find((card) => card.id === childFolderId)!.position.x);
});

it("shows a locator when a directory item already has a formal card", () => {
  const existing: CanvasCardView = {
    kind: "file", id: "formal-file", fileId: "stable-first", path: "Plans/Diagram.png", name: "Diagram.png",
    entryId: "first", fileKind: "image", missing: false, position: { x: 700, y: 120 },
  };
  const result = projectCanvasView({ cards: [folder, existing], lines: [] }, null, new Set([folder.id]), children);
  expect(result.cards.flatMap((card) => card.temporary && card.kind === "file" ? [card.entryId] : [])).toEqual(["second"]);
  expect(result.locatedFiles).toEqual([{ folderId: folder.id, cardId: existing.id, name: "Diagram.png", x: 284, y: -26 }]);
});

it("follows both directions of a branch and keeps unconnected additions for the owning session", () => {
  const next = { ...view, cards: [...view.cards, note("added", 0, 600)] };
  const expanded = new Set([folder.id]);
  const project = (added: string[]) => projectCanvasView(next, { rootId: "under-note", added: new Set(added) }, expanded, children);
  const active = project(["added"]);
  const reopened = project([]);
  expect(active.cards.map(({ id }) => id)).toEqual(["folder", "under-folder", "under-note", "added", "child:folder:first", "child:folder:second"]);
  expect(reopened.cards.map(({ id }) => id)).not.toContain("added");
  expect(reopened.lines).toHaveLength(4);
});
