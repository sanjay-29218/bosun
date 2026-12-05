import {
  libraryImportState,
  PLANNER_ROLE_ID,
  ProviderInstanceId,
  type RoleConfig,
  type EnvironmentId,
  type LibraryPushTarget,
  type ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import { projectRoleDraftChange } from "@t3tools/client-runtime/project-crew-overrides";
import { extraInstructionsRoom } from "@t3tools/shared/projectCrew";
import { T, useGT, Var } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { uuidv4 } from "../../lib/uuid";
import { rolesEnvironment } from "../../state/roles";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlsoUpdateOnSheet,
  MobileImportBanner,
  MobileImportedOn,
  withUpdateDot,
} from "./MobileLibraryImport";
import type { MobileLibraryProject } from "./mobileLibraryProject";
import { Action, useRun } from "./SettingsActions";

/** Two inputs as one model choice; both empty is none. */
const modelFrom = (
  instanceId: string,
  model: string,
  previous: ModelSelection | null | undefined,
): ModelSelection | null =>
  !instanceId.trim() || !model.trim()
    ? null
    : {
        instanceId: ProviderInstanceId.make(instanceId.trim()),
        model: model.trim(),
        ...(previous?.instanceId === instanceId.trim() &&
        previous.model === model.trim() &&
        previous.options
          ? { options: previous.options }
          : {}),
      };

const sameModel = (left: ModelSelection | null, right: ModelSelection | null) =>
  left?.instanceId === right?.instanceId && left?.model === right?.model;

/** Says a field is overridden for this project, with a way back to the role's own value. */
function OverriddenNote(props: { readonly onReset: () => void; readonly disabled: boolean }) {
  const gt = useGT();
  return (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text className="text-xs text-primary">
        <T>Overridden for this project</T>
      </Text>
      <Action
        label={gt`Use machine-wide value`}
        disabled={props.disabled}
        onPress={props.onReset}
      />
    </View>
  );
}

/**
 * A role as one project runs it on this machine: its models and extra instructions, saved as
 * the project's overrides. The role itself is shared by every project, so it's read-only here.
 */
