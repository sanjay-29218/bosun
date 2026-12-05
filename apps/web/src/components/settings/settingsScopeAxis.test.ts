import { describe, expect, it } from "vite-plus/test";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  machineOnlySearch,
  selectEnvironmentAxis,
  selectProjectAxis,
  settingsScopeCheckoutChoices,
  settingsScopeCheckoutLabel,
  settingsScopeIsMachineOnly,
} from "./settingsScopeAxis";

const member = (environmentId: string, physicalProjectKey: string, workspaceRoot = "") =>
  ({
    environmentId,
    physicalProjectKey,
    workspaceRoot,
  }) as SidebarProjectSnapshot["memberProjects"][number];
const group = (...memberProjects: SidebarProjectSnapshot["memberProjects"]) =>
  ({ memberProjects }) as SidebarProjectSnapshot;

describe("settings scope axes", () => {
  it("keeps only the machine on pages without a project axis", () => {
    expect(machineOnlySearch({ project: "app", machine: "studio", checkout: "app@1" })).toEqual({
      machine: "studio",
    });
    expect(machineOnlySearch({ project: "app" })).toEqual({});
  });

  it("drops a checkout narrowing from older links when either axis changes", () => {
    const checkout = { project: "app", checkout: "app@first", machine: "first" };
    expect(selectEnvironmentAxis(checkout, "second")).toEqual({
      project: "app",
      machine: "second",
    });
    expect(selectProjectAxis(checkout, "app")).toEqual({ project: "app", machine: "first" });
  });

  it("offers checkouts only where an environment cannot tell them apart", () => {
    const a = member("laptop", "a");
    const b = member("laptop", "b");
    const c = member("server", "c");

    expect(settingsScopeCheckoutChoices(group(a, b, c), { machine: "laptop" })).toEqual([a, b]);
    expect(settingsScopeCheckoutChoices(group(a, b), {})).toEqual([a, b]);
    expect(settingsScopeCheckoutChoices(group(a, b, c), { checkout: "b" })).toEqual([a, b]);
    expect(settingsScopeCheckoutChoices(group(a, b, c), {})).toEqual([]);
    expect(settingsScopeCheckoutChoices(group(a, b, c), { machine: "server" })).toEqual([]);
  });

  it("labels a checkout by its full path only when its folder name repeats", () => {
    const first = member("laptop", "a", "/work/one/app");
    const second = member("laptop", "b", "C:\\work\\two\\app");
    const other = member("laptop", "c", "/work/tools");

    expect(settingsScopeCheckoutLabel(second, [first, second, other])).toBe("C:\\work\\two\\app");
    expect(settingsScopeCheckoutLabel(other, [first, second, other])).toBe("tools");
  });

  it("keeps the project axis only on machines that report the page's capability", () => {
    const machine = (environmentId: string, projectLibraryOverrides?: boolean) =>
      ({
        environmentId,
        serverConfig: {
          environment: {
            capabilities: projectLibraryOverrides === undefined ? {} : { projectLibraryOverrides },
          },
        },
      }) as unknown as Parameters<typeof settingsScopeIsMachineOnly>[2][number];
    const machines = [machine("new", true), machine("old")];

    expect(settingsScopeIsMachineOnly(false, "projectLibraryOverrides", machines, "new")).toBe(
      false,
    );
    expect(settingsScopeIsMachineOnly(false, "projectLibraryOverrides", machines, "old")).toBe(
      true,
    );
    expect(settingsScopeIsMachineOnly(false, "projectLibraryOverrides", machines, "gone")).toBe(
      true,
    );
    expect(settingsScopeIsMachineOnly(true, undefined, machines, "new")).toBe(true);
    expect(settingsScopeIsMachineOnly(false, undefined, machines, "old")).toBe(false);
  });
});
