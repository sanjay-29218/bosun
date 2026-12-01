import { createFileRoute, redirect } from "@tanstack/react-router";

import { libraryRedirect } from "../components/library/librarySearch";

// Crew settings became the Roles section of Workflows and roles; keep old links working.
export const Route = createFileRoute("/_chat/settings/crew")({
  beforeLoad: ({ location }) => {
    throw redirect(
      libraryRedirect({ ...(location.search as Record<string, unknown>), kind: "role" }),
    );
  },
});
