import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { type FormEvent, type ReactNode, Suspense, use, useState, useTransition } from "react";

import ghostFigure from "../assets/ghost-figure.png";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { RefreshIcon } from "../components/ui/refresh-icon";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { usePrimarySettings } from "../hooks/useSettings";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import {
  eventsOnDay,
  formatDay,
  formatTime,
  type Loaded,
  localDayKey,
  settle,
  startOfDay,
} from "./dashboard.logic";
import type {
  GhostCalendarEvent,
  GhostDashboardSnapshot,
  GhostDashboardSourceState,
  GhostHealthSummary,
  GhostTodo,
} from "@t3tools/contracts";
import { dashboardSource, useCanEditTodos, useOnReconnect } from "./dashboardSource";
import { GhostComposer } from "./GhostComposer";
import { GhostStage } from "./GhostStage";
import { VaultMarkdown } from "./VaultMarkdown";

const SOURCE_LABELS = {
  morning: msg("Report"),
  calendar: msg("Calendar"),
  todos: msg("To-dos"),
  health: msg("Health"),
  vault: msg("Vault"),
} satisfies Record<GhostDashboardSourceState["id"], string>;

// One line per subject; what is behind it opens on a click.
const ROW_BASE =
  "ghost-rule group flex w-full min-w-0 items-baseline gap-3 border-t border-border py-2.5 text-left text-sm first:border-t-0";
const ROW = cn(
  ROW_BASE,
  "cursor-pointer outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset",
);
const QUIET_LINK =
  "text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground";

/** The home page: the task field for the leading AI, and beside it a slim look at the day. */
export function DashboardPage() {
  const gt = useGT();
  const [request, setRequest] = useState(() => settle(dashboardSource.snapshot()));
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => {
    startRefresh(() => {
      setRequest(settle(dashboardSource.refresh()));
    });
  };
  const hour = new Date(`${useNowMinute()}:00Z`).getHours();
  const owner = usePrimarySettings((settings) => settings.ghost.ownerName);
  const greeting =
    hour < 5
      ? gt`Still awake`
      : hour < 11
        ? gt`Good morning`
        : hour < 18
          ? gt`Good afternoon`
          : gt`Good evening`;

  return (
    <SidebarInset
      {...workspaceAreaProps("dashboard", 1)}
      className="isolate h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <GhostStage />
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="sr-only">
          <T>Dashboard</T>
        </h1>
        <div className="ml-auto flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Read all sources again`}
            disabled={refreshing}
            onClick={refresh}
          >
            <RefreshIcon refreshing={refreshing} />
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="ghost-dash ghost-home @container">
        <div className="ghost-dash-top scrollbar-gutter-both">
          <Suspense fallback={<span />}>
            <ReportDisc request={request} />
          </Suspense>
          <aside aria-label={gt`The day at a glance`} className="ghost-day">
            <Suspense
              fallback={
                <p className="text-sm text-muted-foreground">
                  <T>Loading…</T>
                </p>
              }
            >
              <Overview
                request={request}
                onRetry={refresh}
                onReconnect={() =>
                  startRefresh(() => setRequest(settle(dashboardSource.snapshot())))
                }
              />
            </Suspense>
          </aside>
        </div>
        {/* The task field stays at the bottom, where every chat has it, with the greeting on top. */}
        <div className="ghost-dash-foot">
          <h2 className="ghost-greeting">{owner === "" ? greeting : `${greeting}, ${owner}`}</h2>
          <div className="relative">
            {/* The figure sits on the field's edge and drips onto it. */}
            <img
              src={ghostFigure}
              alt=""
              draggable={false}
              data-ghost-logo="figure"
              className="ghost-figure"
            />
            <GhostComposer />
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

function Unread({
  error,
  onRetry,
  onReconnect,
}: {
  error: string;
  onRetry: () => void;
  onReconnect: () => void;
}) {
  useOnReconnect(onReconnect);
  return (
    <div>
      <h2 className="text-sm font-medium">
        <T>The dashboard could not be read</T>
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{error}</p>
      <Button className="mt-3" size="compact" variant="outline" onClick={onRetry}>
        <T>Try again</T>
      </Button>
    </div>
  );
}

function Overview({
  request,
  onRetry,
  onReconnect,
}: {
  request: Promise<Loaded<GhostDashboardSnapshot>>;
  onRetry: () => void;
  onReconnect: () => void;
}) {
  const now = new Date(`${useNowMinute()}:00Z`);
  const result = use(request);
  if ("error" in result) {
    return <Unread error={result.error} onRetry={onRetry} onReconnect={onReconnect} />;
  }
  const snapshot = result.data;
  const has = (id: GhostDashboardSourceState["id"]) =>
    snapshot.sources.some((source) => source.id === id);
  return (
    <div className="flex flex-col">
      {has("calendar") ? <TodayRow events={snapshot.calendar} now={now} /> : null}
      {/* A fresh snapshot replaces the to-dos edited on screen. */}
      <Todos key={snapshot.generatedAt} initial={snapshot.todos} now={now} />
      {has("health") ? <HealthRow health={snapshot.health} now={now} /> : null}
      <SourceNote sources={snapshot.sources} generatedAt={snapshot.generatedAt} />
    </div>
  );
}

/** Last night's report, pressed on a disc; the sidebar's Report link opens it too. */
function ReportDisc({ request }: { request: Promise<Loaded<GhostDashboardSnapshot>> }) {
  const gt = useGT();
  const locale = useLocale();
  const now = new Date(`${useNowMinute()}:00Z`);
  const fromSidebar = useLocation({ select: (location) => location.hash === "report" });
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const result = use(request);
  if ("error" in result) return null;
  const { morning, sources } = result.data;
  if (!sources.some((source) => source.id === "morning")) return <span />;
  if (morning === null) {
    return (
      <p className="ghost-disc" data-empty>
        <span className="ghost-disc-label">{gt`No report yet`}</span>
      </p>
    );
  }
  const shift =
    morning.startedAt && morning.endedAt
      ? [formatTime(morning.startedAt), formatTime(morning.endedAt)]
      : null;
  return (
    <Dialog
      open={open || fromSidebar}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && fromSidebar) void navigate({ to: "/dashboard", hash: "", replace: true });
      }}
    >
      <DialogTrigger
        render={<button type="button" className="ghost-disc" aria-label={gt`Morning report`} />}
      >
        <span className="ghost-disc-label">
          <span className="ghost-spec-label">{gt`Morning report`}</span>
          <span className="text-xs text-muted-foreground">
            {/* An older report says its day, so yesterday's is not taken for last night's. */}
            {morning.date === localDayKey(now)
              ? shift
                ? gt`Night shift ${{ start: shift[0] }}–${{ end: shift[1] }}`
                : gt`today`
              : [formatDay(morning.date, locale), shift?.join("–")].filter(Boolean).join(" · ")}
          </span>
        </span>
      </DialogTrigger>
      <DialogPopup className="max-h-[85dvh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{gt`Morning report`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <VaultMarkdown text={morning.markdown} className="ghost-note max-w-[68ch]" />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function RowText({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <span className="ghost-spec-label w-18 flex-none">{label}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground group-hover:text-foreground">
        {children}
      </span>
    </>
  );
}

