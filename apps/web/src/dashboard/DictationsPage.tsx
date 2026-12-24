import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { GhostDictation } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { Suspense, use, useEffect, useState } from "react";

import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useNowMinute } from "../hooks/useNowMinute";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { type Loaded, settle } from "./dashboard.logic";
import { dashboardSource } from "./dashboardSource";

/** Everything the voice agent wrote down, newest first, to copy again. */
export function DictationsPage() {
  const [request, setRequest] = useState(() => settle(dashboardSource.dictations()));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a dictation spoken elsewhere shows up on the way back
  useEffect(() => {
    const reload = () => {
      const next = settle(dashboardSource.dictations());
      // Swapped in once it is there, so the list does not blink.
      void next.then(() => setRequest(next));
    };
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, []);
  return (
    <SidebarInset
      {...workspaceAreaProps("dictations", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="truncate text-sm font-medium">
          <T>Dictations</T>
        </h1>
        <div className="ml-auto flex items-center [-webkit-app-region:no-drag]">
          <Button
            size="compact"
            variant="ghost"
            render={<Link to="/vault" search={{ dir: "Meetings" }} />}
          >
            <T>Meetings</T>
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="ghost-dash min-h-0 flex-1 overflow-y-auto">
        <Suspense fallback={null}>
          <Dictations request={request} />
        </Suspense>
      </div>
    </SidebarInset>
  );
}

function Dictations({ request }: { request: Promise<Loaded<ReadonlyArray<GhostDictation>>> }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const result = use(request);
  if ("error" in result) {
    return (
      <div className="px-6 py-4 text-sm">
        <p>
          <T>The dictations could not be read.</T>
        </p>
        <p className="text-muted-foreground">{result.error}</p>
      </div>
    );
  }
  if (result.data.length === 0) {
    return (
      <div className="ghost-vault-empty">
        <p className="text-sm text-muted-foreground">
          <T>Press fn and speak. What you said is kept here.</T>
        </p>
      </div>
    );
  }
  const wanted = query.trim().toLowerCase();
  const found = result.data.filter((entry) => entry.text.toLowerCase().includes(wanted));
  return (
    <div className="mx-auto max-w-3xl px-6 py-4">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={gt`Search dictations`}
        aria-label={gt`Search dictations`}
      />
      {found.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          <T>Nothing found.</T>
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {found.map((entry) => (
            <Dictation key={entry.at} entry={entry} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Dictation({ entry }: { entry: GhostDictation }) {
  const m = useMessages();
  const nowMs = new Date(`${useNowMinute()}:00Z`).getTime();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: {
      target: "dictation",
      unavailableMessage: msg("Clipboard API is unavailable while copying the dictation."),
      failureMessage: msg("Failed to copy the dictation to the clipboard."),
    },
  });
  return (
    <li className="flex items-start gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">
          <time dateTime={entry.at}>{formatRelativeTimeLabel(entry.at, m, nowMs)}</time>
        </p>
        <p className="mt-0.5 text-sm whitespace-pre-wrap select-text">{entry.text}</p>
      </div>
      <Button
        size="compact"
        variant="outline"
        className="min-w-18"
        onClick={() => copyToClipboard(entry.text, undefined)}
      >
        {isCopied ? <T>Copied</T> : <T>Copy</T>}
      </Button>
    </li>
  );
}
