import {
  nextAskWakeAt,
  threadAsksYouNow,
  threadNeedsYouKind,
} from "@t3tools/client-runtime/state/crew-board";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { Atom } from "effect/reactivity";

import { environmentThreadShells } from "./threads";

let previousKey = "";
let previous: ReadonlyArray<EnvironmentThreadShell> = [];

/**
 * Threads asking you something now (`threadAsksYouNow`): approvals, questions and plans ready
 * for review, in threads you can answer now. The same array comes back until that set changes, so
 * readers skip streamed updates.
 */
export const needsYouThreadsAtom = Atom.make((get): ReadonlyArray<EnvironmentThreadShell> => {
  const shells = get(environmentThreadShells.visibleThreadShellsAtom);
  const evaluatedAt = Date.now();
  const now = new Date(evaluatedAt).toISOString();
  const waiting = shells.filter((shell) => threadAsksYouNow(shell, now));
  // A snooze ending changes no shell, so re-read when the earliest hidden ask wakes. setTimeout
  // fires at once past a signed 32-bit delay; a far wake re-arms instead.
  const wakeAt = nextAskWakeAt(shells, now);
  if (wakeAt !== null) {
    const delay = Math.min(Date.parse(wakeAt) - evaluatedAt + 1, 2_147_483_647);
    const timer = setTimeout(() => get.refreshSelf(), delay);
    get.addFinalizer(() => clearTimeout(timer));
  }
  const key = waiting
    .map(
      (shell) =>
        `${shell.environmentId}:${shell.id}:${threadNeedsYouKind(shell) ?? "plan"}:${shell.runtime?.updatedAt ?? shell.updatedAt}:${shell.title}`,
    )
    .join("\n");
  if (key !== previousKey) {
    previousKey = key;
    previous = waiting;
  }
  return previous;
}).pipe(Atom.keepAlive, Atom.withLabel("web-needs-you:threads"));
