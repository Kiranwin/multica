import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { ProjectCanvas, type CanvasDisplayCard, type CanvasSelection, type ProjectCanvasHandle, type ProjectCanvasProps } from "./project-canvas";

import { adjacentCardPosition, resizeFromCorner } from "./project-canvas-gesture";

const note: CanvasDisplayCard = { id: "note", kind: "note", text: "Note", color: null, position: { x: 20, y: 30 } };
const file: CanvasDisplayCard = { id: "file", kind: "file", fileKind: "text", fileId: "file", path: "Part.txt", name: "Part.txt", entryId: "part", missing: false, position: { x: 360, y: 30 } };
const link: CanvasDisplayCard = { id: "url", kind: "url", url: "https://example.com/", title: "Link", position: { x: 360, y: 130 } };

function mount(options: Partial<ProjectCanvasProps> = {}) {
  const onCommand = vi.fn();
  const onActivate = vi.fn();
  const ref = createRef<ProjectCanvasHandle>();
  function Board() {
    const [selected, onSelect] = useState<CanvasSelection | null>(options.selected ?? null);
    return <ProjectCanvas projectId="test" cards={[note, file]} lines={[]} onActivate={onActivate} onCommand={onCommand} {...options} ref={ref} selected={selected} onSelect={onSelect} />;
  }
  const { container } = render(<I18nProvider locale="en" resources={RESOURCES}><Board /></I18nProvider>);
  return { onCommand, onActivate, ref, root: container.querySelector<HTMLElement>(".project-canvas-viewport")!, container };
}

function pointer(target: Element, type: string, x: number, y: number, options?: MouseEventInit) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...options });
  fireEvent(target, event);
}

function cardTile(name: string) {
  return screen.getByRole("button", { name }).closest<HTMLElement>("[data-canvas-card]")!;
}

it("emphasizes direct connections from a selected card and clears the emphasis on empty space", () => {
  const { root } = mount({ cards: [note, file, link], lines: [{ id: "connection", sourceId: note.id, targetId: file.id, label: "Reference" }] });
  fireEvent.click(screen.getByRole("button", { name: "Note" }));
  expect(screen.getByRole("button", { name: "Part.txt" })).toHaveAttribute("data-related");
  expect(screen.getByRole("button", { name: "Link" })).toHaveAttribute("data-dimmed");
  expect(root.querySelector("path[data-related]")).toBeInTheDocument();
  pointer(root, "pointerdown", 5, 5);
  pointer(root, "pointerup", 5, 5);
  expect(root.querySelector("[data-dimmed], [data-related]")).toBeNull();
});

it("keeps a dragged card under the pointer while auto-panning and saves once on release", () => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  try {
    const { root, ref, onCommand } = mount({ cards: [note] });
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 400));
    const card = screen.getByRole("button", { name: "Note" });
    pointer(card, "pointerdown", 50, 80);
    pointer(card, "pointermove", 595, 80);
    act(() => vi.advanceTimersByTime(160));
    const offset = ref.current!.getViewport().x;
    expect(offset).toBeLessThan(-20);
    expect(parseFloat(cardTile("Note").style.left) + offset).toBeCloseTo(565);
    expect(onCommand).not.toHaveBeenCalled();
    pointer(card, "pointerup", 595, 80);
    expect(onCommand).toHaveBeenCalledExactlyOnceWith({ type: "cards.move", moves: [{ id: note.id, position: { x: 565 - offset, y: 30 } }] });
    act(() => vi.advanceTimersByTime(160));
    expect(ref.current!.getViewport().x).toBe(offset);
  } finally {
    vi.useRealTimers();
  }
});

it("previews a zoom-aware move and saves only the pointer-up change to the document position", () => {
  const { onCommand, ref } = mount({ cards: [{ ...note, position: { x: 20, y: 230 }, documentPosition: note.position }] });
  act(() => ref.current!.setViewport({ x: 0, y: 0, zoom: 2 }));
  const card = screen.getByRole("button", { name: "Note" });
  const tile = cardTile("Note");
  pointer(card, "pointerdown", 50, 475);
  pointer(card, "pointermove", 150, 515);
  expect(tile).toHaveStyle({ left: "70px", top: "250px" });
  expect(onCommand).not.toHaveBeenCalled();
  pointer(card, "pointercancel", 150, 515);
  pointer(card, "pointerup", 150, 515);
  expect(tile).toHaveStyle({ left: "20px", top: "230px" });
  expect(onCommand).not.toHaveBeenCalled();
  pointer(card, "pointerdown", 50, 475);
  pointer(card, "pointermove", 150, 515);
  pointer(card, "pointerup", 150, 515);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({ type: "cards.move", moves: [{ id: "note", position: { x: 70, y: 50 } }] });
});

