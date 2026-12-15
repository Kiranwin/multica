import { useQuery } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { useAuthStore } from "@multica/core/auth";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { isProjectArchived, projectListOptions } from "@multica/core/projects";
import { Button } from "@multica/ui/components/ui/button";
import { FolderKanban } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import { AppLink } from "@multica/views/navigation";
import { ProjectFileWorkspace } from "../components/project-file-workspace";

export function ProjectFilesPage() {
  const workspaceId = useWorkspaceId();
  const userId = useAuthStore((state) => state.user?.id);
  const { id } = useParams();
  const paths = useWorkspacePaths();
  const { t } = useT("projects");
  const projects = useQuery({ ...projectListOptions(workspaceId), enabled: Boolean(workspaceId && userId) });
  const project = id
    ? projects.data?.find((item) => item.id === id)
    : projects.data?.find((item) => !isProjectArchived(item)) ?? projects.data?.[0];

  if (workspaceId && userId && project) {
    return <ProjectFileWorkspace key={JSON.stringify([workspaceId, userId, project.id])} workspaceId={workspaceId} userId={userId} project={project} detailHref={paths.projectDetail(project.id)} />;
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex min-h-14 items-center gap-2 border-b bg-background px-4">
        <FolderKanban aria-hidden="true" className="size-4 text-muted-foreground" />
        <h1 className="text-body font-semibold">{t(($) => $.file_canvas.title)}</h1>
      </header>
      <div className="project-file-dots grid min-h-0 flex-1 place-items-center overflow-auto p-6">
        <div className="grid max-w-sm justify-items-center gap-3 rounded-xl border bg-card p-6 text-center text-body text-muted-foreground">
          <FolderKanban aria-hidden="true" className="size-6" />
          {projects.isPending ? <p role="status">{t(($) => $.file_canvas.loading_projects)}</p> :
            projects.isError ? <Button variant="outline" onClick={() => void projects.refetch()}>{t(($) => $.file_canvas.retry_projects)}</Button> :
            id ? <>
              <p>{t(($) => $.file_canvas.project_unavailable)}</p>
              <AppLink href={paths.projectFiles()} className="rounded-sm font-medium text-foreground underline">{t(($) => $.file_canvas.workspace_projects)}</AppLink>
            </> : <p>{t(($) => $.file_canvas.no_projects)}</p>}
        </div>
      </div>
    </div>
  );
}
