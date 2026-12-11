// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import {
  FEATURE_DELIVERY_WORKFLOW_ID,
  CommandId,
  headquartersBotId,
  MessageId,
  featureIssueRef,
  idleCompactionOf,
  type FeatureBoardCard,
  type FeatureIssue,
  type OrchestrationV2DomainEvent,
  type FeatureCreateInput,
  type FeatureRecord as FeatureRecordSchema,
  type FeatureWorkspace,
  type ModelSelection,
  type ProjectId,
  ThreadId,
  type WorkflowSnapshot,
} from "@t3tools/contracts";
import { remapComposerContextAttachments } from "@t3tools/shared/composerContextReferences";
import {
  projectRoleInstructionsProblem,
  projectRoleOverride,
  resolveProjectDefaultWorkflowId,
  resolveProjectRole,
} from "@t3tools/shared/projectCrew";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as BotStore from "../bots/BotStore.ts";
import { FeatureWorkspaces } from "./FeatureWorkspaces.ts";
import { NoticeInbox } from "./NoticeInbox.ts";
import { crewChangeNotifier } from "../crew/CrewChanges.ts";
import { CrewService, type CrewServiceError, textSizeProblem } from "../crew/CrewService.ts";
import { CrewStore, type Workflow } from "../crew/CrewStore.ts";
import {
  CrewThreadRuntime,
  decodeOpeningMessage,
  encodeOpeningMessage,
  type OpeningMessage,
} from "../crew/CrewThreadRuntime.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { childFeatureWorking } from "../orchestration-v2/ProjectionStore.ts";
import * as AttachmentClaims from "../orchestration-v2/AttachmentClaims.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { toPersistenceSqlError, type PersistenceSqlError } from "../persistence/Errors.ts";
import {
  FEATURE_LEAD_INSTRUCTIONS,
  featureLeadInstructions,
  featureLeadTask,
} from "../crew/crewPrompts.ts";
import { decodeWorkflowSnapshot, encodeWorkflowSnapshot } from "../crew/linkedWorkflow.ts";
import {
  decodeFeatureIssue,
  encodeFeatureIssue,
  featureTag,
  firstIssueRef,
  issueNumberFromUrl,
  repositoryIssueNumber,
  trackerIssue,
} from "./featureIssue.ts";
import { readTicketByNumber, ticketNumberFromRef } from "../tickets/ticketRows.ts";
// @effect-diagnostics-next-line extendsNativeError:off - Bosun error predating the Schema.TaggedError rule; migrating its call sites is follow-up work.
class FeatureValidationError extends Error {
  readonly _tag = "FeatureValidationError";
}

export type FeatureRecord = typeof FeatureRecordSchema.Type;
export type CreateFeatureInput = typeof FeatureCreateInput.Type & {
  /** The feature whose lead starts this one; leads start children, not clients. */
  readonly parentFeatureId?: string | undefined;
  /** The issue it works on, as `setIssue` reads one; linked when the feature is made. */
  readonly issue?: string | undefined;
  /**
   * The workflow a linked environment's bot sent with the request, which the feature keeps and
   * runs on, with its roles, instead of the library here.
   */
  readonly workflowSnapshot?: WorkflowSnapshot | undefined;
};

export type FeatureServiceError =
  | FeatureValidationError
  | AttachmentClaims.AttachmentClaimError
  | CrewServiceError
  | PersistenceSqlError;

export interface FeatureStartResult {
  readonly feature: FeatureRecord;
  readonly leadThreadId: ThreadId;
  /** The branch its worktree checks out; null when it works in the project's checkout. */
  readonly branch: string | null;
}

/** What a delegated crew thread runs as. */
export interface FeatureCrewMember {
  readonly name: string;
  readonly instructions: string;
  readonly modelSelection: ModelSelection;
  readonly fallbackModelSelection: ModelSelection | null;
}

export interface FeatureServiceShape {
  readonly create: (input: CreateFeatureInput) => Effect.Effect<FeatureRecord, FeatureServiceError>;
  readonly setStatus: (
    id: string,
    projectId: ProjectId,
    status: FeatureRecord["status"],
  ) => Effect.Effect<FeatureRecord, FeatureServiceError>;
  /**
   * Starts the feature: its worktree, and its lead's thread with the brief as the first message.
   * The lead runs the crew from there. Starting again returns the same lead.
   */
  readonly start: (
    id: string,
    projectId: ProjectId,
  ) => Effect.Effect<FeatureStartResult, FeatureServiceError>;
  /**
   * Creates a feature and starts it. A retry with the same `featureId` returns the same one.
   * `baseBranch`, which must exist, stacks it on another feature's branch.
   * `requesterThreadId`, for a feature that isn't a child, hears from the lead whenever it stops with its crew idle.
   */
  readonly launch: (input: {
    readonly projectId: ProjectId;
    readonly title: string;
    readonly brief: string;
    readonly featureId?: string | undefined;
    readonly workspace?: FeatureWorkspace | undefined;
    readonly workflowId?: string | undefined;
    readonly baseBranch?: string | undefined;
    readonly parentFeatureId?: string | undefined;
    readonly requesterThreadId?: ThreadId | undefined;
    /** The project request this feature answers, R-<number> in its project. */
    readonly requestId?: string | undefined;
    /** The issue it works on, linked before its lead starts. */
    readonly issue?: string | undefined;
  }) => Effect.Effect<FeatureStartResult, FeatureServiceError>;
  /** The project request the feature answers, or null. */
  readonly requestIdOf: (featureId: string) => Effect.Effect<string | null, PersistenceSqlError>;
  /** The bot that owns `projectId`, or null. */
  readonly projectBot: (projectId: ProjectId) => Effect.Effect<string | null, PersistenceSqlError>;
  /** The thread that started the feature and hears from its lead, or null. */
  readonly requesterThreadId: (
    featureId: string,
  ) => Effect.Effect<ThreadId | null, PersistenceSqlError>;
  /** Lead threads of open features that report to a requester, or whose parent hears questions. */
  readonly reportingLeads: Effect.Effect<ReadonlyArray<ThreadId>, PersistenceSqlError>;
  /** The lead thread of the open feature `featureId` is a child of, or null. */
  readonly parentLeadThreadId: (
    featureId: string,
  ) => Effect.Effect<ThreadId | null, PersistenceSqlError>;
  /**
   * The lead in `threadId` reports its feature done: its parent's lead gets `summary` with the
   * feature's branch and pull request. Closing a child that hasn't reported does the same.
   */
  readonly finishForThread: (
    threadId: ThreadId,
    summary: string,
  ) => Effect.Effect<FeatureRecord, FeatureServiceError>;
  /**
   * Once a child feature goes quiet (no thread of it running or waiting on the person) and its
   * lead didn't report during its last turn, tells the parent's lead, once per turn. A lead
   * forgetting `t3_feature_finish`, or a turn cut short, never leaves the parent waiting.
   */
  readonly reportIfQuiet: (threadId: ThreadId) => Effect.Effect<void, FeatureServiceError>;
  /**
   * A message sent to a lead at `sentAt`, after it reported its feature finished or a quiet
   * stop was reported for it, means more work even within the same run (steering), so the
   * report no longer stands. A closed feature's stays.
   */
  readonly withdrawFinished: (threadId: ThreadId, sentAt: string) => Effect.Effect<void>;
  /** Checks every open child feature once, for ones that went quiet while nobody watched. */
  readonly reconcileChildren: () => Effect.Effect<void, FeatureServiceError>;
  /**
   * Runs `reportIfQuiet` whenever a turn ends, a question resolves, or a crew result lands, and
   * clears a finished report when its lead gets another message.
   */
  readonly watchChildren: () => Effect.Effect<void, never, Scope.Scope>;
  /** The feature's crew member called `name`, which its lead delegates to; null when none is. */
  readonly crewMember: (
    featureId: string,
    name: string,
  ) => Effect.Effect<FeatureCrewMember | null, FeatureServiceError>;
  /** The names of the feature's crew members, as its lead addresses them. */
  readonly crewMemberNames: (
    featureId: string,
  ) => Effect.Effect<ReadonlyArray<string>, FeatureServiceError>;
  /**
   * Links the issue at `url`, read through the project's source control, or the project's
   * ticket when `url` is `T-<number>`, replacing any other; null unlinks it. The feature's
   * threads show it from their feature tag.
   */
  readonly setIssue: (input: {
    readonly id: string;
    readonly projectId: ProjectId;
    readonly url: string | null;
  }) => Effect.Effect<FeatureRecord, FeatureServiceError>;
  /** `setIssue` for the feature a crew thread works on, from its feature tag. */
  readonly setIssueForThread: (
    threadId: ThreadId,
    url: string | null,
  ) => Effect.Effect<FeatureRecord, FeatureServiceError>;
  /**
   * Reads the issue `ref` names for the project, as features link it: an issue link, `#56`, a
   * ticket's `T-<number>`, or a tracker key or link such as Linear's `LIN-123`.
   */
  readonly resolveIssue: (
    projectId: ProjectId,
    ref: string,
  ) => Effect.Effect<FeatureIssue, FeatureServiceError>;
  /** Links the issue `ref` names to a delegated task's thread itself; null unlinks it. */
  readonly setThreadIssue: (
    threadId: ThreadId,
    ref: string | null,
  ) => Effect.Effect<FeatureIssue | null, FeatureServiceError>;
  /**
   * Points each of the project's threads that links ticket `ticketId` itself at `url`, the issue
   * it moved to, or unlinks them when null because it was deleted.
   */
  readonly relinkTicketThreads: (
    projectId: ProjectId,
    ticketId: string,
    url: string | null,
  ) => Effect.Effect<void, FeatureServiceError>;
  readonly get: (id: string) => Effect.Effect<FeatureRecord | null, PersistenceSqlError>;
  readonly listByProject: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<FeatureRecord>, PersistenceSqlError>;
  /** Board cards for the project's features, newest first. */
  readonly board: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<FeatureBoardCard>, PersistenceSqlError>;
  /** The project's features as an agent reads them: branches, issue, pull request, reports. */
  readonly list: (
    projectId: ProjectId,
    filter: { readonly status?: "open" | "closed"; readonly parentFeatureId?: string },
  ) => Effect.Effect<ReadonlyArray<FeatureListEntry>, PersistenceSqlError>;
}

export interface FeatureListEntry {
  readonly featureId: string;
  readonly number?: number;
  readonly title: string;
  readonly status: "open" | "closed";
  readonly leadThreadId: ThreadId | null;
  readonly branch: string | null;
  readonly baseBranch: string | null;
  readonly parentFeatureId: string | null;
  readonly issue: { readonly ref: string; readonly title: string } | null;
  readonly pullRequest: {
    readonly url: string;
    readonly number: number;
    readonly state: "open" | "closed" | "merged" | null;
  } | null;
  readonly requesterThreadId: string | null;
  readonly requestId: string | null;
  readonly report: "finished" | "closed" | "stopped" | "failed" | "interrupted" | null;
}

