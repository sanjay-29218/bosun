import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it("opens or changes the feature's issue, and links one when it has none", () => {
    const issueItems = (issueRef: string | null) =>
      buildThreadActionMenuItems({
        ...baseState,
        feature: { issueRef },
      })
        .find((item) => item.id === "feature")
        ?.children?.filter((item) => item.id.includes("issue"))
        .map((item) => item.label);
    expect(issueItems("#42")).toEqual(["Open issue #42", "Change issue…"]);
    expect(issueItems("T-7")).toEqual(["Open T-7", "Change issue…"]);
    expect(issueItems(null)).toEqual(["Link issue…"]);
  });

  it("links a thread outside a feature to its own issue, and offers none where it can't", () => {
    const issueMenu = (state: Partial<Parameters<typeof buildThreadActionMenuItems>[0]>) =>
      buildThreadActionMenuItems({ ...baseState, ...state })
        .find((item) => item.id === "issue")
        ?.children?.map((item) => item.label);
    expect(issueMenu({ threadIssue: { issueRef: null } })).toEqual(["Link issue…"]);
    expect(issueMenu({ threadIssue: { issueRef: "#9" } })).toEqual([
      "Open issue #9",
      "Change issue…",
    ]);
    expect(issueMenu({ threadIssue: null })).toBeUndefined();
    expect(
      issueMenu({ feature: { issueRef: null }, threadIssue: { issueRef: null } }),
    ).toBeUndefined();
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });
});
