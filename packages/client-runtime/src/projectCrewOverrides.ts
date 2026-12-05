import type {
  ModelSelection,
  ProjectId,
  ProjectLibraryOverrideChange,
  ProjectRoleOverride,
  ProjectRoleOverrideChange,
  ProjectSettingsOverrides,
  ServerSettings,
} from "@t3tools/contracts";
import { applyProjectCrewChange } from "@t3tools/shared/projectCrew";

/**
 * The settings patch that applies `change` to the project's overrides on one machine's library,
 * for each of its checkouts there. An entry left with nothing in it is removed.
 */
export function buildProjectCrewOverridePatch(
  settings: Pick<ServerSettings, "projectSettingsOverrides">,
  projectIds: readonly ProjectId[],
  change: ProjectLibraryOverrideChange,
): Record<ProjectId, ProjectSettingsOverrides | null> {
  const patch: Record<ProjectId, ProjectSettingsOverrides | null> = {};
  for (const projectId of projectIds) {
    const current = settings.projectSettingsOverrides[projectId];
    const crew = applyProjectCrewChange(current?.crew, change) ?? {};
    const { crew: _previous, ...rest } = current ?? {};
    patch[projectId] =
      Object.keys(rest).length === 0 && Object.keys(crew).length === 0 ? null : { ...rest, crew };
  }
  return patch;
}

/** A role editor's edits for one project; a field the person hasn't touched is left out. */
export interface ProjectRoleDraft {
  /** Null inherits the role's own value. */
  readonly modelSelection?: ModelSelection | null;
  readonly fallbackModelSelection?: ModelSelection | null;
  readonly extraInstructions?: string;
}

const sameModel = (left: ModelSelection | null, right: ModelSelection | null) =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * What Save sends for a role: only the touched fields that differ from what's stored, so a field
 * the editor never loaded, or one changed elsewhere since, is kept. Null when there's nothing.
 */
export function projectRoleDraftChange(
  saved: ProjectRoleOverride | undefined,
  draft: ProjectRoleDraft,
): ProjectRoleOverrideChange | null {
  const change: { -readonly [K in keyof ProjectRoleOverrideChange]: ProjectRoleOverrideChange[K] } =
    {};
  if (
    draft.modelSelection !== undefined &&
    !sameModel(draft.modelSelection, saved?.modelSelection ?? null)
  ) {
    change.modelSelection = draft.modelSelection;
  }
  if (
    draft.fallbackModelSelection !== undefined &&
    !sameModel(draft.fallbackModelSelection, saved?.fallbackModelSelection ?? null)
  ) {
    change.fallbackModelSelection = draft.fallbackModelSelection;
  }
  if (draft.extraInstructions !== undefined) {
    const extra = draft.extraInstructions.trim();
    if (extra !== (saved?.extraInstructions ?? "")) change.extraInstructions = extra || null;
  }
  return Object.keys(change).length === 0 ? null : change;
}
