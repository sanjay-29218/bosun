import { createFileRoute, redirect } from "@tanstack/react-router";

import { libraryRedirect } from "../components/library/librarySearch";

// Roles joined Workflows on one page; a role link opens its editor there.
export const Route = createFileRoute("/_chat/settings/roles")({
  beforeLoad: ({ location }) => {
    throw redirect(
      libraryRedirect({ ...(location.search as Record<string, unknown>), kind: "role" }),
    );
  },
});
