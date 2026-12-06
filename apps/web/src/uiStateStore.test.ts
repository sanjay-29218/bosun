import { ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  botRailLayoutAfterDrag,
  markThreadUnread,
  markThreadVisited,
  parsePersistedState,
  PERSISTED_STATE_KEY,
  type PersistedUiState,
  persistState,
  reorderProjects,
  setActiveBotIdByEnvironmentId,
  showBotRailProjects,
  type UiState,
} from "./uiStateStore";

function makeUiState(overrides: Partial<UiState> = {}): UiState {
  return {
    projectExpandedById: {},
    projectOrder: [],
    sidebarProjectScopeKeys: [],
    activeBotIdByEnvironmentId: {},
    botRailShowsProjects: false,
    sidebarEnvironmentIds: null,
    botRailWidth: 256,
    botRailCollapsed: false,
    threadLastVisitedAtById: {},
    defaultAdvertisedEndpointKey: null,
    pullRequestMergeMethod: "merge",
    seenAutomationFailureAtByKey: {},
    ...overrides,
  };
}

describe("uiStateStore pure functions", () => {
  it("stores server timestamps without moving visit state backwards", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState();
    const visited = markThreadVisited(initialState, threadId, "2026-02-25T12:30:00.700Z");

    expect(visited.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:30:00.700Z");
    expect(markThreadVisited(visited, threadId, "2026-02-25T12:30:00.000Z")).toBe(visited);
    expect(markThreadVisited(visited, threadId, "not-a-date")).toBe(visited);
  });

  it("marks a completed thread unread using the server completion timestamp", () => {
    const threadId = ThreadId.make("thread-1");
    const initialState = makeUiState({
      threadLastVisitedAtById: {
        [threadId]: "2026-02-25T12:35:00.000Z",
      },
    });

    const next = markThreadUnread(initialState, threadId, "2026-02-25T12:30:00.000Z");

    expect(next.threadLastVisitedAtById[threadId]).toBe("2026-02-25T12:29:59.999Z");
    expect(markThreadUnread(next, threadId, null)).toBe(next);
  });

  it("clears a project scope when another bot is picked, and keeps it for the same bot", () => {
    const scoped = makeUiState({
      activeBotIdByEnvironmentId: { local: "bot-ops" },
      sidebarProjectScopeKeys: ["github.com/acme/alpha"],
    });
    expect(setActiveBotIdByEnvironmentId(scoped, { local: "bot-pilot" })).toMatchObject({
      activeBotIdByEnvironmentId: { local: "bot-pilot" },
      sidebarProjectScopeKeys: [],
    });
    expect(setActiveBotIdByEnvironmentId(scoped, { local: "bot-ops" })).toBe(scoped);

    // Projects drops the scope and keeps the bot; picking that same bot again leaves Projects.
    const projects = showBotRailProjects(scoped);
    expect(projects).toMatchObject({
      botRailShowsProjects: true,
      activeBotIdByEnvironmentId: { local: "bot-ops" },
      sidebarProjectScopeKeys: [],
    });
    expect(showBotRailProjects(projects)).toBe(projects);
    expect(setActiveBotIdByEnvironmentId(projects, { local: "bot-ops" })).toMatchObject({
      botRailShowsProjects: false,
    });
  });
  it("moves grouped project members together", () => {
    const keyALocal = "env-local:proj-a";
    const keyARemote = "env-remote:proj-a";
    const keyB = "env-local:proj-b";
    const keyC = "env-local:proj-c";
    const currentOrder = [keyALocal, keyARemote, keyB, keyC];

    const next = reorderProjects(makeUiState(), currentOrder, [keyALocal, keyARemote], [keyC]);

    expect(next.projectOrder).toEqual([keyB, keyC, keyALocal, keyARemote]);
  });
});

