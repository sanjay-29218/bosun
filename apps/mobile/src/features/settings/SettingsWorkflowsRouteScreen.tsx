import { T, useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
} from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { ImportFromAction } from "./MobileLibraryImport";
import {
  type MobileLibraryProject,
  type PickedProject,
  useMobileLibraryProject,
} from "./mobileLibraryProject";
import { MobileRolesPanel } from "./MobileRoleConfigurationPanel";
import { MobileWorkflowsPanel } from "./MobileWorkflowConfigurationPanel";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

/** Each picked machine's workflows, then its roles; with a project picked, how it runs them. */
export function SettingsWorkflowsRouteScreen() {
  const gt = useGT();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const picked = projectGroups.find((group) => group.key === selectedProjectKey) ?? null;
  const targets = selectedTargets.filter(
    (target) =>
      target.serverConfig.environment.capabilities.crew === true &&
      (picked === null ||
        picked.members.some((member) => member.project.environmentId === target.environmentId)),
  );
  return (
    <SettingsScreen title={gt`Workflows and roles`} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {targets.length === 0 ? (
          <Text className="text-foreground-muted">
            <T>Select a connected environment that runs a crew.</T>
          </Text>
        ) : (
          targets.map((target) => (
            <EnvironmentLibrarySection key={target.environmentId} target={target} picked={picked} />
          ))
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function EnvironmentLibrarySection({
  target,
  picked,
}: {
  readonly target: SettingsTarget;
  readonly picked: PickedProject | null;
}) {
  const project = useMobileLibraryProject(target, picked);
  return (
    <SettingsSection title={target.label}>
      {project ? null : (
        <View className="flex-row px-4 pt-4">
          <ImportFromAction environmentId={target.environmentId} />
        </View>
      )}
      <Text className="px-4 pt-3 font-t3-medium text-foreground">
        <T>Workflows</T>
      </Text>
      <MobileWorkflowsPanel environmentId={target.environmentId} project={project} />
      <Text className="px-4 font-t3-medium text-foreground">
        <T>Roles</T>
      </Text>
      <EnvironmentRolesPanel target={target} project={project} />
    </SettingsSection>
  );
}

/** The machine's roles, starting new roles and the starter set on its default model. */
function EnvironmentRolesPanel({
  target,
  project,
}: {
  readonly target: SettingsTarget;
  readonly project: MobileLibraryProject | null;
}) {
  const config = useEnvironmentServerConfig(target.environmentId);
  const defaultSelection = resolveDefaultableModelSelection(
    config,
    target.serverConfig.settings.defaultModelSelection,
    null,
  );
  const modelSelection = resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection: defaultSelection,
    stickySelection: null,
    modelOptions: buildModelOptions(config, defaultSelection, undefined, null),
  });
  return (
    <MobileRolesPanel
      environmentId={target.environmentId}
      modelSelection={modelSelection}
      project={project}
    />
  );
}