function TodayRow({ events, now }: { events: readonly GhostCalendarEvent[]; now: Date }) {
  const gt = useGT();
  const nowMs = now.getTime();
  const left = eventsOnDay(events, now).filter(
    (event) => event.allDay || new Date(event.end).getTime() > nowMs,
  );
  const next = left.find((event) => !event.allDay && new Date(event.start).getTime() > nowMs);
  return (
    <Link to="/calendar" className={ROW}>
      <RowText label={gt`Today`}>
        {left.length === 0
          ? gt`nothing in the calendar`
          : left.length === 1
            ? gt`1 date`
            : gt`${{ count: left.length }} dates`}
        {next ? ` · ${formatTime(next.start)}` : null}
      </RowText>
    </Link>
  );
}

function Todos({ initial, now }: { initial: readonly GhostTodo[]; now: Date }) {
  const gt = useGT();
  const locale = useLocale();
  const [todos, setTodos] = useState(initial);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const open = todos.filter((todo) => !todo.done);
  const done = todos.filter((todo) => todo.done);
  const canEdit = useCanEditTodos();
  const [showDone, setShowDone] = useState(false);

  const flip = (id: string) =>
    setTodos((list) => list.map((todo) => (todo.id === id ? { ...todo, done: !todo.done } : todo)));
  const toggle = ({ id, done }: GhostTodo) => {
    setFailure(null);
    flip(id);
    dashboardSource.todoToggle({ id, done: !done }).then(
      (saved) => setTodos((list) => list.map((todo) => (todo.id === id ? saved : todo))),
      (error: Error) => {
        flip(id);
        setFailure(error.message);
      },
    );
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    const text = title.trim();
    if (text === "") return;
    setFailure(null);
    setTitle("");
    setDue("");
    dashboardSource.todoAdd({ title: text, due: due === "" ? null : due }).then(
      (saved) => setTodos((list) => [saved, ...list]),
      (error: Error) => {
        setTitle(text);
        setFailure(error.message);
      },
    );
  };
  const alert =
    failure === null ? null : (
      <p role="alert" className="pb-2.5 text-xs text-destructive-foreground">
        {gt`That to-do could not be saved`}
        <span className="block text-muted-foreground">{failure}</span>
      </p>
    );

  return (
    <>
      <Dialog>
        <DialogTrigger render={<button type="button" className={ROW} />}>
          <RowText label={gt`To-dos`}>{gt`${{ count: open.length }} open`}</RowText>
        </DialogTrigger>
        <DialogPopup className="max-h-[85dvh] sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{gt`To-dos`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {canEdit ? (
              <form className="mb-4 flex gap-1.5" onSubmit={add}>
                <Input
                  size="compact"
                  className="min-w-0 flex-1"
                  aria-label={gt`New to-do`}
                  placeholder={gt`New to-do`}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
                <Input
                  size="compact"
                  type="date"
                  className="w-[7.25rem] flex-none"
                  aria-label={gt`Due date`}
                  value={due}
                  onChange={(event) => setDue(event.target.value)}
                />
              </form>
            ) : null}
            {alert}
            {todos.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Nothing on the list</T>
              </p>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {(showDone ? [...open, ...done] : open).map((todo) => (
                  <li key={todo.id} className="flex items-start gap-2.5 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={todo.done}
                      aria-label={todo.title}
                      disabled={!canEdit}
                      onCheckedChange={() => toggle(todo)}
                    />
                    <TodoText todo={todo} now={now} locale={locale} />
                  </li>
                ))}
              </ul>
            )}
            {done.length > 0 ? (
              <button
                type="button"
                aria-expanded={showDone}
                className={cn(QUIET_LINK, "mt-4 cursor-pointer")}
                onClick={() => setShowDone(!showDone)}
              >
                {showDone ? gt`Hide done` : gt`Show ${{ count: done.length }} done`}
              </button>
            ) : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function TodoText({ todo, now, locale }: { todo: GhostTodo; now: Date; locale: string }) {
  const gt = useGT();
  const today = localDayKey(now);
  const overdue = todo.due !== null && !todo.done && todo.due < today;
  const dueLabel =
    todo.due === null
      ? null
      : todo.due === today
        ? gt`today`
        : todo.due === localDayKey(startOfDay(now, 1))
          ? gt`tomorrow`
          : overdue
            ? gt`overdue since ${{ date: formatDay(todo.due, locale) }}`
            : formatDay(todo.due, locale);
  return (
    <span className={cn("min-w-0 flex-1", todo.done && "text-muted-foreground line-through")}>
      {todo.title}
      {dueLabel && !todo.done ? (
        <span
          className={cn(
            "ml-2 text-xs whitespace-nowrap",
            overdue ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {dueLabel}
        </span>
      ) : null}
      {todo.note && !todo.done ? (
        <span className="block truncate text-xs text-muted-foreground">{todo.note}</span>
      ) : null}
    </span>
  );
}

function HealthRow({ health, now }: { health: GhostHealthSummary | null; now: Date }) {
  const gt = useGT();
  const locale = useLocale();
  const number = new Intl.NumberFormat(locale);
  if (health === null) {
    return (
      <p className={ROW_BASE}>
        <RowText label={gt`Health`}>{gt`nothing from the iPhone yet`}</RowText>
      </p>
    );
  }
  const values = [
    health.steps === null ? null : gt`${{ steps: number.format(health.steps) }} steps`,
    health.sleepMinutes === null
      ? null
      : gt`${{ hours: Math.floor(health.sleepMinutes / 60) }} h ${{ minutes: health.sleepMinutes % 60 }} min sleep`,
    health.restingHeartRate === null
      ? null
      : gt`pulse ${{ bpm: number.format(health.restingHeartRate) }}`,
    health.activeEnergyKcal === null
      ? null
      : gt`${{ kcal: number.format(Math.round(health.activeEnergyKcal)) }} kcal active`,
  ].filter((value) => value !== null);
  return (
    <Popover>
      <PopoverTrigger render={<button type="button" className={ROW} />}>
        <RowText label={gt`Health`}>
          {values[0] ?? gt({ context: "a health value the iPhone did not record" })`not recorded`}
        </RowText>
      </PopoverTrigger>
      <PopoverPopup width="sm" align="start">
        <PopoverTitle>{gt`Health`}</PopoverTitle>
        <ul className="mt-2 flex flex-col gap-1 text-sm">
          {values.map((value) => (
            <li key={value}>{value}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          {health.day === localDayKey(now)
            ? gt`today`
            : health.day === localDayKey(startOfDay(now, -1))
              ? gt`yesterday`
              : formatDay(health.day, locale)}
        </p>
      </PopoverPopup>
    </Popover>
  );
}

/** When the data was read, and behind it which sources are out of date or missing. */
function SourceNote({
  sources,
  generatedAt,
}: {
  sources: readonly GhostDashboardSourceState[];
  generatedAt: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const troubled = sources.filter((source) => source.state !== "ok");
  const readAt = gt`Read at ${{ time: formatTime(generatedAt) }}`;
  const quiet = "ghost-rule border-t border-border pt-2.5 text-left text-xs text-muted-foreground";
  if (troubled.length === 0) return <p className={quiet}>{readAt}</p>;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            className={cn(
              quiet,
              "cursor-pointer outline-hidden ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
            )}
          />
        }
      >
        {readAt}
        {" · "}
        {troubled.length === 1
          ? gt`1 source has a problem`
          : gt`${{ count: troubled.length }} sources have a problem`}
      </PopoverTrigger>
      <PopoverPopup width="md" align="start">
        <ul className="flex flex-col gap-2.5 text-sm">
          {troubled.map((source) => (
            <li key={source.id}>
              {m(SOURCE_LABELS[source.id])}{" "}
              <span className="text-muted-foreground">
                {source.state === "stale"
                  ? gt({ context: "state of a data source" })`out of date`
                  : gt({ context: "state of a data source" })`missing`}
              </span>
              {source.detail ? (
                <span className="block text-xs text-muted-foreground">{source.detail}</span>
              ) : null}
            </li>
          ))}
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
