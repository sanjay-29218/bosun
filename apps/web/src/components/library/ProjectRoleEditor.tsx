import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ModelSelection, RoleConfig } from "@t3tools/contracts";
import { extraInstructionsRoom } from "@t3tools/shared/projectCrew";
import { modelDisplayName } from "@t3tools/shared/usageLimits";
import { useGT } from "gt-react";
import { useState } from "react";

import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { InstructionsEditor } from "../InstructionsEditor";
import { EditorField } from "../settings/EditorField";
import { SettingResetButton, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { LibraryOverrideMarker } from "./LibraryOverrideMarker";
import type { LibraryProject } from "./libraryProjectScope";
import { FallbackModelRow, RoleModelPicker } from "./RoleEditor";

const sameModel = (left: ModelSelection | null, right: ModelSelection | null) =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * A role as one project runs it on this machine: its models and extra instructions, saved as the
 * project's overrides. The role itself (name, instructions, on or off) is shared by all projects.
 */
export function ProjectRoleEditorForm({
  environmentId,
  machineLabel,
  role,
  project,
  onCancel,
}: {
  readonly environmentId: EnvironmentId;
  readonly machineLabel: string;
  readonly role: RoleConfig;
  readonly project: LibraryProject;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const saved = project.crew?.roles?.[role.id];
  const projectId = project.ids[0] ?? null;
  // Null inherits the role's own value; choosing that value again stores nothing.
  const [model, setModel] = useState(saved?.modelSelection ?? null);
  const [fallback, setFallback] = useState(saved?.fallbackModelSelection ?? null);
  const [extra, setExtra] = useState(saved?.extraInstructions ?? "");
  const [saving, setSaving] = useState(false);
  const edited =
    !sameModel(model, saved?.modelSelection ?? null) ||
    !sameModel(fallback, saved?.fallbackModelSelection ?? null) ||
    extra.trim() !== (saved?.extraInstructions ?? "");
  const disabled = saving || !project.canWrite;
  // Members hold 16,000 characters, so the extra ones get what the role's own leave.
  const room = extraInstructionsRoom(role.instructions);
  const tooLong = extra.trim().length > room;

  useUnsavedChangesGuard({
    unsaved: edited,
    saving,
    message: gt`Leave without saving this role?`,
  });

  const submit = async () => {
    if (!edited || disabled || tooLong) return;
    setSaving(true);
    await project.write({
      roles: {
        [role.id]: {
          modelSelection: model,
          fallbackModelSelection: fallback,
          extraInstructions: extra.trim() || null,
        },
      },
    });
    setSaving(false);
  };

  const reset = (onClick: () => void) => (
    <SettingResetButton
      ariaLabel={gt`Reset to the machine-wide value`}
      tooltip={gt`Reset to the machine-wide value`}
      disabled={disabled}
      onClick={onClick}
    />
  );
  const settingsFallback = gt`Settings fallback`;
  const effectiveModel = model ?? role.modelSelection;
  const effectiveFallback = fallback ?? role.fallbackModelSelection;

  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={disabled} className="min-w-0 space-y-6">
        <SettingsSection
          title={gt({ context: "section heading for a role's name and instructions" })`Role`}
          hideTitle
        >
          <div className="space-y-5 px-3 py-4 sm:px-4">
            <EditorField
              label={gt`Instructions`}
              htmlFor="crew-role-instructions"
              description={gt`Shared by all projects. Choose All projects to edit.`}
            >
              <InstructionsEditor
                id="crew-role-instructions"
                label={gt`Instructions`}
                value={role.instructions}
                size="lg"
                disabled
                onChange={() => {}}
              />
            </EditorField>
            <EditorField
              label={gt`Extra instructions for ${{ project: project.name }}`}
              htmlFor="crew-role-extra-instructions"
              description={
                tooLong
                  ? gt`The role's own instructions grew. Shorten these to ${{ limit: room.toLocaleString() }} characters to save.`
                  : gt`Up to ${{ limit: room.toLocaleString() }} characters, since the role's own instructions use the rest.`
              }
              accessory={
                extra.trim() === "" ? null : (
                  <>
                    {reset(() => setExtra(""))}
                    <LibraryOverrideMarker
                      overridden
                      projectValue={extra.trim()}
                      machineValue={gt`Not set`}
                      machineLabel={machineLabel}
                    />
                  </>
                )
              }
            >
              <InstructionsEditor
                id="crew-role-extra-instructions"
                label={gt`Extra instructions for ${{ project: project.name }}`}
                value={extra}
                maxLength={Math.max(room, extra.length)}
                size="md"
                disabled={disabled}
                placeholder={gt`Added after the role's instructions, only in this project`}
                onChange={setExtra}
              />
            </EditorField>
          </div>
        </SettingsSection>
        <SettingsSection
          title={gt({ context: "section heading: the models a role runs with" })`Runs with`}
        >
          <SettingsRow
            title={gt`Model`}
            description={gt`Model, reasoning and speed for this role's threads. They get every tool, with full access.`}
            resetAction={model === null ? null : reset(() => setModel(null))}
            inheritance={
              <LibraryOverrideMarker
                overridden={model !== null}
                projectValue={modelDisplayName(effectiveModel, providers)}
                machineValue={modelDisplayName(role.modelSelection, providers)}
                machineLabel={machineLabel}
              />
            }
            control={
              <RoleModelPicker
                environmentId={environmentId}
                projectId={projectId}
                selection={effectiveModel}
                disabled={disabled}
                onChange={(next) => setModel(sameModel(next, role.modelSelection) ? null : next)}
              />
            }
          />
          <FallbackModelRow
            environmentId={environmentId}
            projectId={projectId}
            selection={effectiveFallback}
            roleModel={effectiveModel}
            disabled={disabled}
            onChange={(next) =>
              setFallback(
                next === null || sameModel(next, role.fallbackModelSelection) ? null : next,
              )
            }
            projectOverride={{
              reset: fallback === null ? null : reset(() => setFallback(null)),
              marker: (
                <LibraryOverrideMarker
                  overridden={fallback !== null}
                  projectValue={
                    effectiveFallback ? modelDisplayName(effectiveFallback, providers) : ""
                  }
                  machineValue={
                    role.fallbackModelSelection
                      ? modelDisplayName(role.fallbackModelSelection, providers)
                      : settingsFallback
                  }
                  machineLabel={machineLabel}
                />
              ),
            }}
          />
        </SettingsSection>
      </fieldset>
      <div className="sticky bottom-0 z-10 -mx-1 flex justify-end gap-2 bg-background/95 px-1 py-3 backdrop-blur-sm">
        <Button
          type="button"
          variant="ghost-muted"
          size="sm"
          disabled={saving || !edited}
          onClick={onCancel}
        >
          {gt({ context: "verb, discards unsaved edits" })`Discard`}
        </Button>
        <Button type="submit" size="sm" disabled={!edited || disabled || tooLong}>
          {gt`Save for ${{ project: project.name }}`}
        </Button>
      </div>
    </form>
  );
}
