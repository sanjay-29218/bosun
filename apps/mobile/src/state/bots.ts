import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  botListEnvironmentIds,
  buildConnectedLogicalBots,
  buildLogicalBots,
  countNeedsYouByLogicalBot,
  needsYouForProjects,
  pinnedProjectManagers,
  logicalBotProjectKeys,
  resolveActiveLogicalBot,
  selectLogicalBot,
  type LogicalBot,
} from "@t3tools/client-runtime/state/bot-rail";
import { createBotsAtoms } from "@t3tools/client-runtime/state/bots";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import {
  countNeedsYouByBot,
  countNeedsYouByProject,
  nextAskWakeAt,
  threadAsksYouNow,
} from "@t3tools/client-runtime/state/crew-board";
import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, headquartersProjectId, ProjectId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useCallback, useContext, useEffect, useMemo } from "react";
import { AppState } from "react-native";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { mobilePreferencesAtom, saveMobilePreferences } from "./preferences";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "./project-grouping.logic";
import { connectedEnvironmentIdsAtom } from "./presentation";
import { environmentProjects } from "./projects";
import { environmentServerConfigsAtom } from "./server";
import { environmentThreadShells } from "./threads";

export const botsEnvironment = createBotsAtoms(connectionAtomRuntime);

/** Environments whose server has top-level bots, in connection order, as a stable key. */
const botEnvironmentIdsKeyAtom = Atom.make((get) =>
  [...get(environmentServerConfigsAtom)]
    .filter(([, config]) => config.environment.capabilities.bots === true)
    .map(([environmentId]) => environmentId)
    .join(","),
).pipe(Atom.withLabel("mobile-bots:environments"));

const botEnvironmentIds = (key: string) =>
  key ? key.split(",").map((environmentId) => EnvironmentId.make(environmentId)) : [];

/** Bots of every connected environment, one entry each, as web's rail lists them. */
const logicalBotsAtom = Atom.make((get) =>
  buildConnectedLogicalBots(
    botEnvironmentIds(get(botEnvironmentIdsKeyAtom)).map((environmentId) => ({
      environmentId,
      bots: Option.getOrElse(
        AsyncResult.value(get(botsEnvironment.list({ environmentId, input: {} }))),
        () => [],
      ),
    })),
    get(connectedEnvironmentIdsAtom),
  ),
).pipe(Atom.withLabel("mobile-bots:logical"));

/** Every connected environment's bots, each under its home. */
export function useLogicalBots() {
  return useAtomValue(logicalBotsAtom);
}

/**
 * The Bots screen's list, as a stable key: connected bot environments, then known ones that
 * aren't connected, with the bots they had when last seen. Each entry is `environmentId` and
 * whether it is online.
 */
const botListEnvironmentsKeyAtom = Atom.make((get) => {
  const connected = get(connectedEnvironmentIdsAtom);
  return botListEnvironmentIds({
    botEnvironmentIds: botEnvironmentIds(get(botEnvironmentIdsKeyAtom)),
    knownEnvironmentIds: [...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))],
    connectedEnvironmentIds: connected,
  })
    .filter((environmentId) =>
      Option.isSome(AsyncResult.value(get(botsEnvironment.list({ environmentId, input: {} })))),
    )
    .map((environmentId) => `${environmentId}=${connected.includes(environmentId) ? 1 : 0}`)
    .join(",");
}).pipe(Atom.withLabel("mobile-bots:list-environments"));

const botListAtom = Atom.make((get) => {
  const environments = (get(botListEnvironmentsKeyAtom) || null)?.split(",") ?? [];
  const online = new Set<string>();
  const listed = environments.map((entry) => {
    const [id, isOnline] = entry.split("=");
    const environmentId = EnvironmentId.make(id!);
    if (isOnline === "1") online.add(environmentId);
    return {
      environmentId,
      bots: Option.getOrElse(
        AsyncResult.value(get(botsEnvironment.list({ environmentId, input: {} }))),
        () => [],
      ),
    };
  });
  return {
    bots: buildLogicalBots(listed),
    environmentCount: listed.length,
    online: online as ReadonlySet<string>,
  };
}).pipe(Atom.withLabel("mobile-bots:list"));

