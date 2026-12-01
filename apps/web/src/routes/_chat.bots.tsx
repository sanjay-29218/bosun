import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateBotsSearch } from "../components/bots/botsSearch";
import { legacyMachineSearch } from "../components/library/librarySearch";

// Bots moved to Settings → Bots; old links and agent messages land there.
export const Route = createFileRoute("/_chat/bots")({
  beforeLoad: ({ location }) => {
    const raw = location.search as Record<string, unknown>;
    throw redirect({
      to: "/settings/bots",
      search: { ...legacyMachineSearch(raw), ...validateBotsSearch(raw) },
      replace: true,
    });
  },
});
