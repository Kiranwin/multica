import { useEffect, useRef, useState } from "react";
import { X } from "@multica/ui/icons";
import doctypeCad from "../../assets/doctype/cad.svg?url";
import doctypeMarkdown from "../../assets/doctype/markdown.svg?url";
import doctypeAi from "../../assets/doctype/ai.svg?url";
import doctypeAudio from "../../assets/doctype/audio.svg?url";
import doctypeCsv from "../../assets/doctype/csv.svg?url";
import doctypeEps from "../../assets/doctype/eps.svg?url";
import doctypeExcel from "../../assets/doctype/excel.svg?url";
import doctypeExe from "../../assets/doctype/exe.svg?url";
import doctypeFolder from "../../assets/doctype/folder.svg?url";
import doctypeHtml from "../../assets/doctype/html.svg?url";
import doctypeImage from "../../assets/doctype/image.svg?url";
import doctypeKeynote from "../../assets/doctype/keynote.svg?url";
import doctypeMp4 from "../../assets/doctype/mp4.svg?url";
import doctypePages from "../../assets/doctype/pages.svg?url";
import doctypePdf from "../../assets/doctype/pdf.svg?url";
import doctypePpt from "../../assets/doctype/ppt.svg?url";
import doctypePsd from "../../assets/doctype/psd.svg?url";
import doctypeRtf from "../../assets/doctype/rtf.svg?url";
import doctypeTxt from "../../assets/doctype/txt.svg?url";
import doctypeUnknown from "../../assets/doctype/unknown.svg?url";
import doctypeVideo from "../../assets/doctype/video.svg?url";
import doctypeVisio from "../../assets/doctype/visio.svg?url";
import doctypeWord from "../../assets/doctype/word.svg?url";
import doctypeXml from "../../assets/doctype/xml.svg?url";
import doctypeZip from "../../assets/doctype/zip.svg?url";
import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@multica/ui/components/ui/dialog";
import { useT } from "@multica/views/i18n";
import type { ProjectFileEntry, ProjectFileKind, ProjectFilePreview } from "../../../shared/project-files";

const fileIcons = new Map<string, { kind: string; src: string }>([
  ...["dwg", "dxf"].map((extension) => [extension, { kind: "cad", src: doctypeCad }] as const),
  ...["md", "markdown"].map((extension) => [extension, { kind: "markdown", src: doctypeMarkdown }] as const),
  ...["doc", "docx"].map((extension) => [extension, { kind: "word", src: doctypeWord }] as const),
  ...["xls", "xlsx"].map((extension) => [extension, { kind: "excel", src: doctypeExcel }] as const),
  ...["ppt", "pptx"].map((extension) => [extension, { kind: "ppt", src: doctypePpt }] as const),
  ["pdf", { kind: "pdf", src: doctypePdf }], ["csv", { kind: "csv", src: doctypeCsv }], ["rtf", { kind: "rtf", src: doctypeRtf }],
  ...["vsd", "vsdx"].map((extension) => [extension, { kind: "visio", src: doctypeVisio }] as const),
  ["ai", { kind: "ai", src: doctypeAi }], ["eps", { kind: "eps", src: doctypeEps }], ["psd", { kind: "psd", src: doctypePsd }],
  ["key", { kind: "keynote", src: doctypeKeynote }], ["pages", { kind: "pages", src: doctypePages }],
  ...["html", "htm"].map((extension) => [extension, { kind: "html", src: doctypeHtml }] as const),
  ["xml", { kind: "xml", src: doctypeXml }], ["exe", { kind: "exe", src: doctypeExe }], ["zip", { kind: "zip", src: doctypeZip }],
  ...["mp3", "wav", "m4a", "flac"].map((extension) => [extension, { kind: "audio", src: doctypeAudio }] as const),
  ["mp4", { kind: "mp4", src: doctypeMp4 }],
  ...["mov", "avi", "webm"].map((extension) => [extension, { kind: "video", src: doctypeVideo }] as const),
]);
const kindIcons = {
  folder: { kind: "folder", src: doctypeFolder }, image: { kind: "image", src: doctypeImage },
  text: { kind: "txt", src: doctypeTxt }, document: { kind: "unknown", src: doctypeUnknown },
  other: { kind: "unknown", src: doctypeUnknown },
};
const EMPTY = "flex min-h-36 items-center justify-center px-4 text-center text-body text-muted-foreground";

function fileIcon(kind: ProjectFileKind, name = "") {
  if (kind === "folder") return kindIcons.folder;
  if (kind === "image") return kindIcons.image;
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return fileIcons.get(extension) ?? kindIcons[kind];
}

