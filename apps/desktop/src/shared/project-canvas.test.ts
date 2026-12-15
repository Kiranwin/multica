// @vitest-environment node
import { expect, it } from "vitest";
import { applyCanvasCommand, emptyCanvasDocument, normalizeCanvasUrl, parseCanvasDocument, type CanvasCard, type CanvasCommand, type CanvasDocument } from "./project-canvas";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const [a, b, c, d, line, secondLine, file] = Array.from({ length: 7 }, (_, i) => id(i + 1)) as [string, string, string, string, string, string, string];
const position = { x: -20, y: 70 };
const note = (id: string): CanvasCard => ({ kind: "note", id, position, text: "plain text", color: null });
const connected = (): CanvasDocument => ({
  ...emptyCanvasDocument(),
  cards: [note(a), note(b), note(c), note(d)],
  lines: [
    { id: line, sourceId: a, targetId: b, label: null },
    { id: secondLine, sourceId: c, targetId: d, label: "unrelated" },
  ],
});

it("updates and removes a selection by ID, preserving hidden cards and their connections", () => {
  const document = connected();
  const moved = applyCanvasCommand(document, { type: "cards.move", moves: [{ id: a, position: { x: 420, y: 17 } }, { id: b, position }] });
  expect(moved).toMatchObject({ ok: true, document: { cards: [{ id: a, position: { x: 420, y: 17 } }, note(b), note(c), note(d)], lines: document.lines } });
  expect(applyCanvasCommand(document, { type: "selection.remove", cardIds: [a, b], lineIds: [] })).toEqual({
    ok: true, document: { ...document, cards: [note(c), note(d)], lines: [document.lines[1]] },
  });
  expect(applyCanvasCommand(document, { type: "cards.move", moves: [{ id: a, position }, { id: file, position }] })).toEqual({ ok: false, error: "missing_card" });
  expect(document.cards[0]?.position).toEqual(position);
});

it("validates endpoints and treats reverse connections as duplicates", () => {
  const document = connected();
  const add = { type: "line.add", id: file, sourceId: b, targetId: a, label: "reverse" } as const;
  expect(applyCanvasCommand(document, add)).toEqual({ ok: false, error: "duplicate_line" });
  expect(applyCanvasCommand(document, { ...add, targetId: b })).toEqual({ ok: false, error: "invalid_command" });
  expect(applyCanvasCommand(document, { ...add, targetId: file })).toEqual({ ok: false, error: "missing_card" });
  expect(applyCanvasCommand(document, { type: "line.edit", id: line, label: "renamed" })).toMatchObject({
    ok: true, document: { lines: [{ id: line, sourceId: a, targetId: b, label: "renamed" }, document.lines[1]] },
  });
});

it("deduplicates file cards by stable ID and resizes every card type", () => {
  const document = emptyCanvasDocument();
  const command = { type: "file.add", id: a, entryId: "scan-one", position } as const;
  const resolveImage = () => ({ fileId: file, path: "drawings/panel.png", kind: "image" as const });
  const image = applyCanvasCommand(document, command, resolveImage);
  if (!image.ok) throw new Error(image.error);
  const repeat = applyCanvasCommand(image.document, { ...command, id: b, entryId: "scan-two", position: { x: 10, y: 10 } }, resolveImage);
  expect(repeat).toEqual({ ok: true, document: image.document, cardId: a });
  const resize = { type: "card.resize", id: a, size: { width: 280, height: 240 } } as const;
  expect(applyCanvasCommand(image.document, resize)).toMatchObject({ ok: true, document: { cards: [{ size: resize.size }] } });
  const folder = applyCanvasCommand(document, command, () => ({ fileId: file, path: "drawings", kind: "folder" }));
  if (!folder.ok) throw new Error(folder.error);
  expect(applyCanvasCommand(folder.document, resize)).toMatchObject({ ok: true, document: { cards: [{ size: resize.size }] } });
});

it("attaches sticky notes with dashed lines and follows sources until detached", () => {
  const source = note(a);
  const attached = applyCanvasCommand({ ...emptyCanvasDocument(), cards: [source] }, {
    type: "card.attach", sourceId: a, lineId: line,
    card: { type: "sticky-note.add", id: b, position: { x: 200, y: 70 }, title: "Review", text: "Check source", color: null },
  });
  expect(attached).toMatchObject({ ok: true, document: { lines: [{ id: line, style: "dashed" }], cards: [source, {
    kind: "sticky-note", attachment: { sourceId: a, offset: { x: 220, y: 0 }, following: true },
  }] } });
  if (!attached.ok) return;
  const moved = applyCanvasCommand(attached.document, { type: "cards.move", moves: [{ id: a, position: { x: 40, y: 100 } }] });
  expect(moved).toMatchObject({ ok: true, document: { cards: [{ position: { x: 40, y: 100 } }, { position: { x: 260, y: 100 } }] } });
  if (!moved.ok) return;
  const detached = applyCanvasCommand(moved.document, { type: "sticky-note.follow", id: b, following: false });
  if (!detached.ok) return;
  const sourceMoved = applyCanvasCommand(detached.document, { type: "cards.move", moves: [{ id: a, position: { x: 60, y: 140 } }] });
  expect(sourceMoved).toMatchObject({ ok: true, document: { cards: [{ position: { x: 60, y: 140 } }, { position: { x: 260, y: 100 } }] } });
});

