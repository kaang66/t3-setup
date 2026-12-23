import { useAtomValue } from "@effect/atom-react";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { EnvironmentId, GhostWork, GhostWorkKind } from "@t3tools/contracts";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import { Suspense, use, useState, type CSSProperties, type KeyboardEvent } from "react";

import { useAssetUrlState } from "../assets/assetUrls";
import cdPicture from "../assets/ghost-design/disc.webp";
import { AttachmentFilePreview } from "../components/files/AttachmentFilePreview";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useFileContextMenu } from "../fileContextMenu";
import { useNowMinute } from "../hooks/useNowMinute";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { buildThreadRouteParams } from "../threadRoutes";
import { type Loaded, settle } from "./dashboard.logic";
import { dashboardSource } from "./dashboardSource";

const KIND_LABELS = {
  pdf: msg("PDF"),
  page: msg({ context: "kind of file: an HTML page" })`Page`,
  slides: msg({ context: "kind of file: a slide deck" })`Slides`,
  document: msg({ context: "kind of file: a text document" })`Document`,
  sheet: msg({ context: "kind of file: a spreadsheet" })`Sheet`,
  image: msg({ context: "kind of file" })`Image`,
  video: msg({ context: "kind of file" })`Video`,
  audio: msg({ context: "kind of file" })`Audio`,
} satisfies Record<GhostWorkKind, unknown>;

/** Covers on each side of the front one. Only these load their picture. */
const COVERS_AROUND = 5;
/** A cover is read whole, so a bigger PDF or video keeps its plain sheet. */
const COVER_MAX_BYTES = 40 * 1024 * 1024;

interface WorksSearch {
  work?: string;
  q?: string;
  kind?: GhostWorkKind;
}

export function worksSearchFromUrl(raw: Record<string, unknown>): WorksSearch {
  // The router reads a bare `q=2026` as a number.
  const q = typeof raw.q === "number" ? String(raw.q) : raw.q;
  return {
    ...(typeof raw.work === "string" && raw.work ? { work: raw.work } : {}),
    ...(typeof q === "string" && q ? { q } : {}),
    ...(typeof raw.kind === "string" && raw.kind in KIND_LABELS
      ? { kind: raw.kind as GhostWorkKind }
      : {}),
  };
}

/** A page is often just index.html, so its folder says which one it is. */
const nameOf = (work: GhostWork) =>
  /^index\./i.test(work.name) ? work.path.split("/").slice(-2).join("/") : work.name;

const titleOf = (work: GhostWork) => nameOf(work).replace(/\/index\.[^.]+$|\.[^.]+$/i, "");

