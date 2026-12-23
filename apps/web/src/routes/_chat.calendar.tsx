import { createFileRoute } from "@tanstack/react-router";

import { CalendarPage } from "../dashboard/CalendarPage";

export const Route = createFileRoute("/_chat/calendar")({
  component: CalendarPage,
});