/** Every bot for the Bots screen, offline machines' last-known ones included. */
export function useBotList() {
  return useAtomValue(botListAtom);
}

let previousAsksKey = "";
let previousAsks: ReadonlyArray<EnvironmentThreadShell> = [];

/**
 * Threads asking you something now (`threadAsksYouNow`), in threads the lists show. The same
 * array comes back until that set changes, so counts skip streamed updates.
 */
const askingShellsAtom = Atom.make((get): ReadonlyArray<EnvironmentThreadShell> => {
  const shells = get(environmentThreadShells.visibleThreadShellsAtom);
  const evaluatedAt = Date.now();
  const now = new Date(evaluatedAt).toISOString();
  const asking = shells.filter((shell) => threadAsksYouNow(shell, now));
  // A snooze ending changes no shell, so re-read when the earliest hidden ask wakes. setTimeout
  // fires at once past a signed 32-bit delay; a far wake re-arms instead.
  const wakeAt = nextAskWakeAt(shells, now);
  if (wakeAt !== null) {
    const delay = Math.min(Date.parse(wakeAt) - evaluatedAt + 1, 2_147_483_647);
    const timer = setTimeout(() => get.refreshSelf(), delay);
    get.addFinalizer(() => clearTimeout(timer));
  }
  const key = asking.map((shell) => `${shell.environmentId}:${shell.id}`).join("\n");
  if (key !== previousAsksKey) {
    previousAsksKey = key;
    previousAsks = asking;
  }
  return previousAsks;
}).pipe(Atom.withLabel("mobile-bots:asking"));

const countsKey = (counts: ReadonlyMap<string, number>) =>
  [...counts]
    .map(([key, count]) => `${encodeURIComponent(key)}=${count}`)
    .sort()
    .join(",");

const parseCounts = (key: string): ReadonlyMap<string, number> =>
  new Map(
    key
      ? key.split(",").map((entry) => {
          const [name, count] = entry.split("=");
          return [decodeURIComponent(name!), Number(count)] as const;
        })
      : [],
  );

/** Threads waiting on you per logical bot, as a sorted `key=count` string. */
const needsYouByBotKeyAtom = Atom.make((get) =>
  countsKey(
    countNeedsYouByLogicalBot(
      get(logicalBotsAtom),
      countNeedsYouByBot(
        get(askingShellsAtom),
        get(environmentProjects.projectsAtom),
        new Date().toISOString(),
      ),
    ),
  ),
).pipe(Atom.withLabel("mobile-bots:needs-you"));

/** Threads waiting on you per `environmentId:projectId`, as a sorted `key=count` string. */
const needsYouByProjectKeyAtom = Atom.make((get) =>
  countsKey(countNeedsYouByProject(get(askingShellsAtom), new Date().toISOString())),
).pipe(Atom.withLabel("mobile-bots:needs-you-by-project"));

/**
 * Each project's group, as the thread list groups them: `environmentId:projectId` to its
 * group's keys. A manager counts every ask in its group, as on web.
 */
const projectGroupKeysAtom = Atom.make((get): ReadonlyMap<string, ReadonlyArray<string>> => {
  const preferences = get(mobilePreferencesAtom);
  const settings = AsyncResult.isSuccess(preferences)
    ? resolveMobileProjectGroupingSettings(preferences.value)
    : DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS;
  const byProject = new Map<string, ReadonlyArray<string>>();
  for (const group of buildProjectGroups({
    projects: get(environmentProjects.projectsAtom),
    settings,
  })) {
    const keys = group.members.map(
      (member) => `${member.project.environmentId}:${member.project.id}`,
    );
    for (const key of keys) byProject.set(key, keys);
  }
  return byProject;
}).pipe(Atom.withLabel("mobile-bots:project-groups"));

export interface PinnedManager {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** Asks waiting on you across its project group. */
  readonly needsYou: number;
}

