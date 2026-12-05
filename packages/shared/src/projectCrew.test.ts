import {
  DEFAULT_SERVER_SETTINGS,
  FEATURE_DELIVERY_WORKFLOW_ID,
  ProjectId,
  ProviderInstanceId,
  type ProjectCrewOverrides,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  applyProjectCrewChange,
  extraInstructionsRoom,
  projectDefaultWorkflow,
  projectRoleInstructionsProblem,
  resolveProjectDefaultWorkflowId,
  resolveProjectRole,
} from "./projectCrew.ts";

const projectId = ProjectId.make("project-a");
const opus = { instanceId: ProviderInstanceId.make("claude"), model: "opus" };
const haiku = { instanceId: ProviderInstanceId.make("claude"), model: "haiku" };
const codex = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
const builder = {
  id: "role:builder",
  instructions: "Build it.",
  modelSelection: opus,
  fallbackModelSelection: null,
};
const withCrew = (crew: ProjectCrewOverrides) => ({
  ...DEFAULT_SERVER_SETTINGS,
  projectSettingsOverrides: { [projectId]: { crew } },
});

describe("resolveProjectRole", () => {
  it("replaces the models and appends extra instructions after the role's own", () => {
    expect(
      resolveProjectRole(builder, {
        modelSelection: haiku,
        fallbackModelSelection: codex,
        extraInstructions: "Use pnpm.",
      }),
    ).toEqual({
      ...builder,
      modelSelection: haiku,
      fallbackModelSelection: codex,
      instructions: "Build it.\n\nUse pnpm.",
    });
  });

  it("keeps the role's fields the project doesn't override", () => {
    expect(resolveProjectRole({ ...builder, fallbackModelSelection: codex }, {})).toEqual({
      ...builder,
      fallbackModelSelection: codex,
    });
    expect(resolveProjectRole(builder, undefined)).toBe(builder);
  });
});

describe("projectDefaultWorkflow", () => {
  const workflows = [{ id: FEATURE_DELIVERY_WORKFLOW_ID }, { id: "workflow:epic" }];

  it("uses the project's default while that workflow exists", () => {
    const settings = withCrew({ defaultWorkflowId: "workflow:epic" });
    expect(resolveProjectDefaultWorkflowId(settings, projectId, workflows)).toBe("workflow:epic");
    expect(resolveProjectDefaultWorkflowId(settings, ProjectId.make("project-b"), workflows)).toBe(
      FEATURE_DELIVERY_WORKFLOW_ID,
    );
    expect(resolveProjectDefaultWorkflowId(settings, null, workflows)).toBe(
      FEATURE_DELIVERY_WORKFLOW_ID,
    );
  });

  it("falls back to Feature delivery when the default was deleted, and says so", () => {
    expect(
      projectDefaultWorkflow(
        withCrew({ defaultWorkflowId: "workflow:gone" }),
        projectId,
        workflows,
      ),
    ).toEqual({
      workflowId: FEATURE_DELIVERY_WORKFLOW_ID,
      stored: "workflow:gone",
      missing: true,
    });
  });
});

describe("applyProjectCrewChange", () => {
  it("sets fields, keeps omitted ones, and clears null ones", () => {
    const set = applyProjectCrewChange(undefined, {
      defaultWorkflowId: "workflow:epic",
      roles: { "role:builder": { modelSelection: haiku, extraInstructions: "  Use pnpm. " } },
    });
    expect(set).toEqual({
      defaultWorkflowId: "workflow:epic",
      roles: { "role:builder": { modelSelection: haiku, extraInstructions: "Use pnpm." } },
    });
    expect(
      applyProjectCrewChange(set, { roles: { "role:builder": { modelSelection: null } } }),
    ).toEqual({
      defaultWorkflowId: "workflow:epic",
      roles: { "role:builder": { extraInstructions: "Use pnpm." } },
    });
  });

  it("drops emptied entries, and choosing Feature delivery stores no default", () => {
    const set = applyProjectCrewChange(undefined, {
      defaultWorkflowId: "workflow:epic",
      roles: { "role:builder": { extraInstructions: "Use pnpm." } },
    });
    expect(
      applyProjectCrewChange(set, {
        defaultWorkflowId: FEATURE_DELIVERY_WORKFLOW_ID,
        roles: { "role:builder": { extraInstructions: "" } },
      }),
    ).toBeUndefined();
    expect(
      applyProjectCrewChange(set, { defaultWorkflowId: null, roles: { "role:builder": null } }),
    ).toBeUndefined();
  });
});

describe("extra instructions room", () => {
  it("leaves what the role's own instructions and the blank line between don't use", () => {
    expect(extraInstructionsRoom("  Build it.  ")).toBe(16_000 - "Build it.".length - 2);
    expect(extraInstructionsRoom("x".repeat(16_000))).toBe(0);
    const role = { name: "Builder", instructions: "x".repeat(15_990) };
    expect(projectRoleInstructionsProblem(role, { extraInstructions: "y".repeat(8) })).toBeNull();
    expect(projectRoleInstructionsProblem(role, { modelSelection: opus })).toBeNull();
    expect(projectRoleInstructionsProblem(role, { extraInstructions: "y".repeat(9) })).toMatch(
      /^This project's extra instructions for Builder no longer fit/,
    );
  });
});
