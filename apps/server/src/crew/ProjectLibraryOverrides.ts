import type {
  ProjectCrewOverrides,
  ProjectId,
  ProjectLibraryOverrideChange,
  ServerSettingsError,
} from "@t3tools/contracts";
import {
  applyProjectCrewChange,
  extraInstructionsRoom,
  MEMBER_INSTRUCTIONS_LIMIT,
  projectCrewOverrides,
} from "@t3tools/shared/projectCrew";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import type { PersistenceSqlError } from "../persistence/Errors.ts";
import * as ServerSettings from "../serverSettings.ts";
import { crewChangeNotifier } from "./CrewChanges.ts";
import { CrewValidationError } from "./CrewService.ts";
import { CrewStore } from "./CrewStore.ts";

export type ProjectLibraryOverridesError =
  | CrewValidationError
  | PersistenceSqlError
  | ProjectStore.ProjectStoreV2Error
  | ServerSettingsError;

export interface ProjectLibraryOverrideInput extends ProjectLibraryOverrideChange {
  readonly projectId: ProjectId;
}

/**
 * A project's overrides on this machine's workflows and roles. They live in the project's server
 * settings, so library sync, imports and "Also update on" never read or send them.
 */
export class ProjectLibraryOverrides extends Context.Service<
  ProjectLibraryOverrides,
  {
    readonly get: (
      projectId: ProjectId,
    ) => Effect.Effect<ProjectCrewOverrides, ProjectLibraryOverridesError>;
    /** Omitted fields stay; null clears one back to the machine-wide value. */
    readonly set: (
      input: ProjectLibraryOverrideInput,
    ) => Effect.Effect<ProjectCrewOverrides, ProjectLibraryOverridesError>;
  }
>()("t3/crew/ProjectLibraryOverrides") {}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const store = yield* CrewStore;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const { notify } = yield* crewChangeNotifier;

  const requireProject = Effect.fn("ProjectLibraryOverrides.requireProject")(function* (
    projectId: ProjectId,
  ) {
    if (Option.isNone(yield* projects.get(projectId))) {
      return yield* Effect.fail(new CrewValidationError(`Project not found: ${projectId}`));
    }
  });

  const get = Effect.fn("ProjectLibraryOverrides.get")(function* (projectId: ProjectId) {
    yield* requireProject(projectId);
    return projectCrewOverrides(yield* settings.getSettings, projectId) ?? {};
  });

  const set = Effect.fn("ProjectLibraryOverrides.set")(function* (
    input: ProjectLibraryOverrideInput,
  ) {
    const { projectId, ...change } = input;
    yield* requireProject(projectId);
    if (change.defaultWorkflowId != null && !(yield* store.getWorkflow(change.defaultWorkflowId))) {
      const known = (yield* store.listWorkflows()).map((workflow) => workflow.id).join(", ");
      return yield* Effect.fail(
        new CrewValidationError(
          `Workflow not found: ${change.defaultWorkflowId}. Use one of: ${known}.`,
        ),
      );
    }
    for (const [roleId, roleChange] of Object.entries(change.roles ?? {})) {
      // Clearing needs no role, so a stale entry can always be removed.
      if (roleChange === null) continue;
      const role = yield* store.getRole(roleId);
      if (!role) {
        return yield* Effect.fail(new CrewValidationError(`Role not found: ${roleId}`));
      }
      const extra = roleChange.extraInstructions?.trim() ?? "";
      const room = extraInstructionsRoom(role.instructions);
      if (extra.length > room) {
        return yield* Effect.fail(
          new CrewValidationError(
            `Extra instructions for ${role.name} can be at most ${room.toLocaleString("en-US")} characters (got ${extra.length.toLocaleString("en-US")}): with the role's own instructions they must fit ${MEMBER_INSTRUCTIONS_LIMIT.toLocaleString("en-US")}.`,
          ),
        );
      }
    }
    const current = yield* settings.getSettings;
    const entry = current.projectSettingsOverrides[projectId];
    const crew = applyProjectCrewChange(entry?.crew, change) ?? {};
    const { crew: _previous, ...rest } = entry ?? {};
    const updated = yield* settings.updateSettings({
      projectSettingsOverrides: {
        [projectId]:
          Object.keys(rest).length === 0 && Object.keys(crew).length === 0
            ? null
            : { ...rest, crew },
      },
    });
    yield* notify("library");
    return projectCrewOverrides(updated, projectId) ?? {};
  });

  return ProjectLibraryOverrides.of({ get, set });
});

export const layer = Layer.effect(ProjectLibraryOverrides, make);
