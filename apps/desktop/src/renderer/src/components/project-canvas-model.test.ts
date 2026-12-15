// @vitest-environment node
import { expect, it } from "vitest";
import type { CanvasCardView } from "../../../shared/project-canvas";
import { cardDefaultSize, cardRect } from "./project-canvas-model";

const position = { x: 20, y: 30 };

it("uses consistent compact dimensions for ordinary cards and preserves special defaults", () => {
  const file: CanvasCardView = { id: "file", kind: "file", fileKind: "document", fileId: "source", path: "Report.docx", name: "Report.docx", entryId: "entry", missing: false, position };
  const folder: CanvasCardView = { id: "folder", kind: "folder", fileId: "folder-source", path: "Plans", name: "Plans", entryId: "folder-entry", missing: false, position };
  const url: CanvasCardView = { id: "url", kind: "url", title: "Reference", url: "https://example.com/", position };
  const note: CanvasCardView = { id: "note", kind: "note", text: "Topic", color: null, position };
  const sticky: CanvasCardView = { id: "sticky", kind: "sticky-note", title: "Note", text: "Text", color: null, position };

  expect([cardRect(file), cardRect(folder), cardRect(url), cardRect(note)].map(({ width, height }) => [width, height]))
    .toEqual([[220, 40], [220, 40], [220, 40], [220, 40]]);
  expect(cardDefaultSize("project-title")).toEqual({ width: 272, height: 84 });
  expect(cardRect({ ...file, fileKind: "image" })).toEqual({ ...position, width: 200, height: 176 });
  expect(cardRect(sticky)).toEqual({ ...position, width: 220, height: 120 });
});

it("fits long file names vertically at the selected width", () => {
  const file: CanvasCardView = {
    id: "file", kind: "file", fileKind: "document", fileId: "source", path: "Report.docx",
    name: "外置智能滤油装置完整设计说明书.docx", entryId: "entry", missing: false, position,
  };

  expect(cardRect(file, undefined, true).width).toBe(220);
  expect(cardRect(file, undefined, true).height).toBeGreaterThan(40);
});
