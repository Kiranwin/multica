import type { ProjectFileKind } from "./project-files";

export const CANVAS_VERSION = 2;
export const CANVAS_COMPACT_CARD_SIZE = { width: 220, height: 40 } as const;
export const CANVAS_COLORS = ["blue", "green", "amber", "orange", "red", "pink", "purple", "indigo", "cyan", "gray"] as const;
export type CanvasColor = (typeof CANVAS_COLORS)[number] | `#${string}`;

export const CANVAS_LIMITS = {
  urlLength: 2048,
  nameLength: 120,
  contentLength: 20_000,
  labelLength: 120,
  coordinate: 10_000_000,
  size: { min: 40, max: 4096 },
} as const;

export interface Point { x: number; y: number }
export interface CanvasSize { width: number; height: number }
export interface CanvasLayoutAttachment { parentId: string; offset: Point; following: boolean }
interface CardBase { id: string; position: Point; color?: CanvasColor | null; size?: CanvasSize; layout?: CanvasLayoutAttachment }

export interface CanvasNote extends CardBase {
  kind: "note";
  text: string;
  color: CanvasColor | null;
  modifiedAt?: number;
}
export interface CanvasStickyNote extends CardBase {
  kind: "sticky-note";
  title: string;
  text: string;
  color: CanvasColor | null;
  modifiedAt?: number;
  attachment?: { sourceId: string; offset: Point; following: boolean };
}
export interface CanvasProjectTitle extends CardBase { kind: "project-title" }
export interface CanvasExternalFileCard extends CardBase {
  kind: "external-file";
  referenceId: string;
  name: string;
  fileKind: Exclude<ProjectFileKind, "folder">;
}
export interface CanvasExternalFolderCard extends CardBase {
  kind: "external-folder";
  referenceId: string;
  name: string;
}
export type CanvasExternalReferenceCard = CanvasExternalFileCard | CanvasExternalFolderCard;
export type CanvasExternalReferenceView = CanvasExternalReferenceCard & { missing?: boolean; modifiedAt?: number };
export interface CanvasUrl extends CardBase {
  kind: "url";
  title: string;
  url: string;
}
interface FileReference extends CardBase {
  fileId: string;
  path: string;
}
export type CanvasFile = FileReference & (
  | { kind: "file"; fileKind: "image" }
  | { kind: "file"; fileKind: Exclude<ProjectFileKind, "folder" | "image"> }
);
export interface CanvasFolder extends FileReference { kind: "folder" }
export type CanvasFileCard = CanvasFile | CanvasFolder;
export type CanvasCard = CanvasNote | CanvasStickyNote | CanvasProjectTitle | CanvasUrl | CanvasFileCard | CanvasExternalReferenceCard;

export const CANVAS_LINE_STYLES = ["solid", "dashed"] as const;
export type CanvasLineStyle = (typeof CANVAS_LINE_STYLES)[number];

export interface CanvasLine {
  id: string;
  sourceId: string;
  targetId: string;
  label: string | null;
  style?: CanvasLineStyle;
}
export interface CanvasDocument {
  version: typeof CANVAS_VERSION;
  cards: CanvasCard[];
  lines: CanvasLine[];
}
export type CanvasFileCardView = CanvasFileCard & {
  name: string;
  // Scan ID in the current project, manifest ID in a historical view.
  entryId: string | null;
  missing: boolean;
  modifiedAt?: number;
};
export type CanvasCardView = CanvasNote | CanvasStickyNote | CanvasProjectTitle | CanvasUrl | CanvasFileCardView | CanvasExternalReferenceView;
export interface CanvasView {
  cards: CanvasCardView[];
  lines: CanvasLine[];
  history?: CanvasHistoryState;
}

export interface CanvasHistoryState { canUndo: boolean; canRedo: boolean }

