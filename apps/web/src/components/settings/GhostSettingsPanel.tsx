import {
  DEFAULT_SERVER_SETTINGS,
  type GhostModus,
  type TresorLernenErgebnis,
  type TresorSeite,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { usePrimarySettings, useUpdatePrimarySettings } from "~/hooks/useSettings";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../../state/environments";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import {
  GHOST_ROLLEN_TREIBER,
  type GhostRollenTreiber,
  chefAuswahl,
  chefWechsel,
  chefModelle,
  LEADER_NAMES,
} from "./ghostSettings.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

// shortcut: edits the primary machine only, because the assistant runs on one Mac; switch to scoped settings once more machines join.

const ROLLEN_NAMEN: Record<GhostRollenTreiber, string> = {
  claudeAgent: "Claude",
  codex: "ChatGPT",
  antigravity: "Gemini",
  cursor: "Grok",
};

const MAX_TEXT = 300;

export function GhostSettingsPanel() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection id="ghost-modus" title={gt`Who leads`} hideTitle>
        <ModusRow />
        <SetupRow />
        <TonGrokRow />
      </SettingsSection>
      <SettingsSection
        id="ghost-rollen"
        title={gt`Roles`}
        description={gt`What each AI is there for. Every AI reads these with each message.`}
      >
        {GHOST_ROLLEN_TREIBER.map((treiber) => (
          <RolleRow key={treiber} treiber={treiber} />
        ))}
      </SettingsSection>
      {window.desktopBridge?.tresor ? <TresorSection tresor={window.desktopBridge.tresor} /> : null}
    </SettingsPageContainer>
  );
}

function useGhostProviders() {
  const environmentId = usePrimaryEnvironmentId();
  const providersByEnvironment = useEnvironmentProviders();
  const providers = environmentId ? providersByEnvironment.get(environmentId) : undefined;
  return deriveProviderInstanceEntries(providers ?? []);
}

/** Name, functions and AIs are changed where they were chosen: in the setup window. */
function SetupRow() {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <SettingsRow
      title={gt`Setup`}
      description={gt`Change the name, the functions or who can lead.`}
      control={
        <Button size="sm" variant="outline" onClick={() => void navigate({ to: "/welcome" })}>
          {gt`Open setup`}
        </Button>
      }
    />
  );
}

function ModusRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const modus = usePrimarySettings((settings) => settings.ghost.modus);
  const chosen = usePrimarySettings((settings) => settings.ghost.leaders);
  const leaders = chosen.includes(modus) ? chosen : [modus, ...chosen];
  const defaultModel = usePrimarySettings((settings) => settings.defaultModelSelection);
  const eigeneProjekte = usePrimarySettings(
    (settings) =>
      Object.values(settings.projectSettingsOverrides).filter(
        (override) => override.defaultModelSelection != null,
      ).length,
  );
  const updateSettings = useUpdatePrimarySettings();
  const entries = useGhostProviders();
  const grok = chefModelle("grok", entries);

  const umschalten = (neu: GhostModus) => {
    if (neu === modus) return;
    if (!chefAuswahl(neu, entries)) {
      toastManager.add({
        type: "warning",
        title: gt`${{ name: LEADER_NAMES[neu] }} is not set up yet`,
        description: gt`It is chosen already. Sign in under Settings → Providers to chat with it.`,
      });
    }
    updateSettings(chefWechsel(neu, entries, defaultModel));
  };

  return (
    <SettingsRow
      {...searchableSetting("ghost-modus")}
      description={
        <>
          {gt`${{ name: LEADER_NAMES[modus] }} plans and hands work to the others.`}{" "}
          {gt`Applies to new chats.`}
          {eigeneProjekte > 0
            ? ` ${gt`${{ count: eigeneProjekte }} projects pick their own AI and keep it.`}`
            : null}
        </>
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div role="radiogroup" aria-label={gt`Who leads`} className="flex gap-1">
            {leaders.map((wert) => (
              <Button
                key={wert}
                role="radio"
                aria-checked={modus === wert}
                size="sm"
                variant={modus === wert ? "default" : "outline"}
                onClick={() => umschalten(wert)}
              >
                {LEADER_NAMES[wert]}
              </Button>
            ))}
          </div>
          {modus === "grok" && grok ? (
            <Select
              value={defaultModel?.instanceId === grok.entry.instanceId ? defaultModel.model : null}
              onValueChange={(model) => {
                if (model === null) return;
                const auswahl = chefAuswahl("grok", entries, model);
                if (auswahl) updateSettings({ defaultModelSelection: auswahl });
              }}
            >
              <SelectTrigger size="sm" className="w-40" aria-label={gt`Grok model`}>
                <SelectValue>
                  {(slug: string | null) =>
                    grok.models.find((model) => model.slug === slug)?.name ?? gt`Grok model`
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {grok.models.map((model) => (
                  <SelectItem key={model.slug} hideIndicator value={model.slug}>
                    {model.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </div>
      }
    />
  );
}

/** Saves on blur, so typing does not write the settings file on every key. Keyed on `wert` by callers so a saved value resets the draft. */
function GhostText({
  wert,
  standard,
  label,
  speichern,
  mehrzeilig = false,
}: {
  wert: string;
  standard: string;
  label: string;
  speichern: (text: string) => void;
  mehrzeilig?: boolean;
}) {
  const gt = useGT();
  const [text, setText] = useState(wert);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed !== wert) speichern(trimmed);
  };
  return (
    <div className="flex w-full items-start gap-2 sm:w-96">
      <Textarea
        value={text}
        maxLength={MAX_TEXT}
        placeholder={gt`No role`}
        aria-label={label}
        rows={mehrzeilig ? 2 : 1}
        onBlur={commit}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (mehrzeilig || event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          commit();
        }}
      />
      {wert !== standard ? (
        <Button size="sm" variant="ghost" onClick={() => speichern(standard)}>
          <T>Reset</T>
        </Button>
      ) : null}
    </div>
  );
}

function RolleRow({ treiber }: { treiber: GhostRollenTreiber }) {
  const gt = useGT();
  const rolle = usePrimarySettings((settings) => settings.ghost.rollen[treiber]) ?? "";
  const updateSettings = useUpdatePrimarySettings();
  const name = ROLLEN_NAMEN[treiber];
  return (
    <SettingsRow
      id={`ghost-rolle-${treiber}`}
      title={name}
      control={
        <GhostText
          key={rolle}
          wert={rolle}
          standard={DEFAULT_SERVER_SETTINGS.ghost.rollen[treiber]}
          label={gt`Role of ${{ name }}`}
          speichern={(text) => updateSettings({ ghost: { rollen: { [treiber]: text } } })}
        />
      }
    />
  );
}

function TonGrokRow() {
  const gt = useGT();
  const modus = usePrimarySettings((settings) => settings.ghost.modus);
  const ton = usePrimarySettings((settings) => settings.ghost.tonGrok);
  const updateSettings = useUpdatePrimarySettings();
  if (modus !== "grok") return null;
  return (
    <SettingsRow
      id="ghost-ton-grok"
      title={gt`Grok's tone`}
      description={gt`Only while Grok leads. Sending, buying and deleting still wait for your yes.`}
      control={
        <GhostText
          mehrzeilig
          key={ton}
          wert={ton}
          standard={DEFAULT_SERVER_SETTINGS.ghost.tonGrok}
          label={gt`Grok's tone`}
          speichern={(text) => updateSettings({ ghost: { tonGrok: text } })}
        />
      }
    />
  );
}

type Tresor = NonNullable<NonNullable<typeof window.desktopBridge>["tresor"]>;

function TresorSection({ tresor }: { tresor: Tresor }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const environmentId = usePrimaryEnvironmentId();
  const [seiten, setSeiten] = useState<readonly TresorSeite[] | null>(null);
  const [adresse, setAdresse] = useState("");
  const [lernt, setLernt] = useState(false);

  const fehler = (error: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`The vault could not be read or saved`,
      description: error instanceof Error ? error.message : String(error),
    });

  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault list once from the desktop main process, which lives outside React
  useEffect(() => {
    tresor
      .liste()
      .then(setSeiten, (error: unknown) =>
        setLadeFehler(error instanceof Error ? error.message : String(error)),
      );
  }, [tresor]);

  const ergebnisText = (
    status: TresorLernenErgebnis["status"],
  ): { readonly title: string; readonly description?: string } | null => {
    switch (status) {
      case "abgebrochen":
        return { title: gt`Window closed before signing in. Nothing was saved.` };
      case "gesperrt":
        return { title: gt`Payment and main accounts are never stored.` };
      case "ungueltig":
        return { title: gt`Enter an https address.` };
      case "nicht-verfuegbar":
        return { title: gt`The macOS keychain is not available.` };
      case "google-abgelehnt":
        return {
          title: gt`Google does not allow signing in from this window`,
          description: gt`Set a password on the site itself, usually under “Forgot password”. Then save the site here with your email and that password.`,
        };
      case "nicht-bestaetigt":
        return {
          title: gt`It is unclear whether you are signed in`,
          description: gt`Try again with the address of a page you only see when signed in, such as your messages.`,
        };
      case "gemerkt":
        return null;
    }
  };

  const lernen = async (ziel: string) => {
    if (!environmentId || ziel === "") return;
    setLernt(true);
    try {
      const ergebnis = await tresor.lernen({ environmentId, adresse: ziel });
      const text = ergebnisText(ergebnis.status);
      if (ergebnis.status === "gemerkt") {
        setAdresse("");
        toastManager.add({
          type: "success",
          title: gt`${{ name: ergebnis.seite?.name ?? "" }} is saved`,
          description: ergebnis.seite?.sitzungAdresse
            ? gt`The app keeps the sign-in, not a password.`
            : gt`You can close the sign-in window.`,
        });
      } else if (text) {
        toastManager.add({ type: "error", ...text });
      }
      setSeiten(await tresor.liste());
    } catch (error) {
      fehler(error);
    }
    setLernt(false);
  };

  const loeschen = async (seite: TresorSeite) => {
    const ok = await requestConfirmDialog(gt`Remove ${{ name: seite.name }} from the vault?`, {
      variant: "destructive",
    });
    if (ok !== true) return;
    tresor.loeschen(seite.id).then(setSeiten, fehler);
  };

  return (
    <SettingsSection
      id="ghost-tresor"
      title={gt`Sign-in vault`}
      description={gt`Signs AIs in for you. They never see a username or password, only whether it worked. Banks and payment sites are never saved.`}
    >
      <SettingsRow
        {...searchableSetting("ghost-tresor")}
        description={
          lernt
            ? gt`Sign in in the window that just opened. If it closes and opens again after you click Google, click Google once more.`
            : gt`Opens a window. Sign in there once and it is remembered. For sites with Google sign-in, enter a page you only see when signed in, such as your messages.`
        }
        control={
          <form
            className="flex w-full gap-2 sm:w-96"
            onSubmit={(event) => {
              event.preventDefault();
              void lernen(adresse.trim());
            }}
          >
            <Input
              type="url"
              inputMode="url"
              placeholder="https://campus.example.org"
              aria-label={gt`Site address`}
              value={adresse}
              disabled={lernt}
              onChange={(event) => setAdresse(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={lernt || adresse.trim() === ""}>
              {lernt ? <T>Waiting…</T> : <T>Sign in and remember</T>}
            </Button>
          </form>
        }
      />
      {ladeFehler ? (
        <SettingsRow
          id="ghost-tresor-fehler"
          title={gt`The vault could not be read or saved`}
          description={ladeFehler}
        />
      ) : seiten === null ? null : seiten.length === 0 ? (
        <SettingsRow
          id="ghost-tresor-leer"
          title={gt`No sites yet`}
          description={gt`Add the first one above.`}
        />
      ) : (
        seiten.map((seite) => (
          <SettingsRow
            key={seite.id}
            id={`ghost-tresor-${seite.id}`}
            title={seite.name}
            description={
              seite.status === "abgelaufen"
                ? gt`The site signed you out. Sign in again so AIs can use it.`
                : seite.status === "pausiert"
                  ? gt`Paused. AIs cannot sign in here until you turn it back on.`
                  : seite.zuletztAngemeldet
                    ? gt`Last signed in ${{ zeit: new Date(seite.zuletztAngemeldet).toLocaleString() }}`
                    : gt`Not used yet`
            }
            control={
              <div className="flex items-center gap-2">
                {seite.sitzungAdresse ? (
                  <Button
                    size="sm"
                    variant={seite.status === "abgelaufen" ? "default" : "outline"}
                    disabled={lernt}
                    onClick={() => void lernen(seite.sitzungAdresse ?? "")}
                  >
                    <T>Sign in again</T>
                  </Button>
                ) : (
                  <Switch
                    checked={seite.status === "frei"}
                    aria-label={gt`Allow AIs to sign in to ${{ name: seite.name }}`}
                    onCheckedChange={(frei) =>
                      tresor
                        .freigeben({ id: seite.id, frei: Boolean(frei) })
                        .then(setSeiten, fehler)
                    }
                  />
                )}
                <Button size="sm" variant="ghost" onClick={() => void loeschen(seite)}>
                  <T>Remove</T>
                </Button>
              </div>
            }
          />
        ))
      )}
    </SettingsSection>
  );
}