/**
 * Pinned project managers, by title, whether or not their thread exists yet (opening one makes
 * it), as a JSON string so streamed thread updates that change none of them re-render nothing.
 */
const pinnedManagersKeyAtom = Atom.make((get) => {
  const archivedManagers = new Set(
    get(environmentThreadShells.threadShellsAtom).flatMap((shell) => {
      const projectId = headquartersProjectId(shell.id);
      return projectId === null || shell.archivedAt === null
        ? []
        : [`${shell.environmentId}:${projectId}`];
    }),
  );
  const managerEnvironmentIds = new Set(
    [...get(environmentServerConfigsAtom)]
      .filter(([, config]) => config.environment.capabilities.workflows === true)
      .map(([environmentId]) => environmentId),
  );
  const managers = pinnedProjectManagers({
    projects: get(environmentProjects.projectsAtom),
    managerEnvironmentIds,
    archivedManagers,
  }).map((project) => [project.environmentId, project.id, project.title]);
  return JSON.stringify(managers);
}).pipe(Atom.withLabel("mobile-bots:pinned-managers"));

/**
 * Environments where a project names a bot their loaded list doesn't have, as a stable key:
 * a bot made on another device. A project moving to it arrives as a project update.
 */
const unknownBotEnvironmentsKeyAtom = Atom.make((get) => {
  const known = new Map<string, ReadonlySet<string>>();
  for (const environmentId of botEnvironmentIds(get(botEnvironmentIdsKeyAtom))) {
    const list = AsyncResult.value(get(botsEnvironment.list({ environmentId, input: {} })));
    if (Option.isSome(list)) known.set(environmentId, new Set(list.value.map((bot) => bot.id)));
  }
  const stale = new Set<string>();
  for (const project of get(environmentProjects.projectsAtom)) {
    const botIds = known.get(project.environmentId);
    if (botIds && project.botId != null && !botIds.has(project.botId)) {
      stale.add(project.environmentId);
    }
  }
  return [...stale].sort().join(",");
}).pipe(Atom.withLabel("mobile-bots:unknown"));

/**
 * Bots are fetched, not streamed. Re-read them when the app returns to the foreground (a bot
 * renamed or deleted elsewhere) and when a project names a bot this client hasn't loaded.
 * Mount once per visible thread list.
 */
