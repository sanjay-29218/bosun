import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "../components/library/LibraryPage";
import { validateLibrarySearch } from "../components/library/librarySearch";

function SettingsWorkflowsRoute() {
  const { workflowId, roleId, new: creating } = Route.useSearch();
  return (
    <LibraryPage
      search={{
        ...(workflowId ? { workflowId } : {}),
        ...(roleId ? { roleId } : {}),
        ...(creating ? { new: creating } : {}),
      }}
    />
  );
}

export const Route = createFileRoute("/_chat/settings/workflows")({
  validateSearch: validateLibrarySearch,
  component: SettingsWorkflowsRoute,
});
