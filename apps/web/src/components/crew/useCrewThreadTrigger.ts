import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openSideThread } from "../../lib/sideChatPane";
import { buildThreadRouteParams } from "../../threadRoutes";

/** A crew member's row opens its thread beside `panelRef` or in its place, as subagents do. */
export function useCrewThreadTrigger(panelRef: ScopedThreadRef) {
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  return (threadId: ThreadId) =>
    trigger(
      (intent) =>
        openSideThread({
          threadRef: scopeThreadRef(panelRef.environmentId, threadId),
          panelRef,
          intent,
          navigate: (threadRef) =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(threadRef),
            }),
        }),
      { panel: threadId !== panelRef.threadId },
    );
}

export type CrewThreadOpenProps = ReturnType<ReturnType<typeof useCrewThreadTrigger>>;
