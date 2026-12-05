import { DEFAULT_SERVER_SETTINGS, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildProjectCrewOverridePatch, projectRoleDraftChange } from "./projectCrewOverrides.ts";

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

describe("projectRoleDraftChange", () => {
  const opus = { instanceId: ProviderInstanceId.make("claude"), model: "opus" };
  const saved = { modelSelection: haiku, extraInstructions: "Use pnpm" };

  it("sends only touched fields that differ, so untouched ones keep what's stored", () => {
    expect(projectRoleDraftChange(saved, {})).toBeNull();
    // Touched back to the stored value is no change.
    expect(
      projectRoleDraftChange(saved, { modelSelection: haiku, extraInstructions: " Use pnpm " }),
    ).toBeNull();
    expect(projectRoleDraftChange(saved, { modelSelection: opus })).toEqual({
      modelSelection: opus,
    });
    // Resetting one field clears only that one.
    expect(projectRoleDraftChange(saved, { extraInstructions: "" })).toEqual({
      extraInstructions: null,
    });
    expect(projectRoleDraftChange(saved, { modelSelection: null })).toEqual({
      modelSelection: null,
    });
    expect(projectRoleDraftChange(undefined, { fallbackModelSelection: opus })).toEqual({
      fallbackModelSelection: opus,
    });
  });
});
