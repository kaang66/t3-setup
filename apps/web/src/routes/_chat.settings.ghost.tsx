import { createFileRoute } from "@tanstack/react-router";
import { GhostSettingsPanel } from "../components/settings/GhostSettingsPanel";

export const Route = createFileRoute("/_chat/settings/ghost")({ component: GhostSettingsPanel });
