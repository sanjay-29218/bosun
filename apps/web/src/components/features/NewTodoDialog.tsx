import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { CircleDotIcon, CornerLeftUpIcon, MilestoneIcon, NotebookTextIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { formatShortcutLabel } from "../../keybindings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useBotRailProjectKeys, useEnvironmentFilter } from "../../state/botRail";
import { useProjects } from "../../state/entities";
import { featuresEnvironment } from "../../state/features";
import { useEnvironmentQuery } from "../../state/query";
import { environmentServerConfigsAtom } from "../../state/server";
import { InstructionsEditor } from "../InstructionsEditor";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import {
  Select,
  SelectButton,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Switch } from "../ui/switch";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  readFeaturesPagePreferences,
  saveFeaturesPagePreferences,
} from "./featuresPagePreferences";
import { IssuePicker, parentChoices } from "./IssueStructureDetail";
import { pickWorkflow, useEnvironmentWorkflows, useStartTodo } from "./startFromBoard";
import { closeNewTodoDialog, newTodoDialogAtom, type NewTodoTarget } from "./todoDialogs";
import { useFeatureEnvironmentIds } from "./useFeatureBoard";

type TodoKind = "ticket" | "issue";

const SUBMIT_SHORTCUT = {
  key: "enter",
  modKey: true,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
} as const;

const projectKey = (project: { readonly environmentId: EnvironmentId; readonly id: ProjectId }) =>
  `${project.environmentId}:${project.id}`;

export function NewTodoDialogHost() {
  const target = useAtomValue(newTodoDialogAtom);
  const featureEnvironmentIds = useFeatureEnvironmentIds();
  const environmentFilter = useEnvironmentFilter();
  // Offers every project, since a picked bot may own none; the default is one of its own.
  const railProjectKeys = useBotRailProjectKeys();
  const projects = useProjects()
    .filter(
      (project) =>
        featureEnvironmentIds.has(project.environmentId) &&
        (environmentFilter === null || environmentFilter.has(project.environmentId)),
    )
    .toSorted((a, b) => a.title.localeCompare(b.title));
  if (target === null) return null;
  const initial = target.project;
  const defaultKey = initial
    ? `${initial.environmentId}:${initial.projectId}`
    : (projects.map(projectKey).find((key) => railProjectKeys?.has(key) ?? true) ?? null);
  return <NewTodoDialog target={target} projects={projects} defaultKey={defaultKey} />;
}

