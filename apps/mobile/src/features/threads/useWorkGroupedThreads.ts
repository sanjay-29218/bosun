import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  groupWorkThreads,
  nestChildFeatureGroups,
  resolveWorkGroupRouteRowKey,
  type WorkGroup,
} from "@t3tools/client-runtime/state/work-groups";
import { useMemo } from "react";

/**
 * The thread list's rows: a feature's or bot request's threads fold into one row, and child
 * features fold under their parent's. A search lists children as rows of their own, so it finds
 * them.
 */
export function useWorkGroupedThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  options: { readonly nestChildFeatures: boolean },
) {
  const { nestChildFeatures } = options;
  return useMemo(() => {
    const grouped = groupWorkThreads(threads);
    const { primaries, groupByThreadKey } = nestChildFeatures
      ? nestChildFeatureGroups(grouped.primaries, grouped.groupByThreadKey)
      : grouped;
    return { listThreads: primaries, workGroups: groupByThreadKey };
  }, [threads, nestChildFeatures]);
}

/**
 * The row to mark for `selectedThreadKey`: a feature's or request's row while one of its threads,
 * or its child features', is open.
 */
export const selectedWorkGroupRowKey = (
  workGroups: ReadonlyMap<string, WorkGroup<EnvironmentThreadShell>>,
  selectedThreadKey: string | null,
) => resolveWorkGroupRouteRowKey(workGroups, selectedThreadKey) ?? selectedThreadKey;
