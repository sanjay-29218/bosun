import { createFileRoute, redirect } from "@tanstack/react-router";

import { libraryRedirect } from "../components/library/librarySearch";

// The Library moved to Settings → Workflows and roles; old links land there.
export const Route = createFileRoute("/_chat/library")({
  beforeLoad: ({ location }) => {
    throw redirect(libraryRedirect(location.search as Record<string, unknown>));
  },
});