function ProjectRoleEditor(props: {
  readonly role: RoleConfig;
  readonly project: MobileLibraryProject;
}) {
  const gt = useGT();
  const { role, project } = props;
  const saved = project.crew?.roles?.[role.id];
  const savedModel = saved?.modelSelection ?? role.modelSelection;
  const savedFallback = saved?.fallbackModelSelection ?? role.fallbackModelSelection;
  // Each input follows what's stored until the person edits it, so a late or outside change
  // still shows and Save never sends a field they didn't touch.
  const [inputs, setInputs] = useState<{
    readonly instanceId?: string;
    readonly model?: string;
    readonly fallbackInstanceId?: string;
    readonly fallbackModel?: string;
    readonly extra?: string;
  }>({});
  const edit = (fields: typeof inputs) => setInputs((current) => ({ ...current, ...fields }));
  const instanceId = inputs.instanceId ?? savedModel.instanceId;
  const model = inputs.model ?? savedModel.model;
  const fallbackInstanceId = inputs.fallbackInstanceId ?? savedFallback?.instanceId ?? "";
  const fallbackModel = inputs.fallbackModel ?? savedFallback?.model ?? "";
  const extra = inputs.extra ?? saved?.extraInstructions ?? "";
  const [saving, setSaving] = useState(false);
  // The role's own value stores nothing; empty model inputs mean the same.
  const modelNow = modelFrom(instanceId, model, savedModel);
  const modelOverride =
    modelNow === null || sameModel(modelNow, role.modelSelection) ? null : modelNow;
  const fallbackNow = modelFrom(fallbackInstanceId, fallbackModel, savedFallback);
  const fallbackOverride =
    fallbackNow === null || sameModel(fallbackNow, role.fallbackModelSelection)
      ? null
      : fallbackNow;
  const change = projectRoleDraftChange(saved, {
    ...(inputs.instanceId === undefined && inputs.model === undefined
      ? {}
      : { modelSelection: modelOverride }),
    ...(inputs.fallbackInstanceId === undefined && inputs.fallbackModel === undefined
      ? {}
      : { fallbackModelSelection: fallbackOverride }),
    ...(inputs.extra === undefined ? {} : { extraInstructions: inputs.extra }),
  });
  const edited = change !== null;
  const disabled = saving || !project.canWrite;
  // Members hold 16,000 characters, so the extra ones get what the role's own leave.
  const room = extraInstructionsRoom(role.instructions);
  const tooLong = extra.trim().length > room;

  return (
    <View className="gap-2 rounded-xl border border-border-subtle p-3">
      <Text className="text-sm font-t3-medium text-foreground">{role.name}</Text>
      <Text className="text-xs text-foreground-muted">
        <T>Shared by all projects. Choose All projects to edit.</T>
      </Text>
      <Text className="text-sm text-foreground-muted" selectable>
        {role.instructions}
      </Text>
      <AppTextInput
        accessibilityLabel={gt`Role provider instance`}
        placeholder={gt`Provider instance`}
        value={instanceId}
        onChangeText={(next) => edit({ instanceId: next, model })}
        editable={!disabled}
      />
      <AppTextInput
        accessibilityLabel={gt`Role model`}
        placeholder={gt`Model`}
        value={model}
        onChangeText={(next) => edit({ instanceId, model: next })}
        editable={!disabled}
      />
      {modelOverride ? (
        <OverriddenNote
          disabled={disabled}
          onReset={() =>
            edit({ instanceId: role.modelSelection.instanceId, model: role.modelSelection.model })
          }
        />
      ) : null}
      <AppTextInput
        accessibilityLabel={gt`Fallback provider instance`}
        placeholder={gt`Settings fallback`}
        value={fallbackInstanceId}
        onChangeText={(next) => edit({ fallbackInstanceId: next, fallbackModel })}
        editable={!disabled}
      />
      <AppTextInput
        accessibilityLabel={gt`Fallback model`}
        placeholder={gt`Settings fallback`}
        value={fallbackModel}
        onChangeText={(next) => edit({ fallbackInstanceId, fallbackModel: next })}
        editable={!disabled}
      />
      {fallbackOverride ? (
        <OverriddenNote
          disabled={disabled}
          onReset={() =>
            edit({
              fallbackInstanceId: role.fallbackModelSelection?.instanceId ?? "",
              fallbackModel: role.fallbackModelSelection?.model ?? "",
            })
          }
        />
      ) : null}
      <AppTextInput
        accessibilityLabel={gt`Extra instructions for ${{ project: project.name }}`}
        placeholder={gt`Added after the role's instructions, only in this project`}
        value={extra}
        onChangeText={(next) => edit({ extra: next })}
        maxLength={Math.max(room, extra.length)}
        multiline
        textAlignVertical="top"
        className="min-h-20"
        editable={!disabled}
      />
      <Text
        className={tooLong ? "text-xs text-danger-foreground" : "text-xs text-foreground-muted"}
      >
        {tooLong
          ? gt`The role's own instructions grew. Shorten these to ${{ limit: room.toLocaleString() }} characters to save.`
          : gt`Up to ${{ limit: room.toLocaleString() }} characters, since the role's own instructions use the rest.`}
      </Text>
      {extra.trim() ? (
        <OverriddenNote disabled={disabled} onReset={() => edit({ extra: "" })} />
      ) : null}
      <Action
        label={gt`Save for ${{ project: project.name }}`}
        disabled={!edited || disabled || tooLong}
        onPress={() => {
          if (change === null) return;
          setSaving(true);
          void project
            .write({ roles: { [role.id]: change } })
            // Saved fields go back to following the stored value, which now holds them.
            .then((ok) => ok && setInputs({}))
            .finally(() => setSaving(false));
        }}
      />
    </View>
  );
}

