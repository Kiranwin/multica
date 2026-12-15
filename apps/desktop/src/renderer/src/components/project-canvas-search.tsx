import { useId, useRef, useState } from "react";
import { isImeComposing } from "@multica/core/utils";
import { Button } from "@multica/ui/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { ExternalLink, Hash, Search } from "@multica/ui/icons";
import { useT } from "@multica/views/i18n";
import type { CanvasDisplayCard } from "./project-canvas";
import { cardName } from "./project-canvas-model";
import { FileGlyph } from "./project-file-preview";

export function ProjectCanvasSearch({ cards, projectName, onLocate }: {
  cards: readonly CanvasDisplayCard[];
  projectName: string;
  onLocate: (id: string) => void;
}) {
  const { t, i18n } = useT("projects");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const label = t(($) => $.file_canvas.canvas_view.search_canvas);
  const search = query.trim().normalize().toLocaleLowerCase(i18n.language);
  const matches = search ? cards.filter((card) => {
    const contents = card.kind === "project-title" ? projectName : card.kind === "note" ? card.text : card.kind === "sticky-note" ? `${card.title} ${card.text}` : card.kind === "url" ? `${card.title} ${card.url}` : card.kind === "external-file" || card.kind === "external-folder" ? card.name : card.path;
    return contents.normalize().toLocaleLowerCase(i18n.language).includes(search);
  }).slice(0, 30) : [];

  function locate(id: string) {
    setOpen(false);
    onLocate(id);
  }

  return (
    <Popover open={open} onOpenChange={setOpen} onOpenChangeComplete={(next) => { if (!next) setQuery(""); }}>
      <PopoverTrigger render={<Button type="button" size="sm" variant="ghost" />} aria-label={label} title={label}>
        <Search aria-hidden="true" /><span className="hidden @sm:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent align="start" aria-labelledby={titleId} initialFocus={input} className="gap-1">
        <PopoverTitle id={titleId} className="sr-only">{label}</PopoverTitle>
        <input ref={input} aria-label={label} placeholder={label} value={query}
          className="h-8 rounded-md border bg-background px-2 text-label"
          onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
            if (isImeComposing(event)) return;
            if (event.key === "Enter" && matches[0]) {
              event.preventDefault();
              locate(matches[0].id);
            }
          }} />
        {search && (matches.length ? <ul className="max-h-60 overflow-auto p-1">
          {matches.map((card) => {
            const name = cardName(card, projectName);
            return <li key={card.id}><Button type="button" variant="ghost" size="sm" className="w-full justify-start" title={name} onClick={() => locate(card.id)}>
              {card.kind === "note" || card.kind === "sticky-note" || card.kind === "project-title" ? <Hash aria-hidden="true" /> : card.kind === "url" ? <ExternalLink aria-hidden="true" /> : <FileGlyph kind={card.kind === "file" || card.kind === "external-file" ? card.fileKind : "folder"} name={card.kind === "file" || card.kind === "external-file" ? card.name : undefined} />}
              <span className="truncate">{name}</span>
            </Button></li>;
          })}
        </ul> : <p role="status" className="px-2 py-1.5 text-label text-muted-foreground">{t(($) => $.file_canvas.canvas_view.no_cards)}</p>)}
      </PopoverContent>
    </Popover>
  );
}
