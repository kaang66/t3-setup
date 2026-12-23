import type { DesktopAppBranding } from "@t3tools/contracts";
import { GHOST } from "@t3tools/shared/ghost";
import { resolveHostedAppChannelLabel, resolveWebAppStageLabel } from "./branding.logic";

function readInjectedDesktopAppBranding(): DesktopAppBranding | null {
  if (typeof window === "undefined") {
    return null;
  }

  return window.desktopBridge?.getAppBranding() ?? null;
}

const injectedDesktopAppBranding = readInjectedDesktopAppBranding();
const hostedAppChannel = import.meta.env.VITE_HOSTED_APP_CHANNEL?.trim().toLowerCase();

export const HOSTED_APP_CHANNEL =
  hostedAppChannel === "latest" || hostedAppChannel === "nightly" ? hostedAppChannel : null;
export const HOSTED_APP_CHANNEL_LABEL = resolveHostedAppChannelLabel(HOSTED_APP_CHANNEL);

const APP_NAME_STORAGE_KEY = "app:name";

/** The name the user gave the app. The server keeps it; this copy is there before the server is. */
export const APP_BASE_NAME = readAppName();

function readAppName(): string {
  try {
    return window.localStorage.getItem(APP_NAME_STORAGE_KEY)?.trim() || GHOST.name;
  } catch {
    return GHOST.name;
  }
}

/** Keeps the copy in step with the saved name; the page reloads because the name is read once. */
export function syncAppName(saved: string) {
  if ((saved.trim() || GHOST.name) === APP_BASE_NAME) return;
  try {
    window.localStorage.setItem(APP_NAME_STORAGE_KEY, saved.trim());
  } catch {
    return;
  }
  // After a page change the new address is written a moment later; a reload must not overtake it.
  if (readAppName() !== APP_BASE_NAME) setTimeout(() => window.location.reload(), 50);
}

export const APP_STAGE_LABEL =
  injectedDesktopAppBranding?.stageLabel ??
  resolveWebAppStageLabel({
    hostedAppChannel: HOSTED_APP_CHANNEL,
    development: import.meta.env.DEV,
  });
export const APP_DISPLAY_NAME = APP_BASE_NAME;
export const APP_VERSION = import.meta.env.APP_VERSION || "0.0.0";
export const DESKTOP_DOWNLOAD_URL = "https://t3.codes/download";
// Redirects to the App Store or Google Play to match the phone that opens it.
export const MOBILE_APP_URL = "https://t3.codes/mobile";