export function FileGlyph({ kind, name, className = "size-5" }: { kind: ProjectFileKind; name?: string; className?: string }) {
  const icon = fileIcon(kind, name);
  return <img alt="" aria-hidden="true" draggable={false} data-file-kind={icon.kind} src={icon.src} className={`shrink-0 object-contain ${className}`} />;
}

const thumbnailQueue: (() => void)[] = [];
let thumbnailRequests = 0;
function pumpThumbnails() {
  while (thumbnailRequests < 4 && thumbnailQueue.length) thumbnailQueue.shift()?.();
}

export function FileThumbnail({ projectId, entry, className, eager = false }: { projectId: string; entry: ProjectFileEntry; className?: string; eager?: boolean }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (entry.kind !== "image" || !frame.current) return;
    let active = true;
    function load() {
      thumbnailQueue.push(() => {
        if (!active) return;
        thumbnailRequests++;
        void window.desktopAPI.projectFiles.preview(projectId, entry.id, true).then((result) => {
          if (active && result.kind === "image") setUrl(result.url);
        }).catch(() => {}).finally(() => {
          thumbnailRequests--;
          pumpThumbnails();
        });
      });
      pumpThumbnails();
    }
    if (eager || typeof IntersectionObserver === "undefined") {
      load();
      return () => { active = false; };
    }
    const observer = new IntersectionObserver(([observation]) => {
      if (!observation?.isIntersecting) return;
      observer.disconnect();
      load();
    });
    observer.observe(frame.current);
    return () => { active = false; observer.disconnect(); };
  }, [eager, entry.id, entry.kind, projectId]);

  return (
    <span ref={frame} className={`grid aspect-[4/3] w-full place-items-center overflow-hidden bg-muted text-muted-foreground ${className ?? ""}`}>
      {url ? <img src={url} alt="" loading="lazy" className="size-full object-contain" /> : <FileGlyph kind={entry.kind} name={entry.name} className="size-8" />}
    </span>
  );
}

function PdfPreview({ bytes, name }: { bytes: Uint8Array<ArrayBuffer>; name: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [bytes]);
  return url && <iframe src={url} title={name} className="h-full min-h-64 w-full border-0 bg-background" />;
}

function FilePreviewContent({ projectId, entry }: { projectId: string; entry: ProjectFileEntry }) {
  const { t } = useT("projects");
  const [preview, setPreview] = useState<ProjectFilePreview>();
  useEffect(() => {
    let active = true;
    void window.desktopAPI.projectFiles.preview(projectId, entry.id).then((result) => {
      if (active) setPreview(result);
    }).catch(() => {
      if (active) setPreview({ kind: "unavailable" });
    });
    return () => { active = false; };
  }, [entry.id, projectId]);

  if (!preview) return <p role="status" className={EMPTY}>{t(($) => $.file_canvas.loading_preview)}</p>;
  if (preview.kind === "pdf") return <PdfPreview bytes={preview.bytes} name={entry.name} />;
  if (preview.kind === "image") return <img src={preview.url} alt={entry.name} className="h-full w-full object-contain" />;
  if (preview.kind === "text") {
    return (
      <div className="h-full overflow-auto">
        {preview.truncated && <p role="status" className="border-b px-4 py-2 text-label text-muted-foreground">{t(($) => $.file_canvas.preview_truncated)}</p>}
        <pre className="p-4 font-mono text-label break-words whitespace-pre-wrap">{preview.text}</pre>
      </div>
    );
  }
  return <p role="status" className={EMPTY}>{t(($) => $.file_canvas.preview_status[preview.kind])}</p>;
}

export function ProjectFilePreviewDialog({ projectId, entry, revision, open, onClose, onClosed, trigger }: {
  projectId: string;
  entry: ProjectFileEntry | undefined;
  revision: number;
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
  trigger: React.RefObject<HTMLElement | null>;
}) {
  const { t } = useT("projects");
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }} onOpenChangeComplete={(next) => { if (!next) onClosed(); }}>
      <DialogContent showCloseButton={false} finalFocus={trigger} aria-describedby={undefined} className="right-4 left-auto grid h-[calc(100%-2rem)] w-full max-w-[min(40rem,calc(100%-2rem))] translate-x-0 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-[min(40rem,calc(100%-2rem))]">
        <div className="flex min-w-0 items-center gap-2 border-b px-4 py-3">
          {entry && <FileGlyph kind={entry.kind} name={entry.name} />}
          <DialogTitle className="min-w-0 flex-1 truncate text-body" title={entry?.name}>{entry?.name}</DialogTitle>
          <DialogClose render={<Button variant="ghost" size="icon-sm" aria-label={t(($) => $.file_canvas.close_preview)} />}><X aria-hidden="true" /></DialogClose>
        </div>
        <div className="min-h-0 bg-card">
          {entry && <FilePreviewContent key={`${entry.id}:${revision}`} projectId={projectId} entry={entry} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
