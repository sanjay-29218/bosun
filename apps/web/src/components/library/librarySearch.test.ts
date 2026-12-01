import { describe, expect, it } from "vite-plus/test";

import { libraryRedirect, validateLibrarySearch } from "./librarySearch";

describe("library links", () => {
  it("opens a role from an old Roles link on Workflows and roles, on its machine", () => {
    expect(
      libraryRedirect({ environmentId: "studio", roleId: "role:builder", kind: "role" }),
    ).toEqual({
      to: "/settings/workflows",
      search: { machine: "studio", roleId: "role:builder" },
      replace: true,
    });
  });

  it("lands an old Roles link without a role on the Roles section", () => {
    expect(libraryRedirect({ kind: "role" })).toEqual({
      to: "/settings/workflows",
      search: {},
      hash: "roles",
      replace: true,
    });
    expect(libraryRedirect({ new: "role", machine: "laptop", kind: "role" })).toEqual({
      to: "/settings/workflows",
      search: { machine: "laptop", new: "role" },
      replace: true,
    });
  });

  it("lands an old Library link on Workflows and roles", () => {
    expect(libraryRedirect({ workflowId: "workflow:epic" })).toEqual({
      to: "/settings/workflows",
      search: { workflowId: "workflow:epic" },
      replace: true,
    });
  });

  it("reads one item at a time", () => {
    expect(validateLibrarySearch({ workflowId: "w", roleId: "r", new: "role" })).toEqual({
      workflowId: "w",
    });
    expect(validateLibrarySearch({ roleId: " " })).toEqual({});
  });
});
