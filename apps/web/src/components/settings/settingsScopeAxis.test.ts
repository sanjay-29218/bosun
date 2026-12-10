import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";
import {
  machineOnlySearch,
  selectEnvironmentAxis,
  selectProjectAxis,
  settingsScopeIsMachineOnly,
  settingsScopeEnvironmentLabels,
} from "./settingsScopeAxis";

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

  it("tells apart environments that share both a name and an address", () => {
    const devbox = (environmentId: string) => ({
      environmentId: EnvironmentId.make(environmentId),
      label: "devbox",
      displayUrl: "http://devbox:3773",
    });
    const environments = [devbox("old"), devbox("new")];
    expect(environments.map((env) => settingsScopeEnvironmentLabels(env, environments))).toEqual([
      { primary: "devbox", secondary: "old" },
      { primary: "devbox", secondary: "new" },
    ]);
  });
});
