import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProjectLibraryOverrideChange,
} from "@t3tools/contracts";
import { buildProjectCrewOverridePatch } from "@t3tools/client-runtime/project-crew-overrides";
import { projectCrewOverrides } from "@t3tools/shared/projectCrew";

import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import type { SettingsTarget } from "./settings-environment-filter";

/** The project the Settings filter picked, as one machine's library runs it. */
export interface MobileLibraryProject {
  readonly name: string;
  readonly crew: ReturnType<typeof projectCrewOverrides>;
  readonly canWrite: boolean;
  /** Resolves once the machine saved it; false when it didn't. */
  readonly write: (change: ProjectLibraryOverrideChange) => Promise<boolean>;
}

export interface PickedProject {
  readonly label: string;
  readonly members: ReadonlyArray<{
    readonly project: { readonly environmentId: EnvironmentId; readonly id: ProjectId };
  }>;
}

/** Null when no project is picked, or the machine predates project overrides. */
export function useMobileLibraryProject(
  target: SettingsTarget,
  picked: PickedProject | null,
): MobileLibraryProject | null {
  const canWrite = useEnvironmentScope(target.environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "project library override",
    reportFailure: true,
  });
  const ids = (picked?.members ?? [])
    .filter((member) => member.project.environmentId === target.environmentId)
    .map((member) => member.project.id);
  if (
    picked === null ||
    ids.length === 0 ||
    target.serverConfig.environment.capabilities.projectLibraryOverrides !== true
  ) {
    return null;
  }
  const settings = target.serverConfig.settings;
  return {
    name: picked.label,
    // Checkouts are written together, so the first one's overrides stand for them all.
    crew: projectCrewOverrides(settings, ids[0]),
    canWrite,
    write: async (change) => {
      const result = await updateSettings({
        environmentId: target.environmentId,
        input: {
          patch: { projectSettingsOverrides: buildProjectCrewOverridePatch(settings, ids, change) },
        },
      });
      return result._tag === "Success";
    },
  };
}
