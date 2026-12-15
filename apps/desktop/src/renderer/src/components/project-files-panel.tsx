import { useQuery } from "@tanstack/react-query";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { isProjectArchived, projectListOptions } from "@multica/core/projects";
import { FolderKanban } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { useT } from "@multica/views/i18n";
import { AppLink, useNavigation } from "@multica/views/navigation";

export function ProjectFilesPanel() {
  const workspace = useCurrentWorkspace();
  const paths = useWorkspacePaths();
  const { pathname } = useNavigation();
  const { t } = useT("layout");
  const { t: project } = useT("projects");
  const query = useQuery({ ...projectListOptions(workspace?.id ?? ""), enabled: !!workspace });
  const projects = query.data;
  const active = projects?.filter((item) => !isProjectArchived(item)) ?? [];
  const archived = projects?.filter(isProjectArchived) ?? [];

  return (
    <>
      <div className="flex h-12 shrink-0 items-center px-4 text-body font-semibold">{t(($) => $.nav.projects)}</div>
      <nav aria-label={t(($) => $.nav.projects)} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {query.isPending && <p role="status" className="px-2 py-3 text-label text-muted-foreground">{project(($) => $.file_canvas.loading_projects)}</p>}
        {query.isError && !projects && <Button variant="ghost" onClick={() => void query.refetch()}>{project(($) => $.file_canvas.retry_projects)}</Button>}
        {projects?.length === 0 && <p className="px-2 py-3 text-label text-muted-foreground">{project(($) => $.file_canvas.no_projects)}</p>}
        {[active, archived].map((group, index) => group.length > 0 && (
          <div key={index} className="mb-3">
            <div className="px-2 py-2 text-caption font-medium text-muted-foreground">{index === 0 ? project(($) => $.file_canvas.workspace_projects) : project(($) => $.file_canvas.archived_projects)}</div>
            <ul>
              {group.map((item) => {
                const href = paths.projectFiles(item.id);
                return (
                  <li key={item.id}>
                    <AppLink href={href} aria-current={pathname === href ? "page" : undefined} title={item.title} className="flex min-w-0 items-center gap-2 rounded-md px-2 py-2 text-label text-muted-foreground outline-offset-[-2px] transition-colors hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-medium aria-[current=page]:text-accent-foreground">
                      <FolderKanban aria-hidden="true" className="size-4 shrink-0" />
                      <span className="truncate">{item.title}</span>
                    </AppLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
