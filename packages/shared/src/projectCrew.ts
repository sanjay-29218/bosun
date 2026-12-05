import {
  FEATURE_DELIVERY_WORKFLOW_ID,
  type ModelSelection,
  type ProjectCrewOverrides,
  type ProjectLibraryOverrideChange,
  type ProjectRoleOverride,
  type ServerSettings,
} from "@t3tools/contracts";

type OverrideSettings = Pick<ServerSettings, "projectSettingsOverrides">;

/** A project's overrides on this machine's workflows and roles; undefined when it has none. */
export function projectCrewOverrides(
  settings: OverrideSettings,
  projectId: string | null | undefined,
): ProjectCrewOverrides | undefined {
  if (projectId === null || projectId === undefined) return undefined;
  return settings.projectSettingsOverrides[
    projectId as keyof typeof settings.projectSettingsOverrides
  ]?.crew;
}

export function projectRoleOverride(
  settings: OverrideSettings,
  projectId: string | null | undefined,
  roleId: string,
): ProjectRoleOverride | undefined {
  return projectCrewOverrides(settings, projectId)?.roles?.[roleId];
}

interface CrewRoleFields {
  readonly instructions: string;
  readonly modelSelection: ModelSelection;
  readonly fallbackModelSelection?: ModelSelection | null | undefined;
}

/** The role as the project runs it: overridden models, and extra instructions after its own. */
export function resolveProjectRole<Role extends CrewRoleFields>(
  role: Role,
  override: ProjectRoleOverride | undefined,
): Role {
  if (override === undefined) return role;
  const extra = override.extraInstructions?.trim();
  return {
    ...role,
    modelSelection: override.modelSelection ?? role.modelSelection,
    fallbackModelSelection: override.fallbackModelSelection ?? role.fallbackModelSelection ?? null,
    instructions: extra ? `${role.instructions}\n\n${extra}` : role.instructions,
  };
}

/** A crew member's instructions cap; a role's own and a project's extra must fit it together. */
export const MEMBER_INSTRUCTIONS_LIMIT = 16_000;

/** Characters a project's extra instructions may use after the role's own and the blank line. */
export function extraInstructionsRoom(roleInstructions: string): number {
  return Math.max(0, MEMBER_INSTRUCTIONS_LIMIT - roleInstructions.trim().length - 2);
}

/**
 * Why the project's extra instructions no longer fit after the role's own grew, or null when they
 * fit. Members can't hold more, so the crew can't be made until someone shortens one.
 */
export function projectRoleInstructionsProblem(
  role: { readonly name: string; readonly instructions: string },
  override: ProjectRoleOverride | undefined,
): string | null {
  const extra = override?.extraInstructions?.trim() ?? "";
  if (extra === "" || extra.length <= extraInstructionsRoom(role.instructions)) return null;
  return `This project's extra instructions for ${role.name} no longer fit: with the role's own instructions they pass ${MEMBER_INSTRUCTIONS_LIMIT.toLocaleString("en-US")} characters. Shorten or clear them in Settings → Workflows and roles with this project chosen, or with t3_library_override.`;
}

export function hasProjectRoleOverride(override: ProjectRoleOverride | undefined): boolean {
  return (
    override !== undefined &&
    (override.modelSelection !== undefined ||
      override.fallbackModelSelection !== undefined ||
      override.extraInstructions !== undefined)
  );
}

/**
 * The workflow a feature in the project follows when none is chosen: the project's default while
 * that workflow exists, else Feature delivery. `missing` names a default that was deleted.
 */
export function projectDefaultWorkflow(
  settings: OverrideSettings,
  projectId: string | null | undefined,
  workflows: ReadonlyArray<{ readonly id: string }>,
) {
  return crewDefaultWorkflow(projectCrewOverrides(settings, projectId), workflows);
}

export function crewDefaultWorkflow(
  crew: ProjectCrewOverrides | undefined,
  workflows: ReadonlyArray<{ readonly id: string }>,
): { readonly workflowId: string; readonly stored: string | null; readonly missing: boolean } {
  const stored = crew?.defaultWorkflowId ?? null;
  const exists = stored !== null && workflows.some((workflow) => workflow.id === stored);
  return {
    workflowId: exists ? stored : FEATURE_DELIVERY_WORKFLOW_ID,
    stored,
    missing: stored !== null && !exists,
  };
}

export function resolveProjectDefaultWorkflowId(
  settings: OverrideSettings,
  projectId: string | null | undefined,
  workflows: ReadonlyArray<{ readonly id: string }>,
): string {
  return projectDefaultWorkflow(settings, projectId, workflows).workflowId;
}

/**
 * Applies `change` to a project's overrides: omitted keeps a field, null clears it. Emptied
 * entries are dropped, and the result is undefined when nothing is left.
 */
export function applyProjectCrewChange(
  current: ProjectCrewOverrides | undefined,
  change: ProjectLibraryOverrideChange,
): ProjectCrewOverrides | undefined {
  const roles: Record<string, ProjectRoleOverride> = { ...current?.roles };
  for (const [roleId, roleChange] of Object.entries(change.roles ?? {})) {
    if (roleChange === null) {
      delete roles[roleId];
      continue;
    }
    const next: { -readonly [K in keyof ProjectRoleOverride]: ProjectRoleOverride[K] } = {
      ...roles[roleId],
    };
    if (roleChange.modelSelection !== undefined) {
      if (roleChange.modelSelection === null) delete next.modelSelection;
      else next.modelSelection = roleChange.modelSelection;
    }
    if (roleChange.fallbackModelSelection !== undefined) {
      if (roleChange.fallbackModelSelection === null) delete next.fallbackModelSelection;
      else next.fallbackModelSelection = roleChange.fallbackModelSelection;
    }
    if (roleChange.extraInstructions !== undefined) {
      const extra = roleChange.extraInstructions?.trim() ?? "";
      if (extra === "") delete next.extraInstructions;
      else next.extraInstructions = extra;
    }
    if (hasProjectRoleOverride(next)) roles[roleId] = next;
    else delete roles[roleId];
  }
  // Feature delivery is the machine-wide default, so choosing it stores nothing.
  const chosen =
    change.defaultWorkflowId === undefined
      ? current?.defaultWorkflowId
      : (change.defaultWorkflowId ?? undefined);
  const defaultWorkflowId = chosen === FEATURE_DELIVERY_WORKFLOW_ID ? undefined : chosen;
  const result: ProjectCrewOverrides = {
    ...(defaultWorkflowId === undefined ? {} : { defaultWorkflowId }),
    ...(Object.keys(roles).length === 0 ? {} : { roles }),
  };
  return Object.keys(result).length === 0 ? undefined : result;
}
