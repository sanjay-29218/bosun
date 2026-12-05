import {
  DEFAULT_UNIFIED_SETTINGS,
  EnvironmentId,
  FEATURE_DELIVERY_WORKFLOW_ID,
  ProviderInstanceId,
  type RoleConfig,
  type WorkflowConfig,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { hasUnsavedChanges } from "../../hooks/useUnsavedChangesGuard";
import { render } from "../../../test/render";
import { LibraryPage } from "./LibraryPage";
import type { LibraryProject } from "./libraryProjectScope";

const environmentId = EnvironmentId.make("laptop");
const reviewer: RoleConfig = {
  id: "role:reviewer",
  name: "Reviewer",
  instructions: "Review the change",
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  fallbackModelSelection: null,
  enabled: true,
  revision: 1,
  importedFrom: null,
  importers: [],
};
const designer: RoleConfig = { ...reviewer, id: "role:designer", name: "Designer" };
const featureDelivery: WorkflowConfig = {
  id: FEATURE_DELIVERY_WORKFLOW_ID,
  name: "Feature delivery",
  instructions: "Plan, build and review",
  crewRoleIds: [reviewer.id],
  revision: 3,
  importedFrom: null,
  importers: [],
};
const studio = EnvironmentId.make("studio");
const fromStudio = {
  environmentId: studio,
  label: "Studio VPS",
  revision: 2,
  localRevision: 1,
  available: 3,
  skipped: null,
  problem: null,
};

// Stable arrays, like the query results the real hook returns.
const state = vi.hoisted(() => ({
  connected: true,
  machine: "laptop" as string | null,
  studioRoles: [] as RoleConfig[],
  studioWorkflows: [] as WorkflowConfig[],
  roles: [] as RoleConfig[],
  workflows: [] as WorkflowConfig[],
  canEditRoles: true,
  updateRole: (() => {}) as (...args: ReadonlyArray<unknown>) => unknown,
  updateWorkflow: (() => {}) as (...args: ReadonlyArray<unknown>) => unknown,
  importItems: (() => {}) as (...args: ReadonlyArray<unknown>) => unknown,
  project: null as LibraryProject | null,
}));

function setup(roles: RoleConfig[], workflows: WorkflowConfig[] = []) {
  state.connected = true;
  state.machine = "laptop";
  state.studioRoles = [];
  state.roles = roles;
  state.workflows = workflows;
  state.canEditRoles = true;
  state.project = null;
  state.updateRole = vi.fn(async () => ({ _tag: "Success", value: undefined }));
  state.updateWorkflow = vi.fn(async () => ({ _tag: "Success", value: undefined }));
  state.importItems = vi.fn(async () => ({
    _tag: "Success",
    value: { imported: [], skipped: [] },
  }));
}

vi.mock(import("../../state/library"), async (original) => {
  const { EnvironmentId } = await import("@t3tools/contracts");
  const libraries = () => [
    ...(state.connected
      ? [
          {
            environmentId: EnvironmentId.make("laptop"),
            roles: state.roles,
            workflows: state.workflows,
            error: null,
          },
        ]
      : []),
    {
      environmentId: EnvironmentId.make("studio"),
      roles: state.studioRoles,
      workflows: state.studioWorkflows,
      error: null,
    },
  ];
  return { ...(await original()), useLibraries: libraries as never };
});
vi.mock(import("./libraryProjectScope"), async (original) => {
  const { EnvironmentId } = await import("@t3tools/contracts");
  return {
    ...(await original()),
    useLibraryScope: (() => ({
      environmentId: state.machine === null ? null : EnvironmentId.make(state.machine),
      project: state.project,
    })) as never,
  };
});
vi.mock(import("../../state/roles"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    ...actual,
    rolesEnvironment: {
      ...actual.rolesEnvironment,
      update: {
        ...actual.rolesEnvironment.update,
        permissionAtom: () => (state.canEditRoles ? allowed : denied),
      },
      updateWorkflow: {
        ...actual.rolesEnvironment.updateWorkflow,
        permissionAtom: () => allowed,
      },
      deleteWorkflow: {
        ...actual.rolesEnvironment.deleteWorkflow,
        permissionAtom: () => allowed,
      },
      importItems: {
        ...actual.rolesEnvironment.importItems,
        permissionAtom: () => allowed,
      },
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => {
  const actual = await original();
  const { rolesEnvironment } = await import("../../state/roles");
  return {
    ...actual,
    useAtomCommand: ((command: Parameters<typeof actual.useAtomCommand>[0]) =>
      command === rolesEnvironment.updateWorkflow
        ? state.updateWorkflow
        : command === rolesEnvironment.update
          ? state.updateRole
          : command === rolesEnvironment.importItems
            ? state.importItems
            : actual.useAtomCommand(command)) as never,
  };
});
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentIdentities: (() => []) as never,
  useConnectedEnvironmentIds: (() =>
    state.connected ? ["laptop", "studio"] : ["studio"]) as never,
}));
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => DEFAULT_UNIFIED_SETTINGS) as never,
}));