it("box-selects visible formal cards, moves the group, and deletes with a single canvas command", () => {
  const { onCommand, root } = mount({ cards: [note, file, link, { ...note, id: "temporary", text: "Child", temporary: true, position: { x: 600, y: 30 } }] });
  pointer(root, "pointerdown", 0, 0);
  pointer(root, "pointermove", 900, 190);
  expect(root.querySelector("[data-canvas-marquee]")).toBeInTheDocument();
  pointer(root, "pointerup", 900, 190);
  for (const name of ["Note", "Part.txt", "Link"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Child" })).toHaveAttribute("aria-pressed", "false");
  const card = screen.getByRole("button", { name: "Note" });
  pointer(card, "pointerdown", 60, 70);
  pointer(card, "pointerup", 32, 100);
  expect(onCommand).toHaveBeenNthCalledWith(1, { type: "cards.move", moves: [
    { id: "note", position: { x: -8, y: 60 } }, { id: "file", position: { x: 332, y: 60 } }, { id: "url", position: { x: 332, y: 160 } },
  ] });
  fireEvent.keyDown(card, { key: "Delete" });
  expect(onCommand).toHaveBeenNthCalledWith(2, { type: "selection.remove", cardIds: ["note", "file", "url"], lineIds: [] });
  expect(onCommand).toHaveBeenCalledTimes(2);
});

it("snaps a nearby edge and keeps a resized note's opposite corner fixed", () => {
  const { onCommand, root } = mount({ cards: [{ ...note, size: { width: 224, height: 140 } }, { ...file, position: { x: 20, y: 230 } }], selected: { kind: "card", id: "note" } });
  const card = screen.getByRole("button", { name: "Note" });
  pointer(card, "pointerdown", 60, 70);
  pointer(card, "pointermove", 63, 90);
  expect(root.querySelector("svg line")).toBeInTheDocument();
  pointer(card, "pointerup", 63, 90);
  expect(onCommand).toHaveBeenLastCalledWith({ type: "cards.move", moves: [{ id: "note", position: { x: 20, y: 50 } }] });
  const corner = cardTile("Note").querySelector("[data-canvas-corner=nw]")!;
  pointer(corner, "pointerdown", 20, 30);
  pointer(root, "pointerup", 35, 50);
  expect(onCommand).toHaveBeenLastCalledWith({ type: "card.resize", id: "note", position: { x: 35, y: 50 }, size: { width: 209, height: 120 } });
});

it("commits a connection from an edge only when released over another formal card", () => {
  const temporary = { ...link, temporary: true } as const;
  const { onCommand, root } = mount({ cards: [note, file, temporary] });
  const handle = cardTile("Note").querySelector("[data-canvas-handle=right]")!;
  const target = screen.getByRole("button", { name: "Part.txt" });
  const invalidTargets = [root, screen.getByRole("button", { name: "Link" }), screen.getByRole("button", { name: "Note" })];
  for (const invalid of invalidTargets) {
    pointer(handle, "pointerdown", 244, 100);
    pointer(invalid, "pointerup", 420, 57);
  }
  pointer(handle, "pointerdown", 244, 100);
  pointer(target, "pointermove", 420, 57);
  expect(target).toHaveAttribute("data-canvas-connect-target");
  expect(onCommand).not.toHaveBeenCalled();
  fireEvent.keyDown(root, { key: "Escape" });
  pointer(target, "pointerup", 420, 57);
  expect(target).not.toHaveAttribute("data-canvas-connect-target");
  expect(onCommand).not.toHaveBeenCalled();
  pointer(handle, "pointerdown", 244, 100);
  pointer(target, "pointerup", 420, 57);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({ type: "line.add", id: expect.any(String), sourceId: "note", targetId: "file", label: null });
});

it("edits a connection label from its hit area and removes a selected line with Delete", async () => {
  const { onCommand, root } = mount({ lines: [{ id: "line", sourceId: "note", targetId: "file", label: null }] });
  const line = root.querySelector("path[data-canvas-line=line]")!;
  fireEvent.contextMenu(line, { clientX: 290, clientY: 80 });
  fireEvent.click(await screen.findByRole("menuitem", { name: "Line label" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Line label" }));
  fireEvent.change(dialog.getByRole("textbox"), { target: { value: " Review " } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(onCommand).toHaveBeenNthCalledWith(1, { type: "line.edit", id: "line", label: "Review" });
  fireEvent.keyDown(root, { key: "Delete" });
  expect(onCommand).toHaveBeenNthCalledWith(2, { type: "selection.remove", cardIds: [], lineIds: ["line"] });
});

it("opens on Space release, pans with Space or the middle button, and keeps the wheel zoom anchor fixed", () => {
  const { onActivate, onCommand, ref, root } = mount({ selected: { kind: "card", id: "file" } });
  const card = screen.getByRole("button", { name: "Part.txt" });
  fireEvent.keyDown(card, { key: " " });
  fireEvent.keyDown(card, { key: " ", repeat: true });
  expect(onActivate).not.toHaveBeenCalled();
  fireEvent.keyUp(card, { key: " " });
  expect(onActivate).toHaveBeenCalledExactlyOnceWith(file);
  fireEvent.keyDown(card, { key: " " });
  pointer(card, "pointerdown", 400, 40);
  pointer(root, "pointermove", 450, 56);
  pointer(root, "pointerup", 450, 56);
  fireEvent.keyUp(root, { key: " " });
  expect(ref.current!.getViewport()).toEqual({ x: 50, y: 16, zoom: 1 });
  pointer(root, "pointerdown", 100, 100, { button: 1 });
  pointer(root, "pointerup", 80, 104, { button: 1 });
  const before = ref.current!.getViewport();
  expect(before).toEqual({ x: 30, y: 20, zoom: 1 });
  const anchor = { x: 140, y: 200 };
  const world = ref.current!.clientToWorld(anchor);
  fireEvent.wheel(root, { clientX: anchor.x, clientY: anchor.y, deltaY: -180, ctrlKey: true });
  expect(ref.current!.getViewport().zoom).toBeGreaterThan(1);
  const after = ref.current!.clientToWorld(anchor);
  expect(after.x).toBeCloseTo(world.x);
  expect(after.y).toBeCloseTo(world.y);
  act(() => ref.current!.setViewport(before));
  expect(ref.current!.getViewport()).toEqual(before);
  expect(onActivate).toHaveBeenCalledTimes(1);
  expect(onCommand).not.toHaveBeenCalled();
});


it("finds the nearest clear position on the chosen side", () => {
  const source = { x: 100, y: 100, width: 160, height: 64 };
  const size = { width: 80, height: 48 };
  expect(adjacentCardPosition(source, "right", size, [])).toEqual({ x: 296, y: 108 });
  expect(adjacentCardPosition(source, "left", size, [])).toEqual({ x: -16, y: 108 });
  expect(adjacentCardPosition(source, "top", size, [])).toEqual({ x: 140, y: 16 });
  expect(adjacentCardPosition(source, "bottom", size, [])).toEqual({ x: 140, y: 200 });

  const longNeighbor = { x: 296, y: 100, width: 300, height: 64 };
  expect(adjacentCardPosition(source, "right", size, [source, longNeighbor])).toEqual({ x: 296, y: 200 });
});


it("resizes compact cards and respects the shared minimum size", () => {
  const position = { x: 20, y: 30 };
  const compact = { ...position, width: 220, height: 40 };
  const expanded = resizeFromCorner({ rect: compact, documentPosition: position }, "se", { x: 0, y: 40 });
  expect(expanded).toEqual({ ...compact, height: 80 });
  expect(resizeFromCorner({ rect: expanded, documentPosition: position }, "se", { x: 0, y: -60 })).toEqual(compact);
});

it("pins a temporary row only after a drag and reads Shift at release", () => {
  const onPin = vi.fn();
  const child = { ...file, temporary: true } as const;
  const { root, onCommand } = mount({ cards: [child], onPin });
  const button = screen.getByRole("button", { name: "Part.txt" });
  pointer(button, "pointerdown", 400, 40);
  pointer(root, "pointermove", 500, 160);
  pointer(root, "pointerup", 500, 160, { shiftKey: true });
  expect(onPin).toHaveBeenCalledExactlyOnceWith(child, { x: 460, y: 150 }, true);
  expect(onCommand).not.toHaveBeenCalled();
});

it("activates the selected card with Enter and connects it via L or cancels via Escape", () => {
  const { root, onActivate, onCommand } = mount({ selected: { kind: "card", id: note.id } });
  fireEvent.keyDown(root, { key: "Enter" });
  expect(onActivate).toHaveBeenCalledWith(note);
  fireEvent.keyDown(root, { key: "l" });
  expect(screen.getByRole("status")).toHaveTextContent("Select a card");
  fireEvent.keyDown(root, { key: "Escape" });
  expect(screen.queryByRole("status")).toBeNull();
  fireEvent.keyDown(root, { key: "l" });
  pointer(screen.getByRole("button", { name: "Part.txt" }), "pointerdown", 400, 40);
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({ type: "line.add", sourceId: note.id, targetId: file.id, id: expect.any(String), label: null });
});
