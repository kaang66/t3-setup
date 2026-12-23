import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { Suspense, use, useState, type FormEvent } from "react";

import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { useDebouncedValue } from "../state/queries";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { type Loaded, noteTitleFromPath, settle } from "./dashboard.logic";
import type {
  GhostVaultGraph,
  GhostVaultListResult,
  GhostVaultNoteRef,
  GhostVaultReadResult,
} from "@t3tools/contracts";
import { dashboardSource } from "./dashboardSource";
import { VaultMarkdown } from "./VaultMarkdown";
import { VaultEditor } from "../vault/VaultEditor";
import { LocalGraph, VaultGraphView } from "../vault/VaultGraphView";
import { useCanEditVault, vaultSource } from "../vault/vaultSource";

const SEARCH_LIMIT = 30;

interface VaultSearch {
  note?: string;
  dir?: string;
  q?: string;
  view?: "graph";
}

// The router reads a bare `note=2026` as a number.
function searchText(value: unknown): string | undefined {
  const text = typeof value === "number" ? String(value) : value;
  return typeof text === "string" && text !== "" ? text : undefined;
}

export function vaultSearchFromUrl(raw: Record<string, unknown>): VaultSearch {
  const note = searchText(raw.note);
  const dir = searchText(raw.dir);
  const q = searchText(raw.q);
  return {
    ...(note ? { note } : {}),
    ...(dir ? { dir } : {}),
    ...(q ? { q } : {}),
    ...(raw.view === "graph" ? { view: "graph" as const } : {}),
  };
}

function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** One request per key, kept across renders so a suspended reader finds the same promise. */
function useRequest<A>(key: string, load: () => Promise<A>): Promise<Loaded<A>> {
  const [held, setHeld] = useState(() => ({ key, promise: settle(load()) }));
  if (held.key === key) return held.promise;
  const next = { key, promise: settle(load()) };
  setHeld(next);
  return next.promise;
}

export function VaultPage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/vault" });
  const navigate = useNavigate();
  const dir = search.dir ?? (search.note ? folderOf(search.note) : "");
  const query = useDebouncedValue((search.q ?? "").trim(), 200);
  const graphView = search.view === "graph";
  // Bumped after a save or a new note, so the list, the note and the graph read again.
  const [revision, setRevision] = useState(0);
  const [freshNote, setFreshNote] = useState<string | null>(null);
  const changed = () => setRevision((value) => value + 1);
  const listing = useRequest(`dir:${dir}:${revision}`, () => dashboardSource.vaultList({ dir }));
  const hits = useRequest(`q:${query}`, () =>
    query === ""
      ? Promise.resolve<GhostVaultNoteRef[]>([])
      : dashboardSource.vaultSearch({ query, limit: SEARCH_LIMIT }),
  );
  const note = useRequest(`note:${search.note ?? ""}:${revision}`, () =>
    search.note ? dashboardSource.vaultRead({ path: search.note }) : Promise.resolve(null),
  );
  const graph = useRequest<GhostVaultGraph>(`graph:${revision}`, () => vaultSource.graph());
  const showMain = search.note !== undefined || graphView;

  return (
    <SidebarInset
      {...workspaceAreaProps("vault", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="truncate text-sm font-medium">
          <T>Vault</T>
        </h1>
        <div className="ml-auto flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            size="compact"
            variant="ghost"
            aria-current={graphView ? undefined : "page"}
            className="aria-[current]:bg-accent"
            render={
              <Link
                to="/vault"
                activeOptions={{ exact: true }}
                search={(previous) => vaultSearchFromUrl({ ...previous, view: undefined })}
              />
            }
          >
            <T>Notes</T>
          </Button>
          <Button
            size="compact"
            variant="ghost"
            aria-current={graphView ? "page" : undefined}
            className="aria-[current]:bg-accent"
            render={
              <Link
                to="/vault"
                activeOptions={{ exact: true }}
                search={(previous) => vaultSearchFromUrl({ ...previous, view: "graph" })}
              />
            }
          >
            <T>Graph</T>
          </Button>
          <Button size="compact" variant="ghost" render={<Link to="/dashboard" />}>
            <T>Dashboard</T>
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="ghost-dash @container flex min-h-0 flex-1">
        <nav
          aria-label={gt`Vault folders and search`}
          className={cn(
            "ghost-pane m-3 mt-0 flex min-h-0 w-full flex-col @3xl:mr-0 @3xl:w-[19rem] @3xl:flex-none",
            showMain && "hidden @3xl:flex",
          )}
        >
          <div className="p-3 pb-2">
            <Input
              size="compact"
              type="search"
              aria-label={gt`Search the vault`}
              placeholder={gt`Search the vault`}
              value={search.q ?? ""}
              onChange={(event) => {
                const q = event.target.value;
                void navigate({
                  to: "/vault",
                  search: (previous) => vaultSearchFromUrl({ ...previous, q }),
                  replace: true,
                });
              }}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
            <Suspense fallback={null}>
              {query === "" ? (
                <FolderListing
                  request={listing}
                  dir={dir}
                  openNote={search.note}
                  onCreated={(path) => {
                    setFreshNote(path);
                    changed();
                    void navigate({ to: "/vault", search: { dir, note: path } });
                  }}
                />
              ) : (
                <SearchHits request={hits} dir={dir} openNote={search.note} />
              )}
            </Suspense>
          </div>
        </nav>
        {graphView ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <BackToList dir={dir} className="mx-6 mt-4 mb-0" />
            <Suspense fallback={null}>
              <VaultGraphView request={graph} dir={dir} active={search.note ?? null} />
            </Suspense>
          </div>
        ) : (
          <div
            // A new note starts at its top.
            key={search.note ?? ""}
            className={cn("min-w-0 flex-1 overflow-y-auto", !showMain && "hidden @3xl:block")}
          >
            <Suspense fallback={null}>
              <NoteView
                request={note}
                graph={graph}
                dir={dir}
                startEditing={search.note !== undefined && search.note === freshNote}
                onSaved={() => {
                  setFreshNote(null);
                  changed();
                }}
                onEditEnd={() => setFreshNote(null)}
              />
            </Suspense>
          </div>
        )}
      </div>
    </SidebarInset>
  );
}

