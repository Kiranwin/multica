import { useIsFetching, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getApi } from "@multica/core/api";
import { ArrowUpRight, ChevronRight, Download, Ellipsis, FolderOpen, PanelLeft, RefreshCw, Unlink, Upload } from "@multica/ui/icons";
import { projectResourcesOptions } from "@multica/core/projects";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@multica/ui/components/ui/dropdown-menu";
import { useT } from "@multica/views/i18n";
import { useAppShell } from "@multica/views/layout";
import { AppLink } from "@multica/views/navigation";
import { useLocalDaemonStatus } from "@multica/views/platform";
import { useState, type ReactNode } from "react";
import { currentDeviceFolder } from "./project-file-model";
import { ProjectFileCanvas, projectCanvasKey } from "./project-file-canvas";
import "./project-file-canvas.css";

function CanvasState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="project-file-dots grid min-h-0 flex-1 place-items-center overflow-auto p-6">
      <div className="grid w-full max-w-sm justify-items-center gap-3 rounded-xl border bg-card p-6 text-center text-body text-muted-foreground">
        <FolderOpen aria-hidden="true" className="size-6" />
        {children}
        {action}
      </div>
    </div>
  );
}

function ProjectVersionControls({ projectId, workspaceId, userId, onSynced }: {
  projectId: string;
  workspaceId: string;
  userId: string;
  onSynced: () => void;
}) {
  const { t } = useT("projects");
  const client = useQueryClient();
  const [message, setMessage] = useState("");
  const [editingMessage, setEditingMessage] = useState(false);
  const [externalReferences, setExternalReferences] = useState<string[] | null>(null);
  const versionsKey = ["project-versions", workspaceId, userId, projectId] as const;
  const versions = useQuery({ queryKey: versionsKey, queryFn: () => getApi().listProjectVersions(projectId) });
  const changes = useQuery({ queryKey: [...versionsKey, "changes"], queryFn: () => window.desktopAPI.projectCanvas.changes(projectId), enabled: editingMessage, staleTime: 0 });
  const submit = useMutation({
    mutationFn: async () => {
      const commit = await window.desktopAPI.projectCanvas.submit(projectId, getApi().getToken(), message.trim());
      if (!commit) throw new Error("Project version was not confirmed");
    },
    onSuccess: async () => {
      onSynced();
      setMessage("");
      setEditingMessage(false);
      await client.invalidateQueries({ queryKey: versionsKey });
    },
  });
  const sync = useMutation({
    mutationFn: async () => {
      return window.desktopAPI.projectCanvas.sync(projectId, getApi().getToken());
    },
    onSuccess: async () => {
      onSynced();
      await client.invalidateQueries({ queryKey: versionsKey });
    },
  });
  const conflicts = sync.data ?? [];
  const error = submit.error ?? sync.error ?? changes.error ?? versions.error;
  async function submitProjectVersion() {
    const references = await window.desktopAPI.projectCanvas.externalReferences(projectId);
    if (references.length) setExternalReferences(references);
    else submit.mutate();
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {versions.data?.versions[0] && <span className="max-w-44 truncate text-caption text-muted-foreground" title={versions.data.versions[0].message}>{versions.data.versions[0].message}</span>}
      {editingMessage ? (
        <form className="flex items-center gap-1.5" onSubmit={(event) => { event.preventDefault(); void submitProjectVersion(); }}>
          {changes.data && <details><summary>{t(($) => $.file_canvas.versions.changes)} ({changes.data.length})</summary><pre className="max-h-44 overflow-auto text-caption">{changes.data.join("\n")}</pre></details>}
          <input className="h-8 w-44 rounded-md border bg-card px-2 text-label" aria-label={t(($) => $.file_canvas.versions.message)} placeholder={t(($) => $.file_canvas.versions.message_placeholder)} value={message} onChange={(event) => setMessage(event.target.value)} autoFocus />
          <Button type="submit" size="sm" disabled={!message.trim() || submit.isPending || sync.isPending || !changes.isSuccess}>{t(($) => $.file_canvas.versions.submit)}</Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditingMessage(false)}>{t(($) => $.file_canvas.versions.cancel)}</Button>
        </form>
      ) : (
        <Button variant="outline" size="sm" disabled={submit.isPending || versions.isPending || versions.isError} onClick={() => setEditingMessage(true)}>
          <Upload aria-hidden="true" />{t(($) => $.file_canvas.versions.submit)}
        </Button>
      )}
      <Button variant="outline" size="sm" disabled={submit.isPending || sync.isPending} onClick={() => sync.mutate()}>
        <Download aria-hidden="true" />{t(($) => $.file_canvas.versions.sync)}
      </Button>
      {conflicts.length > 0 && <details open className="max-w-sm text-caption" role="status">
        <summary>{t(($) => $.file_canvas.versions.local_changes_preserved, { count: conflicts.length })}</summary>
        <ul className="max-h-32 overflow-auto">{conflicts.map(path => <li key={path}>{path}</li>)}</ul>
      </details>}
      {error && <span role="alert" className="text-caption text-destructive">{t(($) => $.file_canvas.versions.error)} {error.message}</span>}
      <Dialog open={Boolean(externalReferences)} onOpenChange={(open) => { if (!open) setExternalReferences(null); }}>
        <DialogContent className="w-full max-w-lg">
          <DialogHeader><DialogTitle className="text-body">{t(($) => $.file_canvas.versions.external_references_title)}</DialogTitle></DialogHeader>
          <p className="text-label text-muted-foreground">{t(($) => $.file_canvas.versions.external_references_description)}</p>
          <ul className="max-h-48 overflow-auto rounded-md border bg-muted/50 p-3 text-label">
            {externalReferences?.map((file, index) => <li key={`${file}:${index}`} className="break-all">{file}</li>)}
          </ul>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setExternalReferences(null)}>
              {t(($) => $.file_canvas.versions.return_to_process)}
            </Button>
            <Button type="button" size="sm" disabled={submit.isPending} onClick={() => {
              setExternalReferences(null);
              submit.mutate();
            }}>{t(($) => $.file_canvas.versions.submit_anyway)}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function ProjectFileWorkspace({ workspaceId, userId, project, detailHref }: {
  workspaceId: string;
  userId: string;
  project: Project;
  detailHref: string;
}) {
  const { t } = useT("projects");
  const shell = useAppShell();
  const api = window.desktopAPI.projectFiles;
  const client = useQueryClient();
  const { daemonId } = useLocalDaemonStatus();
  const resources = useQuery(projectResourcesOptions(workspaceId, project.id));
  const deviceFolder = currentDeviceFolder(resources.data ?? [], daemonId);
  const grantKey = ["project-files", workspaceId, userId, project.id, "grant"] as const;
  const grant = useQuery({
    queryKey: grantKey,
    queryFn: () => api.get(project.id),
    gcTime: 0,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const choose = useMutation({
    mutationFn: () => deviceFolder ? api.choose(project.id, deviceFolder.path) : api.choose(project.id),
    onSuccess: async (next) => {
      if (!next) return;
      await client.cancelQueries({ queryKey: grantKey, exact: true });
      if (client.getQueryState(grantKey)) client.setQueryData(grantKey, next);
    },
  });
  const forget = useMutation({
    mutationFn: () => api.forget(project.id),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: grantKey, exact: true });
      if (client.getQueryState(grantKey)) client.setQueryData(grantKey, null);
    },
  });
  const tree = useQuery({
    queryKey: ["project-files", workspaceId, userId, project.id, "tree", grant.data?.id],
    queryFn: () => api.scan(project.id),
    enabled: Boolean(grant.data),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const canvasQuery = { queryKey: projectCanvasKey(workspaceId, userId, project.id) };
  const fetchingCanvas = useIsFetching(canvasQuery);
  const busy = choose.isPending || forget.isPending;
  function refreshFiles() {
    void tree.refetch().then(() => client.invalidateQueries(canvasQuery));
  }
  function chooseFolder() {
    forget.reset();
    choose.mutate();
  }
  function unlinkFolder() {
    choose.reset();
    forget.mutate();
  }
  const folderButton = (
    <Button variant={grant.data ? "outline" : "default"} size="sm" onClick={chooseFolder} disabled={busy}>
      <FolderOpen aria-hidden="true" />
      {grant.data ? t(($) => $.file_canvas.change_folder) : deviceFolder ? t(($) => $.file_canvas.authorize_folder) : t(($) => $.file_canvas.choose_folder)}
    </Button>
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b bg-background px-3 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {shell && <Button type="button" variant="ghost" size="sm" onClick={shell.toggleNav}
            aria-expanded={shell.panelOpen}>
            <PanelLeft aria-hidden="true" />{t(($) => $.page.title)}
          </Button>}
          {shell && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
          <h1 className="min-w-0 truncate text-body font-semibold" title={project.title}>{project.title}</h1>
          <AppLink href={detailHref} aria-label={t(($) => $.file_canvas.project_details)} title={t(($) => $.file_canvas.project_details)} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </AppLink>
        </div>
        {grant.data && (
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <ProjectVersionControls key={grant.data.id} projectId={project.id} workspaceId={workspaceId} userId={userId} onSynced={refreshFiles} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" />}
                aria-label={t(($) => $.file_canvas.folder_actions)} title={grant.data.name}><Ellipsis aria-hidden="true" /></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={busy} onClick={chooseFolder}><FolderOpen aria-hidden="true" />{t(($) => $.file_canvas.change_folder)}</DropdownMenuItem>
                <DropdownMenuItem disabled={busy || tree.isFetching || fetchingCanvas > 0} onClick={refreshFiles}><RefreshCw aria-hidden="true" />{t(($) => $.file_canvas.refresh)}</DropdownMenuItem>
                <DropdownMenuItem disabled={busy} onClick={unlinkFolder}><Unlink aria-hidden="true" />{t(($) => $.file_canvas.unlink)}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </header>
      {(choose.isError || forget.isError) && <p role="alert" className="border-b px-4 py-2 text-label text-destructive">{choose.isError ? t(($) => $.file_canvas.choose_failed) : t(($) => $.file_canvas.unlink_failed)}</p>}
      {grant.isPending ? (
        <CanvasState><p role="status">{t(($) => $.file_canvas.loading_files)}</p></CanvasState>
      ) : grant.isError && !grant.data ? (
        <CanvasState action={<Button variant="outline" size="sm" onClick={() => void grant.refetch()}>{t(($) => $.file_canvas.retry)}</Button>}><p role="status">{t(($) => $.file_canvas.folder_unavailable)}</p></CanvasState>
      ) : !grant.data ? (
        <CanvasState action={folderButton}>
          <p className="text-body font-semibold text-foreground">{deviceFolder ? t(($) => $.file_canvas.linked_folder, { name: deviceFolder.label }) : t(($) => $.file_canvas.no_folder)}</p>
          <p>{t(($) => $.file_canvas.folder_access_note)}</p>
        </CanvasState>
      ) : tree.isPending ? (
        <CanvasState><p role="status">{t(($) => $.file_canvas.loading_files)}</p></CanvasState>
      ) : !tree.data || tree.isError ? (
        <CanvasState action={<Button variant="outline" size="sm" onClick={() => void tree.refetch()}>{t(($) => $.file_canvas.retry)}</Button>}><p role="status">{t(($) => $.file_canvas.folder_unavailable)}</p></CanvasState>
      ) : (
        <ProjectFileCanvas
          key={JSON.stringify([workspaceId, userId, project.id, grant.data.id])}
          tree={tree.data}
          revision={tree.dataUpdatedAt}
          rootName={grant.data.name}
          projectName={project.title}
          projectId={project.id}
          workspaceId={workspaceId}
          userId={userId}
        />
      )}
    </div>
  );
}
