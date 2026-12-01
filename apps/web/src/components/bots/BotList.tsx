import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { botsEnvironment } from "../../state/bots";
import { useBotList, useConnectedBotEnvironmentIds } from "../../state/botRail";
import { useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { BotAvatar } from "../BotAvatar";
import { SettingsSection } from "../settings/settingsLayout";
import { BOTS_SETTINGS_PATH } from "../sidebar/mainAppLocation";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { groupProjectsByBot, moveBotTo } from "./bots.logic";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";

/**
 * Settings → Bots' list for one machine: its bots in rail order, dragged to reorder, or its bots
 * as last seen while it's offline. `onNew` adds one.
 */
export function BotList({
  environmentId,
  onNew,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly onNew: () => void;
}) {
  const gt = useGT();
  const botEnvironmentIds = useConnectedBotEnvironmentIds();
  const offline = useBotList().environments.some(
    (environment) => environment.environmentId === environmentId && !environment.online,
  );
  const connected = useConnectedEnvironmentIds();
  const title =
    useEnvironmentIdentities().find((identity) => identity.environmentId === environmentId)
      ?.label ?? gt("Environment");

  if (environmentId === null) {
    return (
      <p className="px-3 text-sm text-muted-foreground sm:px-4">
        <T>No environments connected</T>
      </p>
    );
  }
  if (botEnvironmentIds.includes(environmentId)) {
    return <EnvironmentBots environmentId={environmentId} title={title} onNew={onNew} />;
  }
  if (offline) return <OfflineEnvironmentBots environmentId={environmentId} title={title} />;
  return (
    <p className="px-3 text-sm text-muted-foreground sm:px-4" role="status">
      {connected.includes(environmentId) ? (
        <T>This environment doesn't run bots.</T>
      ) : (
        <T>This environment isn't connected.</T>
      )}
    </p>
  );
}

/** An offline environment's bots as last seen: not links, since their editor can't load. */
function OfflineEnvironmentBots({
  environmentId,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
}) {
  const bots = useEnvironmentQuery(botsEnvironment.list({ environmentId, input: {} })).data ?? [];
  const projectsByBot = groupProjectsByBot(
    useProjects().filter((project) => project.environmentId === environmentId),
  );
  return (
    <SettingsSection
      title={title}
      titleAction={
        <Badge variant="outline" size="sm">
          Offline
        </Badge>
      }
    >
      <p className="px-4 py-2 text-xs text-muted-foreground">
        Can't reach {title}. These are its bots as last seen.
      </p>
      <ul className="divide-y divide-border/50 opacity-60">
        {bots.map((bot) => (
          <li key={bot.id} className="flex min-w-0 items-center gap-3 px-4 py-2.5">
            <BotAvatar avatar={bot.avatar} color={bot.color} size={32} shaded={false} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium text-foreground">{bot.name}</span>
              <span className="truncate text-xs text-muted-foreground">
                {botRowDetail(bot, projectsByBot.get(bot.id)?.length ?? 0)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </SettingsSection>
  );
}

const botRowDetail = (bot: Bot, projectCount: number) =>
  [
    `${projectCount} ${projectCount === 1 ? "project" : "projects"}`,
    bot.modelSelection?.model ?? "Default model",
  ].join(" · ");

// Pointer only: rows are links, so Enter opens a bot. The bot's menu moves it by keyboard.
const POINTER_SENSOR_OPTIONS = { activationConstraint: { distance: 6 } };
const DND_MODIFIERS = [restrictToVerticalAxis];

/** One environment's bots, dragged to set the rail order. */
function EnvironmentBots({
  environmentId,
  title,
  onNew,
}: {
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly onNew: () => void;
}) {
  const botsQuery = useEnvironmentQuery(botsEnvironment.list({ environmentId, input: {} }));
  const canAdd = useAtomValue(botsEnvironment.create.permissionAtom(environmentId));
  const canReorder = useAtomValue(botsEnvironment.reorder.permissionAtom(environmentId));
  const reorder = useAtomCommand(botsEnvironment.reorder);
  const projectsByBot = groupProjectsByBot(
    useProjects().filter((project) => project.environmentId === environmentId),
  );
  // The dropped order shows until the server sends the next list.
  const [pending, setPending] = useState<{
    readonly order: ReadonlyArray<string>;
    readonly basis: ReadonlyArray<Bot>;
  } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, POINTER_SENSOR_OPTIONS));
  const loaded = botsQuery.data ?? [];
  const pendingOrder = pending !== null && pending.basis === loaded ? pending.order : null;
  const bots = pendingOrder
    ? pendingOrder.flatMap((id) => loaded.filter((bot) => bot.id === id))
    : loaded;

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const next = moveBotTo(
      bots.map((bot) => bot.id),
      String(active.id),
      String(over.id),
    );
    if (!next) return;
    setPending({ order: next, basis: loaded });
    const result = await reorder({ environmentId, input: { botIds: next } });
    if (result._tag === "Success") return;
    setPending(null);
    toastManager.add({
      type: "error",
      title: "Could not reorder bots",
      description: formatEnvironmentQueryError(result.cause),
    });
  };

  return (
    <SettingsSection title={title} hideTitle>
      {botsQuery.error ? (
        <p className="px-4 py-3 text-sm text-destructive" role="status">
          Could not load bots: {botsQuery.error}
        </p>
      ) : !botsQuery.data ? (
        <p className="px-4 py-3 text-sm text-muted-foreground" role="status">
          Loading bots…
        </p>
      ) : bots.length === 0 ? (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>No bots yet</EmptyTitle>
            <EmptyDescription>
              A bot runs your projects and talks to you in its own thread.
            </EmptyDescription>
          </EmptyHeader>
          <Button size="sm" disabled={!canAdd} onClick={onNew}>
            Create a bot
          </Button>
        </Empty>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={DND_MODIFIERS}
          onDragEnd={(event) => void onDragEnd(event)}
        >
          <SortableContext
            items={bots.map((bot) => bot.id)}
            strategy={verticalListSortingStrategy}
            disabled={!canReorder || pendingOrder !== null}
          >
            <ul className="divide-y divide-border/50">
              {bots.map((bot) => (
                <BotRow
                  key={bot.id}
                  environmentId={environmentId}
                  bot={bot}
                  projectCount={projectsByBot.get(bot.id)?.length ?? 0}
                />
              ))}
            </ul>
          </SortableContext>
        </DndContext>
      )}
    </SettingsSection>
  );
}

/** One bot: its avatar and name, then how many projects it owns and its model. */
function BotRow({
  environmentId,
  bot,
  projectCount,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly projectCount: number;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: bot.id,
  });
  const detail = botRowDetail(bot, projectCount);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "relative z-10 bg-card")}
    >
      <Link
        to={BOTS_SETTINGS_PATH}
        search={{ machine: environmentId, botId: bot.id }}
        className="flex min-w-0 items-center gap-3 px-4 py-2.5 outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        {...listeners}
      >
        <BotAvatar avatar={bot.avatar} color={bot.color} size={32} shaded={false} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium text-foreground">{bot.name}</span>
          <span className="truncate text-xs text-muted-foreground">{detail}</span>
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
