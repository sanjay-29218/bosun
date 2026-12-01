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
import { MobileRolesPanel } from "./MobileRoleConfigurationPanel";
import { MobileWorkflowsPanel } from "./MobileWorkflowConfigurationPanel";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";

/** Each picked machine's workflows, then its roles. */
export function SettingsWorkflowsRouteScreen() {
  const gt = useGT();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const insets = useSafeAreaInsets();
  const environmentMenu = useSettingsEnvironmentMenu();
  const targets = selectedTargets.filter(
    (target) => target.serverConfig.environment.capabilities.crew === true,
  );
  return (
    <SettingsScreen title={gt("Workflows and roles")} menus={[environmentMenu]}>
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
            <SettingsSection key={target.environmentId} title={target.label}>
              <View className="flex-row px-4 pt-4">
                <ImportFromAction environmentId={target.environmentId} />
              </View>
              <Text className="px-4 pt-3 font-t3-medium text-foreground">
                <T>Workflows</T>
              </Text>
              <MobileWorkflowsPanel environmentId={target.environmentId} />
              <Text className="px-4 font-t3-medium text-foreground">
                <T>Roles</T>
              </Text>
              <EnvironmentRolesPanel target={target} />
            </SettingsSection>
          ))
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

/** The machine's roles, starting new roles and the starter set on its default model. */
function EnvironmentRolesPanel({ target }: { readonly target: SettingsTarget }) {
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
  return <MobileRolesPanel environmentId={target.environmentId} modelSelection={modelSelection} />;
}
