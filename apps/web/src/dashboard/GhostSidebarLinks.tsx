import { Link, useLocation } from "@tanstack/react-router";
import { T } from "gt-react";

import ghostMark from "../assets/ghost-mark.png";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarMobile,
} from "../components/ui/sidebar";
import { usePrimarySettings } from "../hooks/useSettings";

/** The assistant's own places, above the thread search. What is switched off has no row. */
export function GhostSidebarLinks() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const calendar = usePrimarySettings((settings) => settings.ghost.features.calendar);
  const voice = usePrimarySettings((settings) => settings.ghost.features.voice);
  const report = usePrimarySettings((settings) => settings.ghost.features.report);
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const closeMobileSidebar = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <SidebarMenu className="mb-1">
      <SidebarMenuItem>
        {/* Home leads and Report closes the list, so the way back is not mistaken for the report. */}
        <SidebarMenuButton
          className="h-9 text-base font-medium text-foreground"
          isActive={pathname === "/dashboard"}
          render={<Link to="/dashboard" hash="" onClick={closeMobileSidebar} />}
        >
          <img
            src={ghostMark}
            alt=""
            draggable={false}
            data-ghost-logo="mark"
            className="-mx-1.5 -my-1 size-7 flex-none"
          />
          <span>
            <T>Home</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {calendar ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            className="h-7"
            isActive={pathname === "/calendar"}
            render={<Link to="/calendar" onClick={closeMobileSidebar} />}
          >
            <span aria-hidden className="ghost-glyph" data-glyph="calendar" />
            <span>
              <T>Calendar</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <SidebarMenuItem>
        <SidebarMenuButton
          className="h-7"
          isActive={pathname === "/vault"}
          render={<Link to="/vault" onClick={closeMobileSidebar} />}
        >
          <span aria-hidden className="ghost-glyph" data-glyph="vault" />
          <span>
            <T>Vault</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      <SidebarMenuItem>
        <SidebarMenuButton
          className="h-7"
          isActive={pathname === "/works"}
          render={<Link to="/works" onClick={closeMobileSidebar} />}
        >
          <span aria-hidden className="ghost-glyph" data-glyph="works" />
          <span>
            <T>Works</T>
          </span>
        </SidebarMenuButton>
      </SidebarMenuItem>
      {voice ? (
        <SidebarMenuItem>
          <SidebarMenuButton
            className="h-7"
            isActive={pathname === "/dictations"}
            render={<Link to="/dictations" onClick={closeMobileSidebar} />}
          >
            <span aria-hidden className="ghost-glyph" data-glyph="dictations" />
            <span>
              <T>Dictations</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      {report ? (
        <SidebarMenuItem>
          {/* Last night's report sits on the dashboard; this jumps straight to it. */}
          <SidebarMenuButton
            className="h-7"
            render={<Link to="/dashboard" hash="report" onClick={closeMobileSidebar} />}
          >
            <span aria-hidden className="ghost-glyph" data-glyph="report" />
            <span>
              <T>Report</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
    </SidebarMenu>
  );
}