const PullRequestLinks = Schema.Array(
  Schema.Struct({
    url: Schema.String,
    number: Schema.Number,
    source: Schema.String,
    snapshot: Schema.NullOr(
      Schema.Struct({ state: Schema.Literals(["open", "closed", "merged"]) }),
    ),
  }),
);
const decodePullRequestLinks = Schema.decodeUnknownOption(Schema.fromJsonString(PullRequestLinks));

/** The lead's first linked pull request, with its last known state. */
const leadPullRequest = (json: string | null): FeatureListEntry["pullRequest"] => {
  if (json === null) return null;
  const links = Option.getOrElse(decodePullRequestLinks(json), () => []);
  const link = links.find((entry) => entry.source !== "stack-dismissed");
  return link === undefined
    ? null
    : { url: link.url, number: link.number, state: link.snapshot?.state ?? null };
};

export class FeatureService extends Context.Service<FeatureService, FeatureServiceShape>()(
  "t3/features/FeatureService",
) {}

const validText = (value: string, max: number) => value.trim().length > 0 && value.length <= max;

const FEATURE_LEAD_RUN_PREFIX = "feature-lead";

/**
 * A snapshot's workflow as its lead follows it. One from an older peer, or stored before
 * workflows lost their lead role, names a lead role; text someone edited there leads too.
 */
const snapshotWorkflow = ({ workflow, roles }: WorkflowSnapshot) => {
  const lead = roles.find((role) => role.id === workflow.leadRoleId)?.instructions.trim() ?? "";
  return lead === "" || lead === FEATURE_LEAD_INSTRUCTIONS || workflow.instructions.includes(lead)
    ? workflow
    : { ...workflow, instructions: `${lead}\n\n${workflow.instructions}` };
};

/** How a child's report to its parent's lead opens, by what happened. */
const REPORT_HEADLINES = {
  finished: "Child feature finished",
  closed: "Child feature closed",
  stopped: "Child feature stopped without reporting",
  failed: "Child feature's lead failed",
  interrupted: "Child feature was interrupted",
} as const;

/** How a report to the thread that started a feature names it. */
export const featureReportLabel = (
  title: string,
  leadThreadId: ThreadId,
  requestId: string | null,
) =>
  `Feature "${title}" (lead thread ${leadThreadId}${requestId === null ? "" : `, request ${requestId}`})`;

/**
 * The pull requests a feature's threads link (`link_pull_request`'s list, open and ready ones
 * first) or opened from their branch, in thread order with the lead first.
 */
export const featurePullRequestUrls = (
  shells: ReadonlyArray<{
    readonly linkedPullRequest?: { readonly url: string } | null | undefined;
    readonly branchPullRequest?: { readonly url: string } | null | undefined;
    readonly pullRequests?:
      | ReadonlyArray<{
          readonly url: string;
          readonly source: string;
          readonly snapshot: { readonly state: string; readonly isDraft: boolean } | null;
        }>
      | undefined;
  }>,
) => {
  const rank = (link: { readonly snapshot: { state: string; isDraft: boolean } | null }) =>
    link.snapshot === null ? 2 : link.snapshot.state !== "open" ? 3 : link.snapshot.isDraft ? 1 : 0;
  return [
    ...new Set(
      shells.flatMap((shell) => [
        ...(shell.pullRequests ?? [])
          .filter((link) => link.source !== "stack-dismissed")
          .toSorted((a, b) => rank(a) - rank(b))
          .map((link) => link.url),
        ...[shell.linkedPullRequest?.url, shell.branchPullRequest?.url].filter(
          Predicate.isNotUndefined,
        ),
      ]),
    ),
  ];
};

/** One line telling a requester the person is needed, and in which thread. */
export const featureNeedsYouText = (label: string, asker: string, askingThreadId: ThreadId) =>
  `${label} needs you: ${asker} is asking in thread ${askingThreadId}. The person answers it there.`;

/** A bot's headquarters hears only how its features end; a needs-you is for its people. */
export const hearsNeedsYou = (requesterThreadId: ThreadId) =>
  headquartersBotId(requesterThreadId) === null;

/** The key of a lead's quiet stop: one per feature until the person next writes to the lead. */
const leadStopKeyPrefix = (featureId: string) => `feature-report:lead-stop:${featureId}:`;
const leadStopKey = (featureId: string, personMessageId: string | null) =>
  `${leadStopKeyPrefix(featureId)}${personMessageId ?? "none"}`;

const QUIET_CHILD_HINT =
  "Its lead didn't call t3_feature_finish. If its work is done, carry on. If it asked something or needs a push, reply in its lead thread with t3_thread_send.";
const ACTIVE_RUN_STATUSES = ["preparing", "queued", "starting", "running", "waiting"];
/**
 * Queued effects that lead to more work in a thread, whose events re-check it. Others, such as
 * capturing a checkpoint after a turn, settle without an event and mustn't hold a check back.
 */
const WORK_EFFECT_TYPES = [
  "provider-turn.start",
  "provider-turn.steer",
  "provider-runtime.continue",
  "runtime-request.respond",
];
const ENDED_RUN_STATUSES = new Set(["completed", "failed", "interrupted", "cancelled"]);
const hashed = (prefix: string, featureId: string, id: string) =>
  `${prefix}:${NodeCrypto.createHash("sha256")
    .update(JSON.stringify([featureId, id]))
    .digest("hex")
    .slice(0, 32)}`;
/** Agents name a workflow loosely: its ID, its ID without the prefix, or its name. */
const namesWorkflow = (named: string, workflow: { readonly id: string; readonly name: string }) => {
  const wanted = named
    .trim()
    .toLowerCase()
    .replace(/^workflow:/, "");
  return (
    workflow.id === named ||
    workflow.id.replace(/^workflow:/, "") === wanted ||
    workflow.name.trim().toLowerCase() === wanted
  );
};

/** The "feature-bot" prefix predates the Roles rename; existing member IDs keep it. */
const featureMemberId = (featureId: string, slot: string) => hashed("feature-bot", featureId, slot);

const assignmentsJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const encodeAssignments = Schema.encodeSync(assignmentsJson);
const decodeAssignments = Schema.decodeSync(assignmentsJson);
interface FeatureRow extends Omit<
  FeatureRecord,
  "crewAssignments" | "issue" | "number" | "briefAttachments" | "workflowId" | "parentFeatureId"
> {
  readonly number: number | null;
  readonly workflowId: string | null;
  readonly parentFeatureId: string | null;
  readonly briefMessageJson: string | null;
  readonly crewAssignmentsJson: string;
  readonly issueJson: string | null;
}

/** The tag a feature's threads carry, read from its stored record. */
const storedFeatureTag = Effect.fn("FeatureService.storedFeatureTag")(function* (
  featureId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [feature] = yield* sql<{
    readonly projectId: string;
    readonly title: string;
    readonly issueJson: string | null;
    readonly requesterThreadId: ThreadId | null;
    readonly parentFeatureId: string | null;
    readonly finishedRunId: string | null;
  }>`
      SELECT project_id AS projectId, title, issue_json AS issueJson,
        requester_thread_id AS requesterThreadId, parent_feature_id AS parentFeatureId,
        CASE WHEN parent_feature_id IS NOT NULL AND report_outcome = 'finished'
          THEN reported_run_id END AS finishedRunId
      FROM features WHERE id = ${featureId}
    `;
  if (!feature) return null;
  return {
    projectId: feature.projectId,
    title: feature.title,
    tag: featureTag({
      id: featureId,
      title: feature.title,
      issue: decodeFeatureIssue(feature.issueJson),
      requesterThreadId: feature.requesterThreadId,
      parentFeatureId: feature.parentFeatureId,
      finishedRunId: feature.finishedRunId,
    }),
  };
});

/**
 * Re-tags the threads working on a feature from its stored title and issue. With `renamedFrom`,
 * threads still named after that earlier title take the new one.
 */
const syncFeatureThreads = Effect.fn("FeatureService.syncFeatureThreads")(function* (
  featureId: string,
  renamedFrom: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const engine = yield* OrchestratorV2;
  const feature = yield* storedFeatureTag(featureId);
  if (!feature) return;
  const { tag } = feature;
  const threads = yield* sql<{ readonly threadId: ThreadId; readonly title: string }>`
      SELECT thread_id AS threadId, title FROM orchestration_v2_projection_threads
      WHERE project_id = ${feature.projectId} AND deleted_at IS NULL
        AND json_extract(payload_json, '$.feature.id') = ${featureId}
    `;
  yield* Effect.forEach(
    threads,
    (thread) =>
      engine.dispatch({
        type: "thread.crew-stage.set",
        commandId: CommandId.make(`feature-tag:${NodeCrypto.randomUUID()}`),
        threadId: thread.threadId,
        feature: tag,
        ...(renamedFrom !== null && thread.title === renamedFrom ? { title: feature.title } : {}),
      }),
    { discard: true },
  );
});

/**
 * Replaces a feature's stand-in title, the start of its brief, with a short generated one,
 * as a new thread's first message gets. Threads already tagged with the feature follow, and
 * those still named after the stand-in take the new title.
 */
export const generateFeatureTitle = Effect.fn("FeatureService.generateFeatureTitle")(
  function* (feature: FeatureRecord) {
    const sql = yield* SqlClient.SqlClient;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const textGeneration = yield* TextGeneration.TextGeneration;
    const project = yield* projects.get(feature.projectId);
    if (Option.isNone(project)) return;
    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings,
      feature.projectId,
    ).settings;
    const result = yield* textGeneration
      .generateThreadTitle({
        cwd: project.value.workspaceRoot,
        message: feature.brief,
        attachments: [],
        modelSelection: settings.textGenerationModelSelection,
      })
      .pipe(Effect.retry({ times: 2, schedule: Schedule.exponential("2 seconds") }));
    const title = result.title.trim().slice(0, 200);
    if (!title || title === "New thread" || title === feature.title) return;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    // Only while the stand-in is still there.
    const renamed = yield* sql`
      UPDATE features SET title = ${title}, updated_at = ${updatedAt}
      WHERE id = ${feature.id} AND title = ${feature.title}
      RETURNING id
    `;
    if (renamed.length === 0) return;
    yield* syncFeatureThreads(feature.id, feature.title);
  },
  (effect, feature) =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("Feature title generation failed", {
              featureId: feature.id,
              cause,
            }),
      ),
    ),
);

