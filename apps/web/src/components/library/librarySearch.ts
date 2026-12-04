import { EnvironmentId } from "@t3tools/contracts";

/** What Settings → Workflows and roles shows: a workflow or role, or a new one. */
export interface LibrarySearch {
  readonly workflowId?: string;
  readonly roleId?: string;
  readonly new?: "workflow" | "role";
}

const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;

export function validateLibrarySearch(raw: Record<string, unknown>): LibrarySearch {
  return nonEmpty(raw.workflowId)
    ? { workflowId: raw.workflowId }
    : nonEmpty(raw.roleId)
      ? { roleId: raw.roleId }
      : raw.new === "workflow" || raw.new === "role"
        ? { new: raw.new }
        : {};
}

/** Old links named the machine `environmentId`; the settings scope calls it `machine`. */
export function legacyMachineSearch(raw: Record<string, unknown>): { machine?: EnvironmentId } {
  const machine = nonEmpty(raw.machine) ? raw.machine : raw.environmentId;
  return nonEmpty(machine) ? { machine: EnvironmentId.make(machine) } : {};
}

/** Where an old Roles, Crew or Library link lands: a role without an id lands on the Roles section. */
export function libraryRedirect(raw: Record<string, unknown>) {
  const search = validateLibrarySearch(raw);
  const roles = raw.roleId !== undefined || raw.new === "role" || raw.kind === "role";
  return {
    to: "/settings/workflows" as const,
    search: { ...legacyMachineSearch(raw), ...search },
    ...(roles && search.roleId === undefined && search.new === undefined ? { hash: "roles" } : {}),
    replace: true,
  };
}
