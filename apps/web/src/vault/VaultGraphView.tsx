import type { GhostVaultGraph } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { use } from "react";

import type { Loaded } from "../dashboard/dashboard.logic";
import { subgraph } from "./graphLayout";
import { VaultGraph } from "./VaultGraph";

/** The whole vault, or the folder picked in the list, as Obsidian's graph view draws it. */
export function VaultGraphView({
  request,
  dir,
  active,
}: {
  request: Promise<Loaded<GhostVaultGraph>>;
  dir: string;
  active: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const result = use(request);
  if ("error" in result) {
    return (
      <p className="px-10 py-9 text-sm text-muted-foreground">
        {gt`The graph could not be built: ${{ error: result.error }}`}
      </p>
    );
  }
  const shown = subgraph(result.data.notes, result.data.links, { dir, focus: null });
  return (
    <div className="flex size-full flex-col">
      <p className="flex-none px-6 pt-4 pb-2 text-xs text-muted-foreground @3xl:px-8">
        {dir === ""
          ? gt`${{ notes: shown.paths.length }} notes, ${{ links: shown.links.length }} links`
          : gt`${{ notes: shown.paths.length }} notes, ${{ links: shown.links.length }} links in ${{ dir }}`}
        <span className="hidden @3xl:inline">
          {" · "}
          <T>Scroll to zoom, drag to move, double-click to fit</T>
        </span>
      </p>
      <VaultGraph
        className="min-h-0 flex-1"
        paths={shown.paths}
        links={shown.links}
        active={active}
        onOpen={(path) => void navigate({ to: "/vault", search: { note: path } })}
      />
    </div>
  );
}

/** The open note and the notes it links to or is linked from, one step out. */
export function LocalGraph({
  request,
  path,
}: {
  request: Promise<Loaded<GhostVaultGraph>>;
  path: string;
}) {
  const navigate = useNavigate();
  const result = use(request);
  if ("error" in result) return null;
  const shown = subgraph(result.data.notes, result.data.links, { dir: "", focus: path });
  if (shown.paths.length < 2) return null;
  return (
    <section className="mt-12">
      <h2 className="text-sm font-medium text-muted-foreground">
        <T>Local graph</T>
      </h2>
      <div className="ghost-pane mt-2 h-72 overflow-hidden">
        <VaultGraph
          paths={shown.paths}
          links={shown.links}
          active={path}
          onOpen={(next) => void navigate({ to: "/vault", search: { note: next } })}
        />
      </div>
    </section>
  );
}