export function useRefreshBotsWhileOpen() {
  const registry = useContext(RegistryContext);
  const environmentKey = useAtomValue(botEnvironmentIdsKeyAtom);
  const unknownKey = useAtomValue(unknownBotEnvironmentsKeyAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState to re-read bots on foreground; removed on unmount.
  useEffect(() => {
    const refresh = () => {
      for (const environmentId of botEnvironmentIds(environmentKey)) {
        registry.refresh(botsEnvironment.list({ environmentId, input: {} }));
      }
    };
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [environmentKey, registry]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches bots a project names but this client hasn't loaded; a fetch can't run during render.
  useEffect(() => {
    for (const environmentId of botEnvironmentIds(unknownKey)) {
      registry.refresh(botsEnvironment.list({ environmentId, input: {} }));
    }
  }, [registry, unknownKey]);
}

const EMPTY_ACTIVE_BOTS: Readonly<Record<string, string>> = {};

export interface ActiveBot {
  /** Every logical bot, pinned or not; the switcher lists the pinned ones. */
  readonly bots: ReadonlyArray<LogicalBot>;
  /**
   * The remembered bot, pinned or not, else the first pinned one; null while Projects is picked
   * or there is no bot to show.
   */
  readonly active: LogicalBot | null;
  /** Pinned project managers, by title; opening one makes its thread. */
  readonly managers: ReadonlyArray<PinnedManager>;
  readonly needsYou: ReadonlyMap<string, number>;
  /**
   * `environmentId:projectId` keys of the projects the active bot owns, or null to show every
   * project (Projects picked, or no bot).
   */
  readonly projectKeys: ReadonlySet<string> | null;
  /** Where List / Board is remembered: the active bot, or "all" with one bot or none. */
  readonly viewKey: string;
  readonly select: (bot: LogicalBot) => void;
  /** Picks Projects: every project, whatever bot owns it. */
  readonly showProjects: () => void;
}

/** The active bot's id on `environmentId`, which new projects there go to; none means no bot. */
export function activeBotIdOn(
  activeBot: Pick<ActiveBot, "active">,
  environmentId: EnvironmentId,
): string | undefined {
  return activeBot.active?.members.find((member) => member.environmentId === environmentId)?.botId;
}

/** The bot the thread list and board show, remembered per environment. */
export function useActiveBot(): ActiveBot {
  const bots = useAtomValue(logicalBotsAtom);
  const environmentKey = useAtomValue(botEnvironmentIdsKeyAtom);
  const needsYouKey = useAtomValue(needsYouByBotKeyAtom);
  const projectNeedsYouKey = useAtomValue(needsYouByProjectKeyAtom);
  const projectGroupKeys = useAtomValue(projectGroupKeysAtom);
  const managersKey = useAtomValue(pinnedManagersKeyAtom);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const registry = useContext(RegistryContext);
  const savePreferences = useCallback(
    (update: Parameters<(typeof saveMobilePreferences)["run"]>[1]) =>
      void runAtomCommand(registry, saveMobilePreferences, update),
    [registry],
  );
  const remembered = AsyncResult.isSuccess(preferences)
    ? (preferences.value.activeBotIdByEnvironmentId ?? EMPTY_ACTIVE_BOTS)
    : EMPTY_ACTIVE_BOTS;
  const showsProjects =
    AsyncResult.isSuccess(preferences) && preferences.value.threadListShowsAllProjects === true;

  // Pinned first, so nothing remembered falls back to the first pinned bot, while a remembered
  // unpinned bot (picked from the Bots screen) stays active.
  const active = useMemo(() => {
    if (showsProjects) return null;
    const byPin = [...bots.filter((bot) => bot.pinned), ...bots.filter((bot) => !bot.pinned)];
    const resolved = resolveActiveLogicalBot(byPin, remembered, botEnvironmentIds(environmentKey));
    const chosen =
      resolved !== null &&
      Object.entries(remembered).some(([environmentId, botId]) =>
        resolved.members.some(
          (member) => member.environmentId === environmentId && member.botId === botId,
        ),
      );
    return resolved !== null && (resolved.pinned || chosen) ? resolved : null;
  }, [bots, environmentKey, remembered, showsProjects]);
  const managers = useMemo(() => {
    const byProject = parseCounts(projectNeedsYouKey);
    return (JSON.parse(managersKey) as Array<[string, string, string]>).map(
      ([environmentId, projectId, title]) => {
        const key = `${environmentId}:${projectId}`;
        return {
          key,
          environmentId: EnvironmentId.make(environmentId),
          projectId: ProjectId.make(projectId),
          title,
          needsYou: needsYouForProjects(byProject, projectGroupKeys.get(key) ?? [key]),
        };
      },
    );
  }, [managersKey, projectGroupKeys, projectNeedsYouKey]);
  const needsYou = useMemo(() => parseCounts(needsYouKey), [needsYouKey]);
  const switching = bots.length > 1 && active !== null;
  const projectKeys = useMemo(
    () => (active === null ? null : logicalBotProjectKeys(active, bots, projects)),
    [active, bots, projects],
  );
  const select = useCallback(
    (bot: LogicalBot) =>
      savePreferences({
        transform: () => ({
          activeBotIdByEnvironmentId: selectLogicalBot(bot),
          threadListShowsAllProjects: false,
        }),
      }),
    [savePreferences],
  );
  const showProjects = useCallback(
    () => savePreferences({ transform: () => ({ threadListShowsAllProjects: true }) }),
    [savePreferences],
  );

  return useMemo(
    () => ({
      bots,
      active,
      managers,
      needsYou,
      projectKeys,
      viewKey: switching ? active.key : "all",
      select,
      showProjects,
    }),
    [active, bots, managers, needsYou, projectKeys, select, showProjects, switching],
  );
}