describe("LibraryPage", () => {
  it("keeps a selected role's unsaved edits across a disconnect and reconnect", async () => {
    setup([reviewer]);
    const selection = { roleId: reviewer.id };
    await using screen = await render(<LibraryPage search={selection} />);
    const instructions = page.getByRole("textbox", { name: "Instructions" });
    await expect.element(instructions).toHaveTextContent("Review the change");
    await userEvent.fill(instructions, "Review the change for security");

    state.connected = false;
    await screen.rerender(<LibraryPage search={selection} />);
    await expect.element(instructions).toHaveTextContent("Review the change for security");
    await expect.element(page.getByText("This environment isn't connected.")).toBeVisible();

    state.connected = true;
    await screen.rerender(<LibraryPage search={selection} />);
    await expect.element(instructions).toHaveTextContent("Review the change for security");
  });

  it("saves a workflow's crew, and keeps Feature delivery from being deleted", async () => {
    setup([reviewer, designer], [featureDelivery]);
    await using _screen = await render(
      <LibraryPage search={{ workflowId: FEATURE_DELIVERY_WORKFLOW_ID }} />,
    );
    await expect.element(page.getByRole("button", { name: "Save workflow" })).toBeDisabled();
    await expect
      .element(page.getByRole("button", { name: "Delete workflow" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByText("Designer"));
    await userEvent.click(page.getByRole("button", { name: "Save workflow" }));
    expect(state.updateWorkflow).toHaveBeenCalledWith({
      environmentId,
      input: {
        id: FEATURE_DELIVERY_WORKFLOW_ID,
        name: "Feature delivery",
        instructions: "Plan, build and review",
        crewRoleIds: [reviewer.id, designer.id],
        expectedRevision: 3,
      },
    });
  });

  it("turns a role off from the list, only with edit permission", async () => {
    setup([reviewer]);
    const toggle = page.getByRole("switch", { name: "New features use Reviewer" });
    state.canEditRoles = false;
    {
      await using _screen = await render(<LibraryPage search={{}} />);
      await expect.element(toggle).toHaveAttribute("data-disabled");
    }

    state.canEditRoles = true;
    await using _screen = await render(<LibraryPage search={{}} />);
    await userEvent.click(toggle);
    expect(state.updateRole).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({ id: reviewer.id, enabled: false, expectedRevision: 1 }),
    });
  });

  it("says when the selected role no longer exists", async () => {
    setup([reviewer]);
    await using _screen = await render(<LibraryPage search={{ roleId: "role:designer" }} />);
    await expect.element(page.getByText("Role unavailable")).toBeInTheDocument();
  });

  it("shows where an imported role came from, and that its source has a newer one", async () => {
    setup([{ ...reviewer, importedFrom: fromStudio }]);
    await using _screen = await render(<LibraryPage search={{}} />);
    await expect.element(page.getByText(/From Studio VPS/)).toBeInTheDocument();
    await expect.element(page.getByText("Update available")).toBeInTheDocument();
    // An import is editable, so its switch works.
    await expect
      .element(page.getByRole("switch", { name: "New features use Reviewer" }))
      .not.toHaveAttribute("data-disabled");
  });

  it("takes an imported role's update from its source", async () => {
    setup([{ ...reviewer, importedFrom: fromStudio }]);
    await using _screen = await render(<LibraryPage search={{ roleId: reviewer.id }} />);
    await expect.element(page.getByText("Update available from Studio VPS")).toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Take update" }));
    expect(state.importItems).toHaveBeenCalledWith({
      environmentId,
      input: {
        sourceEnvironmentId: studio,
        roleIds: [reviewer.id],
        workflowIds: [],
        replace: false,
      },
    });
  });

  it("shows what was taken once an update lands", async () => {
    setup([{ ...reviewer, importedFrom: fromStudio }]);
    const selection = { roleId: reviewer.id };
    await using screen = await render(<LibraryPage search={selection} />);
    const instructions = page.getByRole("textbox", { name: "Instructions" });
    await expect.element(instructions).toHaveTextContent("Review the change");

    state.roles = [
      {
        ...reviewer,
        instructions: "Review the change and its tests",
        revision: 2,
        importedFrom: { ...fromStudio, revision: 3, localRevision: 2, available: null },
      },
    ];
    await screen.rerender(<LibraryPage search={selection} />);
    await expect.element(instructions).toHaveTextContent("Review the change and its tests");
  });

  it("asks which importers take a save, with edited ones left unticked", async () => {
    const mini = EnvironmentId.make("mini");
    setup([
      {
        ...reviewer,
        importers: [
          {
            environmentId: studio,
            label: "Studio VPS",
            revision: 1,
            edited: false,
            seenAt: "2026-11-27T00:00:00.000Z",
            pending: false,
          },
          {
            environmentId: mini,
            label: "Mac mini",
            revision: 1,
            edited: true,
            seenAt: "2026-11-27T00:00:00.000Z",
            pending: false,
          },
        ],
      },
    ]);
    await using _screen = await render(<LibraryPage search={{ roleId: reviewer.id }} />);
    await expect.element(page.getByText("Imported on")).toBeInTheDocument();
    await userEvent.fill(page.getByRole("textbox", { name: "Instructions" }), "Review it all");
    await userEvent.click(page.getByRole("button", { name: "Save role" }));
    await expect.element(page.getByText("Has local edits. Updating replaces them.")).toBeVisible();
    expect(state.updateRole).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Save and update 1" }));
    expect(state.updateRole).toHaveBeenCalledWith({
      environmentId,
      input: expect.objectContaining({
        id: reviewer.id,
        instructions: "Review it all",
        alsoUpdateOn: [{ environmentId: studio, replacesEdits: false }],
      }),
    });
  });

  it("lists the picked machine's workflows, then its roles, each with its own New action", async () => {
    setup([reviewer], [featureDelivery]);
    await using _screen = await render(<LibraryPage search={{}} />);
    await expect
      .element(page.getByRole("heading", { name: "Workflows and roles" }))
      .toBeInTheDocument();
    await expect
      .element(page.getByRole("heading", { name: "Workflows", exact: true }))
      .toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Roles", exact: true })).toBeVisible();
    await expect.element(page.getByText("Feature delivery")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "New workflow" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "New role" })).toBeVisible();
  });

  it("shows only the picked machine's library", async () => {
    setup([reviewer]);
    state.studioRoles = [designer];
    state.machine = "studio";
    await using _screen = await render(<LibraryPage search={{}} />);
    await expect.element(page.getByText("Designer")).toBeVisible();
    await expect.element(page.getByText("Reviewer")).not.toBeInTheDocument();
  });

  it("says when the picked machine isn't connected", async () => {
    setup([reviewer]);
    state.connected = false;
    await using _screen = await render(<LibraryPage search={{}} />);
    await expect.element(page.getByText("This environment isn't connected.")).toBeVisible();
  });

  it("says when a loaded machine disconnects, and lists it again once it's back", async () => {
    setup([reviewer]);
    await using screen = await render(<LibraryPage search={{}} />);
    await expect.element(page.getByText("Reviewer")).toBeVisible();

    state.connected = false;
    await screen.rerender(<LibraryPage search={{}} />);
    await expect.element(page.getByText("This environment isn't connected.")).toBeVisible();
    await expect.element(page.getByText("Reviewer")).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Import from…" }))
      .not.toBeInTheDocument();

    state.connected = true;
    await screen.rerender(<LibraryPage search={{}} />);
    await expect.element(page.getByText("Reviewer")).toBeVisible();
  });

  describe("scoped to a project", () => {
    const epic: WorkflowConfig = {
      ...featureDelivery,
      id: "workflow:epic",
      name: "Epic",
      revision: 1,
    };
    // One of the badge's two labels shows, whichever the width picks.
    const badgeShows = () =>
      page
        .getByText(/^Default( for neattake)?$/)
        .elements()
        .some((element) => element.checkVisibility());
    function scopeTo(crew: LibraryProject["crew"]) {
      const project: LibraryProject = {
        ids: ["project:neattake" as LibraryProject["ids"][number]],
        name: "neattake",
        crew,
        canWrite: true,
        write: vi.fn(async () => true),
        editInAllProjects: vi.fn(),
      };
      state.project = project;
      return project;
    }

    it("makes a workflow the project's default, and resets it to Feature delivery", async () => {
      setup([reviewer], [featureDelivery, epic]);
      const project = scopeTo(undefined);
      await using screen = await render(<LibraryPage search={{}} />);
      // Narrow rows show the badge as "Default", so the full label may be hidden.
      await expect.element(page.getByText("Default for neattake")).toBeInTheDocument();
      expect(badgeShows()).toBe(true);
      await expect
        .element(page.getByRole("button", { name: "New workflow" }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole("button", { name: "Import from…" }))
        .not.toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Make default" }));
      expect(project.write).toHaveBeenCalledWith({ defaultWorkflowId: epic.id });

      scopeTo({ defaultWorkflowId: epic.id });
      await screen.rerender(<LibraryPage search={{}} />);
      await userEvent.click(page.getByRole("button", { name: "Use Feature delivery" }));
      expect(state.project?.write).toHaveBeenCalledWith({ defaultWorkflowId: null });
    });

    it("says when the project's default workflow was deleted", async () => {
      setup([reviewer], [featureDelivery]);
      const project = scopeTo({ defaultWorkflowId: epic.id });
      await using _screen = await render(<LibraryPage search={{}} />);
      // Narrow rows show the badge as "Default", so the full label may be hidden.
      await expect.element(page.getByText("Default for neattake")).toBeInTheDocument();
      expect(badgeShows()).toBe(true);
      await userEvent.click(page.getByRole("button", { name: "Reset" }));
      expect(project.write).toHaveBeenCalledWith({ defaultWorkflowId: null });
    });

    it("opens a workflow read-only, with a way to edit it for all projects", async () => {
      setup([reviewer, designer], [featureDelivery]);
      const project = scopeTo(undefined);
      await using _screen = await render(
        <LibraryPage search={{ workflowId: FEATURE_DELIVERY_WORKFLOW_ID }} />,
      );
      await expect.element(page.getByText("Workflows apply to every project")).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "Save workflow" }))
        .not.toBeInTheDocument();
      // The crew can't change either; the checkboxes aren't inputs a disabled fieldset reaches.
      const designerBox = page.getByRole("checkbox", { name: "Designer" });
      await expect.element(designerBox).toBeDisabled();
      await userEvent.click(designerBox, { force: true });
      await expect.element(designerBox).not.toBeChecked();
      await expect.element(page.getByText("Crew · 1")).toBeVisible();
      expect(hasUnsavedChanges()).toBe(false);
      await userEvent.click(page.getByRole("button", { name: "Edit in All projects" }));
      expect(project.editInAllProjects).toHaveBeenCalledWith({
        workflowId: FEATURE_DELIVERY_WORKFLOW_ID,
      });
    });

    it("saves a role's extra instructions for the project only", async () => {
      setup([reviewer]);
      const project = scopeTo(undefined);
      await using _screen = await render(<LibraryPage search={{ roleId: reviewer.id }} />);
      await expect
        .element(page.getByRole("textbox", { name: "Instructions", exact: true }))
        .toHaveTextContent("Review the change");
      await userEvent.fill(
        page.getByRole("textbox", { name: "Extra instructions for neattake" }),
        "Use pnpm",
      );
      await userEvent.click(page.getByRole("button", { name: "Save for neattake" }));
      // Only the field typed in; the models keep whatever is stored.
      expect(project.write).toHaveBeenCalledWith({
        roles: { [reviewer.id]: { extraInstructions: "Use pnpm" } },
      });
      expect(state.updateRole).not.toHaveBeenCalled();
    });

    it("follows an override that loads late, and saves only the field reset", async () => {
      setup([reviewer]);
      scopeTo(undefined);
      await using screen = await render(<LibraryPage search={{ roleId: reviewer.id }} />);
      const extra = page.getByRole("textbox", { name: "Extra instructions for neattake" });
      await expect.element(extra).toHaveTextContent("");

      // The same editor, not a new one, picks up the stored override.
      const opus = { instanceId: ProviderInstanceId.make("claude"), model: "opus" };
      scopeTo({
        roles: { [reviewer.id]: { modelSelection: opus, extraInstructions: "Use pnpm" } },
      });
      await screen.rerender(<LibraryPage search={{ roleId: reviewer.id }} />);
      await expect.element(extra).toHaveTextContent("Use pnpm");
      const save = page.getByRole("button", { name: "Save for neattake" });
      await expect.element(save).toBeDisabled();

      await userEvent.click(
        page.getByRole("button", { name: "Reset to the machine-wide value" }).first(),
      );
      await expect.element(extra).toHaveTextContent("");
      await userEvent.click(save);
      expect(state.project?.write).toHaveBeenCalledWith({
        roles: { [reviewer.id]: { extraInstructions: null } },
      });
    });

    it("shows a role's override saved elsewhere instead of overwriting it", async () => {
      setup([reviewer]);
      scopeTo({ roles: { [reviewer.id]: { extraInstructions: "Use pnpm" } } });
      await using screen = await render(<LibraryPage search={{ roleId: reviewer.id }} />);
      const extra = page.getByRole("textbox", { name: "Extra instructions for neattake" });
      await expect.element(extra).toHaveTextContent("Use pnpm");
      const room = (16_000 - reviewer.instructions.length - 2).toLocaleString();
      await expect
        .element(
          page.getByText(
            `Up to ${room} characters, since the role's own instructions use the rest.`,
          ),
        )
        .toBeVisible();

      scopeTo({ roles: { [reviewer.id]: { extraInstructions: "Use bun" } } });
      await screen.rerender(<LibraryPage search={{ roleId: reviewer.id }} />);
      await expect.element(extra).toHaveTextContent("Use bun");
    });

    it("marks an overridden role in the list and hides its on switch", async () => {
      setup([reviewer]);
      scopeTo({ roles: { [reviewer.id]: { extraInstructions: "Use pnpm" } } });
      await using _screen = await render(<LibraryPage search={{}} />);
      await expect.element(page.getByText("Reviewer")).toBeVisible();
      await expect.element(page.getByLabelText("Overridden for this project")).toBeVisible();
      await expect
        .element(page.getByRole("switch", { name: "New features use Reviewer" }))
        .not.toBeInTheDocument();
    });
  });
});
