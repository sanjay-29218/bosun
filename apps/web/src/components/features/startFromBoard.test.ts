import { EnvironmentId, FEATURE_DELIVERY_WORKFLOW_ID, ProjectId } from "@t3tools/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { pickWorkflow } from "./startFromBoard";

const preferences = vi.hoisted(() => ({ workflowByProject: {} as Record<string, string> }));
vi.mock(import("./featuresPagePreferences"), async (original) => ({
  ...(await original()),
  readFeaturesPagePreferences: () => preferences,
}));

const owner = { environmentId: EnvironmentId.make("laptop"), projectId: ProjectId.make("p1") };
const workflows = [
  { id: FEATURE_DELIVERY_WORKFLOW_ID, name: "Feature delivery" },
  { id: "workflow:epic", name: "Epic" },
  { id: "workflow:bugfix", name: "Bug fix" },
];
const withDefault = (defaultWorkflowId: string) => ({
  projectSettingsOverrides: { [owner.projectId]: { crew: { defaultWorkflowId } } },
});

describe("pickWorkflow", () => {
  beforeEach(() => {
    preferences.workflowByProject = {};
  });

  it("starts with the project's default before the board's last pick", () => {
    preferences.workflowByProject = { "laptop:p1": "workflow:bugfix" };
    expect(pickWorkflow(workflows, owner, withDefault("workflow:epic")).id).toBe("workflow:epic");
  });

  it("uses the board's last pick when the project has no default, then Feature delivery", () => {
    preferences.workflowByProject = { "laptop:p1": "workflow:bugfix" };
    expect(pickWorkflow(workflows, owner, { projectSettingsOverrides: {} }).id).toBe(
      "workflow:bugfix",
    );
    preferences.workflowByProject = {};
    expect(pickWorkflow(workflows, owner, null).id).toBe(FEATURE_DELIVERY_WORKFLOW_ID);
  });

  it("skips a default whose workflow was deleted", () => {
    preferences.workflowByProject = { "laptop:p1": "workflow:bugfix" };
    expect(pickWorkflow(workflows, owner, withDefault("workflow:gone")).id).toBe("workflow:bugfix");
  });
});