it("stores external references without project paths and rejects duplicate references", () => {
  const card: CanvasCard = {
    id: a, kind: "external-file", referenceId: file, name: "Report.docx", fileKind: "document", position,
  };
  const added = applyCanvasCommand(emptyCanvasDocument(), { type: "external.add", cards: [card] });
  expect(added).toEqual({ ok: true, document: { ...emptyCanvasDocument(), cards: [card] } });
  if (!added.ok) return;
  expect(applyCanvasCommand(added.document, { type: "external.add", cards: [{ ...card, id: b }] }))
    .toEqual({ ok: false, error: "invalid_command" });
  expect(() => parseCanvasDocument({ version: 2, cards: [{ ...card, path: "/Users/private/Report.docx" }], lines: [] }))
    .toThrow("Invalid canvas card");
});

it("colors any formal card in one command and loads canvases without colors", () => {
  const document: CanvasDocument = { ...emptyCanvasDocument(), cards: [
    note(a),
    { id: b, kind: "folder", path: "plans", fileId: id(20), position },
    { id: c, kind: "file", fileKind: "document", path: "plans/brief.pdf", fileId: id(21), position },
    { id: d, kind: "url", title: "Reference", url: "https://example.com/", position },
  ] };
  const command = { type: "cards.color", ids: [a, b, c, d], color: "purple" } as const;
  expect(parseCanvasDocument(document)).toEqual(document);
  const result = applyCanvasCommand(document, command);
  if (!result.ok) throw new Error(result.error);
  expect(parseCanvasDocument(result.document).cards).toEqual(document.cards.map((card) => ({ ...card, color: "purple" })));
  expect(applyCanvasCommand(result.document, command)).toEqual({ ok: true, document: result.document });
  expect(applyCanvasCommand(result.document, { ...command, color: null })).toMatchObject({
    ok: true, document: { cards: command.ids.map((id) => ({ id, color: null })) },
  });
  expect(applyCanvasCommand(document, { ...command, ids: [a, file] })).toEqual({ ok: false, error: "missing_card" });
  expect(() => parseCanvasDocument({ ...document, cards: [{ ...document.cards[1], color: "invalid" }] })).toThrow("Invalid canvas card");
});

it("rejects malformed disk data and unsupported commands instead of repairing or replacing a board", () => {
  const document = connected();
  expect(parseCanvasDocument(JSON.parse(JSON.stringify(document)))).toEqual(document);
  expect(() => parseCanvasDocument({ ...document, version: 1 })).toThrow("Unsupported");
  expect(() => parseCanvasDocument({ ...document, cards: [note(a), note(a)] })).toThrow("Invalid canvas card");
  expect(() => parseCanvasDocument({ ...document, cards: [{ ...note(a), position: { x: Infinity, y: 1 } }] })).toThrow("Invalid canvas card");
  for (const path of ["../file.png", "/tmp/file.png", "C:\\file.png"]) {
    expect(() => parseCanvasDocument({ ...document, cards: [{ kind: "file", id: a, fileId: file, fileKind: "image", position, path }] })).toThrow("Invalid canvas card");
  }
  const invalid = { id: file, sourceId: a, targetId: file, label: null };
  expect(() => parseCanvasDocument({ ...document, lines: [invalid] })).toThrow("Invalid canvas line");
  expect(() => parseCanvasDocument({ ...document, lines: [...document.lines, { ...invalid, sourceId: b, targetId: a }] })).toThrow("Duplicate canvas line");
  expect(applyCanvasCommand(document, { type: "document.replace" } as unknown as CanvasCommand)).toEqual({ ok: false, error: "invalid_command" });
});

it("normalizes web links and rejects credentials and local applications", () => {
  expect(normalizeCanvasUrl(" https://example.com ")).toBe("https://example.com/");
  for (const url of ["file:///tmp/a.txt", "http://user:pass@example.com/", "https://example.com\\@other.com/"]) {
    expect(normalizeCanvasUrl(url)).toBeNull();
  }
});

