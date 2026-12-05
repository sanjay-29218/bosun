import type {
  ProjectId,
  ProjectLibraryOverrideChange,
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
