/**
 * Identity of T3 Setup, an unofficial T3 Code build. Everything that must differ from T3 Code lives
 * here. The name is only the first one: whoever installs it picks their own in the setup window.
 */
export const GHOST = {
  name: "T3 Setup",
  appId: "community.t3setup.app",
  scheme: "t3-setup",
  homeDirName: ".t3-setup",
  /** Electron profile in Application Support. Sharing T3 Code's would also share its single-instance lock. */
  profileDirName: "t3-setup",
  /** Sharing T3 Code's records would let one app stop the other's backend. */
  recoveryDirName: "t3-setup-recovery",
  /** The only icon source: replace this 1024px PNG and rebuild. */
  iconPng: "assets/ghost/icon-1024.png",
  /** Made from the PNG above, for the Windows program. */
  iconIco: "assets/ghost/icon.ico",
  updatesOff:
    "This app does not update itself. Download the new version from the same place you got this one.",
  notice:
    "An unofficial fork based on the T3 Code source code (MIT license). Not affiliated with, endorsed by or maintained by T3 Tools, Inc.",
} as const;

/** Puts the app's own name into a translation catalog, so upstream catalogs merge without conflicts. */
export function nameCatalog(catalog: unknown, name: string): unknown {
  const escaped = JSON.stringify(name).slice(1, -1);
  return JSON.parse(JSON.stringify(catalog).replace(/T3[ -]Code/g, () => escaped));
}
