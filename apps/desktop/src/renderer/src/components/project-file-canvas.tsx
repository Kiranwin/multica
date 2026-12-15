import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { animate } from "motion/react";
import { toast } from "sonner";
import { getApi } from "@multica/core/api";
import { useReducedMotion } from "@multica/core/appearance";
import { Button } from "@multica/ui/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@multica/ui/components/ui/tabs";
import { ChevronRight, PanelRight, Redo2, Undo2 } from "@multica/ui/icons";
import { UI_EASE_OUT, UI_MOTION_DURATION } from "@multica/ui/lib/motion";
import { useT } from "@multica/views/i18n";
import type { CanvasView, CanvasCommand, Point } from "../../../shared/project-canvas";
import type { ProjectFileTree } from "../../../shared/project-files";
import { ProjectCanvas, type CanvasSelection, type ProjectCanvasHandle } from "./project-canvas";
import { ProjectCanvasFiles } from "./project-canvas-files";
import type { CanvasViewport } from "./project-canvas-gesture";
import { selectionIds } from "./project-canvas-interaction";
import { cardName, nextCardPosition } from "./project-canvas-model";

import { folderPageSize, projectCanvasView, type CanvasBranch } from "./project-canvas-projection";
import { ProjectCanvasSurface } from "./project-canvas-surface";
import { ProjectCanvasSearch } from "./project-canvas-search";
import { ProjectCanvasVersions, type HistoryFile } from "./project-canvas-versions";
import { buildFileIndex } from "./project-file-model";
import { createCanvasViewStore } from "../stores/project-canvas-view-store";
import { useProjectCanvasSettingsStore } from "../stores/project-canvas-settings-store";

export function projectCanvasKey(workspaceId: string, userId: string, projectId: string) {
  return ["project-canvas", workspaceId, userId, projectId] as const;
}

const emptyView: CanvasView = { cards: [], lines: [] };

type Write = { command: CanvasCommand; focusAdded?: boolean } | { files: File[]; position: Point };
interface BranchSession extends CanvasBranch { id: symbol }
interface Snapshot { commit: string; message: string; view: CanvasView }

