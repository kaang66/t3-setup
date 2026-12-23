import { useNavigate } from "@tanstack/react-router";
import type { MouseEvent } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { vaultLinkTarget, vaultMarkdown } from "./dashboard.logic";
import { dashboardSource } from "./dashboardSource";

/** Opens the note a wikilink names. A name that matches no title lands in the vault's search. */
function useOpenVaultNote() {
  const navigate = useNavigate();
  return (target: string) => {
    const wanted = target.toLowerCase();
    void dashboardSource.vaultSearch({ query: target, limit: 5 }).then(
      (hits) => {
        const hit = hits.find(
          (note) =>
            note.title.toLowerCase() === wanted ||
            note.path.toLowerCase() === wanted ||
            note.path.toLowerCase() === `${wanted}.md`,
        );
        return navigate({ to: "/vault", search: hit ? { note: hit.path } : { q: target } });
      },
      () => navigate({ to: "/vault", search: { q: target } }),
    );
  };
}

export function VaultMarkdown({ text, className }: { text: string; className?: string }) {
  const openNote = useOpenVaultNote();
  // Caught on the way down, before the markdown link treats `#vault:` as a heading on this page.
  const catchVaultLink = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    const target = vaultLinkTarget(anchor?.getAttribute("href"));
    if (target === null) return;
    event.preventDefault();
    event.stopPropagation();
    openNote(target);
  };
  return (
    <div className={className} onClickCapture={catchVaultLink}>
      <ChatMarkdown text={vaultMarkdown(text)} cwd={undefined} />
    </div>
  );
}