describe("parsePersistedState", () => {
  it("hydrates raw UI-owned state without server entities", () => {
    const parsed = parsePersistedState({
      projectExpandedById: {
        logical: false,
        invalid: "no" as unknown as boolean,
      },
      projectOrder: ["physical-b", "", "physical-a", "physical-b"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
        invalid: "not-a-date",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    expect(parsed).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      activeBotIdByEnvironmentId: {},
      botRailShowsProjects: false,
      sidebarEnvironmentIds: null,
      botRailWidth: 256,
      botRailCollapsed: false,
      pullRequestMergeMethod: "merge",
      seenAutomationFailureAtByKey: {},
    });
  });
});

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    clear: () => {
      store.clear();
    },
    getItem: (key) => store.get(key) ?? null,
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
    removeItem: (key) => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe("uiStateStore persistence", () => {
  let localStorageStub: Storage;

  beforeEach(() => {
    localStorageStub = createLocalStorageStub();
    vi.stubGlobal("window", { localStorage: localStorageStub });
    vi.stubGlobal("localStorage", localStorageStub);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("persists raw UI preferences including thread visit markers", () => {
    const state = makeUiState({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
    });

    persistState(state);

    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(persisted).toEqual({
      projectExpandedById: {
        logical: false,
      },
      projectOrder: ["physical-b", "physical-a"],
      threadLastVisitedAtById: {
        "environment:thread-1": "2026-02-25T12:35:00.000Z",
      },
      defaultAdvertisedEndpointKey: "desktop-core:lan:http",
      sidebarProjectScopeKeys: [],
      sidebarProjectScopeKey: null,
      activeBotIdByEnvironmentId: {},
      botRailShowsProjects: false,
      sidebarEnvironmentIds: null,
      botRailWidth: 256,
      botRailCollapsed: false,
      pullRequestMergeMethod: "merge",
      seenAutomationFailureAtByKey: {},
    });
    expect(parsePersistedState(persisted)).toEqual({
      ...state,
    });
  });
  it("restores seen automation failures, dropping entries that aren't timestamps", () => {
    const parsed = parsePersistedState({
      seenAutomationFailureAtByKey: {
        "local:nightly": "2026-10-02T01:00:00.000Z",
        "local:broken": "yesterday",
      },
    });
    expect(parsed.seenAutomationFailureAtByKey).toEqual({
      "local:nightly": "2026-10-02T01:00:00.000Z",
    });
  });

  it("restores the active bot per environment and the environment filter", () => {
    const parsed = parsePersistedState({
      activeBotIdByEnvironmentId: { local: "bot-social", remote: "", bad: 1 as unknown as string },
      sidebarEnvironmentIds: ["local", "", "local"],
    });
    expect(parsed.activeBotIdByEnvironmentId).toEqual({ local: "bot-social" });
    expect(parsed.sidebarEnvironmentIds).toEqual(["local"]);
    expect(parsePersistedState({}).sidebarEnvironmentIds).toBeNull();
  });

  it("restores the bot rail's width and collapse, clamping the width", () => {
    persistState(makeUiState({ botRailWidth: 300, botRailCollapsed: true }));
    const persisted = JSON.parse(
      localStorageStub.getItem(PERSISTED_STATE_KEY) ?? "{}",
    ) as PersistedUiState;
    expect(parsePersistedState(persisted)).toMatchObject({
      botRailWidth: 300,
      botRailCollapsed: true,
    });
    expect(parsePersistedState({ botRailWidth: 900 }).botRailWidth).toBe(360);
    expect(parsePersistedState({ botRailWidth: 20 }).botRailWidth).toBe(200);
    expect(parsePersistedState({})).toMatchObject({ botRailWidth: 256, botRailCollapsed: false });
  });

  it.each([
    ["resizes an expanded rail", false, 300, { botRailCollapsed: false, botRailWidth: 300 }],
    [
      "clamps a resize to the narrowest list",
      false,
      180,
      { botRailCollapsed: false, botRailWidth: 200 },
    ],
    ["collapses an expanded rail dragged under 160px", false, 150, { botRailCollapsed: true }],
    ["keeps the icon rail under 120px", true, 110, { botRailCollapsed: true }],
    ["expands the icon rail to its remembered width", true, 130, { botRailCollapsed: false }],
  ] as const)("%s", (_name, botRailCollapsed, width, layout) => {
    expect(botRailLayoutAfterDrag({ botRailCollapsed, botRailWidth: 300 }, width)).toEqual(layout);
  });
});