export function WorksPage() {
  const [request] = useState(() => settle(dashboardSource.works()));
  return (
    <SidebarInset
      {...workspaceAreaProps("works", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="truncate text-sm font-medium">
          <T>Works</T>
        </h1>
      </WorkspacePageHeader>
      <div className="ghost-dash @container flex min-h-0 flex-1 flex-col">
        <Suspense fallback={null}>
          <Works request={request} />
        </Suspense>
      </div>
    </SidebarInset>
  );
}

function Works({ request }: { request: Promise<Loaded<ReadonlyArray<GhostWork>>> }) {
  const search = useSearch({ from: "/_chat/works" });
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const result = use(request);
  if ("error" in result || environmentId === null) {
    return (
      <div className="px-6 py-4 text-sm">
        <p>
          <T>The works could not be read.</T>
        </p>
        {"error" in result ? <p className="text-muted-foreground">{result.error}</p> : null}
      </div>
    );
  }
  const works = result.data;
  if (search.work !== undefined) {
    const work = works.find((entry) => entry.id === search.work);
    return work ? (
      <OpenWork key={work.id} work={work} environmentId={environmentId} />
    ) : (
      <div className="ghost-vault-empty">
        <p className="text-sm text-muted-foreground">
          <T>This file is no longer there.</T>
        </p>
        <BackToWorks />
      </div>
    );
  }
  if (works.length === 0) {
    return (
      <div className="ghost-vault-empty">
        <p className="text-sm text-muted-foreground">
          <T>Decks, PDFs, pages and pictures from your chats will be kept here.</T>
        </p>
      </div>
    );
  }
  return <Crate works={works} environmentId={environmentId} />;
}

function Crate({
  works,
  environmentId,
}: {
  works: ReadonlyArray<GhostWork>;
  environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = new Date(`${useNowMinute()}:00Z`).getTime();
  const navigate = useNavigate();
  const { q = "", kind } = useSearch({ from: "/_chat/works" });
  const [frontId, setFrontId] = useState<string | null>(null);

  const kinds = Object.keys(KIND_LABELS).filter((name) => works.some((work) => work.kind === name));
  const needle = q.trim().normalize("NFC").toLowerCase();
  const shown = works.filter(
    (work) =>
      (kind === undefined || work.kind === kind) &&
      nameOf(work).normalize("NFC").toLowerCase().includes(needle),
  );
  const front = Math.max(
    0,
    shown.findIndex((work) => work.id === frontId),
  );
  const frontWork = shown[front];

  const bringForward = (id: string) => {
    setFrontId(id);
    document.querySelector(`[data-row="${id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const flip = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = shown[front + step];
    if (step === 0 || next === undefined) return;
    event.preventDefault();
    bringForward(next.id);
    event.currentTarget.querySelector<HTMLElement>(`[data-work="${next.id}"]`)?.focus();
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-1 pb-3 @3xl:px-8">
        <div className="w-56">
          <Input
            size="compact"
            type="search"
            aria-label={gt`Search the works`}
            placeholder={gt`Search the works`}
            value={q}
            onChange={(event) =>
              void navigate({
                to: "/works",
                search: worksSearchFromUrl({ kind, q: event.target.value }),
                replace: true,
              })
            }
          />
        </div>
        {kinds.length > 1 ? (
          <div role="group" aria-label={gt`Kind`} className="flex flex-wrap items-center gap-0.5">
            {[undefined, ...(kinds as GhostWorkKind[])].map((name) => (
              <Button
                key={name ?? "all"}
                size="compact"
                variant={name === kind ? "secondary" : "ghost"}
                aria-pressed={name === kind}
                onClick={() =>
                  void navigate({
                    to: "/works",
                    search: worksSearchFromUrl({ q, kind: name }),
                    replace: true,
                  })
                }
              >
                {name === undefined
                  ? gt({ context: "every kind of file" })`All`
                  : m(KIND_LABELS[name])}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
      {frontWork === undefined ? (
        <p className="px-5 py-2 text-sm text-muted-foreground @3xl:px-8">
          <T>Nothing here by that name.</T>
        </p>
      ) : (
        <>
          <div role="group" aria-label={gt`Covers`} className="ghost-crate" onKeyDown={flip}>
            {shown
              .slice(Math.max(0, front - COVERS_AROUND), front + COVERS_AROUND + 1)
              .map((work) => {
                const offset = shown.indexOf(work) - front;
                return (
                  <Link
                    key={work.id}
                    to="/works"
                    search={(previous) => worksSearchFromUrl({ ...previous, work: work.id })}
                    data-work={work.id}
                    aria-label={nameOf(work)}
                    tabIndex={offset === 0 ? 0 : -1}
                    draggable={false}
                    className="ghost-sleeve"
                    style={
                      {
                        "--offset": offset,
                        "--side": Math.sign(offset),
                        zIndex: COVERS_AROUND - Math.abs(offset),
                      } as CSSProperties
                    }
                    onClick={(event) => {
                      // A cover further back comes to the front first.
                      if (offset === 0) return;
                      event.preventDefault();
                      bringForward(work.id);
                    }}
                  >
                    <Cover work={work} environmentId={environmentId} />
                  </Link>
                );
              })}
          </div>
          <div className="border-b border-border px-5 pt-3 pb-4 @3xl:px-8">
            <p className="ghost-title truncate">{titleOf(frontWork)}</p>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-2 @3xl:px-6">
            {shown.map((work) => (
              <li
                key={work.id}
                className="relative flex items-baseline gap-4 rounded-md px-2 py-1.5 text-sm data-[front=true]:bg-accent"
                data-front={work === frontWork}
                data-row={work.id}
                // Not on enter: rows passing under a resting pointer while scrolling would flip too.
                onPointerMove={() => setFrontId(work.id)}
              >
                <Link
                  to="/works"
                  search={(previous) => worksSearchFromUrl({ ...previous, work: work.id })}
                  className="min-w-0 flex-1 truncate after:absolute after:inset-0"
                  onFocus={() => setFrontId(work.id)}
                >
                  {nameOf(work)}
                </Link>
                <span className="w-20 shrink-0 text-muted-foreground">
                  {m(KIND_LABELS[work.kind])}
                </span>
                <time
                  dateTime={work.modifiedAt}
                  className="w-24 shrink-0 truncate text-muted-foreground"
                >
                  {formatRelativeTimeLabel(work.modifiedAt, m, nowMs)}
                </time>
                <Link
                  to="/$environmentId/$threadId"
                  params={buildThreadRouteParams({ environmentId, threadId: work.threadId })}
                  className="relative z-1 hidden w-56 shrink-0 truncate text-muted-foreground hover:text-foreground hover:underline @3xl:block"
                >
                  {work.threadTitle}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Cover({ work, environmentId }: { work: GhostWork; environmentId: EnvironmentId }) {
  const pictured =
    work.kind === "image" ||
    work.kind === "page" ||
    ((work.kind === "pdf" || work.kind === "video") && work.sizeBytes <= COVER_MAX_BYTES);
  const asset = useAssetUrlState(
    environmentId,
    pictured ? { _tag: "ghost-work", id: work.id } : null,
    work.modifiedAt,
  );
  const [broken, setBroken] = useState(false);
  if (work.kind === "audio") {
    return <img src={cdPicture} alt="" draggable={false} className="ghost-sleeve-disc" />;
  }
  const sheet = <Sheet work={work} />;
  if (!pictured || broken || asset._tag !== "Success") return sheet;
  if (work.kind === "page") {
    return (
      <span className="ghost-sleeve-page">
        {/* The page itself, small: no scripts, no pointer, no focus. */}
        <iframe src={asset.url} title="" sandbox="" tabIndex={-1} inert />
      </span>
    );
  }
  if (work.kind === "pdf") {
    return (
      <Suspense fallback={sheet}>
        <PdfCover work={work} url={asset.url} />
      </Suspense>
    );
  }
  return work.kind === "video" ? (
    <video
      // Without a time, Safari shows no first frame.
      src={`${asset.url}#t=0.1`}
      preload="metadata"
      muted
      playsInline
      onError={() => setBroken(true)}
    />
  ) : (
    <img
      src={asset.url}
      alt=""
      decoding="async"
      draggable={false}
      onError={() => setBroken(true)}
    />
  );
}

/** Drawn once per file version, so flipping back and forth does not read the PDF again. */
const pdfCovers = new Map<string, Promise<string | null>>();

function pdfCoverOf(work: GhostWork, url: string): Promise<string | null> {
  const key = `${work.id}:${work.modifiedAt}`;
  const drawn =
    pdfCovers.get(key) ??
    import("./pdfCover").then(({ pdfCover }) => pdfCover(url)).catch(() => null);
  pdfCovers.set(key, drawn);
  return drawn;
}

function PdfCover({ work, url }: { work: GhostWork; url: string }) {
  const picture = use(pdfCoverOf(work, url));
  return picture === null ? <Sheet work={work} /> : <img src={picture} alt="" draggable={false} />;
}

/** Stands in for a file without a picture of its own. */
function Sheet({ work }: { work: GhostWork }) {
  const m = useMessages();
  return (
    <span className="ghost-sleeve-sheet" data-wide={work.kind === "slides" || undefined}>
      <span className="ghost-title line-clamp-5">{titleOf(work)}</span>
      <span className="ghost-spec-label">{m(KIND_LABELS[work.kind])}</span>
    </span>
  );
}

function BackToWorks() {
  return (
    <Button
      size="compact"
      variant="ghost"
      render={
        <Link
          to="/works"
          search={(previous) => worksSearchFromUrl({ ...previous, work: undefined })}
        />
      }
    >
      <T>All works</T>
    </Button>
  );
}

function OpenWork({ work, environmentId }: { work: GhostWork; environmentId: EnvironmentId }) {
  const m = useMessages();
  const nowMs = new Date(`${useNowMinute()}:00Z`).getTime();
  const fileMenu = useFileContextMenu(environmentId);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  // The preview asks for a new link whenever this object changes.
  const [resource] = useState(() => ({ _tag: "ghost-work" as const, id: work.id }));
  const { revealLabel } = fileMenu.capabilities;
  const reveal = () => {
    const slash = work.path.lastIndexOf("/");
    void fileMenu.activate("reveal-in-folder", {
      environmentId,
      filePath: work.path.slice(slash + 1),
      workspaceRoot: work.path.slice(0, slash) || "/",
    });
  };
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-3 pt-1 pb-2 @3xl:px-6">
        <BackToWorks />
        <div className="min-w-40 flex-1">
          <h2 className="ghost-title truncate">{titleOf(work)}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {m(KIND_LABELS[work.kind])} · {formatRelativeTimeLabel(work.modifiedAt, m, nowMs)} ·{" "}
            {work.threadTitle}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="compact"
            variant="ghost"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams({ environmentId, threadId: work.threadId })}
              />
            }
          >
            <T>Open chat</T>
          </Button>
          {revealLabel ? (
            <Button size="compact" variant="ghost" onClick={reveal}>
              {revealLabel}
            </Button>
          ) : null}
          <div ref={setActions} className="flex items-center" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <AttachmentFilePreview
          name={work.name}
          mimeType=""
          sizeBytes={work.sizeBytes}
          asset={{ environmentId, resource }}
          actionsTarget={actions}
        />
      </div>
    </>
  );
}
