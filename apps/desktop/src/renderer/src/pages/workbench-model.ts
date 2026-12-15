import type { Issue, Project } from "@multica/core/types";

export function workbenchDateKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function workbenchOverview(issues: Issue[], projects: Project[], today: string) {
  const assigned = [...issues].sort((a, b) =>
    (a.due_date ?? "9999-99-99").localeCompare(b.due_date ?? "9999-99-99") ||
    b.updated_at.localeCompare(a.updated_at),
  );
  const visible = projects.filter((project) => !project.archived_at);
  return {
    assigned,
    overdue: assigned.filter((issue) => issue.due_date && issue.due_date < today).length,
    activeProjects: visible.filter((project) => project.status === "in_progress").length,
    projects: visible.sort((a, b) =>
      Number(b.status === "in_progress") - Number(a.status === "in_progress") ||
      (b.last_activity_at ?? b.updated_at).localeCompare(a.last_activity_at ?? a.updated_at),
    ),
  };
}

export function workbenchNoteKey(workspaceId: string, userId: string): string {
  return `multica:desktop:workbench-note:${encodeURIComponent(workspaceId)}:${encodeURIComponent(userId)}`;
}
