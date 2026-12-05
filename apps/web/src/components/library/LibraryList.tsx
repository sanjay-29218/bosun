import {
  libraryImportLine,
  libraryRoleEntries,
  libraryWorkflowEntries,
  roleAvailabilityNote,
  type EnvironmentLibrary,
  type LibraryRoleEntry,
  type LibraryWorkflowEntry,
} from "@t3tools/client-runtime/state/library";
import { useAtomValue } from "@effect/atom-react";
import {
  FEATURE_DELIVERY_WORKFLOW_ID,
  libraryImportState,
  type ModelSelection,
  type WorkflowConfig,
} from "@t3tools/contracts";
import { crewDefaultWorkflow, hasProjectRoleOverride } from "@t3tools/shared/projectCrew";
import { modelDisplayName } from "@t3tools/shared/usageLimits";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, LayersIcon, PlusIcon, TriangleAlertIcon } from "lucide-react";
import { memo, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { rolesEnvironment } from "../../state/roles";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { WORKFLOWS_SETTINGS_PATH } from "../sidebar/mainAppLocation";
import { SettingsSection } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { SettingResetButton } from "../settings/settingsLayout";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { LibraryProject } from "./libraryProjectScope";
import { useSaveRole } from "./RoleEditor";

/**
 * Settings → Workflows and roles' list for one machine: its workflows, then its roles, each
 * section with its own New action. With a project, it shows how that project runs them instead:
 * its default workflow and each role's model, without the actions that change the library.
 */
export function LibraryList({
  library,
  project = null,
  onNew,
}: {
  readonly library: EnvironmentLibrary;
  readonly project?: LibraryProject | null;
  readonly onNew: ((kind: "workflow" | "role") => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const workflows = libraryWorkflowEntries([library]);
  const roles = libraryRoleEntries([library]);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(library.environmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const fallback = project ? crewDefaultWorkflow(project.crew, library.workflows) : null;
  const projectDefault =
    project && fallback
      ? {
          name: project.name,
          workflowId: fallback.workflowId,
          overridden: fallback.stored !== null && !fallback.missing,
          disabled: !project.canWrite,
          choose: (workflowId: string | null) =>
            void project.write({ defaultWorkflowId: workflowId }),
        }
      : null;
  const addFromAllProjects = project ? (
    <>
      {" "}
      <T>Choose All projects to add one.</T>
    </>
  ) : null;
  const newAction = (kind: "workflow" | "role") =>
    onNew === null ? null : (
      <Button size="xs" variant="ghost-muted" onClick={() => onNew(kind)}>
        <PlusIcon />
        {kind === "workflow" ? gt`New workflow` : gt`New role`}
      </Button>
    );
  return (
    <>
      <SettingsSection id="workflows" title={gt`Workflows`} headerAction={newAction("workflow")}>
        {fallback?.missing && projectDefault ? (
          <div className="flex min-w-0 items-center gap-3 border-b border-border/50 px-4 py-2.5 text-sm">
            <TriangleAlertIcon aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 text-muted-foreground">
              <T>Default workflow no longer exists. Using Feature delivery.</T>
            </span>
            <Button
              size="xs"
              variant="outline"
              disabled={projectDefault.disabled}
              onClick={() => projectDefault.choose(null)}
            >
              {gt({ context: "clears a project's stale default workflow" })`Reset`}
            </Button>
          </div>
        ) : null}
        {workflows.length > 0 ? (
          <ul className="divide-y divide-border/50">
            {workflows.map((entry) => (
              <WorkflowRow key={entry.key} entry={entry} projectDefault={projectDefault} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
            <T>
              No workflows yet. A feature follows a workflow: its lead takes the brief and hands
              work to the workflow's crew.
            </T>
            {addFromAllProjects}
          </p>
        )}
      </SettingsSection>
      <SettingsSection id="roles" title={gt`Roles`} headerAction={newAction("role")}>
        {roles.length > 0 ? (
          <ul className="divide-y divide-border/50">
            {roles.map((entry) => (
              <RoleRow
                key={entry.key}
                entry={entry}
                note={roleAvailabilityNote(entry.item, library.workflows, m)}
                project={
                  project
                    ? {
                        model: modelDisplayName(
                          projectModel(project, entry.item.id) ?? entry.item.modelSelection,
                          providers,
                        ),
                        overridden: hasProjectRoleOverride(project.crew?.roles?.[entry.item.id]),
                      }
                    : null
                }
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
            <T>No roles yet. A workflow's crew are roles.</T>
            {addFromAllProjects}
          </p>
        )}
      </SettingsSection>
    </>
  );
}

const crewLabel = (workflow: WorkflowConfig, resolve: MessageResolver) =>
  resolve(
    msg`${plural(
      { count: workflow.crewRoleIds.length },
      {
        one: part`${{ count: workflow.crewRoleIds.length }} crew role`,
        other: part`${{ count: workflow.crewRoleIds.length }} crew roles`,
      },
    )}`,
  );

const projectModel = (project: LibraryProject, roleId: string): ModelSelection | undefined =>
  project.crew?.roles?.[roleId]?.modelSelection;

/** The project's default workflow, as the list shows and changes it. */
interface ProjectDefaultWorkflow {
  readonly name: string;
  readonly workflowId: string;
  /** The project chose it, rather than falling back to Feature delivery. */
  readonly overridden: boolean;
  readonly disabled: boolean;
  readonly choose: (workflowId: string | null) => void;
}

const ROW_LINK_CLASS =
  "absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/**
 * One workflow: its name, then how many crew roles it hands work to. With a project, the one it
 * follows by default is marked and the others can become it.
 */
const WorkflowRow = memo(function WorkflowRow({
  entry,
  projectDefault,
}: {
  readonly entry: LibraryWorkflowEntry;
  readonly projectDefault: ProjectDefaultWorkflow | null;
}) {
  const workflow = entry.item;
  const m = useMessages();
  const gt = useGT();
  const isDefault = projectDefault?.workflowId === workflow.id;
  return (
    <li className="relative flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-accent/40">
      <Link
        to={WORKFLOWS_SETTINGS_PATH}
        search={{ workflowId: workflow.id }}
        aria-label={workflow.name}
        className={ROW_LINK_CLASS}
      />
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {workflow.name}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {[crewLabel(workflow, m), libraryImportLine(workflow, m)]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
      </span>
      <UpdateBadge item={workflow} />
      {projectDefault === null ? null : isDefault ? (
        <span className="relative flex shrink-0 items-center gap-1">
          <Badge variant="outline" size="sm">
            {/* Narrow rows keep room for the workflow's name; the scope already names the project. */}
            <span className="sm:hidden">{gt({
              context: "marks the default choice",
            })`Default`}</span>
            <span className="hidden sm:inline">
              {gt`Default for ${{ project: projectDefault.name }}`}
            </span>
          </Badge>
          {projectDefault.overridden ? (
            <>
              <OverriddenMarker />
              <SettingResetButton
                ariaLabel={gt`Use Feature delivery`}
                tooltip={gt`Use Feature delivery`}
                disabled={projectDefault.disabled}
                onClick={() => projectDefault.choose(null)}
              />
            </>
          ) : null}
        </span>
      ) : (
        <span className="relative flex shrink-0">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={projectDefault.disabled}
            onClick={() =>
              projectDefault.choose(
                workflow.id === FEATURE_DELIVERY_WORKFLOW_ID ? null : workflow.id,
              )
            }
          >
            {gt({ context: "makes a workflow a project's default" })`Make default`}
          </Button>
        </span>
      )}
      <ChevronRightIcon
        aria-hidden
        className="pointer-events-none size-4 shrink-0 text-muted-foreground"
      />
    </li>
  );
});

/** The marker a list row shows when the picked project overrides it. */
function OverriddenMarker() {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={<span tabIndex={0} className="inline-flex size-4 items-center justify-center" />}
      label={gt`Overridden for this project`}
    >
      <LayersIcon aria-label={gt`Overridden for this project`} className="size-3 text-primary" />
    </SharedTooltipTrigger>
  );
}

/**
 * One role: its name, then whether it's off or in no workflow, and its on switch. Turning a role
 * off retires it: new features skip it, and running ones keep it.
 */
const RoleRow = memo(function RoleRow({
  entry,
  note,
  project,
}: {
  readonly entry: LibraryRoleEntry;
  readonly note: string | null;
  /** How the picked project runs it; its on switch is the library's, so it hides. */
  readonly project: { readonly model: string; readonly overridden: boolean } | null;
}) {
  const role = entry.item;
  const gt = useGT();
  const m = useMessages();
  const importLine = libraryImportLine(role, m);
  const save = useSaveRole(entry.environmentId);
  const canEdit = useAtomValue(rolesEnvironment.update.permissionAtom(entry.environmentId));
  const [saving, setSaving] = useState(false);
  return (
    <li className="relative flex min-w-0 items-center gap-3 px-4 py-2.5 hover:bg-accent/40">
      <Link
        to={WORKFLOWS_SETTINGS_PATH}
        search={{ roleId: role.id }}
        aria-label={role.name}
        className={ROW_LINK_CLASS}
      />
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1">
          <span
            className={cn(
              "min-w-0 truncate text-sm font-medium text-foreground",
              !role.enabled && "text-muted-foreground",
            )}
          >
            {role.name}
          </span>
          {project?.overridden ? (
            <span className="pointer-events-auto relative flex">
              <OverriddenMarker />
            </span>
          ) : null}
        </span>
        {project || note || importLine ? (
          <span className="truncate text-xs text-muted-foreground">
            {[project?.model, note, importLine].filter((part) => part).join(" · ")}
          </span>
        ) : null}
      </span>
      <UpdateBadge item={role} />
      {project ? null : (
        // Above the row's link, so a toggle doesn't open the role.
        <span className="relative flex">
          <Switch
            aria-label={gt`New features use ${{ name: role.name }}`}
            checked={role.enabled}
            disabled={!canEdit || saving}
            onCheckedChange={(enabled) => {
              setSaving(true);
              void save(role, { enabled }).then(() => setSaving(false));
            }}
          />
        </span>
      )}
      <ChevronRightIcon
        aria-hidden
        className="pointer-events-none size-4 shrink-0 text-muted-foreground"
      />
    </li>
  );
});

/** An imported one whose source has a newer version. */
function UpdateBadge({ item }: { readonly item: Parameters<typeof libraryImportState>[0] }) {
  if (!libraryImportState(item).updateAvailable) return null;
  return (
    <Badge variant="info" size="sm" className="pointer-events-none shrink-0">
      <T>Update available</T>
    </Badge>
  );
}
