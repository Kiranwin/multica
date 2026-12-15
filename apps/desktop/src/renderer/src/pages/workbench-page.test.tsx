import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { WorkbenchPage } from "./workbench-page";

const fixture = vi.hoisted(() => ({
  workspace: "bench",
  user: { id: "member-1", name: "Tester" },
  listIssues: vi.fn(),
  listProjects: vi.fn(),
}));
vi.mock("@multica/core/auth", () => ({ useAuthStore: (select: (state: { user: typeof fixture.user }) => unknown) => select(fixture) }));
vi.mock("@multica/core/hooks", () => ({ useWorkspaceId: () => fixture.workspace }));
vi.mock("@multica/core/api", () => ({ api: { listIssues: fixture.listIssues, listProjects: fixture.listProjects } }));
vi.mock("@multica/core/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@multica/core/paths")>();
  return { ...actual, useWorkspacePaths: () => actual.paths.workspace(fixture.workspace) };
});
vi.mock("@multica/views/navigation", () => ({ AppLink: (props: ComponentProps<"a">) => <a {...props} /> }));

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider locale="en" resources={RESOURCES}>
      <QueryClientProvider client={client}>
        <WorkbenchPage />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  fixture.workspace = "bench";
  fixture.user.id = "member-1";
  fixture.listIssues.mockReset().mockResolvedValue({ issues: [] });
  fixture.listProjects.mockReset().mockResolvedValue({ projects: [] });
  localStorage.clear();
});

describe("desktop Workbench", () => {
  it("uses assigned work, ignores archived projects and shows deadlines for the selected day", async () => {
    const today = new Date();
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() === 1 ? 2 : 1);
    const dueDate = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    const issue = { id: "issue-1", identifier: "BENCH-1", title: "Review open task", assignee_type: "member", assignee_id: "member-1", due_date: dueDate, updated_at: "2026-01-01" };
    fixture.listIssues.mockResolvedValue({ issues: [issue, { ...issue, id: "issue-2", title: "Agent task", assignee_type: "agent" }] });
    const project = { id: "project-1", title: "Visible project", status: "in_progress", due_date: dueDate, updated_at: "2026-01-01" };
    fixture.listProjects.mockResolvedValue({ projects: [project, { ...project, id: "project-2", title: "Archived project", archived_at: "2026-01-01" }] });
    mount();

    const todo = screen.getByRole("region", { name: "To do" });
    expect(await within(todo).findByRole("link", { name: /Review open task/ })).toHaveAttribute("href", "/bench/issues/BENCH-1");
    expect(fixture.listIssues).toHaveBeenCalledWith({ workspace_id: "bench", assignee_id: "member-1", open_only: true });
    expect(screen.queryByText("Agent task")).not.toBeInTheDocument();
    const projects = screen.getByRole("region", { name: "Projects" });
    expect(await within(projects).findByRole("link", { name: /Visible project/ })).toHaveAttribute("href", "/bench/projects/project-1");
    expect(screen.queryByText("Archived project")).not.toBeInTheDocument();

    const calendar = screen.getByRole("region", { name: "Calendar" });
    expect(within(calendar).getByText("Nothing due on this date.")).toBeInTheDocument();
    const label = day.toLocaleDateString("en", { dateStyle: "full" });
    fireEvent.click(within(calendar).getByRole("button", { name: `${label} · deadlines` }));
    expect(within(calendar).getByRole("link", { name: /Review open task/ })).toBeInTheDocument();
    expect(within(calendar).getByRole("link", { name: /Visible project/ })).toBeInTheDocument();
    fireEvent.click(within(calendar).getByRole("button", { name: "Today" }));
    expect(within(calendar).getByText("Nothing due on this date.")).toBeInTheDocument();
  });

  it("shows errors instead of zero counts and can retry the source", async () => {
    fixture.listIssues.mockRejectedValueOnce(new Error("Offline"));
    mount();
    expect(await screen.findByText("Could not load assigned issues.")).toBeInTheDocument();
    expect(within(screen.getByText("Open issues", { selector: "dt" }).parentElement!).getByText("—")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No open issues assigned to you.")).toBeInTheDocument();
  });

  it("keeps a note after remount but does not carry it to a different workspace or account", () => {
    const first = mount();
    fireEvent.change(screen.getByRole("textbox", { name: "Quick note" }), { target: { value: "local note" } });
    first.unmount();
    const same = mount();
    expect(screen.getByRole("textbox", { name: "Quick note" })).toHaveValue("local note");
    same.unmount();
    fixture.workspace = "elsewhere";
    const elsewhere = mount();
    expect(screen.getByRole("textbox", { name: "Quick note" })).toHaveValue("");
    elsewhere.unmount();
    fixture.workspace = "bench";
    fixture.user.id = "member-2";
    mount();
    expect(screen.getByRole("textbox", { name: "Quick note" })).toHaveValue("");
  });
});
