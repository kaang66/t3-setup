import { createFileRoute } from "@tanstack/react-router";

import { VaultPage, vaultSearchFromUrl } from "../dashboard/VaultPage";

export const Route = createFileRoute("/_chat/vault")({
  validateSearch: vaultSearchFromUrl,
  component: VaultPage,
});
