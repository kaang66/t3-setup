import { createFileRoute, Navigate } from "@tanstack/react-router";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments } from "../state/environments";

// One element for good: Navigate goes again for every new props object, which loops here.
const toDashboard = <Navigate to="/dashboard" replace />;

// The app opens on its dashboard; the task field there starts the chats.
function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return toDashboard;
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
