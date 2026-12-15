import { useMemo, useRef, useState } from "react";
import { FileGlyph } from "./project-file-preview";
import { Search } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Checkbox } from "@multica/ui/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { Textarea } from "@multica/ui/components/ui/textarea";
import { useT } from "@multica/views/i18n";
import { CANVAS_COLORS, CANVAS_LIMITS, normalizeCanvasUrl, type CanvasColor } from "../../../shared/project-canvas";
import type { ProjectFileEntry } from "../../../shared/project-files";
import { buildFileIndex, filterProjectFiles, folderTrail } from "./project-file-model";

const EMPTY = "text-body text-muted-foreground";

/** Pick scanned entries to reference; no filesystem changes are made. */
export function CanvasFilePicker({
  open,
  entries,
  filter = "all",
  excludeId,
  busy,
  onClose,
  onExited,
  onPick,
}: {
  open: boolean;
  entries: readonly ProjectFileEntry[];
  filter?: "all" | "folder" | "file";
  excludeId?: string;
  busy?: boolean;
  onClose: () => void;
  onExited: () => void;
  onPick: (entryIds: string[]) => void;
}) {
  const { t, i18n } = useT("projects");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const index = useMemo(() => buildFileIndex(entries), [entries]);
  const foldersOnly = filter === "folder";
  const eligible = useMemo(() => entries.filter((entry) => entry.id !== excludeId &&
    (filter === "all" || (entry.kind === "folder") === foldersOnly)), [entries, excludeId, filter, foldersOnly]);
  const visible = filterProjectFiles(eligible, search, "all", i18n.language);
  const action = t(($) => foldersOnly ? $.file_canvas.canvas_view.add_folder : $.file_canvas.canvas_view.pick_files);

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}
      onOpenChangeComplete={(next) => { if (!next) onExited(); }}>
      <DialogContent aria-describedby={undefined} className="grid max-h-[min(36rem,calc(100%-4rem))] w-full max-w-lg grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0">
        <DialogHeader className="border-b px-4 py-3">
          <DialogTitle className="text-body">{action}</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <label className="flex h-8 flex-1 items-center gap-2 rounded-md border bg-card px-2 text-muted-foreground">
            <Search aria-hidden="true" className="size-3.5" />
            <input
              className="w-full bg-transparent text-label text-foreground"
              aria-label={t(($) => $.file_canvas.search)}
              placeholder={t(($) => $.file_canvas.search)}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="min-h-0 overflow-auto px-2 py-2">
          {!visible.length ? (
            <p className={`px-2 py-6 text-center ${EMPTY}`}>{t(($) => foldersOnly ? $.file_canvas.canvas_view.pick_folders_empty : eligible.length ? $.file_canvas.no_results : $.file_canvas.canvas_view.pick_files_empty)}</p>
          ) : (
            <ul>
              {visible.map((entry) => {
                const checked = picked.has(entry.id);
                const trail = folderTrail(index.byId, entry.parentId).map((folder) => folder.name).join(" / ");
                return (
                  <li key={entry.id}>
                    <label className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(value) => {
                          setPicked((old) => {
                            const next = new Set(old);
                            if (value) next.add(entry.id);
                            else next.delete(entry.id);
                            return next;
                          });
                        }}
                      />
                      <FileGlyph kind={entry.kind} name={entry.name} />
                      <span className="min-w-0 flex-1 truncate text-label">{entry.name}</span>
                      {trail && <span className="max-w-40 shrink-0 truncate text-caption text-muted-foreground">{trail}</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 flex items-center justify-between gap-2 border-t px-4 py-3">
          <p className="min-w-0 flex-1 text-caption text-muted-foreground">{t(($) => $.file_canvas.canvas_view.pick_files_hint)}</p>
          <Button variant="ghost" size="sm" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
          <Button size="sm" disabled={!picked.size || busy} onClick={() => { onPick([...picked].filter((id) => eligible.some((entry) => entry.id === id))); onClose(); }}>
            {t(($) => foldersOnly ? $.file_canvas.canvas_view.add_folder : $.file_canvas.canvas_view.add_files)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}


export function CanvasNameDialog({
  open,
  title,
  initialValue,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  initialValue: string;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useT("projects");
  const [value, setValue] = useState(initialValue);
  const [seen, setSeen] = useState(initialValue);
  // Reset the input when the dialog targets a different item.
  if (seen !== initialValue) {
    setSeen(initialValue);
    setValue(initialValue);
  }
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="w-full max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-body">{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!value.trim()) return;
            onSubmit(value.trim());
            onClose();
          }}
        >
          <label className="grid gap-1.5">
            <span className="text-label text-muted-foreground">{title}</span>
            <Input autoFocus value={value} onChange={(event) => setValue(event.target.value)} maxLength={4096} />
          </label>
          <DialogFooter className="mt-4">
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="submit" size="sm" disabled={!value.trim()}>{t(($) => $.file_canvas.canvas_view.save)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CanvasUrlDialog({ initial, open, busy, onClose, onExited, onSubmit }: {
  initial?: { title: string; url: string };
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onExited: () => void;
  onSubmit: (title: string, url: string) => Promise<boolean>;
}) {
  const { t } = useT("projects");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [address, setAddress] = useState(initial?.url ?? "");
  const [attempted, setAttempted] = useState(false);
  const normalized = normalizeCanvasUrl(address);
  const invalid = attempted && !normalized;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      onOpenChangeComplete={(next) => { if (!next) onExited(); }}>
      <DialogContent aria-describedby={undefined} className="w-full max-w-md">
        <DialogHeader><DialogTitle className="text-body">{t(($) => initial ? $.file_canvas.canvas_view.edit_card : $.file_canvas.canvas_view.add_url)}</DialogTitle></DialogHeader>
        <form className="grid gap-4" onSubmit={async (event) => {
          event.preventDefault();
          setAttempted(true);
          if (!busy && normalized && title.trim() && await onSubmit(title.trim(), normalized)) onClose();
        }}>
          <label className="grid gap-1.5 text-label">
            {t(($) => $.file_canvas.canvas_view.url_title)}
            <Input autoFocus required maxLength={CANVAS_LIMITS.nameLength} value={title} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <label className="grid gap-1.5 text-label">
            {t(($) => $.file_canvas.canvas_view.url_address)}
            <Input required inputMode="url" autoCapitalize="none" spellCheck={false} aria-invalid={invalid} aria-describedby={invalid ? "canvas-url-error" : undefined} maxLength={CANVAS_LIMITS.urlLength} value={address} onChange={(event) => setAddress(event.target.value)} />
          </label>
          {invalid && <p id="canvas-url-error" role="alert" className="text-label text-destructive">{t(($) => $.file_canvas.canvas_view.error_invalid_url)}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="submit" size="sm" disabled={busy || !title.trim() || !address.trim()}>{t(($) => initial ? $.file_canvas.canvas_view.save : $.file_canvas.canvas_view.create)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CanvasNoteDialog({ initial, open, busy, onClose, onExited, onSubmit }: {
  initial?: { text: string; color: CanvasColor | null };
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onExited: () => void;
  onSubmit: (text: string, color: CanvasColor | null) => Promise<boolean>;
}) {
  const { t } = useT("projects");
  const [text, setText] = useState(initial?.text ?? "");
  const [color, setColor] = useState<CanvasColor | null>(initial?.color ?? null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      onOpenChangeComplete={(next) => { if (!next) onExited(); }}>
      <DialogContent aria-describedby={undefined} className="w-full max-w-md">
        <DialogHeader><DialogTitle className="text-body">{t(($) => initial ? $.file_canvas.canvas_view.edit_card : $.file_canvas.canvas_view.new_card)}</DialogTitle></DialogHeader>
        <form className="grid gap-4" onSubmit={async (event) => {
          event.preventDefault();
          if (!busy && await onSubmit(text, color)) onClose();
        }}>
          <Textarea autoFocus className="min-h-32" aria-label={t(($) => $.file_canvas.canvas_view.card_placeholder)} placeholder={t(($) => $.file_canvas.canvas_view.card_placeholder)} maxLength={CANVAS_LIMITS.contentLength} value={text} onChange={(event) => setText(event.target.value)} />
          <label className="grid gap-1.5 text-label">
            {t(($) => $.file_canvas.canvas_view.color)}
            <select className="h-8 rounded-md border bg-background px-2 text-label" value={color ?? ""} onChange={(event) => {
              setColor(CANVAS_COLORS.find((item) => item === event.target.value) ?? null);
            }}>
              <option value="">{t(($) => $.file_canvas.canvas_view.default_color)}</option>
              {CANVAS_COLORS.map((item) => <option key={item} value={item}>{t(($) => $.file_canvas.canvas_view.colors[item])}</option>)}
            </select>
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="submit" size="sm" disabled={busy}>{t(($) => $.file_canvas.canvas_view.save)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CanvasStickyNoteDialog({ initial, open, busy, onClose, onExited, onSubmit }: {
  initial?: { title: string; text: string; color: CanvasColor | null };
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onExited: () => void;
  onSubmit: (title: string, text: string, color: CanvasColor | null) => Promise<boolean>;
}) {
  const { t } = useT("projects");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [text, setText] = useState(initial?.text ?? "");
  const [color, setColor] = useState<CanvasColor | null>(initial?.color ?? null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      onOpenChangeComplete={(next) => { if (!next) onExited(); }}>
      <DialogContent aria-describedby={undefined} className="w-full max-w-md">
        <DialogHeader><DialogTitle className="text-body">{t(($) => initial ? $.file_canvas.canvas_view.edit_sticky_note : $.file_canvas.canvas_view.new_sticky_note)}</DialogTitle></DialogHeader>
        <form className="grid gap-4" onSubmit={async (event) => {
          event.preventDefault();
          if (!busy && await onSubmit(title.trim(), text, color)) onClose();
        }}>
          <Input autoFocus required maxLength={CANVAS_LIMITS.nameLength} aria-label={t(($) => $.file_canvas.canvas_view.sticky_note_title)}
            placeholder={t(($) => $.file_canvas.canvas_view.sticky_note_title)} value={title} onChange={(event) => setTitle(event.target.value)} />
          <Textarea className="min-h-32" aria-label={t(($) => $.file_canvas.canvas_view.sticky_note_body)}
            placeholder={t(($) => $.file_canvas.canvas_view.sticky_note_body)} maxLength={CANVAS_LIMITS.contentLength} value={text} onChange={(event) => setText(event.target.value)} />
          <label className="grid gap-1.5 text-label">
            {t(($) => $.file_canvas.canvas_view.color)}
            <select className="h-8 rounded-md border bg-background px-2 text-label" value={color ?? ""} onChange={(event) => {
              setColor(CANVAS_COLORS.find((item) => item === event.target.value) ?? null);
            }}>
              <option value="">{t(($) => $.file_canvas.canvas_view.default_color)}</option>
              {CANVAS_COLORS.map((item) => <option key={item} value={item}>{t(($) => $.file_canvas.canvas_view.colors[item])}</option>)}
            </select>
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="submit" size="sm" disabled={busy || !title.trim()}>{t(($) => $.file_canvas.canvas_view.save)}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CanvasRemoveFileDialog({ open, name, canDelete, busy, onClose, onExited, onSubmit }: {
  open: boolean;
  name: string;
  canDelete: boolean;
  busy: boolean;
  onClose: () => void;
  onExited: () => void;
  onSubmit: (deleteFromDisk: boolean) => Promise<void>;
}) {
  const { t } = useT("projects");
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const deleting = canDelete && deleteFromDisk;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}
      onOpenChangeComplete={(next) => { if (!next) onExited(); }}>
      <DialogContent showCloseButton={false} initialFocus={confirm}>
        <DialogHeader>
          <DialogTitle>{t(($) => $.file_canvas.canvas_view.remove_file)}</DialogTitle>
          <DialogDescription className="break-words">{name}</DialogDescription>
        </DialogHeader>
        {canDelete && <div className="grid gap-1.5">
          <label className="flex items-center gap-2 text-label">
            <Checkbox checked={deleting} disabled={busy} onCheckedChange={setDeleteFromDisk} />
            {t(($) => $.file_canvas.canvas_view.delete_from_disk)}
          </label>
          <p className="text-caption text-muted-foreground">{t(($) => $.file_canvas.canvas_view.delete_session_hint)}</p>
        </div>}
        <DialogFooter>
          <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
          <Button ref={confirm} size="sm" variant={deleting ? "destructive" : "default"} disabled={busy}
            onClick={() => void onSubmit(deleting)}>
            {t(($) => deleting ? $.file_canvas.canvas_view.delete_from_disk : $.file_canvas.canvas_view.remove_from_canvas)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
