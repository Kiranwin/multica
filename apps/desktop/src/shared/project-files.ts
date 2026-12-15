import type { CanvasCommand, CanvasCommandResult, CanvasDropResult, CanvasView, Point } from "./project-canvas";

export type ProjectFileKind = "folder" | "image" | "text" | "document" | "other";
export interface ProjectFileEntry {
  id: string;
  parentId: string | null;
  name: string;
  kind: ProjectFileKind;
  modifiedAt?: number;
}

export interface ProjectFileTree {
  entries: ProjectFileEntry[];
  limited: boolean;
}

export type ProjectFilePreview =
  | { kind: "image"; url: string }
  | { kind: "pdf"; bytes: Uint8Array<ArrayBuffer> }
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "unavailable" | "unsupported" | "too_large" };

export interface ProjectFileGrant {
  id: string;
  name: string;
}

export const PROJECT_FILES_IPC = {
  get: "project-files:get",
  choose: "project-files:choose",
  scan: "project-files:scan",
  preview: "project-files:preview",
  forget: "project-files:forget",
} as const;

export const PROJECT_CANVAS_IPC = {
  get: "project-canvas:get",
  close: "project-canvas:close",
  mutate: "project-canvas:mutate",
  move: "project-canvas:move",
  relink: "project-canvas:relink",
  drop: "project-canvas:drop",
  changes: "project-canvas:changes",
  submit: "project-canvas:submit",
  sync: "project-canvas:sync",
  open: "project-canvas:open",
  history: "project-canvas:history",
  openReference: "project-canvas:open-reference",
  relinkReference: "project-canvas:relink-reference",
  copyReference: "project-canvas:copy-reference",
  externalReferences: "project-canvas:external-references",
} as const;

export interface ProjectCanvasAPI {
  get: (projectId: string, sessionId: string) => Promise<CanvasView | null>;
  close: (projectId: string, sessionId: string) => Promise<void>;
  mutate: (projectId: string, sessionId: string, command: CanvasCommand) => Promise<CanvasCommandResult | null>;
  move: (projectId: string, entry: string, destination: string) => Promise<void>;
  relink: (projectId: string, cardId: string, entry: string) => Promise<void>;
  drop: (projectId: string, sessionId: string, files: File[], position: Point, behavior?: "reference" | "copy") => Promise<CanvasDropResult | null>;
  changes: (projectId: string) => Promise<string[]>;
  submit: (projectId: string, token: string | null, message: string) => Promise<string | null>;
  sync: (projectId: string, token: string | null) => Promise<string[] | null>;
  open: (projectId: string, entryId: string, reveal?: boolean) => Promise<void>;
  history: (projectId: string, token: string | null, commit: string, entryId?: string, whole?: boolean) => Promise<CanvasView | null>;
  openReference: (projectId: string, referenceId: string) => Promise<void>;
  relinkReference: (projectId: string, referenceId: string) => Promise<boolean>;
  copyReference: (projectId: string, sessionId: string, cardId: string) => Promise<CanvasCommandResult | null>;
  externalReferences: (projectId: string) => Promise<string[]>;
}

export interface ProjectFilesAPI {
  get: (projectId: string) => Promise<ProjectFileGrant | null>;
  choose: (projectId: string, defaultPath?: string) => Promise<ProjectFileGrant | null>;
  scan: (projectId: string) => Promise<ProjectFileTree | null>;
  preview: (projectId: string, entryId: string, thumbnail?: boolean) => Promise<ProjectFilePreview>;
  forget: (projectId: string) => Promise<void>;
}
