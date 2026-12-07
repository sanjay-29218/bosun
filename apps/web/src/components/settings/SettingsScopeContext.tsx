import { type EnvironmentId, T3_PROJECT_FILE_NAME, type T3ProjectFile } from "@t3tools/contracts";
import { parseT3ProjectFile } from "@t3tools/shared/t3ProjectFile";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMessages } from "gt-react";
import { createContext, type ReactNode, useContext } from "react";

import { environmentCatalog } from "../../connection/catalog";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { getProjectFileQueryAtom, optimisticFileAtom } from "../files/projectFilesQueryState";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";
import {
  applyPendingScopedWrites,
  pendingScopedWritesAtom,
  resolveScopedSettingsTargets,
  selectScopedSettingsEnvironments,
} from "./scopedSettings";
import { resolveSettingsScope, type SettingsScopeSearch } from "./settingsScope";
import {
  machineOnlySearch,
  type ProjectAxisCapability,
  selectSingleEnvironmentScope,
  settingsScopeIsMachineOnly,
} from "./settingsScopeAxis";

type ProjectFileMember = readonly [
  environmentId: EnvironmentId,
  workspaceRoot: string,
  physicalProjectKey: string,
];

const memberProjectFilesAtom = Atom.family((membersKey: string) => {
  const members = JSON.parse(membersKey) as ReadonlyArray<ProjectFileMember>;
  return Atom.make((get) => {
    const files = new Map<string, T3ProjectFile | null>();
    for (const [environmentId, workspaceRoot, physicalProjectKey] of members) {
      const result = get(
        getProjectFileQueryAtom(environmentId, workspaceRoot, T3_PROJECT_FILE_NAME),
      );
      if (result.waiting) continue;
      const data =
        get(optimisticFileAtom(environmentId, workspaceRoot, T3_PROJECT_FILE_NAME))?.data ??
        AsyncResult.getOrElse(result, () => null);
      files.set(
        physicalProjectKey,
        data === null || data.exists === false || data.truncated
          ? null
          : parseT3ProjectFile(data.contents),
      );
    }
    return files;
  }).pipe(Atom.withLabel(`web-settings-member-project-files:${membersKey}`));
});

function useMemberProjectFiles(scope: ReturnType<typeof resolveSettingsScope>) {
  const members = scope.kind === "project" || scope.kind === "checkout" ? scope.members : [];
  return useAtomValue(
    memberProjectFilesAtom(
      JSON.stringify(
        members.map((member): ProjectFileMember => [
          member.environmentId,
          member.workspaceRoot,
          member.physicalProjectKey,
        ]),
      ),
    ),
  );
}

function useResolvedSettingsScope(
  urlSearch: SettingsScopeSearch,
  singleEnvironment: boolean,
  pageMachineOnly: boolean,
  projectAxisCapability: ProjectAxisCapability | undefined,
) {
  const groups = useSettingsProjectGroups();
  const catalogEntries = useAtomValue(environmentCatalog.catalogValueAtom).entries;
  const { environments: orderedEnvironments } = useEnvironments();
  const environmentById = new Map(
    orderedEnvironments.map((environment) => [environment.environmentId, environment]),
  );
  // Keep implicit target resolution in catalog order so pinning only changes picker order.
  const catalogOrderedEnvironments = [...catalogEntries.keys()]
    .map((id) => environmentById.get(id))
    .filter((environment): environment is EnvironmentPresentation => environment !== undefined);
  const availableEnvironments =
    catalogOrderedEnvironments.length === orderedEnvironments.length
      ? catalogOrderedEnvironments
      : orderedEnvironments;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const m = useMessages();
  const pick = (rawSearch: SettingsScopeSearch) =>
    singleEnvironment
      ? selectSingleEnvironmentScope(
          rawSearch,
          resolveSettingsScope(rawSearch, groups, availableEnvironments, m),
          availableEnvironments,
          primaryEnvironmentId,
        )
      : rawSearch;
  const withProject = pick(pageMachineOnly ? machineOnlySearch(urlSearch) : urlSearch);
  const machineOnly = settingsScopeIsMachineOnly(
    pageMachineOnly,
    projectAxisCapability,
    availableEnvironments,
    withProject.machine,
  );
  const search = machineOnly && !pageMachineOnly ? pick(machineOnlySearch(urlSearch)) : withProject;
  const scope = resolveSettingsScope(search, groups, availableEnvironments, m);
  const projectFiles = useMemberProjectFiles(scope);
  const pendingWrites = useAtomValue(pendingScopedWritesAtom);
  const selected = selectScopedSettingsEnvironments(
    scope,
    availableEnvironments,
    primaryEnvironmentId,
  );
  const targets = resolveScopedSettingsTargets(
    scope,
    applyPendingScopedWrites(selected.connectedEnvironments, pendingWrites),
    projectFiles,
  );
  const target =
    targets.find((candidate) => candidate.environmentId === selected.environment?.environmentId) ??
    targets[0] ??
    null;
  return { scope, groups, search, ...selected, targets, target, machineOnly };
}

const SettingsScopeContext = createContext<
  | (ReturnType<typeof useResolvedSettingsScope> & {
      singleEnvironment: boolean;
      machineOnly: boolean;
      deviceOnly: boolean;
      search: SettingsScopeSearch;
      selectScope: (next: SettingsScopeSearch) => void;
    })
  | null
>(null);

export function SettingsScopeProvider({
  search,
  onChange,
  children,
  singleEnvironment = false,
  machineOnly = false,
  projectAxisCapability,
  deviceOnly = false,
}: {
  singleEnvironment?: boolean;
  /** The page edits one machine's records and has no project axis. */
  machineOnly?: boolean;
  /** The page has a project axis only on machines that report this capability. */
  projectAxisCapability?: ProjectAxisCapability | undefined;
  /** The page hides the scope picker, so its client settings save for this device. */
  deviceOnly?: boolean;
  search: SettingsScopeSearch;
  onChange: (next: SettingsScopeSearch) => void;
  children: ReactNode;
}) {
  const resolved = useResolvedSettingsScope(
    search,
    singleEnvironment,
    machineOnly,
    projectAxisCapability,
  );
  const value = { ...resolved, singleEnvironment, deviceOnly, selectScope: onChange };
  return <SettingsScopeContext value={value}>{children}</SettingsScopeContext>;
}

export function useOptionalSettingsScope() {
  return useContext(SettingsScopeContext);
}

export function useSettingsScope() {
  const scope = useOptionalSettingsScope();
  if (scope === null) throw new Error("Settings scope must be read inside SettingsScopeProvider.");
  return scope;
}

/** The one machine a machine-only page edits, connected or not; null when there is none. */
export function useSettingsMachineId(): EnvironmentId | null {
  const { scope } = useSettingsScope();
  return scope.kind === "environment" ? scope.environmentId : null;
}