export type CanvasAddCommand =
  | { type: "note.add"; id: string; position: Point; text: string; color: CanvasColor | null }
  | { type: "sticky-note.add"; id: string; position: Point; title: string; text: string; color: CanvasColor | null; followSource?: boolean }
  | { type: "url.add"; id: string; position: Point; title: string; url: string }
  | { type: "file.add"; id: string; position: Point; entryId: string };

type AddFile = Extract<CanvasAddCommand, { type: "file.add" }>;

export type CanvasCommand =
  | { type: "file.pin-linked"; card: AddFile; parent: string | AddFile; lineId: string }
  | CanvasAddCommand
  | { type: "project-title.add"; id: string; position: Point }
  | { type: "external.add"; cards: readonly CanvasExternalReferenceCard[] }
  | { type: "card.attach"; sourceId: string; lineId: string; card: CanvasAddCommand }
  | { type: "note.edit"; id: string; text: string; color: CanvasColor | null }
  | { type: "sticky-note.edit"; id: string; title: string; text: string; color: CanvasColor | null }
  | { type: "sticky-note.follow"; id: string; following: boolean }
  | { type: "url.edit"; id: string; title: string; url: string }
  | { type: "cards.color"; ids: readonly string[]; color: CanvasColor | null }
  | { type: "cards.move"; moves: readonly { id: string; position: Point }[]; includeBranch?: boolean }
  | { type: "card.layout.restore"; id: string }
  | { type: "card.resize"; id: string; size: CanvasSize; position?: Point }
  | { type: "cards.resize"; cards: readonly { id: string; size: CanvasSize; position?: Point }[] }
  | { type: "selection.remove"; cardIds: readonly string[]; lineIds: readonly string[] }
  | { type: "line.add"; id: string; sourceId: string; targetId: string; label: string | null }
  | { type: "line.edit"; id: string; label: string | null }
  | { type: "line.style"; id: string; style: CanvasLineStyle }
  | { type: "file.delete"; cardId: string }
  | { type: "history.undo" | "history.redo" };

export type CanvasError = "invalid_command" | "missing_card" | "missing_file" | "missing_line" | "duplicate_id" | "duplicate_line" | "history_unavailable" | "file_conflict";
export type CanvasCommandResult =
  | { ok: true; view: CanvasView; cardId?: string; filesChanged?: boolean }
  | { ok: false; error: CanvasError; path?: string; view?: CanvasView };
export interface CanvasDropResult { view: CanvasView; cardIds: string[] }

interface CanvasEntry {
  fileId: string;
  path: string;
  kind: ProjectFileKind;
}
type CanvasResult =
  | { ok: true; document: CanvasDocument; cardId?: string }
  | { ok: false; error: CanvasError };

export function emptyCanvasDocument(): CanvasDocument {
  return { version: CANVAS_VERSION, cards: [], lines: [] };
}

export function isCanvasId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
}

export function isCanvasFileCard<T extends CanvasCard>(card: T): card is Extract<T, CanvasFileCard> {
  return card.kind === "file" || card.kind === "folder";
}

export function isCanvasExternalReference<T extends CanvasCard>(card: T): card is Extract<T, CanvasExternalReferenceCard> {
  return card.kind === "external-file" || card.kind === "external-folder";
}