export const FeatureServiceLive = Layer.effect(
  FeatureService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const crew = yield* CrewService;
    const crewStore = yield* CrewStore;
    const bots = yield* BotStore.BotStore;
    const runtime = yield* CrewThreadRuntime;
    const featureWorkspaces = yield* FeatureWorkspaces;
    const engine = yield* OrchestratorV2;
    const inbox = yield* NoticeInbox;
    const titleServices = yield* Effect.context<
      | ProjectStore.ProjectStoreV2
      | ServerSettings.ServerSettingsService
      | TextGeneration.TextGeneration
    >();
    const claimServices = yield* Effect.context<
      FileSystem.FileSystem | ServerConfig.ServerConfig | DocumentText.DocumentText
    >();
    const projects = yield* ProjectStore.ProjectStoreV2;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const readSettings = serverSettings.getSettings.pipe(
      Effect.mapError((error) => new FeatureValidationError(error.message)),
    );
    const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
    const queryError = toPersistenceSqlError("FeatureService.query");
    // Clients re-read the board when a feature's own record changes; thread changes they see.
    const { notify, notifying } = yield* crewChangeNotifier;
    const bumped = notifying("features");
    // A just-made feature's issue link and title, by feature ID, so discarding it stops them.
    const followUps = yield* FiberMap.make<string>();
    const startLocks = new Map<string, { readonly lock: Semaphore.Semaphore; holders: number }>();
    /** Runs `effect` alone among starts of feature `id`, so a discard never meets another's lead. */
    const startingAlone = <A, E, R>(id: string, effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          const entry = startLocks.get(id) ?? { lock: Semaphore.makeUnsafe(1), holders: 0 };
          entry.holders += 1;
          startLocks.set(id, entry);
          return entry;
        }),
        (entry) => entry.lock.withPermits(1)(effect),
        (entry) =>
          Effect.sync(() => {
            entry.holders -= 1;
            if (entry.holders === 0) startLocks.delete(id);
          }),
      );
    const decodeRow = (row: FeatureRow) =>
      Effect.try({
        try: () => {
          const {
            crewAssignmentsJson,
            issueJson,
            number,
            briefMessageJson,
            workflowId,
            parentFeatureId,
            ...feature
          } = row;
          return {
            ...feature,
            workflowId: workflowId ?? FEATURE_DELIVERY_WORKFLOW_ID,
            ...(parentFeatureId === null ? {} : { parentFeatureId }),
            ...(number != null ? { number } : {}),
            crewAssignments: decodeAssignments(crewAssignmentsJson),
            issue: decodeFeatureIssue(issueJson),
            briefAttachments: decodeOpeningMessage(briefMessageJson)?.attachments ?? [],
          };
        },
        catch: toPersistenceSqlError("FeatureService.decode"),
      });

    const get: FeatureServiceShape["get"] = (id) =>
      sql<FeatureRow>`
        SELECT f.id, f.project_id AS projectId, f.title, f.brief, f.created_at AS createdAt,
          f.updated_at AS updatedAt, f.status, f.number,
          f.crew_assignments_json AS crewAssignmentsJson, f.issue_json AS issueJson,
          f.brief_message_json AS briefMessageJson, f.workflow_id AS workflowId,
          f.parent_feature_id AS parentFeatureId
        FROM features f
        WHERE f.id = ${id}
      `.pipe(
        Effect.mapError(queryError),
        Effect.flatMap((rows) => (rows[0] ? decodeRow(rows[0]) : Effect.succeed(null))),
      );

    const requireFeature = (id: string, projectId: ProjectId) =>
      get(id).pipe(
        Effect.filterOrFail(
          (feature): feature is NonNullable<typeof feature> =>
            feature !== null && feature.projectId === projectId,
          () => new FeatureValidationError("Feature not found in project"),
        ),
      );

    /**
     * The model the project runs work on, which a feature's lead starts on: its bot's model, else
     * the project's or this environment's default model. Fails until there is one.
     */
    const readyOwner = Effect.fn("FeatureService.readyOwner")(function* (
      projectId: ProjectId,
      action: string,
    ) {
      const ownerId = yield* bots.projectOwner(projectId);
      const botModel = ownerId === null ? null : (yield* bots.get(ownerId))?.modelSelection;
      const modelSelection = botModel ?? (yield* runtime.projectModelSelection(projectId));
      if (modelSelection === null) {
        return yield* Effect.fail(new FeatureValidationError(`Set up the crew before ${action}`));
      }
      return modelSelection;
    });

    /** The names of the feature's crew members, as its lead addresses them. */
    const crewNames = Effect.fn("FeatureService.crewNames")(function* (feature: FeatureRecord) {
      const members = yield* Effect.forEach(Object.values(feature.crewAssignments), (id) =>
        crewStore.getMember(id),
      );
      return members.flatMap((member) => (member?.enabled ? [member.name] : []));
    });

    const requireWorkflow = Effect.fn("FeatureService.requireWorkflow")(function* (
      workflowId: string,
    ) {
      const exact = yield* crew.getWorkflow(workflowId);
      if (exact) return exact;
      const workflows = yield* crew.listWorkflows();
      const match = workflows.find((workflow) => namesWorkflow(workflowId, workflow));
      if (match) return match;
      const known = workflows.map((workflow) => `${workflow.id} (${workflow.name})`).join(", ");
      return yield* Effect.fail(
        new FeatureValidationError(
          `Workflow not found: ${workflowId}. Use one of: ${known}, or leave workflowId out for the project's default workflow.`,
        ),
      );
    });

    /** The workflow a feature in the project follows when none is chosen. */
    const projectDefaultWorkflowId = Effect.fn("FeatureService.projectDefaultWorkflowId")(
      function* (projectId: ProjectId) {
        return resolveProjectDefaultWorkflowId(
          yield* readSettings,
          projectId,
          yield* crew.listWorkflows(),
        );
      },
    );

    /** The workflow a feature keeps as its own copy, sent by a linked environment's bot. */
    const featureSnapshot = (featureId: string) =>
      sql<{ readonly json: string | null }>`
        SELECT workflow_snapshot_json AS json FROM features WHERE id = ${featureId}
      `.pipe(
        Effect.mapError(queryError),
        Effect.map((rows) => decodeWorkflowSnapshot(rows[0]?.json)),
      );

    /**
     * The feature's lead: a member of its own with the built-in lead instructions, over the
     * feature's crew. Its workflow's instructions reach it in its run's instructions.
     */
    const ensureLead = Effect.fn("FeatureService.ensureLead")(function* (
      featureId: string,
      projectId: ProjectId,
      crewMemberIds: ReadonlyArray<string>,
    ) {
      const id = featureMemberId(featureId, "lead");
      const existing = yield* crewStore.getMember(id);
      if (existing) return existing;
      const lead = yield* crew.createMember({
        id,
        projectId,
        featureId,
        roleId: null,
        name: "Lead",
        instructions: FEATURE_LEAD_INSTRUCTIONS,
        modelSelection: yield* readyOwner(projectId, "starting a feature"),
      });
      for (const [position, memberId] of crewMemberIds.entries()) {
        yield* crew.setHierarchyParent(memberId, lead.id, position);
        yield* crew.allowDelegation(lead.id, memberId);
      }
      return lead;
    });

    /**
     * The feature's lead run, once started. Leads started before workflows lost their lead role
     * ran as another member, so the run is found by the hash of its own member.
     */
    const startedLeadRun = Effect.fn("FeatureService.startedLeadRun")(function* (
      feature: FeatureRecord,
    ) {
      const runs = yield* sql<{ readonly id: string; readonly memberId: string }>`
        SELECT id, member_id AS memberId FROM crew_runs
        WHERE project_id = ${feature.projectId} AND id LIKE ${`${FEATURE_LEAD_RUN_PREFIX}:%`}
      `.pipe(Effect.mapError(queryError));
      const run = runs.find(
        (candidate) =>
          candidate.id === hashed(FEATURE_LEAD_RUN_PREFIX, feature.id, candidate.memberId),
      );
      return run === undefined ? null : yield* crewStore.getRun(run.id);
    });

    /**
     * The feature's lead, in a run of its own in the feature's worktree, with the workflow and
     * brief as its first message. The run ID is fixed, so starting again reuses it.
     */
    const startLead = Effect.fn("FeatureService.startLead")(function* (feature: FeatureRecord) {
      // A lead started on older text keeps it: the run's task is part of its identity.
      const started = yield* startedLeadRun(feature);
      const snapshot = yield* featureSnapshot(feature.id);
      const workflow =
        snapshot === null
          ? yield* requireWorkflow(feature.workflowId ?? FEATURE_DELIVERY_WORKFLOW_ID)
          : snapshotWorkflow(snapshot);
      const memberId =
        started?.memberId ??
        (yield* ensureLead(feature.id, feature.projectId, Object.values(feature.crewAssignments)))
          .id;
      const workspace = yield* featureWorkspaces
        .forFeature(feature.id)
        .pipe(Effect.mapError((error) => new FeatureValidationError(error.message)));
      const [brief] = yield* sql<{
        readonly messageJson: string | null;
        readonly baseBranch: string | null;
        readonly requesterThreadId: ThreadId | null;
      }>`
        SELECT brief_message_json AS messageJson, base_branch AS baseBranch,
          requester_thread_id AS requesterThreadId
        FROM features WHERE id = ${feature.id}
      `.pipe(Effect.mapError(toPersistenceSqlError("FeatureService.startLead")));
      const parent = feature.parentFeatureId ? yield* get(feature.parentFeatureId) : null;
      const run = yield* crew.createRun({
        id: started?.id ?? hashed(FEATURE_LEAD_RUN_PREFIX, feature.id, memberId),
        memberId,
        projectId: feature.projectId,
        taskText:
          started?.taskText ??
          // Only a child's base matters to its lead; the composer always sends one.
          featureLeadTask(feature, yield* crewNames(feature), {
            parent,
            baseBranch: parent ? (brief?.baseBranch ?? null) : null,
          }),
        instructions: featureLeadInstructions(workflow),
        ...(workspace ? { workspace } : {}),
        openingMessage: decodeOpeningMessage(brief?.messageJson ?? null) ?? { attachments: [] },
        // The lead's row reads as the feature; a rename re-titles it (syncFeatureThreads).
        title: feature.title,
      });
      // A fixed command ID tags the thread once.
      yield* engine
        .dispatch({
          type: "thread.crew-stage.set",
          commandId: CommandId.make(`feature-lead:${run.id}:feature`),
          threadId: run.threadId,
          feature: featureTag({
            ...feature,
            requesterThreadId: brief?.requesterThreadId ?? null,
          }),
        })
        .pipe(
          Effect.catch((error) =>
            Effect.logWarning("Lead thread tag failed", { runId: run.id, error }),
          ),
        );
      return { threadId: run.threadId, branch: run.workspace?.branch ?? null };
    });

    /**
     * The crew a feature's lead delegates to: a member of each enabled role in its workflow's
     * crew. The lead, made when the feature starts, gets them under it.
     */
    const assembleCrew = Effect.fn("FeatureService.assembleCrew")(function* (
      featureId: string,
      projectId: ProjectId,
      workflow: Pick<Workflow, "crewRoleIds">,
      snapshot: WorkflowSnapshot | undefined,
    ) {
      // A snapshot's roles stand in for the library's, including ones this environment lacks.
      const libraryRoles =
        snapshot === undefined
          ? (yield* Effect.forEach(workflow.crewRoleIds, (id) => crewStore.getRole(id)))
              .filter(Predicate.isNotNull)
              .filter((role) => role.enabled)
          : workflow.crewRoleIds.flatMap((id) => {
              const role = snapshot.roles.find((candidate) => candidate.id === id);
              return role ? [role] : [];
            });
      // This machine's overrides for the project apply by role id, snapshot roles included.
      // Members copy the result, so later override edits reach only features started after.
      const settings = yield* readSettings;
      const roles: Array<(typeof libraryRoles)[number]> = [];
      for (const role of libraryRoles) {
        const override = projectRoleOverride(settings, projectId, role.id);
        const problem = projectRoleInstructionsProblem(role, override);
        if (problem !== null) return yield* Effect.fail(new FeatureValidationError(problem));
        roles.push(resolveProjectRole(role, override));
      }
      const bindings = new Map<string, string>();
      for (const role of roles) {
        const id = featureMemberId(featureId, role.id);
        if (yield* crewStore.getMember(id)) {
          return yield* Effect.fail(
            new FeatureValidationError("Feature crew member ID is already in use"),
          );
        }
        yield* crew.createMember({
          id,
          projectId,
          featureId,
          // The library here may not have a snapshot's role.
          roleId: snapshot === undefined ? role.id : null,
          name: role.name,
          instructions: role.instructions,
          modelSelection: role.modelSelection,
          fallbackModelSelection: role.fallbackModelSelection ?? null,
        });
        bindings.set(role.id, id);
      }
      return Object.fromEntries(bindings);
    });

    const create: FeatureServiceShape["create"] = Effect.fn("FeatureService.create")(
      function* (input) {
        const fieldProblem =
          textSizeProblem("Feature ID", input.id, 128) ??
          textSizeProblem("Title", input.title, 200) ??
          textSizeProblem("Brief", input.brief, 16_000);
        if (fieldProblem !== null) {
          return yield* Effect.fail(new FeatureValidationError(fieldProblem));
        }
        if (!(yield* runtime.projectExists(input.projectId))) {
          return yield* Effect.fail(new FeatureValidationError("Project does not exist"));
        }
        // An explicit workflow wins over the project's default.
        const workflowId = input.workflowId ?? (yield* projectDefaultWorkflowId(input.projectId));
        const requestHash = NodeCrypto.createHash("sha256")
          .update(
            encodeOpeningMessage({
              attachments: input.briefAttachments ?? [],
              ...(input.briefContext ? { context: input.briefContext } : {}),
            })!,
          )
          .digest("hex");
        const sameRequest = Effect.fn("FeatureService.sameRequest")(function* (
          existing: FeatureRecord,
        ) {
          const [row] = yield* sql<{
            readonly requestHash: string | null;
            readonly messageJson: string | null;
            readonly baseBranch: string | null;
          }>`
            SELECT brief_request_hash AS requestHash, brief_message_json AS messageJson,
              base_branch AS baseBranch
            FROM features WHERE id = ${existing.id}
          `.pipe(Effect.mapError(queryError));
          return (
            existing.projectId === input.projectId &&
            existing.parentFeatureId === input.parentFeatureId &&
            (row?.baseBranch ?? null) === (input.baseBranch?.trim() || null) &&
            // Omitted, the default may have changed since the first try; the feature keeps its own.
            (input.workflowId === undefined || existing.workflowId === workflowId) &&
            (input.autoTitle || existing.title === input.title) &&
            existing.brief === input.brief &&
            (row?.requestHash === requestHash ||
              (row?.requestHash == null &&
                row?.messageJson == null &&
                (input.briefAttachments?.length ?? 0) === 0 &&
                (input.briefContext?.records.length ?? 0) === 0))
          );
        });
        const earlier = yield* get(input.id);
        if (earlier) {
          if (!(yield* sameRequest(earlier))) {
            return yield* Effect.fail(
              new FeatureValidationError("Feature ID belongs to another request"),
            );
          }
          return earlier;
        }
        const workflow = input.workflowSnapshot?.workflow ?? (yield* requireWorkflow(workflowId));
        if (input.parentFeatureId !== undefined && (yield* get(input.parentFeatureId)) === null) {
          return yield* Effect.fail(new FeatureValidationError("Parent feature not found"));
        }
        // Read before the transaction, which mustn't wait on the host; stored with the feature.
        const issue =
          input.issue === undefined ? null : yield* resolveIssue(input.projectId, input.issue);
        // The brief's files belong to the feature, so they are claimed under its ID.
        const sent = input.briefAttachments ?? [];
        const claimed = yield* AttachmentClaims.claimPendingAttachments({
          threadId: input.id,
          attachments: sent,
        }).pipe(Effect.provideContext(claimServices));
        // Only the server attributes guests, so the brief keeps just its records.
        const records =
          remapComposerContextAttachments(
            input.briefContext,
            sent,
            claimed.attachments,
          )?.records.filter((record) => record.kind !== "guest" && record.kind !== "bot") ?? [];
        const openingMessage: OpeningMessage | null =
          claimed.attachments.length > 0 || records.length > 0
            ? {
                attachments: claimed.attachments,
                ...(records.length > 0 ? { context: { version: 1, records } } : {}),
              }
            : null;
        const { feature, created } = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const existing = yield* get(input.id);
              if (existing) {
                if (!(yield* sameRequest(existing))) {
                  return yield* Effect.fail(
                    new FeatureValidationError("Feature ID belongs to another request"),
                  );
                }
                return { feature: existing, created: false };
              }

              const crewAssignments = yield* assembleCrew(
                input.id,
                input.projectId,
                workflow,
                input.workflowSnapshot,
              );
              const createdAt = DateTime.formatIso(yield* DateTime.now);
              // The number is taken in the insert itself, so concurrent creates cannot share one.
              const [inserted] = yield* sql<{ readonly number: number }>`
              INSERT INTO features (id, project_id, title, brief, created_at, updated_at, status, crew_assignments_json, workspace, base_branch, number, brief_message_json, brief_request_hash, workflow_id, parent_feature_id, workflow_snapshot_json, issue_json)
              VALUES (${input.id}, ${input.projectId}, ${input.title}, ${input.brief}, ${createdAt}, ${createdAt}, 'open', ${encodeAssignments(crewAssignments)}, ${input.workspace ?? "worktree"}, ${input.baseBranch?.trim() || null},
                (SELECT COALESCE(MAX(number), 0) + 1 FROM features WHERE project_id = ${input.projectId}), ${encodeOpeningMessage(openingMessage)}, ${requestHash}, ${workflow.id}, ${input.parentFeatureId ?? null}, ${input.workflowSnapshot === undefined ? null : encodeWorkflowSnapshot(input.workflowSnapshot)}, ${issue === null ? null : encodeFeatureIssue(issue)})
              RETURNING number
            `;
              const {
                autoTitle: _autoTitle,
                workspace: _workspace,
                baseBranch: _baseBranch,
                briefAttachments: _briefAttachments,
                briefContext: _briefContext,
                workflowId: _workflowId,
                workflowSnapshot: _workflowSnapshot,
                issue: _issue,
                parentFeatureId,
                ...fields
              } = input;
              const feature: FeatureRecord = {
                ...fields,
                briefAttachments: claimed.attachments,
                crewAssignments,
                issue,
                workflowId: workflow.id,
                ...(parentFeatureId === undefined ? {} : { parentFeatureId }),
                createdAt,
                updatedAt: createdAt,
                status: "open",
                ...(inserted ? { number: inserted.number } : {}),
              };
              return { feature, created: true };
            }),
          )
          .pipe(
            Effect.catchTags({ SqlError: (error) => Effect.fail(queryError(error)) }),
            Effect.tap(({ created }) =>
              created
                ? Effect.void
                : AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths),
            ),
            Effect.tapError(() => AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths)),
            Effect.provideContext(claimServices),
          );
        // Without one named, an issue linked in the brief is read after, so a generated title can
        // read it too.
        const issueUrl = created && issue === null ? firstIssueRef(feature.brief) : null;
        if (issueUrl !== null || (input.autoTitle && created)) {
          yield* Effect.gen(function* () {
            if (issueUrl !== null) {
              yield* setIssue({ id: feature.id, projectId: feature.projectId, url: issueUrl }).pipe(
                Effect.catch((error) =>
                  Effect.logWarning("Linking the brief's issue failed", {
                    featureId: feature.id,
                    error,
                  }),
                ),
              );
            }
            if (input.autoTitle) {
              yield* generateFeatureTitle(feature).pipe(
                Effect.provideService(SqlClient.SqlClient, sql),
                Effect.provideService(OrchestratorV2, engine),
                Effect.provideContext(titleServices),
              );
            }
            // The board read the feature before its issue and title arrived.
            yield* notify("features");
          }).pipe((followUp) => FiberMap.run(followUps, feature.id, followUp));
        }
        return feature;
      },
    );

    const resolveIssue: FeatureServiceShape["resolveIssue"] = Effect.fn(
      "FeatureService.resolveIssue",
    )(function* (projectId, ref) {
      const ticketNumber = ticketNumberFromRef(ref);
      if (ticketNumber !== null) {
        const ticket = yield* readTicketByNumber(projectId, ticketNumber).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError(queryError),
        );
        if (!ticket) {
          return yield* Effect.fail(
            new FeatureValidationError(`No ticket T-${ticketNumber} in this project`),
          );
        }
        return {
          url: "",
          ticketId: ticket.id,
          number: ticket.number,
          title: ticket.title.slice(0, 300),
          state: ticket.state,
          milestone: null,
          subIssues: null,
        } satisfies FeatureIssue;
      }
      const tracked = trackerIssue(ref);
      if (tracked !== null) return { ...tracked, title: tracked.title.slice(0, 300) };
      const project = yield* projects
        .get(projectId)
        .pipe(Effect.mapError(toPersistenceSqlError("FeatureService.resolveIssue")));
      const cwd = Option.isSome(project) ? project.value.workspaceRoot : null;
      const repositoryNumber = repositoryIssueNumber(ref);
      if (repositoryNumber !== null) {
        const handle =
          cwd === null
            ? null
            : yield* sourceControl.resolveHandle({ cwd }).pipe(Effect.orElseSucceed(() => null));
        const getIssue = handle?.provider.getIssue;
        if (cwd === null || getIssue === undefined) {
          return yield* Effect.fail(
            new FeatureValidationError("This project's host can't read issues. Paste a link"),
          );
        }
        const detail = yield* getIssue({ cwd, number: repositoryNumber }).pipe(
          Effect.mapError(
            () => new FeatureValidationError(`Issue #${repositoryNumber} could not be read`),
          ),
        );
        return {
          url: detail.url,
          number: detail.number,
          title: detail.title.slice(0, 300),
          state: detail.state,
          milestone: detail.milestone?.title ?? null,
          subIssues: detail.subIssues,
          parent: detail.parent,
        } satisfies FeatureIssue;
      }
      const candidate = ref.trim();
      const url = URL.canParse(candidate) ? new URL(candidate) : null;
      const number = url ? issueNumberFromUrl(url) : null;
      if (!url || number === null) {
        return yield* Effect.fail(new FeatureValidationError("Paste a link to an issue"));
      }
      url.hash = "";
      url.search = "";
      const lookup = cwd === null ? undefined : yield* sourceControl.resolveLink({ cwd, url });
      if (!lookup) {
        return yield* Effect.fail(
          new FeatureValidationError("Issues from this host can't be linked"),
        );
      }
      const subject = yield* lookup.pipe(
        Effect.mapError(
          () => new FeatureValidationError("The issue could not be read. Check the link"),
        ),
      );
      return {
        url: url.href,
        number,
        title: subject.title.slice(0, 300),
        state: subject.state ?? "open",
        milestone: subject.milestone ?? null,
        subIssues: subject.subIssues ?? null,
        parent: subject.parent ?? null,
      } satisfies FeatureIssue;
    });

    const setThreadIssue: FeatureServiceShape["setThreadIssue"] = Effect.fn(
      "FeatureService.setThreadIssue",
    )(function* (threadId, ref) {
      const [thread] = yield* sql<{ readonly projectId: ProjectId }>`
          SELECT project_id AS projectId FROM orchestration_v2_projection_threads
          WHERE thread_id = ${threadId} AND deleted_at IS NULL
        `.pipe(Effect.mapError(queryError));
      if (!thread) return yield* Effect.fail(new FeatureValidationError("Thread not found"));
      const issue = ref === null ? null : yield* resolveIssue(thread.projectId, ref);
      yield* engine
        .dispatch({
          type: "thread.crew-stage.set",
          commandId: CommandId.make(`task-issue:${NodeCrypto.randomUUID()}`),
          threadId,
          issue,
        })
        .pipe(Effect.mapError((error) => new FeatureValidationError(String(error))));
      return issue;
    });

    const setIssue: FeatureServiceShape["setIssue"] = Effect.fn("FeatureService.setIssue")(
      function* (input) {
        const feature = yield* requireFeature(input.id, input.projectId);
        const issue = input.url === null ? null : yield* resolveIssue(feature.projectId, input.url);
        const updatedAt = DateTime.formatIso(yield* DateTime.now);
        yield* sql`
          UPDATE features SET issue_json = ${issue ? encodeFeatureIssue(issue) : null},
            updated_at = ${updatedAt}
          WHERE id = ${feature.id}
        `.pipe(Effect.mapError(queryError));
        yield* syncFeatureThreads(feature.id, null).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(OrchestratorV2, engine),
          Effect.catch((error) =>
            Effect.logWarning("Feature issue tag failed", { featureId: feature.id, error }),
          ),
        );
        return { ...feature, issue, updatedAt };
      },
    );

    const startUnlocked: FeatureServiceShape["start"] = Effect.fn("FeatureService.start")(
      function* (id, projectId) {
        const feature = yield* requireFeature(id, projectId);
        yield* readyOwner(projectId, "starting a feature");
        if (feature.status !== "open") {
          return yield* Effect.fail(
            new FeatureValidationError("Reopen the feature before starting it"),
          );
        }
        const lead = yield* startLead(feature);
        return { feature, leadThreadId: lead.threadId, branch: lead.branch };
      },
    );
    const start: FeatureServiceShape["start"] = (id, projectId) =>
      startingAlone(id, startUnlocked(id, projectId));

    /**
     * Deletes a feature whose lead never started, with the crew members made for it, so a retry
     * can reuse its ID. A feature whose lead run exists is kept: recovery may still start it.
     * Callers hold the feature's start lock, so no lead run appears meanwhile.
     */
    const discardUnstarted = Effect.fn("FeatureService.discardUnstarted")(function* (
      feature: FeatureRecord,
    ) {
      if ((yield* startedLeadRun(feature)) !== null) return false;
      yield* FiberMap.remove(followUps, feature.id);
      return yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* sql`
              DELETE FROM crew_delegation_grants
              WHERE source_member_id IN (SELECT id FROM crew_members WHERE feature_id = ${feature.id})
                OR target_member_id IN (SELECT id FROM crew_members WHERE feature_id = ${feature.id})
            `;
            yield* sql`
              DELETE FROM crew_hierarchy
              WHERE member_id IN (SELECT id FROM crew_members WHERE feature_id = ${feature.id})
            `;
            yield* sql`DELETE FROM crew_members WHERE feature_id = ${feature.id}`;
            yield* sql`DELETE FROM features WHERE id = ${feature.id}`;
            return true;
          }),
        )
        .pipe(Effect.catchTags({ SqlError: (error) => Effect.fail(queryError(error)) }));
    });

    const launch: FeatureServiceShape["launch"] = Effect.fn("FeatureService.launch")(
      function* (input) {
        // Check the crew and base first, so a feature is never left made but unstarted.
        yield* readyOwner(input.projectId, "starting a feature");
        const baseBranch = input.baseBranch?.trim() || undefined;
        if (baseBranch !== undefined && input.workspace === "local") {
          return yield* Effect.fail(
            new FeatureValidationError(
              "A feature in the project's checkout can't start from another branch",
            ),
          );
        }
        if (baseBranch !== undefined) {
          yield* featureWorkspaces
            .requireBranch(input.projectId, baseBranch)
            .pipe(Effect.mapError((error) => new FeatureValidationError(error.message)));
        }
        // A linked environment's bot sent its workflow with this request: the feature runs on it,
        // unless the request names another workflow this library has.
        const linked =
          input.requesterThreadId === undefined || input.parentFeatureId !== undefined
            ? null
            : yield* crewStore.getThreadWorkflow(input.requesterThreadId);
        const workflowSnapshot =
          linked !== null &&
          (input.workflowId === undefined ||
            namesWorkflow(input.workflowId, linked.snapshot.workflow))
            ? linked.snapshot
            : undefined;
        // The stored ID, however the caller named it, so a retry is the same request.
        const workflow =
          workflowSnapshot !== undefined || !input.workflowId
            ? null
            : yield* requireWorkflow(input.workflowId).pipe(
                Effect.mapError((error) =>
                  linked === null
                    ? error
                    : new FeatureValidationError(
                        `Workflow ${input.workflowId} isn't on ${linked.here}. This request from ${linked.from} brought ${linked.snapshot.workflow.name} (${linked.snapshot.workflow.id}); leave workflowId out to run on it.`,
                      ),
                ),
              );
        const feature = yield* create({
          id: input.featureId ?? `feature:${NodeCrypto.randomUUID()}`,
          projectId: input.projectId,
          title: input.title.trim(),
          brief: input.brief.trim(),
          ...(input.workspace ? { workspace: input.workspace } : {}),
          ...(workflow ? { workflowId: workflow.id } : {}),
          ...(workflowSnapshot
            ? { workflowId: workflowSnapshot.workflow.id, workflowSnapshot }
            : {}),
          ...(baseBranch ? { baseBranch } : {}),
          ...(input.parentFeatureId ? { parentFeatureId: input.parentFeatureId } : {}),
          ...(input.issue ? { issue: input.issue } : {}),
        });
        // Before the lead starts, so its first stop finds who to tell; a retry keeps the first.
        if (input.requesterThreadId !== undefined) {
          yield* sql`
            UPDATE features SET requester_thread_id = ${input.requesterThreadId}
            WHERE id = ${feature.id} AND requester_thread_id IS NULL AND parent_feature_id IS NULL
          `.pipe(Effect.mapError(queryError));
        }
        if (input.requestId !== undefined) {
          yield* sql`
            UPDATE features SET request_id = ${input.requestId}
            WHERE id = ${feature.id} AND request_id IS NULL
          `.pipe(Effect.mapError(queryError));
        }
        return yield* startingAlone(
          feature.id,
          startUnlocked(feature.id, input.projectId).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                const discarded = yield* discardUnstarted(feature).pipe(
                  Effect.catch((cause) =>
                    Effect.logWarning("An unstarted feature couldn't be discarded", {
                      featureId: feature.id,
                      cause,
                    }).pipe(Effect.as(false)),
                  ),
                );
                if (discarded) yield* notify("features");
                return yield* Effect.fail(
                  new FeatureValidationError(
                    discarded
                      ? error.message
                      : `Feature ${feature.id} was created but didn't start: ${error.message}`,
                  ),
                );
              }),
            ),
          ),
        );
      },
    );

    const requestIdOf: FeatureServiceShape["requestIdOf"] = (featureId) =>
      sql<{ readonly requestId: string | null }>`
        SELECT request_id AS requestId FROM features WHERE id = ${featureId}
      `.pipe(
        Effect.mapError(queryError),
        Effect.map((rows) => rows[0]?.requestId ?? null),
      );

    const requesterThreadId: FeatureServiceShape["requesterThreadId"] = (featureId) =>
      sql<{ readonly threadId: string | null }>`
        SELECT requester_thread_id AS threadId FROM features WHERE id = ${featureId}
      `.pipe(
        Effect.mapError(queryError),
        Effect.map((rows) => (rows[0]?.threadId ? ThreadId.make(rows[0].threadId) : null)),
      );

    const crewMember: FeatureServiceShape["crewMember"] = Effect.fn("FeatureService.crewMember")(
      function* (featureId, name) {
        const feature = yield* get(featureId);
        if (!feature) return null;
        const wanted = name.trim().toLowerCase();
        for (const id of Object.values(feature.crewAssignments)) {
          const member = yield* crewStore.getMember(id);
          if (!member?.enabled) continue;
          if (member.name.toLowerCase() !== wanted && member.roleId?.toLowerCase() !== wanted)
            continue;
          return {
            name: member.name,
            instructions: member.instructions,
            modelSelection: member.modelSelection,
            fallbackModelSelection: member.fallbackModelSelection,
          };
        }
        return null;
      },
    );

    /** A feature's lead: its lead run's thread, else (before leads) its first top-level thread. */
    const leadThreadOf = (featureId: string) =>
      sql<{ readonly threadId: ThreadId }>`
        SELECT thread_id AS threadId FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL AND json_extract(payload_json, '$.feature.id') = ${featureId}
          AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
        ORDER BY thread_id LIKE ${`bot-run:${FEATURE_LEAD_RUN_PREFIX}:%`} DESC, created_at, thread_id
        LIMIT 1
      `.pipe(
        Effect.mapError(queryError),
        Effect.map((rows) => rows[0]?.threadId ?? null),
      );

    /** Re-tags a child feature's lead with its finished run, which keeps that run silent. */
    const retagLead = Effect.fn("FeatureService.retagLead")(
      function* (featureId: string) {
        const stored = yield* storedFeatureTag(featureId).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const lead = yield* leadThreadOf(featureId);
        if (!stored?.tag.parentFeatureId || lead === null) return;
        yield* engine.dispatch({
          type: "thread.crew-stage.set",
          commandId: CommandId.make(`feature-tag:${NodeCrypto.randomUUID()}`),
          threadId: lead,
          feature: stored.tag,
        });
      },
      (effect, featureId) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Re-tagging a feature's lead failed", { featureId, cause }),
          ),
        ),
    );

    /** The pull requests the feature's threads link or opened, lead's first. */
    const featurePullRequests = Effect.fn("FeatureService.featurePullRequests")(function* (
      featureId: string,
      leadThreadId: ThreadId | null,
    ) {
      const threadIds = yield* sql<{ readonly threadId: ThreadId }>`
        SELECT thread_id AS threadId FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL AND json_extract(payload_json, '$.feature.id') = ${featureId}
      `.pipe(Effect.mapError(queryError));
      const shells = (yield* Effect.forEach(threadIds, (row) =>
        engine.getThreadShell(row.threadId).pipe(Effect.orElseSucceed(() => null)),
      ))
        .filter(Predicate.isNotNull)
        .toSorted((a, b) => Number(b.id === leadThreadId) - Number(a.id === leadThreadId));
      return { shells, urls: featurePullRequestUrls(shells) };
    });

    /**
     * Tells a child's parent lead that the child finished or closed, as a message that wakes it
     * the way a crew result does. The reason it can't is returned instead: its parent is closed
     * or has no lead.
     */
    const reportToParent = Effect.fn("FeatureService.reportToParent")(function* (
      child: FeatureRecord,
      outcome: keyof typeof REPORT_HEADLINES,
      summary: string | null,
      /** Makes the message idempotent: one per key. */
      key: string = `feature-report:${NodeCrypto.randomUUID()}`,
    ) {
      const parent = child.parentFeatureId ? yield* get(child.parentFeatureId) : null;
      if (!parent) return "The parent feature is gone, so nobody was told";
      if (parent.status !== "open") return "The parent feature is closed, so its lead wasn't told";
      const parentLead = yield* leadThreadOf(parent.id);
      if (parentLead === null) return "The parent feature has no lead thread to tell";
      const parentShell = yield* engine
        .getThreadShell(parentLead)
        .pipe(Effect.orElseSucceed(() => null));
      if (parentShell?.archivedAt != null) return "The parent feature's lead thread is archived";
      const childLead = yield* leadThreadOf(child.id);
      const { shells, urls: pullRequests } = yield* featurePullRequests(child.id, childLead);
      const lead = shells.find((shell) => shell.id === childLead);
      // A person closing the child leaves no summary, so the lead's last word stands in.
      const said =
        summary ??
        (childLead === null
          ? null
          : yield* engine
              .getThreadRecords(childLead, ["messages"], { messageRoles: ["assistant"] })
              .pipe(
                Effect.map(({ messages }) => messages.at(-1)?.text ?? null),
                Effect.orElseSucceed(() => null),
              ));
      const ref = child.number === undefined ? child.id : `F-${child.number}, ${child.id}`;
      const text = [
        `${REPORT_HEADLINES[outcome]}: "${child.title}" (${ref})`,
        ...(outcome === "finished" || outcome === "closed" ? [] : [QUIET_CHILD_HINT]),
        `Branch: ${lead?.branch ?? "none, it works in the project's checkout"}`,
        `Pull request: ${pullRequests.length > 0 ? pullRequests.join(", ") : "none linked"}`,
        ...(childLead === null ? [] : [`Lead thread: ${childLead}`]),
        `Summary:\n${said?.trim().slice(0, 4_000) || "None given."}`,
      ].join("\n");
      yield* engine
        .dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(key),
          threadId: parentLead,
          messageId: MessageId.make(key),
          ...(childLead === null ? {} : { senderThreadId: childLead }),
          text,
          attachments: [],
          createdBy: "agent",
          creationSource: "mcp",
          dispatchMode: { type: "queue_after_active" },
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new FeatureValidationError(`The parent feature's lead wasn't told: ${error.message}`),
          ),
        );
      return null;
    });

    /**
     * Records how a feature's lead reported and during which of its runs; with `onlyFirst`,
     * false when it already reported since it opened.
     */
    const markReported = (
      featureId: string,
      reportedAt: string,
      onlyFirst: boolean,
      outcome: keyof typeof REPORT_HEADLINES,
      runId: string | null,
    ) =>
      sql<{ readonly id: string }>`
        UPDATE features SET reported_at = ${reportedAt}, report_outcome = ${outcome},
          reported_run_id = ${runId}
        WHERE id = ${featureId}
          AND (${onlyFirst ? 1 : 0} = 0 OR reported_at IS NULL)
        RETURNING id
      `.pipe(
        Effect.mapError(queryError),
        Effect.map((rows) => rows.length > 0),
        Effect.tap((marked) => (marked ? notify("features") : Effect.void)),
      );

    const listByProject: FeatureServiceShape["listByProject"] = (projectId) =>
      sql<FeatureRow>`
        SELECT f.id, f.project_id AS projectId, f.title, f.brief, f.created_at AS createdAt,
          f.updated_at AS updatedAt, f.status, f.number,
          f.crew_assignments_json AS crewAssignmentsJson, f.issue_json AS issueJson,
          f.brief_message_json AS briefMessageJson, f.workflow_id AS workflowId,
          f.parent_feature_id AS parentFeatureId
        FROM features f
        WHERE f.project_id = ${projectId}
        ORDER BY f.created_at DESC, f.id DESC
      `.pipe(
        Effect.mapError(queryError),
        Effect.flatMap((rows) => Effect.forEach(rows, decodeRow)),
      );

    /**
     * A lead's turn as its thread shell sees it, which clients read too: the run executing now,
     * else its latest, never a queued follow-up or a silent idle compaction.
     */
    const leadTurnOf = (threadId: ThreadId) =>
      engine.getThreadShell(threadId).pipe(
        Effect.orElseSucceed(() => null),
        Effect.map((shell) => {
          const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
          return shell && runId
            ? { runId, ended: shell.activeRunId === null, status: shell.status }
            : null;
        }),
      );

    /** Whether the run `userMessageId` started on `threadId` is a silent idle /compact. */
    const idleCompactionRun = (threadId: ThreadId, userMessageId: string | null) =>
      userMessageId === null
        ? Effect.succeed(false)
        : engine
            .getThreadRecords(threadId, ["messages"], {
              messageIds: [MessageId.make(userMessageId)],
            })
            .pipe(
              Effect.map(({ messages }) =>
                messages.some((message) => idleCompactionOf(message) !== undefined),
              ),
              Effect.orElseSucceed(() => false),
            );

    /** Open features that report when they go quiet: children of an open parent, or requested. */
    const reportingFeatures = sql<{ readonly id: string }>`
      SELECT feature.id FROM features AS feature
      LEFT JOIN features AS parent ON parent.id = feature.parent_feature_id
      WHERE feature.status = 'open' AND (
        parent.status = 'open'
        OR (feature.parent_feature_id IS NULL AND feature.requester_thread_id IS NOT NULL)
      )
    `.pipe(Effect.mapError(queryError));

    /** The live thread that started a top-level feature, other than its lead. */
    const reachableRequester = Effect.fn("FeatureService.reachableRequester")(function* (
      featureId: string,
      leadThreadId: ThreadId,
    ) {
      const requester = yield* requesterThreadId(featureId);
      if (requester === null || requester === leadThreadId) return null;
      const shell = yield* engine.getThreadShell(requester).pipe(Effect.orElseSucceed(() => null));
      return shell === null || shell.archivedAt != null || shell.deletedAt != null
        ? null
        : requester;
    });

    /**
     * Tells the thread that started a top-level feature how it ended, in one line: finished with
     * its pull request and summary's first line, or failed or interrupted. Never the lead's words.
     */
    const reportToRequester = Effect.fn("FeatureService.reportToRequester")(function* (
      feature: FeatureRecord,
      leadThreadId: ThreadId,
      input: {
        readonly key: string;
        readonly outcome: "finished" | "failed" | "interrupted";
        readonly summary?: string;
      },
    ) {
      const requester = yield* reachableRequester(feature.id, leadThreadId);
      if (requester === null) return;
      const label = featureReportLabel(feature.title, leadThreadId, yield* requestIdOf(feature.id));
      const firstLine = input.summary
        ?.split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0)
        ?.slice(0, 300);
      const pullRequests =
        input.outcome === "finished"
          ? (yield* featurePullRequests(feature.id, leadThreadId)).urls
          : [];
      const text =
        input.outcome === "finished"
          ? [
              `${label} finished${firstLine === undefined ? "." : `: ${firstLine}`}`,
              ...(pullRequests[0] === undefined ? [] : [`Pull request: ${pullRequests[0]}`]),
            ].join("\n")
          : input.outcome === "failed"
            ? `${label} failed: its lead's turn ended with an error.`
            : `${label} was interrupted before it finished.`;
      yield* inbox
        .post({
          threadId: requester,
          key: input.key,
          subject: feature.id,
          text,
          notification: {
            childThreadId: leadThreadId,
            outcome: input.outcome === "failed" ? "failed" : "updated",
            // The lead's own finish already told the person.
            quiet: input.outcome === "finished",
            summary: `Feature "${feature.title}" ${
              input.outcome === "finished"
                ? "finished"
                : input.outcome === "failed"
                  ? "failed"
                  : "was interrupted"
            }`,
          },
        })
        .pipe(Effect.mapError((error) => new FeatureValidationError(error.message)));
    });

    /** The id of the person's latest message to `leadThreadId`, or null before they wrote one. */
    const latestPersonMessageId = (leadThreadId: ThreadId) =>
      engine.getThreadRecords(leadThreadId, ["messages"], { messageRoles: ["user"] }).pipe(
        Effect.map(
          ({ messages }) =>
            messages.findLast((message) => message.createdBy === "user")?.id ?? null,
        ),
        Effect.orElseSucceed(() => null),
      );

    /**
     * A lead that stopped quietly is waiting on the person: one needs-you per feature until the
     * person next writes to it. A bot's headquarters doesn't hear these.
     */
    const reportLeadStop = Effect.fn("FeatureService.reportLeadStop")(function* (
      feature: FeatureRecord,
      leadThreadId: ThreadId,
    ) {
      const requester = yield* reachableRequester(feature.id, leadThreadId);
      if (requester === null || !hearsNeedsYou(requester)) return;
      const label = featureReportLabel(feature.title, leadThreadId, yield* requestIdOf(feature.id));
      yield* inbox
        .post({
          threadId: requester,
          key: leadStopKey(feature.id, yield* latestPersonMessageId(leadThreadId)),
          subject: feature.id,
          text: featureNeedsYouText(label, "its lead", leadThreadId),
          notification: {
            childThreadId: leadThreadId,
            outcome: "updated",
            summary: `Feature "${feature.title}" needs you`,
          },
        })
        .pipe(Effect.mapError((error) => new FeatureValidationError(error.message)));
    });

    const reportIfQuiet: FeatureServiceShape["reportIfQuiet"] = Effect.fn(
      "FeatureService.reportIfQuiet",
    )(function* (threadId) {
      const [tag] = yield* sql<{ readonly featureId: string | null }>`
        SELECT json_extract(payload_json, '$.feature.id') AS featureId
        FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
      `.pipe(Effect.mapError(queryError));
      const feature = tag?.featureId ? yield* get(tag.featureId) : null;
      if (!feature || feature.status !== "open") return;
      const lead = yield* leadThreadOf(feature.id);
      if (lead === null) return;
      if (!feature.parentFeatureId && (yield* reachableRequester(feature.id, lead)) === null) {
        return;
      }
      // Quiet: none of its threads runs, waits on the person, has work queued for it (such as
      // resuming a turn a restart cut short), has a delegated task not yet settled (its child's
      // turn can end before its result is), or owes its lead a crew result not yet delivered.
      const busy = yield* sql`
        SELECT 1 FROM orchestration_v2_projection_threads AS t
        WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
          AND json_extract(t.payload_json, '$.feature.id') = ${feature.id}
          AND (
            EXISTS (SELECT 1 FROM orchestration_v2_projection_runs AS r
              WHERE r.thread_id = t.thread_id AND r.status IN ${sql.in(ACTIVE_RUN_STATUSES)})
            OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests AS q
              WHERE q.thread_id = t.thread_id AND q.status = 'pending')
            OR EXISTS (SELECT 1 FROM orchestration_v2_effect_outbox AS e
              WHERE e.thread_id = t.thread_id AND e.status IN ('pending', 'running')
                AND e.effect_type IN ${sql.in(WORK_EFFECT_TYPES)})
            OR EXISTS (SELECT 1 FROM orchestration_v2_projection_subagents AS a
              WHERE a.thread_id = t.thread_id
                AND (a.status IN ('pending', 'running', 'waiting')
                  OR a.completion_delivery_state IN ('pending', 'claimed')))
          )
        LIMIT 1
      `.pipe(Effect.mapError(queryError));
      if (busy.length > 0) return;
      // Nor while a child feature it started works, which keeps its lead quiet too.
      const [children] = yield* sql<{ readonly working: number }>`
        SELECT ${childFeatureWorking(sql, sql`${feature.id}`)} AS working
      `.pipe(Effect.mapError(queryError));
      if (children?.working === 1) return;
      const run = yield* leadTurnOf(lead);
      if (!run?.ended) return;
      // A silent /compact is upkeep, not something the lead said.
      const [prompt] = yield* sql<{ readonly userMessageId: string | null }>`
        SELECT json_extract(payload_json, '$.userMessageId') AS userMessageId
        FROM orchestration_v2_projection_runs WHERE run_id = ${run.runId}
      `.pipe(Effect.mapError(queryError));
      if (yield* idleCompactionRun(lead, prompt?.userMessageId ?? null)) return;
      const [marker] = yield* sql<{ readonly runId: string | null }>`
        SELECT reported_run_id AS runId FROM features WHERE id = ${feature.id}
      `.pipe(Effect.mapError(queryError));
      // Reported during this run, by t3_feature_finish or an earlier quiet report.
      if (marker?.runId === run.runId) return;
      const outcome =
        run.status === "failed"
          ? "failed"
          : run.status === "cancelled" || run.status === "interrupted"
            ? "interrupted"
            : "stopped";
      if (!feature.parentFeatureId) {
        // The board keeps reading the last finish; this only tells the requester.
        const key = `feature-report:${run.runId}`;
        // A report the reactor sent before the inbox existed isn't sent again.
        const requester = yield* requesterThreadId(feature.id);
        const legacy =
          requester === null
            ? []
            : (yield* engine
                .getThreadRecords(requester, ["messages"], {
                  messageIds: [MessageId.make(`message:${key}`)],
                })
                .pipe(Effect.orElseSucceed(() => ({ messages: [] })))).messages;
        if (legacy.length > 0) return;
        // Stops from before the inbox were never reported, and an upgrade doesn't report them.
        // A run on any of its threads since counts, so a feature in flight at the upgrade
        // reports; a silent /compact doesn't. Newest first, so the first real run decides.
        const runsSince = yield* sql<{
          readonly threadId: ThreadId;
          readonly userMessageId: string | null;
        }>`
          SELECT stream_id AS threadId,
            json_extract(payload_json, '$.userMessageId') AS userMessageId
          FROM orchestration_events
          WHERE aggregate_kind = 'thread' AND event_type IN ('run.created', 'run.updated')
            AND sequence > (SELECT COALESCE(MAX(sequence), 0) FROM notice_inbox_cutoff)
            AND stream_id IN (
              SELECT thread_id FROM orchestration_v2_projection_threads
              WHERE json_extract(payload_json, '$.feature.id') = ${feature.id}
            )
          GROUP BY stream_id, userMessageId
          ORDER BY MAX(sequence) DESC
        `.pipe(Effect.mapError(queryError));
        let sinceInbox = false;
        for (const since of runsSince) {
          if (!(yield* idleCompactionRun(since.threadId, since.userMessageId))) {
            sinceInbox = true;
            break;
          }
        }
        if (!sinceInbox) return;
        if (outcome === "stopped") yield* reportLeadStop(feature, lead);
        else yield* reportToRequester(feature, lead, { key, outcome });
        return;
      }
      const undelivered = yield* reportToParent(
        feature,
        outcome,
        null,
        `feature-quiet:${run.runId}`,
      );
      if (undelivered === null) {
        yield* markReported(
          feature.id,
          DateTime.formatIso(yield* DateTime.now),
          false,
          outcome,
          run.runId,
        );
      }
    });

    /** The person wrote to a lead, so its quiet stop no longer needs telling. */
    const withdrawLeadStop = (threadId: ThreadId) =>
      sql<{ readonly featureId: string }>`
        SELECT json_extract(payload_json, '$.feature.id') AS featureId
        FROM orchestration_v2_projection_threads
        WHERE thread_id = ${threadId}
          AND json_extract(payload_json, '$.feature.id') IS NOT NULL
          AND json_extract(payload_json, '$.feature.member') IS NULL
          AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
      `.pipe(
        Effect.flatMap((rows) =>
          Effect.forEach(rows, (row) => inbox.withdraw(leadStopKeyPrefix(row.featureId)), {
            discard: true,
          }),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Withdrawing a lead's needs-you failed", { threadId, error }),
        ),
      );

    const withdrawFinished: FeatureServiceShape["withdrawFinished"] = (threadId, sentAt) =>
      sql<{ readonly id: string }>`
        UPDATE features SET reported_at = NULL, report_outcome = NULL, reported_run_id = NULL
        WHERE report_outcome IS NOT NULL AND report_outcome <> 'closed' AND reported_at < ${sentAt}
          AND id = (
            SELECT json_extract(payload_json, '$.feature.id')
            FROM orchestration_v2_projection_threads
            WHERE thread_id = ${threadId}
              AND json_extract(payload_json, '$.feature.member') IS NULL
              AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
          )
        RETURNING id
      `.pipe(
        Effect.flatMap((rows) =>
          rows.length > 0
            ? Effect.forEach(rows, (row) => retagLead(row.id), { discard: true }).pipe(
                Effect.andThen(notify("features")),
              )
            : Effect.void,
        ),
        Effect.catch((error) =>
          Effect.logWarning("Clearing a finished report failed", { threadId, error }),
        ),
      );

    const reconcileChildren: FeatureServiceShape["reconcileChildren"] = Effect.fn(
      "FeatureService.reconcileChildren",
    )(function* () {
      // One feature failing to check doesn't keep the others from theirs.
      yield* Effect.forEach(
        yield* reportingFeatures,
        (feature) =>
          leadThreadOf(feature.id).pipe(
            Effect.flatMap((lead) => (lead === null ? Effect.void : reportIfQuiet(lead))),
            Effect.catchCause((cause) =>
              Effect.logWarning("Checking a quiet feature failed", {
                featureId: feature.id,
                cause,
              }),
            ),
          ),
        { discard: true },
      );
    });

    const board: FeatureServiceShape["board"] = Effect.fn("FeatureService.board")(
      function* (projectId) {
        const records = yield* listByProject(projectId);
        // A feature's lead is its lead run's thread; features from before leads use their
        // first top-level thread. Crew threads hang under the lead.
        const leads = yield* sql<{ readonly featureId: string; readonly threadId: ThreadId }>`
        SELECT featureId, threadId FROM (
          SELECT json_extract(payload_json, '$.feature.id') AS featureId, thread_id AS threadId,
            ROW_NUMBER() OVER (
              PARTITION BY json_extract(payload_json, '$.feature.id')
              ORDER BY thread_id LIKE ${`bot-run:${FEATURE_LEAD_RUN_PREFIX}:%`} DESC,
                created_at, thread_id
            ) AS rank
          FROM orchestration_v2_projection_threads
          WHERE project_id = ${projectId} AND deleted_at IS NULL
            AND json_extract(payload_json, '$.feature.id') IS NOT NULL
            AND json_extract(payload_json, '$.lineage.parentThreadId') IS NULL
        ) WHERE rank = 1
      `.pipe(Effect.mapError(queryError));
        const leadByFeature = new Map(leads.map((lead) => [lead.featureId, lead.threadId]));
        const reports = yield* sql<{
          readonly id: string;
          readonly outcome: keyof typeof REPORT_HEADLINES;
          readonly runId: string | null;
        }>`
        SELECT id, report_outcome AS outcome, reported_run_id AS runId FROM features
        WHERE project_id = ${projectId} AND report_outcome IS NOT NULL
      `.pipe(Effect.mapError(queryError));
        const reportByFeature = new Map(
          reports.map((report) => [report.id, { outcome: report.outcome, runId: report.runId }]),
        );
        return records.map((feature): FeatureBoardCard => {
          const report = reportByFeature.get(feature.id);
          return {
            featureId: feature.id,
            projectId: feature.projectId,
            title: feature.title,
            ...(feature.number === undefined ? {} : { number: feature.number }),
            issue: feature.issue,
            status: feature.status,
            leadThreadId: leadByFeature.get(feature.id) ?? null,
            ...(feature.parentFeatureId === undefined
              ? {}
              : { parentFeatureId: feature.parentFeatureId }),
            ...(report ? { report } : {}),
            createdAt: feature.createdAt,
            updatedAt: feature.updatedAt,
          };
        });
      },
    );

    const list: FeatureServiceShape["list"] = Effect.fn("FeatureService.list")(
      function* (projectId, filter) {
        const cards = (yield* board(projectId)).filter(
          (card) =>
            (filter.status === undefined || card.status === filter.status) &&
            (filter.parentFeatureId === undefined ||
              card.parentFeatureId === filter.parentFeatureId),
        );
        const features = yield* sql<{
          readonly id: string;
          readonly baseBranch: string | null;
          readonly requesterThreadId: string | null;
          readonly requestId: string | null;
        }>`
        SELECT id, base_branch AS baseBranch, requester_thread_id AS requesterThreadId, request_id AS requestId
        FROM features WHERE project_id = ${projectId}
      `.pipe(Effect.mapError(queryError));
        const featureById = new Map(features.map((row) => [row.id, row]));
        const leadIds = cards.flatMap((card) => (card.leadThreadId ? [card.leadThreadId] : []));
        const leads =
          leadIds.length === 0
            ? []
            : yield* sql<{
                readonly threadId: string;
                readonly branch: string | null;
                readonly pullRequestsJson: string | null;
              }>`
              SELECT thread_id AS threadId, json_extract(payload_json, '$.branch') AS branch,
                json_extract(payload_json, '$.pullRequests') AS pullRequestsJson
              FROM orchestration_v2_projection_threads
              WHERE ${sql.in("thread_id", leadIds)}
            `.pipe(Effect.mapError(queryError));
        const leadById = new Map(leads.map((lead) => [lead.threadId, lead]));
        return cards.map((card): FeatureListEntry => {
          const feature = featureById.get(card.featureId);
          const lead = card.leadThreadId ? leadById.get(card.leadThreadId) : undefined;
          return {
            featureId: card.featureId,
            ...(card.number === undefined ? {} : { number: card.number }),
            title: card.title,
            status: card.status,
            leadThreadId: card.leadThreadId,
            branch: lead?.branch ?? null,
            baseBranch: feature?.baseBranch ?? null,
            parentFeatureId: card.parentFeatureId ?? null,
            issue:
              card.issue === null
                ? null
                : { ref: featureIssueRef(card.issue), title: card.issue.title },
            pullRequest: leadPullRequest(lead?.pullRequestsJson ?? null),
            requesterThreadId: feature?.requesterThreadId ?? null,
            requestId: feature?.requestId ?? null,
            report: card.report?.outcome ?? null,
          };
        });
      },
    );

    return FeatureService.of({
      start,
      setIssue: bumped(setIssue),
      launch: bumped(launch),
      requesterThreadId,
      requestIdOf,
      reportingLeads: sql<{ readonly id: string }>`
        SELECT id FROM features
        WHERE (requester_thread_id IS NOT NULL OR parent_feature_id IS NOT NULL) AND status = 'open'
      `.pipe(
        Effect.mapError(queryError),
        Effect.flatMap((rows) => Effect.forEach(rows, (row) => leadThreadOf(row.id))),
        Effect.map((leads) => leads.filter(Predicate.isNotNull)),
      ),
      parentLeadThreadId: Effect.fn("FeatureService.parentLeadThreadId")(function* (featureId) {
        const feature = yield* get(featureId);
        const parent = feature?.parentFeatureId ? yield* get(feature.parentFeatureId) : null;
        return parent?.status === "open" ? yield* leadThreadOf(parent.id) : null;
      }),
      projectBot: bots.projectOwner,
      reportIfQuiet,
      reconcileChildren,
      withdrawFinished,
      watchChildren: Effect.fn("FeatureService.watchChildren")(function* () {
        const check = (threadId: ThreadId) =>
          reportIfQuiet(threadId).pipe(
            Effect.catch((error) =>
              Effect.logWarning("Checking a quiet child feature failed", { threadId, error }),
            ),
          );
        const onEvent = (event: OrchestrationV2DomainEvent) => {
          switch (event.type) {
            case "run.updated":
              return ENDED_RUN_STATUSES.has(event.payload.status)
                ? check(event.threadId)
                : Effect.void;
            // A question answered or dismissed, or a crew result delivered, can leave it quiet.
            case "runtime-request.updated":
              return event.payload.status === "pending" ? Effect.void : check(event.threadId);
            case "subagent.updated":
              return check(event.threadId);
            case "message.updated":
              return event.payload.role === "user" && idleCompactionOf(event.payload) === undefined
                ? withdrawFinished(
                    event.threadId,
                    DateTime.formatIso(event.payload.createdAt),
                  ).pipe(
                    Effect.andThen(
                      event.payload.createdBy === "user"
                        ? withdrawLeadStop(event.threadId)
                        : Effect.void,
                    ),
                  )
                : Effect.void;
            default:
              return Effect.void;
          }
        };
        // The starting point is read (retrying until it succeeds) before this returns, so
        // start-up catch-up, run after it, scans everything before it; a restart of the watch
        // resumes from where it stopped, so none slip between.
        const [latest] = yield* sql<{ readonly sequence: number }>`
          SELECT COALESCE(MAX(sequence), 0) AS sequence FROM orchestration_events
        `.pipe(Effect.retry(Schedule.spaced("1 second")), Effect.orDie);
        const cursor = yield* Ref.make(latest?.sequence ?? 0);
        const watch = Effect.gen(function* () {
          const from = yield* Ref.get(cursor);
          yield* engine
            .streamStoredEventsFrom({ afterSequence: from })
            .pipe(
              Stream.runForEach((stored) =>
                onEvent(stored.event).pipe(Effect.andThen(Ref.set(cursor, stored.sequence))),
              ),
            );
        });
        yield* watch.pipe(
          Effect.retry(Schedule.spaced("5 seconds")),
          Effect.catchCause((cause) => Effect.logWarning("Child feature watch stopped", { cause })),
          Effect.forkScoped,
        );
      }),
      finishForThread: Effect.fn("FeatureService.finishForThread")(function* (threadId, summary) {
        const [thread] = yield* sql<{
          readonly featureId: string | null;
          readonly member: string | null;
          readonly parentThreadId: string | null;
        }>`
          SELECT json_extract(payload_json, '$.feature.id') AS featureId,
            json_extract(payload_json, '$.feature.member') AS member,
            json_extract(payload_json, '$.lineage.parentThreadId') AS parentThreadId
          FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
        `.pipe(Effect.mapError(queryError));
        const feature = thread?.featureId ? yield* get(thread.featureId) : null;
        if (!feature || thread?.member !== null || thread.parentThreadId !== null) {
          return yield* Effect.fail(
            new FeatureValidationError("Only a feature's lead can report it done"),
          );
        }
        if (!validText(summary, 16_000)) {
          return yield* Effect.fail(new FeatureValidationError("Give a short summary"));
        }
        const run = yield* leadTurnOf(threadId);
        // A child's parent hears, else whoever started it; any feature's board then reads it as
        // finished.
        if (feature.parentFeatureId) {
          const undelivered = yield* reportToParent(feature, "finished", summary);
          if (undelivered !== null)
            return yield* Effect.fail(new FeatureValidationError(undelivered));
        } else {
          yield* reportToRequester(feature, threadId, {
            key: `feature-report:finished:${run?.runId ?? NodeCrypto.randomUUID()}`,
            outcome: "finished",
            summary,
          });
        }
        yield* markReported(
          feature.id,
          DateTime.formatIso(yield* DateTime.now),
          false,
          "finished",
          run?.runId ?? null,
        );
        if (feature.parentFeatureId) yield* retagLead(feature.id);
        return feature;
      }),
      crewMember,
      crewMemberNames: Effect.fn("FeatureService.crewMemberNames")(function* (featureId) {
        const feature = yield* get(featureId);
        return feature ? yield* crewNames(feature) : [];
      }),
      setIssueForThread: Effect.fn("FeatureService.setIssueForThread")(function* (threadId, url) {
        const [thread] = yield* sql<{
          readonly projectId: ProjectId;
          readonly featureId: string | null;
        }>`
            SELECT project_id AS projectId, json_extract(payload_json, '$.feature.id') AS featureId
            FROM orchestration_v2_projection_threads WHERE thread_id = ${threadId}
          `.pipe(Effect.mapError(queryError));
        if (!thread?.featureId) {
          return yield* Effect.fail(
            new FeatureValidationError("This thread doesn't work on a feature"),
          );
        }
        return yield* bumped(setIssue)({ id: thread.featureId, projectId: thread.projectId, url });
      }),
      resolveIssue,
      setThreadIssue,
      relinkTicketThreads: Effect.fn("FeatureService.relinkTicketThreads")(
        function* (projectId, ticketId, url) {
          const threads = yield* sql<{ readonly threadId: ThreadId }>`
            SELECT thread_id AS threadId FROM orchestration_v2_projection_threads
            WHERE project_id = ${projectId} AND deleted_at IS NULL
              AND json_extract(payload_json, '$.issue.ticketId') = ${ticketId}
          `.pipe(Effect.mapError(queryError));
          for (const { threadId } of threads) yield* setThreadIssue(threadId, url);
        },
      ),
      get,
      setStatus: Effect.fn("FeatureService.setStatus")(function* (id, projectId, status) {
        const feature = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const feature = yield* get(id);
              if (!feature || feature.projectId !== projectId) {
                return yield* Effect.fail(
                  new FeatureValidationError("Feature not found in project"),
                );
              }
              if (status !== "open" && status !== "closed") {
                return yield* Effect.fail(new FeatureValidationError("Invalid feature status"));
              }
              if (feature.status === status) return feature;
              const updatedAt = DateTime.formatIso(yield* DateTime.now);
              // Reopening means its parent hears again when it next finishes.
              yield* sql`UPDATE features SET status = ${status}, updated_at = ${updatedAt},
                reported_at = CASE WHEN ${status} = 'open' THEN NULL ELSE reported_at END,
                report_outcome = CASE WHEN ${status} = 'open' THEN NULL ELSE report_outcome END,
                reported_run_id = CASE WHEN ${status} = 'open' THEN NULL ELSE reported_run_id END
              WHERE id = ${id} AND project_id = ${projectId}`;
              return { ...feature, status, updatedAt };
            }),
          )
          .pipe(Effect.catchTags({ SqlError: (error) => Effect.fail(queryError(error)) }));
        if (status === "open" && feature.parentFeatureId) yield* retagLead(feature.id);
        // A child closed before its lead reported it done reports as it closes, and counts as
        // reported only once its parent's lead has the message; closing it again retries.
        if (status === "closed" && feature.parentFeatureId) {
          const [row] = yield* sql<{ readonly reportedAt: string | null }>`
            SELECT reported_at AS reportedAt FROM features WHERE id = ${feature.id}
          `.pipe(Effect.mapError(queryError));
          if (row && row.reportedAt === null) {
            const undelivered = yield* reportToParent(feature, "closed", null).pipe(
              Effect.catch((error) => Effect.succeed(error.message)),
            );
            if (undelivered === null)
              yield* markReported(feature.id, feature.updatedAt, true, "closed", null);
            else
              yield* Effect.logWarning("A closed child feature's report wasn't delivered", {
                featureId: feature.id,
                reason: undelivered,
              });
          }
        }
        yield* notify("features");
        return feature;
      }),
      listByProject,
      board,
      list,
      create: bumped(create),
    });
  }),
);
