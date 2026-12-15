import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { FileGlyph, FileThumbnail } from "./project-file-preview";

it.each([
  ["brief.doc", "word"], ["brief.v2.DOCX", "word"],
  ["cost.xls", "excel"], ["cost.xlsx", "excel"],
  ["slides.ppt", "ppt"], ["slides.pptx", "ppt"],
  ["plan.pdf", "pdf"], ["data.csv", "csv"], ["archive.zip", "zip"],
  ["track.mp3", "audio"], ["plan.dwg", "cad"], ["plan.DXF", "cad"], ["README.md", "markdown"],
  ["doc", "unknown"], [".pdf", "unknown"], ["drawing.bin", "unknown"],
])("uses the matching bundled file icon for %s", (name, icon) => {
  const { container } = render(<FileGlyph kind="other" name={name} className="size-4" />);
  const glyph = container.querySelector("img");

  expect(glyph).toHaveAttribute("data-file-kind", icon);
  expect(glyph?.getAttribute("src")).toMatch(/^data:image\/svg\+xml,/);
  expect(glyph).toHaveClass("size-4", "object-contain");
  expect(glyph).toHaveAttribute("aria-hidden", "true");
});

it("keeps folders recognizable even when their names end in a file extension", () => {
  const { container } = render(<FileGlyph kind="folder" name="archive.zip" />);
  expect(container.querySelector("img")).toHaveAttribute("data-file-kind", "folder");
});

it("uses the same extension-specific icon in the larger thumbnail view", () => {
  const entry = { id: "file", parentId: null, kind: "document", name: "brief.docx" } as const;
  const { container } = render(<FileThumbnail projectId="project" entry={entry} />);
  expect(container.querySelector("img")).toHaveAttribute("data-file-kind", "word");
  expect(container.querySelector("img")).toHaveClass("size-8");
});
