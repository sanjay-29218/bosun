import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, RoleConfig } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { DownloadIcon, LayersIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { useLibraries, type EnvironmentLibraryState } from "../../state/library";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { rolesEnvironment } from "../../state/roles";
import { environmentServerConfigsAtom } from "../../state/server";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { CrewSettingsFrame } from "../settings/CrewSettingsFrame";
import { useSettingsMachineId } from "../settings/SettingsScopeContext";
import { WORKFLOWS_SETTINGS_PATH } from "../sidebar/mainAppLocation";
import { LibraryImportDialog } from "./LibraryImportDialog";
import { LibraryList } from "./LibraryList";
import type { LibrarySearch } from "./librarySearch";
import {
  hasStarterRoles,
  RoleEditorForm,
  useAddStarterRoles,
  useEnvironmentDefaultModel,
} from "./RoleEditor";
import { WorkflowEditorForm } from "./WorkflowEditor";

type LoadedLibrary = EnvironmentLibraryState & {
  readonly roles: NonNullable<EnvironmentLibraryState["roles"]>;
  readonly workflows: NonNullable<EnvironmentLibraryState["workflows"]>;
};

const isLoaded = (state: EnvironmentLibraryState | null): state is LoadedLibrary =>
  state !== null && state.roles !== null && state.workflows !== null;

/**
 * Settings → Workflows and roles, for the machine the scope sentence picks: its workflows and
 * roles, or one's editor, or a new one.
 */
export function LibraryPage({ search }: { readonly search: LibrarySearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = useSettingsMachineId();
  const libraries = useLibraries();
  const connected = useConnectedEnvironmentIds();
  const live = libraries.find((state) => state.environmentId === environmentId) ?? null;
  // An editor's environment can drop out while the user edits; keep showing its last library
  // so a disconnect doesn't throw away unsaved changes.
  const [kept, setKept] = useState<LoadedLibrary | null>(null);
  if (
    isLoaded(live) &&
    (kept?.environmentId !== live.environmentId ||
      kept.roles !== live.roles ||
      kept.workflows !== live.workflows)
  ) {
    setKept(live);
  }
  const library = isLoaded(live)
    ? live
    : kept !== null && kept.environmentId === environmentId
      ? kept
      : null;
  const workflow =
    search.workflowId === undefined
      ? null
      : (library?.workflows.find((candidate) => candidate.id === search.workflowId) ?? null);
  const role =
    search.roleId === undefined
      ? null
      : (library?.roles.find((candidate) => candidate.id === search.roleId) ?? null);
  const selecting = search.workflowId !== undefined || search.roleId !== undefined;

  // Bumped to remount the open form, which discards its draft. Taking an import's update
  // (a new localRevision) remounts it too, so it shows what was taken.
  const [formRevision, setFormRevision] = useState(0);
  const open = (kind: "workflow" | "role", id: string) =>
    void navigate({
      to: WORKFLOWS_SETTINGS_PATH,
      search: kind === "workflow" ? { workflowId: id } : { roleId: id },
      replace: true,
    });
  const close = () => void navigate({ to: WORKFLOWS_SETTINGS_PATH, search: {} });
  const back = { label: gt("Workflows and roles"), onBack: close };
  // Null while loading. An editor still shows it over its kept library, so a disconnect is visible.
  const status = isLoaded(live)
    ? null
    : live !== null
      ? live.error
      : environmentId !== null && connected.includes(environmentId)
        ? gt("This environment doesn't run feature crews.")
        : gt("This environment isn't connected.");
  const notice = status === null ? null : <LibraryStatus status={status} />;

  if (search.new === undefined && !selecting) {
    return (
      <CrewSettingsFrame
        back={null}
        title={gt("Workflows and roles")}
        actions={isLoaded(live) ? <ImportAction environmentId={live.environmentId} /> : null}
      >
        {environmentId === null ? (
          <NoEnvironments />
        ) : !isLoaded(live) ? (
          <LibraryStatus status={status} />
        ) : (
          <LibraryList
            library={live}
            onNew={(kind) => void navigate({ to: WORKFLOWS_SETTINGS_PATH, search: { new: kind } })}
          />
        )}
      </CrewSettingsFrame>
    );
  }

  if (search.new !== undefined) {
    return (
      <CrewSettingsFrame
        back={back}
        title={search.new === "workflow" ? gt("New workflow") : gt("New role")}
        actions={null}
      >
        {library === null ? null : notice}
        {library === null ? (
          <LibraryStatus status={status} />
        ) : search.new === "workflow" ? (
          <NewWorkflow
            key={library.environmentId}
            environmentId={library.environmentId}
            roles={library.roles}
            onSaved={(id) => open("workflow", id)}
            onCancel={close}
          />
        ) : (
          <NewRole
            key={library.environmentId}
            environmentId={library.environmentId}
            roles={library.roles}
            onSaved={(id) => open("role", id)}
            onCancel={close}
          />
        )}
      </CrewSettingsFrame>
    );
  }

  if (workflow !== null && library !== null) {
    return (
      <CrewSettingsFrame back={back} title={workflow.name} actions={null}>
        {notice}
        <WorkflowEditorForm
          key={`${library.environmentId}:${workflow.id}:${formRevision}:${workflow.importedFrom?.localRevision ?? 0}`}
          environmentId={library.environmentId}
          workflow={workflow}
          roles={library.roles}
          onSaved={() => {}}
          onCancel={() => setFormRevision((revision) => revision + 1)}
          onDeleted={close}
        />
      </CrewSettingsFrame>
    );
  }
  if (role !== null && library !== null) {
    return (
      <CrewSettingsFrame back={back} title={role.name} actions={null}>
        {notice}
        <RoleEditorForm
          key={`${library.environmentId}:${role.id}:${formRevision}:${role.importedFrom?.localRevision ?? 0}`}
          environmentId={library.environmentId}
          role={role}
          defaultModel={role.modelSelection}
          onSaved={() => {}}
          onCancel={() => setFormRevision((revision) => revision + 1)}
        />
      </CrewSettingsFrame>
    );
  }
  const removedWorkflow = search.workflowId !== undefined;
  return (
    <CrewSettingsFrame back={back} title={gt("Workflows and roles")} actions={null}>
      {library === null ? (
        <LibraryStatus status={status} />
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>
              {removedWorkflow ? <T>Workflow unavailable</T> : <T>Role unavailable</T>}
            </EmptyTitle>
            <EmptyDescription>
              {removedWorkflow ? (
                <T>This workflow no longer exists.</T>
              ) : (
                <T>This role no longer exists.</T>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </CrewSettingsFrame>
  );
}

function NewRole({
  environmentId,
  roles,
  onSaved,
  onCancel,
}: {
  readonly environmentId: EnvironmentId;
  readonly roles: ReadonlyArray<RoleConfig>;
  readonly onSaved: (roleId: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const defaultModel = useEnvironmentDefaultModel(environmentId);
  const starterRoles = useAddStarterRoles(environmentId);
  const [adding, setAdding] = useState(false);
  if (defaultModel === null) {
    return (
      <LibraryStatus
        status={gt("Set up a provider on this environment to give new roles a model.")}
      />
    );
  }
  return (
    <>
      {hasStarterRoles(roles) ? null : (
        <Alert variant="info">
          <UsersIcon />
          <AlertTitle>
            <T>No starter roles yet</T>
          </AlertTitle>
          <AlertDescription>
            <T>
              Add a Planner, Designer, Builder, QA Tester and Reviewer, then change each one as you
              like.
            </T>
          </AlertDescription>
          <AlertAction>
            <Button
              size="xs"
              variant="outline"
              disabled={adding}
              onClick={() => {
                setAdding(true);
                void starterRoles.add().then(() => setAdding(false));
              }}
            >
              <T>Add starter roles</T>
            </Button>
          </AlertAction>
        </Alert>
      )}
      <RoleEditorForm
        environmentId={environmentId}
        role={null}
        defaultModel={defaultModel}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    </>
  );
}

function NewWorkflow({
  environmentId,
  roles,
  onSaved,
  onCancel,
}: {
  readonly environmentId: EnvironmentId;
  readonly roles: ReadonlyArray<RoleConfig>;
  readonly onSaved: (workflowId: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  if (!roles.some((role) => role.enabled)) {
    return <LibraryStatus status={gt("Add a role first. A workflow's crew are roles.")} />;
  }
  return (
    <WorkflowEditorForm
      environmentId={environmentId}
      workflow={null}
      roles={roles}
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
}

/**
 * Imports workflows and roles into `environmentId` from a machine it links to. Hidden on servers
 * from before imports and for clients that may not change the library.
 */
function ImportAction({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const configs = useAtomValue(environmentServerConfigsAtom);
  const identities = useEnvironmentIdentities();
  const permitted = useAtomValue(rolesEnvironment.importItems.permissionAtom(environmentId));
  if (!permitted) return null;
  if (configs.get(environmentId)?.environment.capabilities.libraryImports !== true) return null;
  const label =
    identities.find((identity) => identity.environmentId === environmentId)?.label ?? environmentId;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <DownloadIcon />
        {gt("Import from…")}
      </Button>
      <LibraryImportDialog
        environmentId={environmentId}
        environmentLabel={label}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

function LibraryStatus({ status }: { readonly status: string | null }) {
  return (
    <p className="text-sm text-muted-foreground" role="status">
      {status ?? <T>Loading…</T>}
    </p>
  );
}

function NoEnvironments() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LayersIcon />
        </EmptyMedia>
        <EmptyTitle>
          <T>No environments available</T>
        </EmptyTitle>
        <EmptyDescription>
          <T>Connect an environment that runs feature crews to edit its workflows and roles.</T>
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
