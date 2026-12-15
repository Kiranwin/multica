import { Button } from "@multica/ui/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@multica/ui/components/ui/dialog";
import { Input } from "@multica/ui/components/ui/input";
import { useT } from "@multica/views/i18n";
import { CANVAS_LIMITS, type CanvasCommand, type CanvasLine } from "../../../shared/project-canvas";

export function CanvasLineLabelDialog({ line, open, onClose, onSave }: {
  line: CanvasLine | undefined;
  open: boolean;
  onClose: () => void;
  onSave: (command: CanvasCommand) => void;
}) {
  const { t } = useT("projects");
  const label = t(($) => $.file_canvas.canvas_view.line_label);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent aria-describedby={undefined} className="w-full max-w-sm">
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        {line && <form key={line.id} className="grid gap-4" onSubmit={(event) => {
          event.preventDefault();
          if (!open) return;
          const value = new FormData(event.currentTarget).get("label");
          const next = typeof value === "string" ? value.trim() || null : null;
          if (next !== line.label) onSave({ type: "line.edit", id: line.id, label: next });
          onClose();
        }}>
          <Input autoFocus name="label" aria-label={label} maxLength={CANVAS_LIMITS.labelLength} defaultValue={line.label ?? ""} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>{t(($) => $.file_canvas.canvas_view.cancel)}</Button>
            <Button type="submit">{t(($) => $.file_canvas.canvas_view.save)}</Button>
          </DialogFooter>
        </form>}
      </DialogContent>
    </Dialog>
  );
}