function NewTodoDialog(props: {
  readonly target: NewTodoTarget;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly defaultKey: string | null;
}) {
  const [selectedKey, setSelectedKey] = useState(props.defaultKey);
  const project =
    props.projects.find((candidate) => projectKey(candidate) === selectedKey) ??
    props.projects[0] ??
    null;
  // Kept through Create more, so a parent's parts can be filed one after another.
  const [milestone, setMilestone] = useState<number | null>(props.target.milestone ?? null);
  const [parent, setParent] = useState<number | null>(props.target.parent ?? null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // Bumped after a create with Create more on, so the editor starts empty again.
  const [editorKey, setEditorKey] = useState(0);
  const [preferredKind, setPreferredKind] = useState<TodoKind>(
    () => props.target.kind ?? readFeaturesPagePreferences().newTodoKind ?? "ticket",
  );
  const [createMore, setCreateMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const starts = props.target.start === true;
  const startTodo = useStartTodo();
  const workflows = useEnvironmentWorkflows(project?.environmentId ?? null);
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const workflow = project
    ? pickWorkflow(
        workflows,
        { environmentId: project.environmentId, projectId: project.id },
        serverConfigs.get(project.environmentId)?.settings,
      )
    : null;

  const issues = useEnvironmentQuery(
    project
      ? featuresEnvironment.issues({
          environmentId: project.environmentId,
          input: { projectId: project.id },
        })
      : null,
  );
  const repository = issues.data?.unavailable === null ? issues.data.repository : null;
  const kind: TodoKind = repository ? preferredKind : "ticket";
  // A sub-issue can only be an issue; until the repository is known it can't be filed.
  const awaitingIssueHost = props.target.kind === "issue" && repository === null;
  const milestones = issues.data?.milestones ?? [];
  const loadedIssues = issues.data?.issues ?? [];
  const parentIssue = loadedIssues.find((issue) => issue.number === parent) ?? null;
  const milestoneTitle =
    milestones.find((choice) => choice.number === milestone)?.title ??
    (parentIssue?.milestone?.number === milestone ? parentIssue?.milestone?.title : undefined);

  const chooseKind = (next: TodoKind) => {
    setPreferredKind(next);
    saveFeaturesPagePreferences({ ...readFeaturesPagePreferences(), newTodoKind: next });
  };

  const submit = async () => {
    const trimmed = title.trim();
    if (!project || !trimmed || busy || awaitingIssueHost) return;
    setBusy(true);
    setError(null);
    const target = { environmentId: project.environmentId };
    const result =
      kind === "issue"
        ? await runAtomCommand(
            appAtomRegistry,
            featuresEnvironment.createIssue,
            {
              ...target,
              input: {
                projectId: project.id,
                title: trimmed,
                body: description,
                ...(milestone === null ? {} : { milestone }),
                ...(parent === null ? {} : { parent }),
              },
            },
            { reportFailure: false },
          )
        : await runAtomCommand(
            appAtomRegistry,
            featuresEnvironment.createTicket,
            { ...target, input: { projectId: project.id, title: trimmed, description } },
            { reportFailure: false },
          );
    setBusy(false);
    if (result._tag === "Success" && starts && workflow) {
      closeNewTodoDialog();
      const todo = result.value;
      void startTodo(
        {
          environmentId: project.environmentId,
          projectId: project.id,
          title: todo.title,
          number: todo.number,
          url: "url" in todo ? todo.url : "",
          ticketId: "description" in todo ? todo.id : null,
        },
        workflow,
        description,
      );
      return;
    }
    if (result._tag === "Success") {
      if (kind === "issue" && parent !== null) {
        appAtomRegistry.refresh(
          featuresEnvironment.issueDetail({
            ...target,
            input: { projectId: project.id, number: parent },
          }),
        );
      }
      if (!createMore) {
        closeNewTodoDialog();
        return;
      }
      setCreated(
        "description" in result.value
          ? `Created T-${result.value.number}`
          : `Created #${result.value.number}`,
      );
      setTitle("");
      setDescription("");
      setEditorKey((key) => key + 1);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(
      failure instanceof Error
        ? failure.message.replace(/^\w*Error: /, "")
        : "The todo could not be created.",
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    void submit();
  };

  return (
    <Dialog open onOpenChange={(open) => (open || busy ? undefined : closeNewTodoDialog())}>
      <DialogPopup className="sm:max-w-2xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
          onKeyDown={onKeyDown}
        >
          <DialogHeader>
            <DialogTitle>{starts ? "New feature" : "New todo"}</DialogTitle>
            <DialogDescription>
              {kind === "issue" && repository
                ? `Files an issue in ${repository} as the GitHub account this environment signs in with.`
                : "A ticket stays in Bosun. A feature can work on it like an issue."}
              {starts && workflow ? ` Start files it, then starts it on ${workflow.name}.` : null}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {props.projects.length > 1 ? (
                  <Select
                    value={project ? projectKey(project) : ""}
                    onValueChange={(value) => {
                      if (value === null || value === selectedKey) return;
                      // Milestones and issues belong to the project they were picked in.
                      setSelectedKey(value);
                      setMilestone(null);
                      setParent(null);
                    }}
                  >
                    <SelectTrigger aria-label="Project" size="sm" className="w-48">
                      <SelectValue>{project?.title}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {props.projects.map((candidate) => (
                        <SelectItem key={projectKey(candidate)} value={projectKey(candidate)}>
                          {candidate.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
                {repository ? (
                  <ToggleGroup
                    aria-label="Create as"
                    variant="segmented"
                    value={[kind]}
                    onValueChange={(value) => {
                      const next = value[0];
                      if (next === "ticket" || next === "issue") chooseKind(next);
                    }}
                  >
                    <Toggle value="ticket">
                      <NotebookTextIcon aria-hidden />
                      Ticket
                    </Toggle>
                    <Toggle value="issue">
                      <CircleDotIcon aria-hidden />
                      GitHub issue
                    </Toggle>
                  </ToggleGroup>
                ) : null}
              </div>
              {kind === "issue" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={milestone === null ? "" : String(milestone)}
                    onValueChange={(value) => setMilestone(value ? Number(value) : null)}
                  >
                    <SelectTrigger aria-label="Milestone" size="sm" className="w-56">
                      <SelectValue>
                        <span className="flex min-w-0 items-center gap-1.5">
                          <MilestoneIcon aria-hidden className="size-3.5 shrink-0 opacity-70" />
                          <span className="truncate">{milestoneTitle ?? "No milestone"}</span>
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="">No milestone</SelectItem>
                      {milestones.map((choice) => (
                        <SelectItem key={choice.number} value={String(choice.number)}>
                          {choice.title}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <Menu>
                    <MenuTrigger
                      render={<SelectButton aria-label="Parent" size="sm" className="w-56" />}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <CornerLeftUpIcon aria-hidden className="size-3.5 shrink-0 opacity-70" />
                        <span className="truncate">
                          {parent === null
                            ? "No parent"
                            : `#${parent}${parentIssue ? ` ${parentIssue.title}` : ""}`}
                        </span>
                      </span>
                    </MenuTrigger>
                    <MenuPopup align="start" className="w-80">
                      <IssuePicker
                        choices={parentChoices(loadedIssues, { number: 0 })}
                        checked={parent}
                        onPick={(choice) => {
                          setParent(choice.number);
                          // A part goes in its parent's milestone unless one was picked.
                          if (milestone === null && choice.milestone) {
                            setMilestone(choice.milestone.number);
                          }
                        }}
                      />
                      {parent !== null ? (
                        <>
                          <MenuSeparator />
                          <MenuItem onClick={() => setParent(null)}>No parent</MenuItem>
                        </>
                      ) : null}
                    </MenuPopup>
                  </Menu>
                </div>
              ) : null}
              <Input
                autoFocus
                aria-label="Title"
                placeholder="Title"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setCreated(null);
                }}
              />
              <InstructionsEditor
                key={editorKey}
                label="Description"
                value={description}
                onChange={setDescription}
                placeholder="Add a description…"
                size="lg"
              />
              {error ? (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              ) : created ? (
                <p role="status" className="text-sm text-muted-foreground">
                  {created}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {starts ? (
              <span className="me-auto" />
            ) : (
              <label className="me-auto flex items-center gap-2 text-sm text-muted-foreground">
                <Switch checked={createMore} onCheckedChange={setCreateMore} />
                Create more
              </label>
            )}
            <Button type="button" variant="ghost" onClick={closeNewTodoDialog} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !project || !title.trim() || awaitingIssueHost}>
              {starts ? "Start" : kind === "issue" ? "Create issue" : "Create ticket"}
              <Kbd>{formatShortcutLabel(SUBMIT_SHORTCUT)}</Kbd>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
