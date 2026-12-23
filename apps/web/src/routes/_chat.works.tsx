import { createFileRoute } from "@tanstack/react-router";

import { WorksPage, worksSearchFromUrl } from "../dashboard/WorksPage";

export const Route = createFileRoute("/_chat/works")({
  validateSearch: worksSearchFromUrl,
  component: WorksPage,
});
