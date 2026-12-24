import { createFileRoute } from "@tanstack/react-router";

import { DictationsPage } from "../dashboard/DictationsPage";

export const Route = createFileRoute("/_chat/dictations")({
  component: DictationsPage,
});
