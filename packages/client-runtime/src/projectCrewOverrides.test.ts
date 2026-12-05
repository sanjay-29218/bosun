import { DEFAULT_SERVER_SETTINGS, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildProjectCrewOverridePatch } from "./projectCrewOverrides.ts";

const projectId = ProjectId.make("project-a");
const siblingId = ProjectId.make("project-a-checkout");
const haiku = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };

describe("buildProjectCrewOverridePatch", () => {
  it("writes the change to every checkout and keeps their other overrides", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [projectId]: { defaultAutoPull: true, crew: { defaultWorkflowId: "workflow:epic" } },
      },
    };
    expect(
      buildProjectCrewOverridePatch(settings, [projectId, siblingId], {
        roles: { "role:builder": { modelSelection: haiku } },
      }),
    ).toEqual({
      [projectId]: {
        defaultAutoPull: true,
        crew: {
          defaultWorkflowId: "workflow:epic",
          roles: { "role:builder": { modelSelection: haiku } },
        },
      },
      [siblingId]: { crew: { roles: { "role:builder": { modelSelection: haiku } } } },
    });
  });

  it("removes an entry that ends up empty, and keeps one with other overrides", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [projectId]: { crew: { defaultWorkflowId: "workflow:epic" } },
        [siblingId]: { defaultAutoPull: true, crew: { defaultWorkflowId: "workflow:epic" } },
      },
    };
    expect(
      buildProjectCrewOverridePatch(settings, [projectId, siblingId], { defaultWorkflowId: null }),
    ).toEqual({ [projectId]: null, [siblingId]: { defaultAutoPull: true, crew: {} } });
  });
});