function Editor(props: {
  readonly environmentId: EnvironmentId;
  readonly role: RoleConfig | null;
  readonly modelSelection: ModelSelection | null;
  readonly busy: boolean;
  readonly onChanged: () => void;
  readonly onSave: (value: {
    readonly id: string;
    readonly name: string;
    readonly instructions: string;
    readonly modelSelection: ModelSelection;
    readonly fallbackModelSelection: ModelSelection | null;
    readonly enabled: boolean;
    readonly expectedRevision?: number;
    readonly alsoUpdateOn?: ReadonlyArray<LibraryPushTarget>;
  }) => Promise<boolean>;
}) {
  const gt = useGT();
  const initialModel = props.role?.modelSelection ?? props.modelSelection;
  const initialFallback = props.role?.fallbackModelSelection ?? null;
  const [fallbackInstanceId, setFallbackInstanceId] = useState<string>(
    initialFallback?.instanceId ?? "",
  );
  const [fallbackModel, setFallbackModel] = useState(initialFallback?.model ?? "");
  const [asking, setAsking] = useState(false);
  const [name, setName] = useState(props.role?.name ?? "");
  const [instructions, setInstructions] = useState(props.role?.instructions ?? "");
  const [instanceId, setInstanceId] = useState(initialModel?.instanceId ?? "");
  const [model, setModel] = useState(initialModel?.model ?? "");
  const [enabled, setEnabled] = useState(props.role?.enabled ?? true);
  // The fields above match this revision. If someone else saves a newer one, this save is
  // refused instead of overwriting it.
  const [baseRevision, setBaseRevision] = useState(props.role?.revision);
  const canSave = !!name.trim() && !!instructions.trim() && !!instanceId.trim() && !!model.trim();
  const fallbackNow = modelFrom(fallbackInstanceId, fallbackModel, initialFallback);
  const unsaved =
    props.role !== null &&
    (name !== props.role.name ||
      instructions !== props.role.instructions ||
      instanceId !== props.role.modelSelection.instanceId ||
      model !== props.role.modelSelection.model ||
      enabled !== props.role.enabled ||
      fallbackNow?.instanceId !== initialFallback?.instanceId ||
      fallbackNow?.model !== initialFallback?.model);

  const save = (alsoUpdateOn?: ReadonlyArray<LibraryPushTarget>) => {
    const modelSelection = modelFrom(instanceId, model, props.role?.modelSelection)!;
    setAsking(false);
    void props
      .onSave({
        id: props.role?.id ?? `role:${uuidv4()}`,
        name: name.trim(),
        instructions: instructions.trim(),
        modelSelection,
        fallbackModelSelection: modelFrom(
          fallbackInstanceId,
          fallbackModel,
          props.role?.fallbackModelSelection,
        ),
        enabled,
        ...(baseRevision !== undefined ? { expectedRevision: baseRevision } : {}),
        ...(alsoUpdateOn && alsoUpdateOn.length > 0 ? { alsoUpdateOn } : {}),
      })
      .then((saved) => {
        if (saved && baseRevision !== undefined) setBaseRevision(baseRevision + 1);
      });
  };

  return (
    <View className="gap-2 rounded-xl border border-border-subtle p-3">
      <Text className="text-sm font-t3-medium text-foreground">
        {props.role?.name ?? gt`New role`}
      </Text>
      {props.role === null ? null : (
        <MobileImportBanner
          environmentId={props.environmentId}
          kind="role"
          item={props.role}
          unsaved={unsaved}
          onChanged={props.onChanged}
        />
      )}
      <AppTextInput
        accessibilityLabel={gt`Role name`}
        placeholder={gt`Name`}
        value={name}
        onChangeText={setName}
        maxLength={200}
      />
      <AppTextInput
        accessibilityLabel={gt`Role instructions`}
        placeholder={gt`Instructions`}
        value={instructions}
        onChangeText={setInstructions}
        maxLength={16000}
        multiline
        textAlignVertical="top"
        className="min-h-28"
      />
      <AppTextInput
        accessibilityLabel={gt`Role provider instance`}
        placeholder={gt`Provider instance`}
        value={instanceId}
        onChangeText={setInstanceId}
      />
      <AppTextInput
        accessibilityLabel={gt`Role model`}
        placeholder={gt`Model`}
        value={model}
        onChangeText={setModel}
      />
      <Text className="text-xs text-foreground-muted">
        {gt`Fallback model: used when this role's model can't run here. Leave both empty to use the Settings fallback.`}
      </Text>
      <AppTextInput
        accessibilityLabel={gt`Fallback provider instance`}
        placeholder={gt`Settings fallback`}
        value={fallbackInstanceId}
        onChangeText={setFallbackInstanceId}
      />
      <AppTextInput
        accessibilityLabel={gt`Fallback model`}
        placeholder={gt`Settings fallback`}
        value={fallbackModel}
        onChangeText={setFallbackModel}
      />
      {fallbackInstanceId || fallbackModel ? (
        <Action
          label={gt`Clear fallback`}
          onPress={() => {
            setFallbackInstanceId("");
            setFallbackModel("");
          }}
        />
      ) : null}
      {props.role ? (
        <Action
          label={enabled ? gt`Enabled: on` : gt`Enabled: off`}
          onPress={() => setEnabled(!enabled)}
        />
      ) : null}
      <Action
        label={gt`Save role`}
        disabled={!canSave || props.busy}
        onPress={() => {
          if (props.role && props.role.importers.length > 0) setAsking(true);
          else save();
        }}
      />
      {props.role === null ? null : <MobileImportedOn item={props.role} />}
      {asking && props.role ? (
        <AlsoUpdateOnSheet
          name={props.role.name}
          importers={props.role.importers}
          onCancel={() => setAsking(false)}
          onSave={save}
        />
      ) : null}
    </View>
  );
}

