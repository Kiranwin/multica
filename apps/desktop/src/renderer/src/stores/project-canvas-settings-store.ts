import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultStorage } from "@multica/core/platform";

export type ExternalDropBehavior = "reference" | "copy" | "ask";
export type CanvasFilenameDisplay = "compact" | "full";

interface ProjectCanvasSettingsState {
  autoAvoidCollisions: boolean;
  externalDropBehavior: ExternalDropBehavior;
  filenameDisplay: CanvasFilenameDisplay;
  followAttachedNotes: boolean;
  sidebarWidth: number;
  setAutoAvoidCollisions: (enabled: boolean) => void;
  setExternalDropBehavior: (behavior: ExternalDropBehavior) => void;
  setFilenameDisplay: (display: CanvasFilenameDisplay) => void;
  setFollowAttachedNotes: (enabled: boolean) => void;
  setSidebarWidth: (width: number) => void;
}

const DEFAULT_SIDEBAR_WIDTH = 320;

export const useProjectCanvasSettingsStore = create<ProjectCanvasSettingsState>()(
  persist(
    (set) => ({
      autoAvoidCollisions: true,
      externalDropBehavior: "reference",
      filenameDisplay: "compact",
      followAttachedNotes: true,
      sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
      setAutoAvoidCollisions: (autoAvoidCollisions) => set({ autoAvoidCollisions }),
      setExternalDropBehavior: (externalDropBehavior) => set({ externalDropBehavior }),
      setFilenameDisplay: (filenameDisplay) => set({ filenameDisplay }),
      setFollowAttachedNotes: (followAttachedNotes) => set({ followAttachedNotes }),
      setSidebarWidth: (sidebarWidth) => set({ sidebarWidth }),
    }),
    {
      name: "multica-project-canvas-settings",
      version: 1,
      storage: createJSONStorage(() => defaultStorage),
      partialize: ({ autoAvoidCollisions, externalDropBehavior, filenameDisplay, followAttachedNotes, sidebarWidth }) => ({
        autoAvoidCollisions, externalDropBehavior, filenameDisplay, followAttachedNotes, sidebarWidth,
      }),
      merge: (persisted, current) => {
        if (!persisted || typeof persisted !== "object") return current;
        const saved = persisted as Partial<ProjectCanvasSettingsState>;
        return {
          ...current,
          ...(typeof saved.autoAvoidCollisions === "boolean" && { autoAvoidCollisions: saved.autoAvoidCollisions }),
          ...(["reference", "copy", "ask"].includes(saved.externalDropBehavior ?? "") && { externalDropBehavior: saved.externalDropBehavior }),
          ...(["compact", "full"].includes(saved.filenameDisplay ?? "") && { filenameDisplay: saved.filenameDisplay }),
          ...(typeof saved.followAttachedNotes === "boolean" && { followAttachedNotes: saved.followAttachedNotes }),
          ...(typeof saved.sidebarWidth === "number" && Number.isFinite(saved.sidebarWidth) && { sidebarWidth: saved.sidebarWidth }),
        };
      },
    },
  ),
);
