import { useQuery } from "@tanstack/react-query";
import { getApi } from "@multica/core/api";
import { Button } from "@multica/ui/components/ui/button";
import { FolderOpen } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";

export interface HistoryFile { id: string; name: string }

export function ProjectCanvasVersions({ projectId, workspaceId, userId, file, active, historicalCommit, pending, onProjectHistory, onOpen }: {
  projectId: string;
  workspaceId: string;
  userId: string;
  file: HistoryFile | null;
  active: boolean;
  historicalCommit?: string;
  pending: boolean;
  onProjectHistory: () => void;
  onOpen: (version: { commit: string; message: string; entryId?: string; whole?: boolean }) => void;
}) {
  const { t, i18n } = useT("projects");
  const versions = useQuery({
    queryKey: file ? ["project-versions", workspaceId, userId, projectId, "file", file.id] : ["project-versions", workspaceId, userId, projectId],
    queryFn: () => getApi().listProjectVersions(projectId, file?.id),
    enabled: active,
  });
  return (
    <>
      {file && <div className="mb-2 flex items-center justify-between gap-2">
        <span className="truncate text-label font-medium" title={file.name}>{file.name}</span>
        <Button size="sm" variant="ghost" onClick={onProjectHistory}>{t(($) => $.file_canvas.sidebar.project_versions)}</Button>
      </div>}
      {versions.isPending ? <p role="status" className="px-2 py-3 text-label text-muted-foreground">{t(($) => $.file_canvas.sidebar.loading_versions)}</p>
        : versions.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 px-2 py-3 text-label text-muted-foreground">
          <span>{t(($) => $.file_canvas.versions.error)}</span>
          <Button size="sm" variant="outline" onClick={() => void versions.refetch()}>{t(($) => $.file_canvas.retry)}</Button>
        </div>
          : !versions.data.versions.length ? <p className="px-2 py-3 text-label text-muted-foreground">{t(($) => $.file_canvas.sidebar.no_versions)}</p>
            : <ul className="grid gap-1">
              {versions.data.versions.map(({ commit, message, created_at }) => (
                <li key={commit} className="flex min-w-0 items-center gap-1">
                  <button type="button" title={message} className="flex min-w-0 flex-1 flex-col rounded-md px-2 py-1.5 text-left hover:bg-accent aria-current:bg-accent"
                    disabled={pending} aria-current={!file && commit === historicalCommit ? "true" : undefined}
                    onClick={() => onOpen({ commit, message, entryId: file?.id })}>
                    <span className="w-full truncate text-label">{message}</span>
                    <time dateTime={created_at} className="text-caption text-muted-foreground">{new Date(created_at).toLocaleString(i18n.language)}</time>
                  </button>
                  {!file && <Button size="icon-sm" variant="ghost" disabled={pending} aria-label={t(($) => $.file_canvas.versions.open_copy)} title={t(($) => $.file_canvas.versions.open_copy)}
                    onClick={() => onOpen({ commit, message, whole: true })}><FolderOpen aria-hidden="true" /></Button>}
                </li>
              ))}
            </ul>}
    </>
  );
}
