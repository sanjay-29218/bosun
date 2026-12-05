import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  FEATURE_DELIVERY_WORKFLOW_ID,
  type LibraryDetachInput,
  type LibraryImportInput,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { CrewService } from "../../../crew/CrewService.ts";
import { LibraryImports } from "../../../crew/LibraryImports.ts";
import {
  ProjectLibraryOverrides,
  type ProjectLibraryOverrideInput,
} from "../../../crew/ProjectLibraryOverrides.ts";
import { ProjectRequests } from "../../../crew/ProjectRequests.ts";
import { FeatureService } from "../../../features/FeatureService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../../../peer/RemoteDelegation.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as FeaturesHandlers from "./handlers.ts";
import { FeaturesToolkit } from "./tools.ts";

const studio = EnvironmentId.make("env-studio");
const threadId = ThreadId.make("thread:person");

/** Calls `tool` as a full-access thread; returns what reached the library and its overrides. */
const callTool = (
  tool: "t3_library_import" | "t3_role_list" | "t3_library_override",
  params: Record<string, unknown>,
) => {
  const detached: Array<typeof LibraryDetachInput.Type> = [];
  const imported: Array<typeof LibraryImportInput.Type> = [];
  const overridden: Array<ProjectLibraryOverrideInput> = [];
  return Effect.gen(function* () {
    const toolkit = yield* FeaturesToolkit;
    const results = yield* toolkit
      .handle(tool, params as never)
      .pipe(Stream.unwrap, Stream.runCollect);
    const last = results.at(-1);
    expect(last?.isFailure).toBe(false);
    return { detached, imported, overridden, result: last?.result };
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(FeaturesHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId: EnvironmentId.make("env-laptop"),
              requestNamespace: "provider:library",
              thread: {
                threadId,
                providerSessionId: "provider:library",
                providerInstanceId: ProviderInstanceId.make("codex"),
              },
              client: undefined,
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) =>
                Effect.succeed(liveThreadShell(id, { runtimeMode: "full-access" })),
            }),
            Layer.mock(LibraryImports)({
              listRoles: Effect.succeed([]),
              listWorkflows: Effect.succeed([
                {
                  id: FEATURE_DELIVERY_WORKFLOW_ID,
                  name: "Feature delivery",
                  instructions: "Deliver it.",
                  crewRoleIds: [],
                  revision: 1,
                  importedFrom: null,
                  importers: [],
                },
              ]),
              detach: (input) => Effect.sync(() => void detached.push(input)),
              importItems: (input) =>
                Effect.sync(() => {
                  imported.push(input);
                  return { imported: [], skipped: [] };
                }),
            }),
            Layer.mock(ProjectLibraryOverrides)({
              get: () => Effect.succeed({ defaultWorkflowId: "workflow:deleted" }),
              set: (input) =>
                Effect.sync(() => {
                  overridden.push(input);
                  return { defaultWorkflowId: "workflow:epic" };
                }),
            }),
            Layer.mock(CrewService)({}),
            Layer.mock(FeatureService)({}),
            Layer.mock(ProjectRequests)({}),
            Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          ),
        ),
      ),
    ),
  );
};

it.effect("a role and a workflow that share an id are each named by their own list", () =>
  Effect.gen(function* () {
    const keptRole = yield* callTool("t3_library_import", {
      environmentId: studio,
      roleIds: ["review"],
      mode: "keep",
    });
    expect(keptRole.detached).toEqual([{ kind: "role", id: "review", mode: "detach" }]);
    expect(keptRole.result).toEqual({ kept: 1 });

    const skippedWorkflow = yield* callTool("t3_library_import", {
      environmentId: studio,
      workflowIds: ["review"],
      mode: "skip",
    });
    expect(skippedWorkflow.detached).toEqual([{ kind: "workflow", id: "review", mode: "skip" }]);
    expect(skippedWorkflow.result).toEqual({ updatesSkipped: 1 });

    const importedRole = yield* callTool("t3_library_import", {
      environmentId: studio,
      roleIds: ["review"],
    });
    expect(importedRole.imported).toEqual([
      { sourceEnvironmentId: studio, roleIds: ["review"], workflowIds: [], replace: false },
    ]);
  }),
);

it.effect("a project's overrides are read and set through the library tools", () =>
  Effect.gen(function* () {
    const plain = yield* callTool("t3_role_list", {});
    expect(plain.result).not.toHaveProperty("project");

    // A deleted default reads as Feature delivery, flagged so an agent can say so.
    const listed = yield* callTool("t3_role_list", { projectId: "project:app" });
    expect(listed.result).toMatchObject({
      project: {
        projectId: "project:app",
        defaultWorkflowId: FEATURE_DELIVERY_WORKFLOW_ID,
        defaultWorkflowMissing: true,
        roles: {},
      },
    });

    const set = yield* callTool("t3_library_override", {
      projectId: "project:app",
      defaultWorkflowId: "workflow:epic",
      roles: { "role:builder": { modelSelection: null } },
    });
    expect(set.overridden).toEqual([
      {
        projectId: "project:app",
        defaultWorkflowId: "workflow:epic",
        roles: { "role:builder": { modelSelection: null } },
      },
    ]);
    expect(set.result).toEqual({ projectId: "project:app", defaultWorkflowId: "workflow:epic" });
  }),
);
