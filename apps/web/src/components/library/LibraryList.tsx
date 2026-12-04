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
import { libraryImportState, type WorkflowConfig } from "@t3tools/contracts";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { memo, useState } from "react";

import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/utils";
import { rolesEnvironment } from "../../state/roles";
import { SettingsSection } from "../settings/settingsLayout";
import { WORKFLOWS_SETTINGS_PATH } from "../sidebar/mainAppLocation";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { useSaveRole } from "./RoleEditor";

/**
 * Settings → Workflows and roles' list for one machine: its workflows, then its roles, each
 * section with its own New action.
 */
export function LibraryList({
  library,
  onNew,
}: {
  readonly library: EnvironmentLibrary;
  readonly onNew: ((kind: "workflow" | "role") => void) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const workflows = libraryWorkflowEntries([library]);
  const roles = libraryRoleEntries([library]);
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
        {workflows.length > 0 ? (
          <ul className="divide-y divide-border/50">
            {workflows.map((entry) => (
              <WorkflowRow key={entry.key} entry={entry} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
            <T>
              No workflows yet. A feature follows a workflow: its lead takes the brief and hands
              work to the workflow's crew.
            </T>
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
              />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
            <T>No roles yet. A workflow's crew are roles.</T>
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

const ROW_CLASS =
  "flex min-w-0 items-center gap-3 px-4 py-2.5 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** One workflow: its name, then how many crew roles it hands work to. */
const WorkflowRow = memo(function WorkflowRow({ entry }: { readonly entry: LibraryWorkflowEntry }) {
  const workflow = entry.item;
  const m = useMessages();
  return (
    <li>
      <Link to={WORKFLOWS_SETTINGS_PATH} search={{ workflowId: workflow.id }} className={ROW_CLASS}>
        <span className="flex min-w-0 flex-1 flex-col">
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
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
});

/**
 * One role: its name, then whether it's off or in no workflow, and its on switch. Turning a role
 * off retires it: new features skip it, and running ones keep it.
 */
const RoleRow = memo(function RoleRow({
  entry,
  note,
}: {
  readonly entry: LibraryRoleEntry;
  readonly note: string | null;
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
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "min-w-0 truncate text-sm font-medium text-foreground",
            !role.enabled && "text-muted-foreground",
          )}
        >
          {role.name}
        </span>
        {note || importLine ? (
          <span className="truncate text-xs text-muted-foreground">
            {[note, importLine].filter((part) => part).join(" · ")}
          </span>
        ) : null}
      </span>
      <UpdateBadge item={role} />
      {/* Above the row's link, so a toggle doesn't open the role. */}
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
