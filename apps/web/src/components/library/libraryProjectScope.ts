import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProjectLibraryOverrideChange,
  type ServerSettings,
} from "@t3tools/contracts";
import { buildProjectCrewOverridePatch } from "@t3tools/client-runtime/project-crew-overrides";
import { projectCrewOverrides } from "@t3tools/shared/projectCrew";
import { useNavigate } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { serverEnvironment } from "../../state/server";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { WORKFLOWS_SETTINGS_PATH } from "../sidebar/mainAppLocation";
import type { LibrarySearch } from "./librarySearch";

const noSettingsAtom = Atom.make<ServerSettings | null>(null);

/** The project the scope sentence picked on the library's machine, with its overrides there. */
export interface LibraryProject {
  readonly ids: readonly ProjectId[];
  readonly name: string;
  readonly crew: ReturnType<typeof projectCrewOverrides>;
  readonly canWrite: boolean;
  /** Resolves once the machine saved it; false when it didn't. */
  readonly write: (change: ProjectLibraryOverrideChange) => Promise<boolean>;
  /** Switches the scope to All projects, keeping the machine and `open`. */
  readonly editInAllProjects: (open: LibrarySearch) => void;
}

/** The machine Settings → Workflows and roles edits, and the project it's scoped to, if any. */
export function useLibraryScope(): {
  readonly environmentId: EnvironmentId | null;
  readonly project: LibraryProject | null;
} {
  const { scope, machineOnly, search } = useSettingsScope();
  const navigate = useNavigate();
  const environmentId =
    scope.kind === "environment" || scope.kind === "checkout"
      ? scope.environmentId
      : scope.kind === "project"
        ? scope.environmentId
        : null;
  const ids =
    machineOnly || (scope.kind !== "project" && scope.kind !== "checkout")
      ? []
      : scope.members
          .filter((member) => member.environmentId === environmentId)
          .map((member) => member.id);
  const settings = useAtomValue(
    environmentId ? serverEnvironment.settingsValueAtom(environmentId) : noSettingsAtom,
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  if (environmentId === null || ids.length === 0 || scope.kind === "all") {
    return { environmentId, project: null };
  }
  const name = scope.kind === "project" || scope.kind === "checkout" ? scope.group.displayName : "";
  return {
    environmentId,
    project: {
      ids,
      name,
      // Checkouts are written together, so the first one's overrides stand for them all.
      crew: settings ? projectCrewOverrides(settings, ids[0]) : undefined,
      canWrite: canWrite && settings !== null,
      write: (change) =>
        new Promise((resolve) => {
          if (!settings) return resolve(false);
          updateSettings(
            { projectSettingsOverrides: buildProjectCrewOverridePatch(settings, ids, change) },
            { onSaved: () => resolve(true), onFailed: () => resolve(false) },
          );
        }),
      editInAllProjects: (open) =>
        void navigate({
          to: WORKFLOWS_SETTINGS_PATH,
          // Every axis is sent so the scope middleware reads the missing project as All projects.
          search: { ...open, project: undefined, machine: search.machine, checkout: undefined },
        }),
    },
  };
}
