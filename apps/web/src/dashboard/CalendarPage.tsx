import {
  GHOST_CALENDAR_DAYS_AHEAD,
  GHOST_CALENDAR_DAYS_BACK,
  type GhostCalendarEvent,
  type GhostDashboardSnapshot,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, Suspense, use, useState, useTransition } from "react";

import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../components/ui/popover";
import { RefreshIcon } from "../components/ui/refresh-icon";
import { SidebarInset } from "../components/ui/sidebar";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useNowMinute } from "../hooks/useNowMinute";
import { cn } from "../lib/utils";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import {
  eventsOnDay,
  formatTime,
  type Loaded,
  localDayKey,
  placeDay,
  settle,
  startOfDay,
  startOfWeek,
  calendarColor,
} from "./dashboard.logic";
import { dashboardSource } from "./dashboardSource";

const VIEWS = ["week", "month"] as const;
type View = (typeof VIEWS)[number];

const MONTH_CELL_EVENTS = 3;

/** Every date from the Mac's own calendars as a week or a month. */
export function CalendarPage() {
  const gt = useGT();
  const locale = useLocale();
  const [request, setRequest] = useState(() => settle(dashboardSource.snapshot()));
  const [refreshing, startRefresh] = useTransition();
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const now = new Date(`${useNowMinute()}:00Z`);

  const from =
    view === "week" ? startOfWeek(anchor) : new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const to =
    view === "week"
      ? startOfDay(from, 7)
      : new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
  const step = (direction: 1 | -1) =>
    setAnchor(
      view === "week"
        ? startOfDay(anchor, 7 * direction)
        : new Date(anchor.getFullYear(), anchor.getMonth() + direction, 1),
    );
  const label =
    view === "week"
      ? new Intl.DateTimeFormat(locale, {
          day: "numeric",
          month: "short",
          year: "numeric",
        }).formatRange(from, startOfDay(to, -1))
      : new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(from);

  return (
    <SidebarInset
      {...workspaceAreaProps("calendar", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        <h1 className="sr-only">
          <T>Calendar</T>
        </h1>
        <div className="ml-auto flex items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt`Read all sources again`}
            disabled={refreshing}
            onClick={() => startRefresh(() => setRequest(settle(dashboardSource.refresh())))}
          >
            <RefreshIcon refreshing={refreshing} />
          </Button>
        </div>
      </WorkspacePageHeader>
      <div className="ghost-dash @container flex min-h-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-[88rem] flex-1 flex-col px-5 pb-8 @3xl:px-9">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-4">
            <h2 className="ghost-title mr-auto">{label}</h2>
            <div className="flex items-center gap-0.5">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={view === "week" ? gt`Previous week` : gt`Previous month`}
                // The snapshot only reaches so far; paging past it would show empty weeks.
                disabled={from <= startOfDay(now, -GHOST_CALENDAR_DAYS_BACK)}
                onClick={() => step(-1)}
              >
                <ChevronLeftIcon />
              </Button>
              <Button size="compact" variant="ghost" onClick={() => setAnchor(startOfDay(now))}>
                <T>Today</T>
              </Button>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={view === "week" ? gt`Next week` : gt`Next month`}
                disabled={to >= startOfDay(now, GHOST_CALENDAR_DAYS_AHEAD)}
                onClick={() => step(1)}
              >
                <ChevronRightIcon />
              </Button>
            </div>
            <ToggleGroup
              aria-label={gt`View`}
              value={[view]}
              onValueChange={(next) => {
                const value = VIEWS.find((candidate) => candidate === next[0]);
                if (value) setView(value);
              }}
            >
              <Toggle value="week">
                <T>Week</T>
              </Toggle>
              <Toggle value="month">
                <T>Month</T>
              </Toggle>
            </ToggleGroup>
          </div>
          <Suspense
            fallback={
              <p className="text-sm text-muted-foreground">
                <T>Loading…</T>
              </p>
            }
          >
            <CalendarBody
              request={request}
              view={view}
              from={from}
              now={now}
              onPickDay={(day) => {
                setAnchor(day);
                setView("week");
              }}
            />
          </Suspense>
        </div>
      </div>
    </SidebarInset>
  );
}

function CalendarBody({
  request,
  view,
  from,
  now,
  onPickDay,
}: {
  request: Promise<Loaded<GhostDashboardSnapshot>>;
  view: View;
  from: Date;
  now: Date;
  onPickDay: (day: Date) => void;
}) {
  const result = use(request);
  if ("error" in result) {
    return (
      <div>
        <h2 className="text-sm font-medium">
          <T>The calendar could not be read</T>
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{result.error}</p>
      </div>
    );
  }
  const { calendar, sources } = result.data;
  const problem = sources.find((source) => source.id === "calendar" && source.state !== "ok");
  return (
    <>
      {view === "week" ? (
        <>
          <WeekGrid events={calendar} from={from} now={now} />
          <WeekList events={calendar} from={from} now={now} />
        </>
      ) : (
        <MonthGrid events={calendar} month={from} now={now} onPickDay={onPickDay} />
      )}
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {[...new Set(calendar.flatMap((event) => event.calendarName ?? []))].map((name) => (
          <span key={name} className="flex items-center gap-1.5">
            <span className="ghost-source-mark h-3" data-source={calendarColor(name)} />
            {name}
          </span>
        ))}
        {problem?.detail ? <span className="basis-full">{problem.detail}</span> : null}
      </p>
    </>
  );
}

function weekdayName(day: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short" }).format(day);
}

/** Seven columns on a time axis; shown where there is room for them. */
function WeekGrid({
  events,
  from,
  now,
}: {
  events: readonly GhostCalendarEvent[];
  from: Date;
  now: Date;
}) {
  const locale = useLocale();
  const today = localDayKey(now);
  const days = Array.from({ length: 7 }, (_, index) => startOfDay(from, index));
  const placed = days.map((day) => placeDay(events, day));
  const firstHour = Math.min(8, ...placed.flat().map((span) => Math.floor(span.from / 60)));
  const lastHour = Math.max(20, ...placed.flat().map((span) => Math.ceil(span.to / 60)));
  const minutes = (lastHour - firstHour) * 60;
  const share = (value: number) => `${(value / minutes) * 100}%`;
  const nowMinutes = now.getHours() * 60 + now.getMinutes() - firstHour * 60;

  return (
    <div className="ghost-cal-week hidden @3xl:grid">
      <span />
      {days.map((day) => (
        <div
          key={day.getTime()}
          className={cn(
            "flex items-baseline gap-1.5 border-l border-border px-2 pb-2 text-xs text-muted-foreground",
            localDayKey(day) === today && "text-foreground",
          )}
        >
          {weekdayName(day, locale)}
          <span
            className={cn(
              "text-base text-foreground",
              localDayKey(day) === today && "font-semibold underline underline-offset-4",
            )}
          >
            {day.getDate()}
          </span>
        </div>
      ))}

      <span />
      {days.map((day) => (
        <div
          key={day.getTime()}
          className="flex min-h-2 flex-col gap-1 border-l border-border px-1 pb-2"
        >
          {eventsOnDay(events, day)
            .filter((event) => event.allDay)
            .map((event) => (
              <EventButton key={event.id} event={event} className="ghost-cal-event px-1.5 py-0.5">
                <span className="block truncate">{event.title}</span>
              </EventButton>
            ))}
        </div>
      ))}

      <div
        className="relative text-right text-xs text-muted-foreground"
        style={{ height: `calc(${lastHour - firstHour} * var(--ghost-cal-hour))` }}
      >
        {Array.from({ length: lastHour - firstHour }, (_, index) => (
          <span
            key={index}
            className="absolute right-2 -translate-y-1/2 whitespace-nowrap tabular-nums"
            style={{ top: share(index * 60) }}
          >
            {index === 0 ? null : formatTime(new Date(2000, 0, 1, firstHour + index))}
          </span>
        ))}
      </div>
      {days.map((day, index) => (
        <div key={day.getTime()} className="ghost-cal-day relative border-l border-border">
          {localDayKey(day) === today && nowMinutes > 0 && nowMinutes < minutes ? (
            <span
              className="pointer-events-none absolute inset-x-0 z-10 border-t border-info"
              style={{ top: share(nowMinutes) }}
            />
          ) : null}
          {placed[index]?.map((span) => (
            <EventButton
              key={span.event.id}
              event={span.event}
              className="ghost-cal-event absolute overflow-hidden px-1.5 py-1"
              style={{
                top: share(span.from - firstHour * 60),
                height: share(span.to - span.from),
                left: `${(span.lane / span.lanes) * 100}%`,
                width: `${100 / span.lanes}%`,
              }}
            >
              <span className="block truncate">{span.event.title}</span>
              <span className="block truncate text-muted-foreground tabular-nums">
                {formatTime(span.event.start)}
              </span>
            </EventButton>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The same week as a plain list, for a narrow window. */
function WeekList({
  events,
  from,
  now,
}: {
  events: readonly GhostCalendarEvent[];
  from: Date;
  now: Date;
}) {
  const locale = useLocale();
  const gt = useGT();
  const today = localDayKey(now);
  return (
    <ol className="flex flex-col @3xl:hidden">
      {Array.from({ length: 7 }, (_, index) => startOfDay(from, index)).map((day) => {
        const dayEvents = eventsOnDay(events, day);
        return (
          <li key={day.getTime()} className="flex gap-4 border-t border-border py-3">
            <span
              className={cn(
                "w-12 flex-none text-xs text-muted-foreground",
                localDayKey(day) === today && "font-semibold text-foreground",
              )}
            >
              {weekdayName(day, locale)}
              <span className="block text-base text-foreground">{day.getDate()}</span>
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              {dayEvents.length === 0 ? (
                <span className="text-sm text-muted-foreground">{"–"}</span>
              ) : (
                dayEvents.map((event) => (
                  <EventButton key={event.id} event={event} className="ghost-cal-event px-2 py-1.5">
                    <span className="flex gap-3">
                      <span className="w-16 flex-none text-muted-foreground tabular-nums">
                        {event.allDay ? gt`all day` : formatTime(event.start)}
                      </span>
                      <span className="min-w-0 truncate">{event.title}</span>
                    </span>
                  </EventButton>
                ))
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Six weeks; a day leads into its week. */
function MonthGrid({
  events,
  month,
  now,
  onPickDay,
}: {
  events: readonly GhostCalendarEvent[];
  month: Date;
  now: Date;
  onPickDay: (day: Date) => void;
}) {
  const locale = useLocale();
  const gt = useGT();
  const today = localDayKey(now);
  const first = startOfWeek(month);
  const days = Array.from({ length: 42 }, (_, index) => startOfDay(first, index));
  const fullDay = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
  return (
    <div className="grid flex-1 grid-cols-7 border-t border-l border-border">
      {days.slice(0, 7).map((day) => (
        <span
          key={day.getTime()}
          className="border-r border-b border-border px-2 py-1.5 text-xs text-muted-foreground"
        >
          {weekdayName(day, locale)}
        </span>
      ))}
      {days.map((day) => {
        const dayEvents = eventsOnDay(events, day);
        const outside = day.getMonth() !== month.getMonth();
        return (
          <button
            key={day.getTime()}
            type="button"
            aria-label={gt`${{ day: fullDay.format(day) }}, ${{ count: dayEvents.length }} entries`}
            className="flex min-h-16 min-w-0 cursor-pointer flex-col gap-1 border-r border-b border-border p-1.5 text-left text-xs outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset @3xl:min-h-24"
            onClick={() => onPickDay(day)}
          >
            <span
              className={cn(
                "text-sm",
                outside && "text-muted-foreground",
                localDayKey(day) === today && "font-semibold underline underline-offset-4",
              )}
            >
              {day.getDate()}
            </span>
            <span className="flex flex-wrap gap-1 @3xl:hidden">
              {dayEvents.slice(0, 4).map((event) => (
                <span
                  key={event.id}
                  className="ghost-source-mark h-3"
                  data-source={calendarColor(event.calendarName)}
                />
              ))}
            </span>
            {dayEvents.slice(0, MONTH_CELL_EVENTS).map((event) => (
              <span key={event.id} className="hidden w-full min-w-0 gap-1.5 @3xl:flex">
                <span
                  className="ghost-source-mark"
                  data-source={calendarColor(event.calendarName)}
                />
                <span className={cn("min-w-0 truncate", outside && "text-muted-foreground")}>
                  {event.allDay ? null : (
                    <span className="mr-1 text-muted-foreground tabular-nums">
                      {formatTime(event.start)}
                    </span>
                  )}
                  {event.title}
                </span>
              </span>
            ))}
            {dayEvents.length > MONTH_CELL_EVENTS ? (
              <span className="hidden text-muted-foreground @3xl:block">
                {gt`${{ count: dayEvents.length - MONTH_CELL_EVENTS }} more`}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** An entry that opens what the grid has no room for: full title, times, place, calendar. */
function EventButton({
  event,
  className,
  style,
  children,
}: {
  event: GhostCalendarEvent;
  className: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
  const lastDay = event.allDay ? startOfDay(new Date(event.end), -1) : new Date(event.end);
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-source={calendarColor(event.calendarName)}
            className={className}
            style={style}
          />
        }
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup width="sm" side="right" align="start">
        <PopoverTitle>{event.title}</PopoverTitle>
        <p className="mt-2 text-sm">
          {localDayKey(new Date(event.start)) === localDayKey(lastDay)
            ? day.format(new Date(event.start))
            : day.formatRange(new Date(event.start), lastDay)}
        </p>
        <p className="text-sm text-muted-foreground">
          {event.allDay ? gt`all day` : `${formatTime(event.start)} – ${formatTime(event.end)}`}
        </p>
        {event.location ? <p className="mt-2 text-sm">{event.location}</p> : null}
        {event.calendarName ? (
          <p className="mt-2 text-xs text-muted-foreground">{event.calendarName}</p>
        ) : null}
      </PopoverPopup>
    </Popover>
  );
}
