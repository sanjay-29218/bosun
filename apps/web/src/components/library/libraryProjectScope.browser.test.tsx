import { DEFAULT_SERVER_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  retainSettingsScope,
  validateSettingsRouteSearch,
} from "../settings/settingsScopeNavigation";
import { validateLibrarySearch } from "./librarySearch";
import { useLibraryScope } from "./libraryProjectScope";

const machine = EnvironmentId.make("laptop");
const projectKey = "laptop:/home/user/app";

vi.mock(import("../settings/SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => ({
    scope: {
      kind: "project",
      environmentId: machine,
      group: { displayName: "app" },
      members: [{ environmentId: machine, id: "project:app" }],
    },
    machineOnly: false,
    search: { project: projectKey, machine },
  })) as never,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const settings = Atom.make(DEFAULT_SERVER_SETTINGS);
  const actual = await original();
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, settingsValueAtom: () => settings } as never,
  };
});
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useUpdateEnvironmentSettings: () => vi.fn(),
}));

function EditInAllProjects() {
  const { project } = useLibraryScope();
  return (
    <button type="button" onClick={() => project?.editInAllProjects({ workflowId: "workflow:a" })}>
      Edit in All projects
    </button>
  );
}

describe("useLibraryScope", () => {
  it("Edit in All projects switches the scope to All projects, keeping the machine", async () => {
    const root = createRootRoute();
    const settings = createRoute({
      getParentRoute: () => root,
      path: "settings",
      validateSearch: validateSettingsRouteSearch,
      search: { middlewares: [retainSettingsScope] },
    });
    const workflows = createRoute({
      getParentRoute: () => settings,
      path: "workflows",
      validateSearch: validateLibrarySearch,
      component: EditInAllProjects,
    });
    const query = new URLSearchParams({ project: projectKey, machine, workflowId: "workflow:a" });
    const router = createRouter({
      routeTree: root.addChildren([settings.addChildren([workflows])]),
      history: createMemoryHistory({ initialEntries: [`/settings/workflows?${query}`] }),
    });
    await router.load();
    await using _screen = await render(<RouterProvider router={router} />, { router: false });

    await userEvent.click(page.getByRole("button", { name: "Edit in All projects" }));
    await router.latestLoadPromise;
    expect({ ...router.state.location.search }).toEqual({ workflowId: "workflow:a", machine });
  });
});