/** An environment's roles, shared by every project: the starter set and the role editor. */
export function MobileRolesPanel(props: {
  readonly environmentId: EnvironmentId;
  /** The model new roles and the starter set default to. */
  readonly modelSelection: ModelSelection | null;
  /** With a project picked, how it runs each role instead of editing the roles. */
  readonly project?: MobileLibraryProject | null;
}) {
  const gt = useGT();
  const { environmentId } = props;
  const rolesQuery = useEnvironmentQuery(rolesEnvironment.roles({ environmentId, input: {} }));
  const initialize = useAtomCommand(rolesEnvironment.initialize);
  const create = useAtomCommand(rolesEnvironment.create);
  const update = useAtomCommand(rolesEnvironment.update);
  const [roleId, setRoleId] = useState<string | null>(null);
  const { busy, error, run } = useRun(rolesQuery.refresh);
  const roles = rolesQuery.data ?? [];
  const needsStarter =
    rolesQuery.data !== null && !roles.some((role) => role.id === PLANNER_ROLE_ID);
  const role = roles.find((item) => item.id === roleId) ?? null;
  const project = props.project ?? null;

  if (project) {
    return (
      <View className="gap-3 p-4">
        {rolesQuery.error ? <Text className="text-sm text-red-500">{rolesQuery.error}</Text> : null}
        {roles.length === 0 && rolesQuery.data !== null ? (
          <Text className="text-xs text-foreground-muted">
            <T>Choose All projects to add one.</T>
          </Text>
        ) : null}
        <View className="flex-row flex-wrap gap-2">
          {roles.map((item) => (
            <Action
              key={item.id}
              label={item.name}
              selected={roleId === item.id}
              onPress={() => setRoleId(item.id)}
            />
          ))}
        </View>
        {role ? (
          <ProjectRoleEditor key={`${role.id}:${role.revision}`} role={role} project={project} />
        ) : null}
      </View>
    );
  }

  return (
    <View className="gap-3 p-4">
      <Text className="text-xs text-foreground-muted">
        <T>Roles are shared by every project. Edits apply to crew members created afterwards.</T>
      </Text>
      {needsStarter ? (
        <Action
          label={gt`Add starter roles`}
          disabled={busy || !props.modelSelection}
          onPress={() => {
            if (props.modelSelection)
              void run(() =>
                initialize({
                  environmentId,
                  input: { modelSelection: props.modelSelection! },
                }),
              );
          }}
        />
      ) : null}
      {rolesQuery.error ? <Text className="text-sm text-red-500">{rolesQuery.error}</Text> : null}
      {error ? <Text className="text-sm text-red-500">{error}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        <Action label={gt`New role`} selected={roleId === null} onPress={() => setRoleId(null)} />
        {roles.map((item) => (
          <Action
            key={item.id}
            label={withUpdateDot(item.name, libraryImportState(item).updateAvailable)}
            selected={roleId === item.id}
            onPress={() => setRoleId(item.id)}
          />
        ))}
      </View>
      <Editor
        key={`${role?.id ?? "new"}:${role?.revision ?? 0}`}
        environmentId={environmentId}
        role={role}
        modelSelection={props.modelSelection}
        busy={busy}
        onChanged={rolesQuery.refresh}
        onSave={(value) => {
          if (value.expectedRevision !== undefined) {
            return run(() =>
              update({
                environmentId,
                input: { ...value, expectedRevision: value.expectedRevision! },
              }),
            );
          }
          return run(() => create({ environmentId, input: value })).then((saved) => {
            if (saved) setRoleId(value.id);
            return saved;
          });
        }}
      />
    </View>
  );
}

/**
 * One project's crew: add a member from a role, then place it in the hierarchy and choose
 * whom it may delegate to. Roles themselves are edited in Settings › Roles.
 */
export function MobileCrewMembersPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly members: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly projectId: ProjectId | null;
  }>;
}) {
  const gt = useGT();
  const { environmentId, projectId } = props;
  const rolesQuery = useEnvironmentQuery(rolesEnvironment.roles({ environmentId, input: {} }));
  const configuration = useEnvironmentQuery(
    rolesEnvironment.configuration({ environmentId, input: { projectId } }),
  );
  const instantiate = useAtomCommand(rolesEnvironment.instantiate);
  const setHierarchy = useAtomCommand(rolesEnvironment.setHierarchy);
  const setDelegation = useAtomCommand(rolesEnvironment.setDelegation);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const { busy, error, run } = useRun(configuration.refresh);
  const enabledRoles = (rolesQuery.data ?? []).filter((role) => role.enabled);
  const nodes = configuration.data?.hierarchy ?? [];
  const grants = configuration.data?.delegationGrants ?? [];
  const selectedMember = props.members.find((member) => member.id === memberId);
  const parentId = nodes.find((node) => node.memberId === memberId)?.parentMemberId ?? null;
  const granted = grants.some(
    (grant) => grant.sourceMemberId === memberId && grant.targetMemberId === targetId,
  );

  return (
    <View className="gap-3 border-t border-border-subtle pt-4">
      <Text className="text-sm font-t3-medium text-foreground">
        <T>Crew members</T>
      </Text>
      <Text className="text-xs text-foreground-muted">
        <T>Add a crew member from a role, then choose its parent and whom it can delegate to.</T>
      </Text>
      {rolesQuery.error || configuration.error ? (
        <Text className="text-sm text-red-500">{rolesQuery.error ?? configuration.error}</Text>
      ) : null}
      {error ? <Text className="text-sm text-red-500">{error}</Text> : null}
      {enabledRoles.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {enabledRoles.map((role) => (
            <Action
              key={role.id}
              label={gt`Add ${{ name: role.name }}`}
              disabled={busy}
              onPress={() =>
                void run(() =>
                  instantiate({
                    environmentId,
                    input: { id: `member:${uuidv4()}`, projectId, roleId: role.id },
                  }),
                )
              }
            />
          ))}
        </View>
      ) : null}
      {props.members.length > 0 ? (
        <View className="gap-2 border-t border-border-subtle pt-3">
          <Text className="text-sm font-t3-medium text-foreground">
            <T>Hierarchy</T>
          </Text>
          <Text className="text-xs text-foreground-muted">
            <T>Choose a crew member, then its parent. Peers share a parent.</T>
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {props.members.map((member) => (
              <Action
                key={member.id}
                label={member.name}
                selected={memberId === member.id}
                onPress={() => {
                  setMemberId(member.id);
                  setTargetId(null);
                }}
              />
            ))}
          </View>
          {selectedMember?.projectId === projectId ? (
            <View className="flex-row flex-wrap gap-2">
              <Action
                label={gt({ context: "top of the crew hierarchy, a member with no parent" })`Root`}
                selected={parentId === null}
                disabled={busy}
                onPress={() =>
                  void run(() =>
                    setHierarchy({
                      environmentId,
                      input: {
                        projectId,
                        memberId: selectedMember.id,
                        parentMemberId: null,
                        position: 0,
                      },
                    }),
                  )
                }
              />
              {props.members
                .filter((member) => member.id !== selectedMember.id)
                .map((parent) => (
                  <Action
                    key={parent.id}
                    label={gt`Under ${{ name: parent.name }}`}
                    selected={parentId === parent.id}
                    disabled={busy}
                    onPress={() =>
                      void run(() =>
                        setHierarchy({
                          environmentId,
                          input: {
                            projectId,
                            memberId: selectedMember.id,
                            parentMemberId: parent.id,
                            position: 0,
                          },
                        }),
                      )
                    }
                  />
                ))}
            </View>
          ) : null}
          {selectedMember ? (
            <View className="gap-2 border-t border-border-subtle pt-3">
              <Text className="text-xs text-foreground-muted">
                <T>
                  <Var>{selectedMember.name}</Var> can delegate to
                </T>
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {props.members
                  .filter(
                    (member) => member.projectId === projectId && member.id !== selectedMember.id,
                  )
                  .map((member) => (
                    <Action
                      key={member.id}
                      label={member.name}
                      selected={targetId === member.id}
                      onPress={() => setTargetId(member.id)}
                    />
                  ))}
              </View>
              {targetId ? (
                <Action
                  label={granted ? gt`Remove delegation` : gt`Allow delegation`}
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      setDelegation({
                        environmentId,
                        input: {
                          projectId,
                          sourceMemberId: selectedMember.id,
                          targetMemberId: targetId,
                          allowed: !granted,
                        },
                      }),
                    )
                  }
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
