import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { WorkGroup, WorkGroupEntry } from "@t3tools/client-runtime/state/work-groups";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  MessageCircleQuestionIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { memo } from "react";

import { cn } from "../../lib/utils";
import {
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

export type SidebarWorkGroup = WorkGroup<EnvironmentThreadShell>;

const STATUS_LABELS: Partial<Record<ThreadListStatus, string>> = {
  approval: "Needs input",
  input: "Needs input",
  working: "Working",
  failed: "Failed",
};

function StatusIcon({ status }: { readonly status: ThreadListStatus }) {
  switch (status) {
    case "working":
      return <CircleDashedIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />;
    case "waiting":
      return <CircleDashedIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />;
    case "approval":
      return (
        <ShieldQuestionIcon aria-hidden className="size-3.5 shrink-0 text-warning-foreground" />
      );
    case "input":
      return (
        <MessageCircleQuestionIcon aria-hidden className="size-3.5 shrink-0 text-info-foreground" />
      );
    case "failed":
      return <CircleAlertIcon aria-hidden className="size-3.5 shrink-0 text-error-foreground" />;
    default:
      return <CircleCheckIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" />;
  }
}

/** The thread of a feature or request waiting on you, listed under its row. */
export const SidebarWorkGroupEntry = memo(function SidebarWorkGroupEntry(props: {
  readonly entry: WorkGroupEntry<EnvironmentThreadShell>;
  readonly isActive: boolean;
  readonly onOpen: (threadRef: ScopedThreadRef) => void;
}) {
  const { thread, label } = props.entry;
  const status = resolveThreadListStatus(thread);
  const statusLabel = STATUS_LABELS[status];
  return (
    <li className="list-none ms-4">
      <button
        type="button"
        aria-current={props.isActive ? "page" : undefined}
        onClick={() => props.onOpen(scopeThreadRef(thread.environmentId, thread.id))}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-left text-xs outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset",
          props.isActive && "bg-accent",
        )}
      >
        <StatusIcon status={status} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            statusLabel ? "text-sidebar-foreground" : "text-sidebar-muted-foreground",
          )}
        >
          {label}
        </span>
        {statusLabel ? (
          <span className="shrink-0 text-sidebar-muted-foreground">{statusLabel}</span>
        ) : null}
      </button>
    </li>
  );
});