/** A browser link, not a local path, a custom protocol or a URL carrying credentials. */
export function normalizeCanvasUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > CANVAS_LIMITS.urlLength) return null;
  const text = value.trim();
  // WHATWG URL repairs missing authorities and backslashes; do not silently open a different target.
  const authority = /^https?:\/\/([^/?#]+)/i.exec(text)?.[1];
  if (!authority || authority.includes("@") || /[\s\\]|%(?![\da-f]{2})/i.test(text)) return null;
  for (const char of value) if (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) return null;
  try {
    const parsed = new URL(text);
    if (!parsed.hostname || parsed.username || parsed.password || parsed.href.length > CANVAS_LIMITS.urlLength) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function coordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= CANVAS_LIMITS.coordinate;
}

export function isCanvasPoint(value: unknown): value is Point {
  return record(value) && hasOnly(value, ["x", "y"]) && coordinate(value.x) && coordinate(value.y);
}

function dimension(value: unknown, minimum: number = CANVAS_LIMITS.size.min): value is number {
  return typeof value === "number" && value >= minimum && value <= CANVAS_LIMITS.size.max;
}

function isSize(value: unknown, minHeight?: number): value is CanvasSize {
  return record(value) && hasOnly(value, ["width", "height"]) && dimension(value.width) && dimension(value.height, minHeight);
}

function isColor(value: unknown): value is CanvasColor | null {
  return value === null || CANVAS_COLORS.some((color) => color === value) ||
    (typeof value === "string" && /^#[\da-f]{6}$/i.test(value));
}

function isLabel(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= CANVAS_LIMITS.labelLength);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length <= CANVAS_LIMITS.contentLength;
}

function isTitle(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= CANVAS_LIMITS.nameLength;
}

function isExternalName(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 4096 && !/[\p{Cc}]/u.test(value);
}

export function isProjectRelativePath(value: unknown): value is string {
  return typeof value === "string" && value.length <= 4096 &&
    value.split("/").every((part) => part && part !== "." && part !== ".." &&
      !/[. ]$/.test(part) && !/[\\:*?"<>|\p{Cc}]/u.test(part) &&
      !/^(?:\.git$|(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$))/i.test(part));
}

function isCard(value: unknown): value is CanvasCard {
  if (!record(value) || !isCanvasId(value.id) || !isCanvasPoint(value.position)) return false;
  const base = ["id", "kind", "position", "color", "layout"];
  if (value.color !== undefined && !isColor(value.color)) return false;
  const validLayout = value.layout === undefined || (record(value.layout) && hasOnly(value.layout, ["parentId", "offset", "following"]) &&
    isCanvasId(value.layout.parentId) && isCanvasPoint(value.layout.offset) && typeof value.layout.following === "boolean");
  if (!validLayout || (value.kind === "sticky-note" && value.layout !== undefined)) return false;
  switch (value.kind) {
    case "note":
      return hasOnly(value, [...base, "size", "text", "modifiedAt"]) && isText(value.text) &&
        isColor(value.color) && (value.size === undefined || isSize(value.size)) &&
        (value.modifiedAt === undefined || (typeof value.modifiedAt === "number" &&
          Number.isSafeInteger(value.modifiedAt) && Math.abs(value.modifiedAt) <= 8.64e15));
    case "project-title":
      return hasOnly(value, [...base, "size"]) && (value.size === undefined || isSize(value.size));
    case "external-file":
      return hasOnly(value, [...base, "size", "referenceId", "name", "fileKind"]) &&
        isCanvasId(value.referenceId) && isExternalName(value.name) &&
        ["image", "text", "document", "other"].some((kind) => kind === value.fileKind) &&
        (value.size === undefined || isSize(value.size));
    case "external-folder":
      return hasOnly(value, [...base, "size", "referenceId", "name"]) &&
        isCanvasId(value.referenceId) && isExternalName(value.name) && (value.size === undefined || isSize(value.size));
    case "sticky-note": {
      const attachment = value.attachment;
      const validAttachment = attachment === undefined ||
        (record(attachment) && hasOnly(attachment, ["sourceId", "offset", "following"]) &&
          isCanvasId(attachment.sourceId) && isCanvasPoint(attachment.offset) && typeof attachment.following === "boolean");
      return hasOnly(value, [...base, "size", "title", "text", "modifiedAt", "attachment"]) && isTitle(value.title) &&
        isText(value.text) && isColor(value.color) && validAttachment && (value.size === undefined || isSize(value.size)) &&
        (value.modifiedAt === undefined || (typeof value.modifiedAt === "number" && Number.isSafeInteger(value.modifiedAt)));
    }
    case "url":
      return hasOnly(value, [...base, "size", "title", "url"]) && (value.size === undefined || isSize(value.size)) && isTitle(value.title) &&
        typeof value.url === "string" && normalizeCanvasUrl(value.url) === value.url;
    case "file":
    case "folder": {
      const fields = [...base, "size", "fileId", "path"];
      if (!isCanvasId(value.fileId) || !isProjectRelativePath(value.path)) return false;
      if (value.size !== undefined && !isSize(value.size)) return false;
      if (value.kind === "folder") return hasOnly(value, fields);
      fields.push("fileKind");
      return hasOnly(value, fields) && ["image", "text", "document", "other"].some((kind) => kind === value.fileKind);
    }
    default:
      return false;
  }
}

function isLineStyle(value: unknown): value is CanvasLineStyle {
  return CANVAS_LINE_STYLES.some((style) => style === value);
}

function isLine(value: unknown): value is CanvasLine {
  return record(value) && hasOnly(value, ["id", "sourceId", "targetId", "label", "style"]) &&
    isCanvasId(value.id) && isCanvasId(value.sourceId) && isCanvasId(value.targetId) &&
    value.sourceId !== value.targetId && isLabel(value.label) &&
    (value.style === undefined || isLineStyle(value.style));
}

function lineKey(sourceId: string, targetId: string): string {
  return sourceId < targetId ? `${sourceId}/${targetId}` : `${targetId}/${sourceId}`;
}

/** Reject an entire malformed snapshot so a read or sync cannot silently discard cards. */
export function parseCanvasDocument(value: unknown): CanvasDocument {
  if (!record(value) || value.version !== CANVAS_VERSION) throw new Error("Unsupported project canvas");
  if (!hasOnly(value, ["version", "cards", "lines"]) || !Array.isArray(value.cards) || !Array.isArray(value.lines)) {
    throw new Error("Invalid project canvas");
  }
  const cards: CanvasCard[] = [];
  const lines: CanvasLine[] = [];
  const cardIds = new Set<string>();
  const fileIds = new Set<string>();
  const referenceIds = new Set<string>();
  const lineIds = new Set<string>();
  const connections = new Set<string>();
  let hasProjectTitle = false;
  for (const card of value.cards) {
    if (!isCard(card) || cardIds.has(card.id)) throw new Error("Invalid canvas card");
    if (isCanvasFileCard(card)) {
      if (fileIds.has(card.fileId)) throw new Error("Duplicate canvas file");
      fileIds.add(card.fileId);
    }
    if (isCanvasExternalReference(card)) {
      if (referenceIds.has(card.referenceId)) throw new Error("Duplicate external reference");
      referenceIds.add(card.referenceId);
    }
    if (card.kind === "project-title") {
      if (hasProjectTitle) throw new Error("Duplicate project title");
      hasProjectTitle = true;
    }
    cardIds.add(card.id);
    cards.push(card);
  }
  const parents = new Map<string, string>();
  for (const card of cards) {
    const parent = layoutParent(card);
    if (!parent) continue;
    if (!cardIds.has(parent.parentId)) throw new Error("Invalid canvas layout parent");
    parents.set(card.id, parent.parentId);
  }
  const checked = new Set<string>();
  for (const id of parents.keys()) {
    const path = new Set<string>();
    let next: string | undefined = id;
    while (next && !checked.has(next)) {
      if (path.has(next)) throw new Error("Circular canvas layout");
      path.add(next);
      next = parents.get(next);
    }
    for (const item of path) checked.add(item);
  }
  for (const line of value.lines) {
    if (!isLine(line) || cardIds.has(line.id) || lineIds.has(line.id) ||
      !cardIds.has(line.sourceId) || !cardIds.has(line.targetId)) throw new Error("Invalid canvas line");
    const connection = lineKey(line.sourceId, line.targetId);
    if (connections.has(connection)) throw new Error("Duplicate canvas line");
    connections.add(connection);
    lineIds.add(line.id);
    lines.push(line);
  }
  return { version: CANVAS_VERSION, cards, lines };
}

function failure(error: CanvasError): CanvasResult {
  return { ok: false, error };
}

export function layoutParent(card: CanvasCard): CanvasLayoutAttachment | undefined {
  if (card.kind !== "sticky-note" || !card.attachment) return card.layout;
  const { sourceId, offset, following } = card.attachment;
  return { parentId: sourceId, offset, following };
}

export function layoutDescendants(cards: Iterable<CanvasCard>, roots: Iterable<string>, includeBranch: boolean) {
  const children = new Map<string, string[]>();
  for (const card of cards) {
    const parent = layoutParent(card);
    if (!parent || (!includeBranch && !parent.following)) continue;
    const siblings = children.get(parent.parentId);
    if (siblings) siblings.push(card.id);
    else children.set(parent.parentId, [card.id]);
  }
  const moving = new Set(roots);
  for (const id of moving) {
    for (const child of children.get(id) ?? []) moving.add(child);
  }
  return moving;
}

/** Apply a command to the full document. */
export function applyCanvasCommand(
  document: CanvasDocument,
  command: CanvasCommand,
  resolveEntry: (id: string) => CanvasEntry | undefined = () => undefined,
): CanvasResult {
  if (!record(command)) return failure("invalid_command");
  const findCard = (id: string) => document.cards.find((card) => card.id === id);
  const findLine = (id: string) => document.lines.find((line) => line.id === id);
  const addCard = (card: CanvasCard): CanvasResult => {
    if (!isCard(card)) return failure("invalid_command");
    if (findCard(card.id) || findLine(card.id)) return failure("duplicate_id");
    return { ok: true, document: { ...document, cards: [...document.cards, card] }, cardId: card.id };
  };
  const replaceCard = (next: CanvasCard): CanvasResult => {
    if (!isCard(next)) return failure("invalid_command");
    return { ok: true, document: { ...document, cards: document.cards.map((card) => card.id === next.id ? next : card) } };
  };

  switch (command.type) {
    case "project-title.add": {
      if (!isCanvasId(command.id) || !isCanvasPoint(command.position)) return failure("invalid_command");
      const existing = document.cards.find((card) => card.kind === "project-title");
      return existing ? { ok: true, document, cardId: existing.id }
        : addCard({ kind: "project-title", id: command.id, position: command.position });
    }
    case "external.add": {
      if (!Array.isArray(command.cards) || !command.cards.length) return failure("invalid_command");
      const ids = new Set(document.cards.map((card) => card.id));
      const referenceIds = new Set(document.cards.filter(isCanvasExternalReference).map((card) => card.referenceId));
      for (const card of command.cards) {
        if (!isCard(card) || !isCanvasExternalReference(card) || ids.has(card.id) || referenceIds.has(card.referenceId)) {
          return failure("invalid_command");
        }
        ids.add(card.id);
        referenceIds.add(card.referenceId);
      }
      return { ok: true, document: { ...document, cards: [...document.cards, ...command.cards] } };
    }
    case "file.pin-linked": {
      if (!record(command.card) || command.card.type !== "file.add" || !isCanvasId(command.lineId)) return failure("invalid_command");
      const added = applyCanvasCommand(document, command.card, resolveEntry);
      if (!added.ok || added.document === document) return added;
      let next = added.document;
      let parentId: string;
      if (typeof command.parent === "string") parentId = command.parent;
      else {
        if (!record(command.parent) || command.parent.type !== "file.add") return failure("invalid_command");
        const pinned = applyCanvasCommand(next, command.parent, resolveEntry);
        if (!pinned.ok) return pinned;
        if (!pinned.cardId) return failure("missing_card");
        parentId = pinned.cardId;
        next = pinned.document;
      }
      if (!next.cards.some((item) => item.id === parentId && item.kind === "folder")) return failure("missing_card");
      const linked = applyCanvasCommand(next, {
        type: "line.add", id: command.lineId, sourceId: parentId, targetId: command.card.id, label: null,
      });
      return linked.ok ? { ...linked, cardId: added.cardId } : linked;
    }
    case "card.attach": {
      if (!isCanvasId(command.sourceId) || !isCanvasId(command.lineId) || !record(command.card) ||
        !["note.add", "sticky-note.add", "url.add", "file.add"].includes(command.card.type)) return failure("invalid_command");
      if (!findCard(command.sourceId)) return failure("missing_card");
      const added = applyCanvasCommand(document, command.card, resolveEntry);
      if (!added.ok) return added;
      if (!added.cardId || added.cardId === command.sourceId) return failure("invalid_command");
      let attached = added.document;
      if (command.card.type === "sticky-note.add") {
        const source = findCard(command.sourceId)!;
        const note = attached.cards.find((card) => card.id === added.cardId);
        if (note?.kind !== "sticky-note") return failure("invalid_command");
        const followSource = command.card.followSource ?? true;
        attached = { ...attached, cards: attached.cards.map((card) => card.id === note.id
          ? { ...card, attachment: { sourceId: source.id, offset: { x: note.position.x - source.position.x, y: note.position.y - source.position.y }, following: followSource } }
          : card) };
      }
      if (command.card.type !== "sticky-note.add" && added.document.cards.length > document.cards.length) {
        const source = findCard(command.sourceId)!;
        const attachedCard = attached.cards.find((card) => card.id === added.cardId);
        if (!attachedCard) return failure("invalid_command");
        attached = { ...attached, cards: attached.cards.map((card) => card.id === attachedCard.id
          ? { ...card, layout: { parentId: source.id, offset: { x: attachedCard.position.x - source.position.x, y: attachedCard.position.y - source.position.y }, following: true } }
          : card) };
      }
      const linked = applyCanvasCommand(attached, {
        type: "line.add", id: command.lineId, sourceId: command.sourceId, targetId: added.cardId, label: null,
      });
      if (!linked.ok && linked.error === "duplicate_line") return { ...added, document: attached };
      if (linked.ok && command.card.type === "sticky-note.add") {
        return { ...linked, cardId: added.cardId, document: { ...linked.document, lines: linked.document.lines.map((line) =>
          line.id === command.lineId ? { ...line, style: "dashed" } : line) } };
      }
      return linked.ok ? { ...linked, cardId: added.cardId } : linked;
    }
    case "note.add":
      return addCard({ kind: "note", id: command.id, position: command.position, text: command.text, color: command.color, modifiedAt: Date.now() });
    case "sticky-note.add": {
      if (!isCanvasId(command.id) || !isCanvasPoint(command.position) || !isTitle(command.title) || !isText(command.text) || !isColor(command.color)) {
        return failure("invalid_command");
      }
      return addCard({ kind: "sticky-note", id: command.id, position: command.position, title: command.title, text: command.text,
        color: command.color, modifiedAt: Date.now() });
    }
    case "note.edit": {
      const card = findCard(command.id);
      if (card?.kind !== "note") return failure("missing_card");
      if (command.text === card.text && command.color === card.color) return { ok: true, document };
      return replaceCard({ ...card, text: command.text, color: command.color,
        ...(command.text !== card.text && { modifiedAt: Date.now() }),
      });
    }
    case "sticky-note.edit": {
      const card = findCard(command.id);
      if (card?.kind !== "sticky-note") return failure("missing_card");
      if (!isTitle(command.title) || !isText(command.text) || !isColor(command.color)) return failure("invalid_command");
      if (command.title === card.title && command.text === card.text && command.color === card.color) return { ok: true, document };
      return replaceCard({ ...card, title: command.title, text: command.text, color: command.color, modifiedAt: Date.now() });
    }
    case "sticky-note.follow": {
      const card = findCard(command.id);
      if (card?.kind !== "sticky-note" || !card.attachment || typeof command.following !== "boolean") return failure("missing_card");
      if (command.following) return applyCanvasCommand(document, { type: "card.layout.restore", id: card.id });
      return replaceCard({ ...card, attachment: { ...card.attachment, following: false } });
    }
    case "url.add":
    case "url.edit": {
      const url = normalizeCanvasUrl(command.url);
      if (!url) return failure("invalid_command");
      if (command.type === "url.add") {
        return addCard({ kind: "url", id: command.id, position: command.position, title: command.title, url });
      }
      const card = findCard(command.id);
      if (card?.kind !== "url") return failure("missing_card");
      return replaceCard({ ...card, title: command.title, url });
    }
    case "file.add": {
      if (!isCanvasId(command.id) || !isCanvasPoint(command.position) || typeof command.entryId !== "string") {
        return failure("invalid_command");
      }
      const entry = resolveEntry(command.entryId);
      if (!entry) return failure("missing_file");
      const existing = document.cards.find((card) => isCanvasFileCard(card) && card.fileId === entry.fileId);
      if (existing) return { ok: true, document, cardId: existing.id };
      const { fileId, path, kind } = entry;
      const base = { id: command.id, fileId, path, position: command.position };
      if (kind === "folder") return addCard({ ...base, kind });
      return addCard({ ...base, kind: "file", fileKind: kind });
    }
    case "cards.color": {
      if (!Array.isArray(command.ids) || !command.ids.every(isCanvasId) || !isColor(command.color)) return failure("invalid_command");
      const ids = new Set(command.ids);
      let found = 0;
      let changed = false;
      const cards = document.cards.map((card): CanvasCard => {
        if (!ids.has(card.id)) return card;
        found++;
        if ((card.color ?? null) === command.color) return card;
        changed = true;
        return { ...card, color: command.color };
      });
      if (found !== ids.size) return failure("missing_card");
      return { ok: true, document: changed ? { ...document, cards } : document };
    }
    case "card.layout.restore":
    case "cards.move": {
      const byId = new Map(document.cards.map((card) => [card.id, card]));
      const positions = new Map<string, Point>();
      const restore = command.type === "card.layout.restore";
      if (restore) {
        const card = byId.get(command.id);
        const layout = card && layoutParent(card);
        const parent = layout && byId.get(layout.parentId);
        if (!layout || !parent) return failure("missing_card");
        positions.set(command.id, { x: parent.position.x + layout.offset.x, y: parent.position.y + layout.offset.y });
      } else {
        if (!Array.isArray(command.moves) || (command.includeBranch !== undefined && typeof command.includeBranch !== "boolean")) return failure("invalid_command");
        for (const move of command.moves) {
          if (!record(move) || !isCanvasId(move.id) || !isCanvasPoint(move.position) || positions.has(move.id)) return failure("invalid_command");
          if (!byId.has(move.id)) return failure("missing_card");
          positions.set(move.id, move.position);
        }
      }
      const moving = layoutDescendants(document.cards, positions.keys(), !restore && Boolean(command.includeBranch));
      const next = new Map(positions);
      for (const id of moving) {
        if (positions.has(id)) continue;
        const card = byId.get(id)!;
        const parentId = layoutParent(card)!.parentId;
        const before = byId.get(parentId)!.position;
        const after = next.get(parentId)!;
        next.set(id, { x: card.position.x + after.x - before.x, y: card.position.y + after.y - before.y });
      }
      if (![...next.values()].every(isCanvasPoint)) return failure("invalid_command");
      let changed = false;
      const cards = document.cards.map((card) => {
        const position = next.get(card.id);
        if (!position || (!restore && position.x === card.position.x && position.y === card.position.y)) return card;
        changed = true;
        const moved = { ...card, position };
        const parent = layoutParent(card);
        if (parent && positions.has(card.id) && !moving.has(parent.parentId)) {
          if (moved.layout) moved.layout = { ...moved.layout, following: restore };
          if (moved.kind === "sticky-note" && moved.attachment) moved.attachment = { ...moved.attachment, following: restore };
        }
        return moved;
      });
      return { ok: true, document: changed ? { ...document, cards } : document };
    }
    case "card.resize": {
      const card = findCard(command.id);
      if (!card) return failure("missing_card");
      if (!isSize(command.size) || (command.position !== undefined && !isCanvasPoint(command.position))) {
        return failure("invalid_command");
      }
      return replaceCard({ ...card, size: command.size, position: command.position ?? card.position });
    }
    case "cards.resize": {
      if (!Array.isArray(command.cards)) return failure("invalid_command");
      const sizes = new Map<string, { size: CanvasSize; position?: Point }>();
      for (const item of command.cards) {
        if (!record(item) || !isCanvasId(item.id) || !isSize(item.size) ||
          (item.position !== undefined && !isCanvasPoint(item.position)) || sizes.has(item.id)) {
          return failure("invalid_command");
        }
        sizes.set(item.id, { size: item.size, ...(item.position && { position: item.position }) });
      }
      let found = 0;
      let changed = false;
      const cards = document.cards.map((card) => {
        const item = sizes.get(card.id);
        if (!item) return card;
        found++;
        const position = item.position ?? card.position;
        if (card.size?.width === item.size.width && card.size.height === item.size.height &&
          card.position.x === position.x && card.position.y === position.y) return card;
        changed = true;
        return { ...card, size: item.size, position };
      });
      if (found !== sizes.size) return failure("missing_card");
      return { ok: true, document: changed ? { ...document, cards } : document };
    }
    case "selection.remove": {
      if (!Array.isArray(command.cardIds) || !command.cardIds.every(isCanvasId) ||
        !Array.isArray(command.lineIds) || !command.lineIds.every(isCanvasId)) return failure("invalid_command");
      const cardIds = new Set(command.cardIds);
      const lineIds = new Set(command.lineIds);
      const cards = document.cards.filter((card) => !cardIds.has(card.id)).map((card) =>
        card.layout && cardIds.has(card.layout.parentId) ? { ...card, layout: undefined } :
        card.kind === "sticky-note" && card.attachment && cardIds.has(card.attachment.sourceId)
          ? { ...card, attachment: undefined }
          : card);
      const lines = document.lines.filter((line) =>
        !lineIds.has(line.id) && !cardIds.has(line.sourceId) && !cardIds.has(line.targetId));
      if (cards.length === document.cards.length && lines.length === document.lines.length) return { ok: true, document };
      return { ok: true, document: { ...document, cards, lines } };
    }
    case "line.add": {
      const line = { id: command.id, sourceId: command.sourceId, targetId: command.targetId, label: command.label };
      if (!isLine(line)) return failure("invalid_command");
      if (!findCard(line.sourceId) || !findCard(line.targetId)) return failure("missing_card");
      if (findCard(line.id) || findLine(line.id)) return failure("duplicate_id");
      const key = lineKey(line.sourceId, line.targetId);
      if (document.lines.some(({ sourceId, targetId }) => lineKey(sourceId, targetId) === key)) {
        return failure("duplicate_line");
      }
      return { ok: true, document: { ...document, lines: [...document.lines, line] } };
    }
    case "line.edit": {
      if (!isLabel(command.label)) return failure("invalid_command");
      const line = findLine(command.id);
      if (!line) return failure("missing_line");
      if (line.label === command.label) return { ok: true, document };
      const lines = document.lines.map((line) => line.id === command.id ? { ...line, label: command.label } : line);
      return { ok: true, document: { ...document, lines } };
    }
    case "line.style": {
      if (!isLineStyle(command.style)) return failure("invalid_command");
      const line = findLine(command.id);
      if (!line) return failure("missing_line");
      if ((line.style ?? "solid") === command.style) return { ok: true, document };
      const { style: _style, ...base } = line;
      const next = command.style === "solid" ? base : { ...base, style: command.style };
      const lines = document.lines.map((item) => item === line ? next : item);
      return { ok: true, document: { ...document, lines } };
    }
    default:
      return failure("invalid_command");
  }
}
