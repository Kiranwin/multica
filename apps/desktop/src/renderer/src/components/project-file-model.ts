import type { ProjectResource } from "@multica/core/types";
import type { ProjectFileEntry, ProjectFileKind } from "../../../shared/project-files";

export const fileKinds = ["folder", "image", "text", "document", "other"] as const satisfies readonly ProjectFileKind[];
export const projectFileDragType = "application/x-multica-project-file";
export type FileFilter = "all" | ProjectFileKind;

export function currentDeviceFolder(resources: readonly ProjectResource[], daemonId: string | null) {
  if (!daemonId) return undefined;
  for (const resource of resources) {
    if (resource.resource_type !== "local_directory") continue;
    const ref = resource.resource_ref;
    if ("daemon_id" in ref && ref.daemon_id === daemonId && "local_path" in ref && typeof ref.local_path === "string" && ref.local_path) {
      const label = resource.label?.trim() || ("label" in ref && typeof ref.label === "string" ? ref.label.trim() : "");
      return { path: ref.local_path, label: label || ref.local_path };
    }
  }
  return undefined;
}

export function buildFileIndex(entries: readonly ProjectFileEntry[]) {
  const byId = new Map<string, ProjectFileEntry>();
  const children = new Map<string | null, ProjectFileEntry[]>();
  for (const entry of entries) {
    byId.set(entry.id, entry);
    const siblings = children.get(entry.parentId);
    if (siblings) siblings.push(entry);
    else children.set(entry.parentId, [entry]);
  }
  return { byId, children };
}

export function folderTrail(byId: Map<string, ProjectFileEntry>, id: string | null) {
  const trail: ProjectFileEntry[] = [];
  while (id !== null) {
    const entry = byId.get(id);
    if (!entry || entry.kind !== "folder") break;
    trail.push(entry);
    id = entry.parentId;
  }
  return trail.reverse();
}

export function filterProjectFiles(entries: readonly ProjectFileEntry[], search: string, kind: FileFilter, locale: string) {
  const terms = search.trim().toLocaleLowerCase(locale).split(/\s+/).filter(Boolean);
  return entries.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    const name = item.name.toLocaleLowerCase(locale);
    return terms.every((term) => term.startsWith("!") && term.length > 1 ? !name.includes(term.slice(1)) : name.includes(term));
  });
}