it("keeps one project title and attaches an existing file without duplicating its card or line", () => {
  const title = applyCanvasCommand(emptyCanvasDocument(), { type: "project-title.add", id: a, position });
  if (!title.ok) throw new Error(title.error);
  expect(applyCanvasCommand(title.document, { type: "project-title.add", id: b, position })).toEqual(title);
  expect(() => parseCanvasDocument({ ...title.document, cards: [...title.document.cards, { ...title.document.cards[0], id: b }] })).toThrow("Duplicate project title");

  const resolveEntry = () => ({ fileId: file, path: "plans.txt", kind: "text" as const });
  const add = { type: "file.add", id: b, entryId: "scan-id", position } as const;
  const existing = applyCanvasCommand(title.document, add, resolveEntry);
  if (!existing.ok) throw new Error(existing.error);
  const attach = { type: "card.attach", sourceId: a, lineId: line, card: { ...add, id: c } } as const;
  const attached = applyCanvasCommand(existing.document, attach, resolveEntry);
  expect(attached).toEqual({ ok: true, cardId: b, document: { ...existing.document, lines: [{ id: line, sourceId: a, targetId: b, label: null }] } });
  if (!attached.ok) throw new Error(attached.error);
  expect(applyCanvasCommand(attached.document, { ...attach, lineId: secondLine }, resolveEntry)).toEqual(attached);
  expect(applyCanvasCommand(title.document, { ...attach, sourceId: d }, resolveEntry)).toEqual({ ok: false, error: "missing_card" });
});

it("stores dashed styling on individual connections and preserves it when editing the label", () => {
  const board = connected();
  const solid = { type: "line.style", id: line, style: "solid" } as const;
  expect(applyCanvasCommand(board, solid)).toEqual({ ok: true, document: board });
  const dashed = applyCanvasCommand(board, { ...solid, style: "dashed" });
  if (!dashed.ok) throw new Error(dashed.error);
  expect(parseCanvasDocument(dashed.document).lines).toEqual([{ ...board.lines[0], style: "dashed" }, board.lines[1]]);
  expect(applyCanvasCommand(dashed.document, { type: "line.edit", id: line, label: "Review" })).toMatchObject({
    ok: true, document: { lines: [{ id: line, label: "Review", style: "dashed" }, board.lines[1]] },
  });
  expect(applyCanvasCommand(dashed.document, solid)).toEqual({ ok: true, document: board });
});

it("moves only layout descendants, preserves manual offsets in a branch and restores following", () => {
  let board: CanvasDocument = { ...emptyCanvasDocument(), cards: [note(a), note(d)] };
  function run(command: CanvasCommand) {
    const result = applyCanvasCommand(board, command);
    if (!result.ok) throw new Error(result.error);
    board = parseCanvasDocument(result.document);
  }
  run({ type: "card.attach", sourceId: a, lineId: line, card: { type: "note.add", id: b, text: "A", color: null, position: { x: 200, y: 70 } } });
  run({ type: "line.add", id: secondLine, sourceId: a, targetId: d, label: null });
  run({ type: "cards.move", moves: [{ id: a, position: { x: 0, y: 100 } }] });
  expect(board.cards[2]?.position).toEqual({ x: 220, y: 100 });
  run({ type: "cards.move", moves: [{ id: b, position: { x: 500, y: 500 } }] });
  run({ type: "cards.move", moves: [{ id: a, position }] });
  expect(board.cards[2]?.position).toEqual({ x: 500, y: 500 });
  run({ type: "cards.move", includeBranch: true, moves: [{ id: a, position: { x: 0, y: 120 } }] });
  expect(board.cards[2]?.position).toEqual({ x: 520, y: 550 });
  expect(board.cards[1]?.position).toEqual(position);
  run({ type: "card.layout.restore", id: b });
  expect(board.cards[2]?.position).toEqual({ x: 220, y: 120 });
  run({ type: "selection.remove", cardIds: [a], lineIds: [] });
  expect(board.cards[1]?.layout).toBeUndefined();
});

it("pins a nested parent and file together and locates a repeat without adding another connection", () => {
  const command = { type: "file.pin-linked", lineId: line,
    card: { type: "file.add", entryId: "child", position, id: b },
    parent: { type: "file.add", entryId: "parent", position, id: a },
  } as const;
  const resolve = (entry: string) => entry === "child" ? { fileId: c, kind: "text" as const, path: "Docs/a.md" }
    : { fileId: d, kind: "folder" as const, path: "Docs" };
  const result = applyCanvasCommand(emptyCanvasDocument(), command, resolve);
  if (!result.ok) throw new Error(result.error);
  expect(parseCanvasDocument(result.document).lines).toEqual([{ id: line, sourceId: a, targetId: b, label: null }]);
  expect(applyCanvasCommand(result.document, command, resolve)).toEqual(result);
});