function Failure({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="px-2 py-1.5">
      <p className="text-sm">{title}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function NoteRow({
  note,
  dir,
  active,
  showFolder,
}: {
  note: GhostVaultNoteRef;
  dir: string;
  active: boolean;
  showFolder: boolean;
}) {
  return (
    <li>
      <Link
        to="/vault"
        search={(previous) =>
          vaultSearchFromUrl({ ...previous, dir, note: note.path, view: undefined })
        }
        aria-current={active ? "page" : undefined}
        className={cn(
          "block rounded-md px-2 py-1.5 text-sm hover:bg-accent",
          active && "bg-accent font-medium",
        )}
      >
        <span className="block truncate">{note.title}</span>
        {showFolder && note.folder !== "" ? (
          <span className="block truncate text-xs font-normal text-muted-foreground">
            {note.folder}
          </span>
        ) : null}
      </Link>
    </li>
  );
}

function NewNote({ dir, onCreated }: { dir: string; onCreated: (path: string) => void }) {
  const gt = useGT();
  const [title, setTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (title === null) {
    return (
      <Button
        size="compact"
        variant="ghost-muted"
        className="mx-1 mb-1"
        onClick={() => setTitle("")}
      >
        <T>New note here</T>
      </Button>
    );
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === "" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await vaultSource.create({ dir, title: title.trim() });
      setTitle(null);
      onCreated(created.path);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
    setBusy(false);
  };
  return (
    <form className="px-2 pb-2" onSubmit={(event) => void submit(event)}>
      <Input
        size="compact"
        autoFocus
        aria-label={gt`Name of the new note`}
        placeholder={gt`Name of the new note`}
        value={title}
        disabled={busy}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setTitle(null);
        }}
      />
      {error === null ? null : (
        <p role="alert" className="mt-1 text-xs text-destructive-foreground">
          {error}
        </p>
      )}
    </form>
  );
}

function FolderListing({
  request,
  dir,
  openNote,
  onCreated,
}: {
  request: Promise<Loaded<GhostVaultListResult>>;
  dir: string;
  openNote: string | undefined;
  onCreated: (path: string) => void;
}) {
  const gt = useGT();
  const canEdit = useCanEditVault();
  const result = use(request);
  const parts = dir === "" ? [] : dir.split("/");
  return (
    <>
      <ol className="flex flex-wrap items-center gap-x-1 px-2 pt-1 pb-2 text-xs text-muted-foreground">
        <li>
          <Link
            to="/vault"
            search={(previous) => vaultSearchFromUrl({ ...previous, dir: undefined, q: undefined })}
            className="hover:text-foreground"
          >
            <T>Vault</T>
          </Link>
        </li>
        {parts.map((part, index) => {
          const path = parts.slice(0, index + 1).join("/");
          return (
            <li key={path} className="flex min-w-0 items-center gap-x-1">
              <ChevronRightIcon aria-hidden className="size-3 flex-none opacity-60" />
              <Link
                to="/vault"
                search={(previous) => vaultSearchFromUrl({ ...previous, dir: path })}
                aria-current={index === parts.length - 1 ? "location" : undefined}
                className="truncate hover:text-foreground aria-[current]:text-foreground"
              >
                {part}
              </Link>
            </li>
          );
        })}
      </ol>
      {canEdit && !("error" in result) ? (
        <NewNote key={dir} dir={dir} onCreated={onCreated} />
      ) : null}
      {"error" in result ? (
        <Failure title={gt`This folder could not be read`} detail={result.error} />
      ) : result.data.dirs.length + result.data.notes.length === 0 ? (
        <p className="px-2 py-1.5 text-sm text-muted-foreground">
          <T>This folder is empty</T>
        </p>
      ) : (
        <ul className="flex flex-col">
          {/* The server lists folders by their path from the vault root. */}
          {result.data.dirs.map((path) => (
            <li key={path}>
              <Link
                to="/vault"
                search={(previous) => vaultSearchFromUrl({ ...previous, dir: path })}
                className="flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <span className="min-w-0 flex-1 truncate">{path.split("/").at(-1)}</span>
                <ChevronRightIcon aria-hidden className="size-3.5 flex-none opacity-60" />
              </Link>
            </li>
          ))}
          {result.data.notes.map((note) => (
            <NoteRow
              key={note.path}
              note={note}
              dir={dir}
              active={note.path === openNote}
              showFolder={false}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function SearchHits({
  request,
  dir,
  openNote,
}: {
  request: Promise<Loaded<readonly GhostVaultNoteRef[]>>;
  dir: string;
  openNote: string | undefined;
}) {
  const gt = useGT();
  const result = use(request);
  if ("error" in result) {
    return <Failure title={gt`The search did not work`} detail={result.error} />;
  }
  if (result.data.length === 0) {
    return (
      <p className="px-2 py-1.5 text-sm text-muted-foreground">
        <T>No note matches</T>
      </p>
    );
  }
  return (
    <>
      <ul className="flex flex-col">
        {result.data.map((note) => (
          <NoteRow
            key={note.path}
            note={note}
            dir={dir}
            active={note.path === openNote}
            showFolder
          />
        ))}
      </ul>
      {result.data.length === SEARCH_LIMIT ? (
        <p className="px-2 pt-2 text-xs text-muted-foreground">
          {gt`Only the first ${{ limit: SEARCH_LIMIT }} hits are shown`}
        </p>
      ) : null}
    </>
  );
}

function NoteView({
  request,
  graph,
  dir,
  startEditing,
  onSaved,
  onEditEnd,
}: {
  request: Promise<Loaded<GhostVaultReadResult | null>>;
  graph: Promise<Loaded<GhostVaultGraph>>;
  dir: string;
  startEditing: boolean;
  onSaved: () => void;
  onEditEnd: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canEdit = useCanEditVault();
  const [editing, setEditing] = useState(startEditing);
  const nowMs = new Date(`${useNowMinute()}:00Z`).getTime();
  const result = use(request);
  if ("error" in result) {
    return (
      <div className="px-6 py-8 @3xl:px-10">
        <BackToList dir={dir} />
        <Failure title={gt`This note could not be read`} detail={result.error} />
      </div>
    );
  }
  const note = result.data;
  if (note === null) {
    return (
      <div className="ghost-vault-empty">
        <p className="text-sm text-muted-foreground">
          <T>Pick a note from the list, or search for one.</T>
        </p>
      </div>
    );
  }
  const folder = folderOf(note.path);
  // The title already stands above the note.
  const body = note.markdown.replace(/^#\s+(.*)\r?\n+/, (heading, text: string) =>
    text.trim() === note.title ? "" : heading,
  );
  return (
    <article className="mx-auto w-full max-w-[46rem] px-6 pt-4 pb-20 @3xl:px-10 @3xl:pt-7">
      <BackToList dir={dir} />
      <div className="flex items-baseline gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {folder === "" ? null : `${folder.replaceAll("/", " › ")} · `}
          {gt`changed ${{ when: formatRelativeTimeLabel(note.modifiedAt, m, nowMs) }}`}
        </p>
        {canEdit && !editing ? (
          <Button size="compact" variant="ghost" onClick={() => setEditing(true)}>
            <T>Edit</T>
          </Button>
        ) : null}
      </div>
      <h1 className="mt-1.5 text-3xl leading-tight font-medium text-balance">{note.title}</h1>
      {editing ? (
        <VaultEditor
          note={note}
          onSaved={() => {
            setEditing(false);
            onSaved();
          }}
          onCancel={() => {
            setEditing(false);
            onEditEnd();
          }}
        />
      ) : (
        // The shared markdown view keeps its first render; a saved note starts a fresh one.
        <VaultMarkdown key={note.version} text={body} className="ghost-note mt-5" />
      )}
      {note.backlinks.length > 0 ? (
        <section className="mt-14">
          <h2 className="text-sm font-medium text-muted-foreground">
            <T>Linked from</T>
          </h2>
          <ul className="mt-2 flex flex-col">
            {note.backlinks.map((path) => (
              <li key={path}>
                <Link
                  to="/vault"
                  search={{ note: path }}
                  className="-mx-2 flex items-baseline gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                >
                  <span className="min-w-0 flex-1 truncate">{noteTitleFromPath(path)}</span>
                  <span className="max-w-[55%] flex-none truncate text-xs text-muted-foreground">
                    {folderOf(path)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {editing ? null : (
        <Suspense fallback={null}>
          <LocalGraph request={graph} path={note.path} />
        </Suspense>
      )}
    </article>
  );
}

/** Only where the list and the note do not fit side by side. */
function BackToList({ dir, className }: { dir: string; className?: string }) {
  return (
    <Link
      to="/vault"
      search={dir === "" ? {} : { dir }}
      className={cn(
        className,
        "mb-4 inline-block text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground @3xl:hidden",
      )}
    >
      <T>Back to the list</T>
    </Link>
  );
}