export function ProjectFileCanvas({ tree, revision, rootName, projectName, projectId, workspaceId, userId }: {
  tree: ProjectFileTree; revision: number; rootName: string; projectId: string;
  workspaceId: string; userId: string; projectName: string;
}) {
  const { t } = useT("projects");
  const client = useQueryClient();
  const reduceMotion = useReducedMotion();
  const [selected, setSelected] = useState<CanvasSelection | null>(null);
  const [branch, setBranch] = useState<BranchSession | null>(null);
  const [navigation] = useState(() => createCanvasViewStore(JSON.stringify(projectCanvasKey(workspaceId, userId, projectId))));
  const [initialView] = useState(navigation.getState);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(initialView.expanded));
  const [visibleFolderCounts, setVisibleFolderCounts] = useState<ReadonlyMap<string, number>>(() => new Map(initialView.counts));
  const [rememberViewport] = useState(() => (viewport: CanvasViewport) => navigation.setState({ viewport }));
  const [folderId, setFolderId] = useState<string | null>(null);
  const [browseRequest, setBrowseRequest] = useState(0);
  const [sidebar, setSidebar] = useState<"files" | "versions">("files");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => useProjectCanvasSettingsStore.getState().sidebarWidth);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [historyFile, setHistoryFile] = useState<HistoryFile | null>(null);
  const [historical, setHistorical] = useState<Snapshot>();
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [focus, setFocus] = useState<{ ids: string[]; onlyWhenClipped?: boolean }>();
  const activeBranch = useRef<symbol | undefined>(undefined);
  const [layoutOffsets, setLayoutOffsets] = useState<ReadonlyMap<string, number>>();
  const layoutAnimation = useRef<{ stop: () => void }>(null);
  const fullViewport = useRef<CanvasViewport | null>(null);
  const canvasHandle = useRef<ProjectCanvasHandle>(null);
  const canvasLayout = useRef<HTMLDivElement>(null);
  const resizingSidebar = useRef(false);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const sidebarClose = useRef<HTMLButtonElement>(null);
  const sidebarId = useId();
  const key = [...projectCanvasKey(workspaceId, userId, projectId), sessionId] as const;
  const scope = { id: JSON.stringify(projectCanvasKey(workspaceId, userId, projectId)) };
  const filesKey = ["project-files", workspaceId, userId, projectId, "tree"] as const;
  const canvas = useQuery({
    queryKey: key,
    queryFn: () => window.desktopAPI.projectCanvas.get(projectId, sessionId),
    enabled: !historical,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const view = canvas.data ?? emptyView;
  const index = useMemo(() => buildFileIndex(tree.entries), [tree.entries]);
  const fullNames = useProjectCanvasSettingsStore((state) => state.filenameDisplay === "full");
  const projection = useMemo(() => projectCanvasView(view, branch, expanded, index.children, visibleFolderCounts, fullNames), [view, branch, expanded, index, visibleFolderCounts, fullNames]);
  const display = useMemo(() => {
    if (!layoutOffsets) return projection;
    return {
      ...projection,
      cards: projection.cards.map((card) => {
        const offset = layoutOffsets.get(card.id);
        if (!offset) return card;
        return { ...card, position: { ...card.position, y: card.position.y + offset }, documentPosition: card.documentPosition ?? card.position };
      }),
    };
  }, [projection, layoutOffsets]);
  const visibleSelection = useMemo(() => {
    if (!selected) return null;
    const { cardIds, lineIds } = selectionIds(selected);
    const visibleCards = new Set(projection.cards.map(({ id }) => id));
    const visibleLines = new Set(projection.lines.map(({ id }) => id));
    const cards = cardIds.filter((id) => visibleCards.has(id));
    const lines = lineIds.filter((id) => visibleLines.has(id));
    if (!cards.length && !lines.length) return null;
    if (cards.length + lines.length > 1) return { kind: "multiple" as const, cardIds: cards, lineIds: lines };
    return cards.length ? { kind: "card" as const, id: cards[0]! } : { kind: "line" as const, id: lines[0]! };
  }, [selected, projection]);

  useLayoutEffect(() => {
    if (historical) return undefined;
    const api = window.desktopAPI.projectCanvas;
    return () => {
      void api.close(projectId, sessionId).catch(() => {});
    };
  }, [historical, projectId, sessionId]);
  useLayoutEffect(() => () => layoutAnimation.current?.stop(), []);
  const branchId = branch?.id;
  useLayoutEffect(() => {
    if (branchId) canvasHandle.current?.fit();
    else if (fullViewport.current) {
      canvasHandle.current?.setViewport(fullViewport.current);
      fullViewport.current = null;
    }
  }, [branchId]);
  useLayoutEffect(() => {
    if (focus) canvasHandle.current?.focusCards(focus.ids, focus.onlyWhenClipped);
  }, [focus]);

  const write = useMutation({
    scope,
    mutationFn: async ({ action }: { action: Write; session: symbol | undefined }) => {
      if ("command" in action) {
        const result = await window.desktopAPI.projectCanvas.mutate(projectId, sessionId, action.command);
        const ids = result?.ok && result.cardId ? [result.cardId] : [];
        const add = action.command.type === "card.attach" || action.command.type === "file.pin-linked" ? action.command.card : action.command;
        const existing = (add.type === "file.add" || add.type === "project-title.add") && ids[0] !== add.id;
        const locate = action.focusAdded || existing ? ids : [];
        return { result, ids, locate };
      }
      const before = new Set(client.getQueryData<CanvasView>(key)?.cards.map(({ id }) => id));
      const dropBehavior = useProjectCanvasSettingsStore.getState().externalDropBehavior;
      const behavior = dropBehavior === "ask"
        ? (window.confirm(t(($) => $.file_canvas.canvas_view.copy_external_files)) ? "copy" : "reference")
        : dropBehavior;
      const imported = await window.desktopAPI.projectCanvas.drop(projectId, sessionId, action.files, action.position, behavior);
      return {
        result: imported && { ok: true as const, view: imported.view }, ids: imported?.cardIds ?? [],
        locate: imported?.cardIds.filter((id) => before.has(id)) ?? [],
      };
    },
    onSuccess: async ({ result, ids, locate }, { action, session }) => {
      if (result?.view) {
        await client.cancelQueries({ queryKey: key, exact: true });
        if (client.getQueryState(key)) client.setQueryData(key, result.view);
      }
      if (!result?.ok) {
        if (result?.error === "file_conflict") {
          toast.error(t(($) => $.file_canvas.canvas_view.file_conflict), { description: result.path });
        } else if (result?.error !== "history_unavailable") {
          toast.error(t(($) => result?.error === "duplicate_line" ? $.file_canvas.canvas_view.error_duplicate_line : $.file_canvas.canvas_view.error_generic));
        }
        return;
      }
      if (!client.getQueryState(key)) return;
      if (ids.length && activeBranch.current === session) {
        setBranch((current) => current && current.id === session
          ? { ...current, added: new Set([...current.added, ...ids]) } : current);
        const picks = locate.length ? locate : ids;
        setSelected(picks.length === 1 ? { kind: "card", id: picks[0]! } : { kind: "multiple", cardIds: picks, lineIds: [] });
        if (locate.length) setFocus({ ids: locate });
        else if ("command" in action && action.command.type === "card.attach") setFocus({ ids, onlyWhenClipped: true });
      }
      if ("files" in action || result.filesChanged) {
        await client.invalidateQueries({ queryKey: filesKey });
      }
    },
    onError: (error) => {
      toast.error(t(($) => $.file_canvas.canvas_view.error_generic), { description: error.message });
      void client.invalidateQueries({ queryKey: key, exact: true });
    },
  });
  const copyReference = useMutation({
    scope,
    mutationFn: (cardId: string) => window.desktopAPI.projectCanvas.copyReference(projectId, sessionId, cardId),
    onSuccess: async (result) => {
      if (!result?.ok) {
        toast.error(t(($) => $.file_canvas.canvas_view.error_generic));
        return;
      }
      await client.cancelQueries({ queryKey: key, exact: true });
      if (client.getQueryState(key)) client.setQueryData(key, result.view);
      if (result.cardId) setSelected({ kind: "card", id: result.cardId });
      await client.invalidateQueries({ queryKey: filesKey });
    },
    onError: (error) => toast.error(t(($) => $.file_canvas.canvas_view.error_generic), { description: error.message }),
  });
  async function command(next: CanvasCommand, focusAdded?: boolean) {
    try {
      return (await write.mutateAsync({ action: { command: next, focusAdded }, session: branchId })).result;
    } catch {
      return null;
    }
  }
  const fileEdit = useMutation({
    scope,
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: filesKey });
      await client.invalidateQueries({ queryKey: key, exact: true });
    },
    onError: (error) => toast.error(t(($) => $.file_canvas.versions.error), { description: error.message }),
  });
  const history = useMutation({
    mutationFn: async ({ commit, message, entryId, whole }: { commit: string; message: string; entryId?: string; whole?: boolean }) => {
      const snapshot = await window.desktopAPI.projectCanvas.history(projectId, getApi().getToken(), commit, entryId, whole);
      return snapshot ? { commit, message, view: snapshot } : null;
    },
    onSuccess: (snapshot) => {
      if (!snapshot) return;
      setHistorical(snapshot);
      setSelected(null);
    },
    onError: (error) => toast.error(t(($) => $.file_canvas.versions.error), { description: error.message }),
  });
  const busy = write.isPending || copyReference.isPending || fileEdit.isPending || history.isPending;

  function enterBranch(rootId: string) {
    if (!branch) fullViewport.current = canvasHandle.current?.getViewport() ?? null;
    layoutAnimation.current?.stop();
    setLayoutOffsets(undefined);
    const id = Symbol();
    activeBranch.current = id;
    setBranch({ rootId, id, added: new Set() });
    setSelected(null);
  }

  function returnToAll() {
    layoutAnimation.current?.stop();
    setLayoutOffsets(undefined);
    activeBranch.current = undefined;
    setBranch(null);
    setSelected(null);
  }

  function locateCard(id: string) {
    if (branch && !projection.cards.some((card) => card.id === id)) returnToAll();
    if (sidebarOpen) sidebarButton.current?.focus();
    setSidebarOpen(false);
    setSelected({ kind: "card", id });
    setFocus({ ids: [id] });
  }

  function animateFolderLayout(nextExpanded: ReadonlySet<string>, nextCounts: ReadonlyMap<string, number>) {
    layoutAnimation.current?.stop();
    navigation.setState({ expanded: [...nextExpanded], counts: [...nextCounts] });
    setExpanded(nextExpanded);
    setVisibleFolderCounts(nextCounts);
    if (reduceMotion) {
      setLayoutOffsets(undefined);
      return;
    }
    const from = new Map(display.cards.map((card) => [card.id, card.position.y]));
    const target = projectCanvasView(view, branch, nextExpanded, index.children, nextCounts, fullNames);
    const offsets = target.cards.flatMap((card) => {
      const previous = from.get(card.id);
      return previous !== undefined && previous !== card.position.y ? [[card.id, previous - card.position.y] as const] : [];
    });
    setLayoutOffsets(offsets.length ? new Map(offsets) : undefined);
    if (!offsets.length) return;
    layoutAnimation.current = animate(1, 0, {
      duration: UI_MOTION_DURATION.standard,
      ease: UI_EASE_OUT,
      onUpdate: (amount) => setLayoutOffsets(new Map(offsets.map(([cardId, offset]) => [cardId, offset * amount]))),
      onComplete: () => setLayoutOffsets(undefined),
    });
  }

  function toggleFolder(id: string) {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    animateFolderLayout(next, visibleFolderCounts);
  }

  function expandFolderMore(id: string) {
    const next = new Map(visibleFolderCounts).set(id, (visibleFolderCounts.get(id) ?? folderPageSize) + folderPageSize);
    animateFolderLayout(expanded, next);
  }

  function browseFolder(id: string) {
    setFolderId(id);
    setBrowseRequest((request) => request + 1);
    setSidebar("files");
    setSidebarOpen(true);
  }

  function showFileHistory(file: HistoryFile) {
    setHistoryFile(file);
    setSidebar("versions");
    setSidebarOpen(true);
  }

  function addFile(entryId: string, position?: Point) {
    if (!canvas.data || historical || !index.byId.has(entryId)) return;
    if (!position) closeSidebar();
    void command({ type: "file.add", id: crypto.randomUUID(), entryId,
      position: position ?? nextInsertionPosition() }, !position);
  }

  function closeSidebar() {
    setSidebarOpen(false);
    sidebarButton.current?.focus();
  }

  function resizeSidebar(event: ReactPointerEvent<HTMLDivElement>) {
    if (!resizingSidebar.current || !canvasLayout.current) return;
    const bounds = canvasLayout.current.getBoundingClientRect();
    const width = Math.min(bounds.width / 2, Math.max(240, bounds.right - event.clientX));
    setSidebarWidth(width);
  }

  function endSidebarResize() {
    resizingSidebar.current = false;
    setSidebarResizing(false);
    useProjectCanvasSettingsStore.getState().setSidebarWidth(sidebarWidth);
  }

  function nextInsertionPosition() {
    const position = nextCardPosition(projection.cards);
    const firstVisible = projection.cards[0];
    return branch && firstVisible ? { ...position, x: firstVisible.position.x } : position;
  }

  const sidebarToggle = (
    <Button ref={sidebarButton} type="button" size="sm" variant={sidebarOpen ? "secondary" : "ghost"} aria-expanded={sidebarOpen} aria-controls={sidebarId}
      onClick={() => {
        if (sidebarOpen) closeSidebar();
        else setSidebarOpen(true);
      }}>
      <PanelRight aria-hidden="true" />
      {t(($) => $.file_canvas.directory)}
    </Button>
  );
  const undoTitle = t(($) => $.file_canvas.canvas_view.undo);
  const redoTitle = t(($) => $.file_canvas.canvas_view.redo);
  const canvasToolbar = <>
    <Button size="icon-sm" variant="ghost" aria-label={undoTitle} title={undoTitle} disabled={busy || !view.history?.canUndo}
      onClick={() => void command({ type: "history.undo" })}><Undo2 aria-hidden="true" /></Button>
    <Button size="icon-sm" variant="ghost" aria-label={redoTitle} title={redoTitle} disabled={busy || !view.history?.canRedo}
      onClick={() => void command({ type: "history.redo" })}><Redo2 aria-hidden="true" /></Button>
  </>;
  const branchRoot = branch && view.cards.find(({ id }) => id === branch.rootId);
  const branchName = branchRoot && cardName(branchRoot, projectName);
  const breadcrumb = branch && (
    <div className="flex min-w-0 max-w-full items-center gap-1 rounded-lg border bg-card px-1 py-0.5 shadow-surface">
      <Button size="sm" variant="ghost" onClick={returnToAll} aria-label={t(($) => $.file_canvas.canvas_view.return_to_all)}>{t(($) => $.file_canvas.canvas_view.all_cards)}</Button>
      <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate pr-2 text-label" title={branchName || undefined}>{branchName || t(($) => $.file_canvas.canvas_view.branch)}</span>
    </div>
  );
  useLayoutEffect(() => {
    if (sidebarOpen && document.activeElement === sidebarButton.current) sidebarClose.current?.focus();
  }, [sidebarOpen]);

  return (
    <div ref={canvasLayout} className="@container flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {historical && <div className="flex min-h-11 shrink-0 flex-wrap items-center justify-end gap-2 border-b bg-background px-3 py-1">
            <span className="rounded-sm bg-muted px-2 py-1 text-caption font-medium">{t(($) => $.file_canvas.versions.read_only)}</span>
            <span className="mr-auto min-w-0 max-w-64 truncate text-label text-muted-foreground" title={historical.message}>{historical.message}</span>
            <Button size="sm" variant="outline" onClick={() => {
              setSessionId(crypto.randomUUID());
              setHistorical(undefined);
              setSelected(null);
            }}>{t(($) => $.file_canvas.versions.current)}</Button>
            <div className="ml-auto flex items-center gap-1">{canvasToolbar}{sidebarToggle}</div>
          </div>}
          <div hidden={Boolean(historical)} className={historical ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
            {(!canvas.data || canvas.isError) && <div className="flex min-h-11 shrink-0 items-center justify-end border-b px-3">{canvasToolbar}{sidebarToggle}</div>}
            {canvas.isPending ? (
              <p role="status" className="grid flex-1 place-items-center text-body text-muted-foreground">{t(($) => $.file_canvas.loading_files)}</p>
            ) : !canvas.data || canvas.isError ? (
              <div className="grid flex-1 place-items-center p-6">
                <div className="grid justify-items-center gap-3 rounded-xl border bg-card p-6 text-center text-body text-muted-foreground">
                  <p role="status">{t(($) => $.file_canvas.canvas_view.error_generic)} {canvas.error?.message}</p>
                  <Button variant="outline" size="sm" onClick={() => void canvas.refetch()}>{t(($) => $.file_canvas.retry)}</Button>
                </div>
              </div>
            ) : (
              <ProjectCanvasSurface canvas={canvasHandle} projectId={projectId} projectName={projectName} tree={tree} view={display} allCards={view.cards} busy={busy}
                selected={visibleSelection} onSelect={setSelected} command={command} onBrowseFolder={browseFolder} onToggleFolder={toggleFolder} expanded={expanded}
                initialViewport={initialView.viewport} onViewportChange={branch || historical ? undefined : rememberViewport}
                onCollapseAll={() => animateFolderLayout(new Set(), new Map())}
                moreFolders={projection.moreFolders} onExpandFolderMore={expandFolderMore}
                locatedFiles={projection.locatedFiles} onLocateFileCard={locateCard}
                onEnterBranch={enterBranch} onFileHistory={showFileHistory} onAddFile={addFile} onCopyReference={(cardId) => copyReference.mutate(cardId)} nextInsertionPosition={nextInsertionPosition}
                toolbarStart={null} toolbarEnd={sidebarToggle} breadcrumb={breadcrumb}
                search={<ProjectCanvasSearch projectName={projectName} cards={view.cards} onLocate={locateCard} />}
                history={view.history}
                onDropFiles={(files, position) => write.mutate({ action: { files, position }, session: branchId })}
                onReferenceChanged={() => void client.invalidateQueries({ queryKey: key, exact: true })}
                onOpenFile={(card) => {
                  if (!card.missing) void window.desktopAPI.projectCanvas.open(projectId, card.entryId ?? card.fileId)
                    .catch(() => toast.error(t(($) => $.file_canvas.versions.error)));
                }} />
            )}
          </div>
          {historical && <ProjectCanvas key={historical.commit} projectId={projectId} projectName={projectName} cards={historical.view.cards} lines={historical.view.lines}
            readOnly selected={selected} onSelect={setSelected} onCommand={() => {}} onActivate={(card) => {
              if (card.kind === "url") void window.desktopAPI.openExternal(card.url);
              else if (!history.isPending && card.kind === "file" && card.entryId) history.mutate({ ...historical, entryId: card.entryId });
            }} />}
        </div>
        {sidebarOpen && <div role="separator" aria-label={t(($) => $.file_canvas.sidebar.resize)} aria-orientation="vertical"
          aria-valuemin={240} aria-valuemax={Math.floor((canvasLayout.current?.clientWidth ?? 960) / 2)} aria-valuenow={Math.round(sidebarWidth)} tabIndex={0}
          className={`z-30 w-1 shrink-0 cursor-col-resize touch-none bg-border hover:bg-brand focus-visible:bg-brand ${sidebarResizing ? "bg-brand" : ""}`}
          data-sidebar-resizing={sidebarResizing || undefined}
          onPointerDown={(event) => {
            event.preventDefault();
            resizingSidebar.current = true;
            setSidebarResizing(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={resizeSidebar}
          onPointerUp={endSidebarResize}
          onPointerCancel={endSidebarResize}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const bounds = canvasLayout.current?.clientWidth ?? 960;
            const next = Math.max(240, Math.min(bounds / 2, sidebarWidth + (event.key === "ArrowLeft" ? 16 : -16)));
            setSidebarWidth(next);
            useProjectCanvasSettingsStore.getState().setSidebarWidth(next);
          }} />}
        <aside id={sidebarId} aria-label={t(($) => $.file_canvas.sidebar.title)} inert={!sidebarOpen} aria-hidden={!sidebarOpen}
          className={`min-h-0 shrink-0 overflow-hidden bg-background ${sidebarOpen ? "border-l" : "pointer-events-none w-0 opacity-0"} ${sidebarResizing || reduceMotion ? "" : "transition-[width,opacity] duration-200 ease-ui-out motion-reduce:transition-none"}`}
          style={sidebarOpen ? { width: sidebarWidth, flexBasis: sidebarWidth } : undefined}>
          <Tabs value={sidebar} onValueChange={(value) => { if (value === "files" || value === "versions") setSidebar(value); }}
            className="h-full gap-0">
            <div className="flex shrink-0 items-center gap-2 px-3 py-2">
              <TabsList className="min-w-0 flex-1" aria-label={t(($) => $.file_canvas.sidebar.title)}>
                <TabsTrigger value="files">{t(($) => $.file_canvas.sidebar.files)}</TabsTrigger>
                <TabsTrigger value="versions">{t(($) => $.file_canvas.sidebar.versions)}</TabsTrigger>
              </TabsList>
              <Button ref={sidebarClose} type="button" size="icon-sm" variant="ghost" aria-label={t(($) => $.file_canvas.sidebar.close)} title={t(($) => $.file_canvas.sidebar.close)}
                onClick={closeSidebar}>
                <PanelRight aria-hidden="true" />
              </Button>
            </div>
            <TabsContent value="files" className="min-h-0 overflow-hidden" keepMounted>
              <ProjectCanvasFiles key={browseRequest} projectId={projectId} rootName={rootName} revision={revision} entries={tree.entries} index={index}
                folderId={folderId} onBrowseFolder={setFolderId} canvas={canvas.data ?? undefined} busy={busy} readOnly={Boolean(historical)}
                onAdd={addFile} onLocate={locateCard} onEdit={fileEdit.mutateAsync} onHistory={showFileHistory} />
            </TabsContent>
            <TabsContent value="versions" className="min-h-0 overflow-auto px-3 pb-3">
              <ProjectCanvasVersions projectId={projectId} workspaceId={workspaceId} userId={userId} file={historyFile} active={sidebarOpen && sidebar === "versions"}
                historicalCommit={historical?.commit} pending={busy} onProjectHistory={() => setHistoryFile(null)} onOpen={history.mutate} />
            </TabsContent>
          </Tabs>
        </aside>
      </div>
      {tree.limited && <p role="status" className="border-t bg-card px-4 py-1.5 text-caption text-muted-foreground">{t(($) => $.file_canvas.scan_limited)}</p>}
    </div>
  );
}
