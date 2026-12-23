import type { GhostVaultReadResult } from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useRef, useState, type KeyboardEvent } from "react";

import { Button } from "../components/ui/button";
import { requestConfirmDialog } from "../confirmDialog";
import { dashboardSource } from "../dashboard/dashboardSource";
import { vaultSource } from "./vaultSource";

/**
 * The note's raw Markdown, frontmatter included, so what is not touched is saved byte for byte.
 * A save names the version it started from; if the file changed on disk meanwhile, the disk
 * text is shown next to the draft and nothing is overwritten until the user picks one.
 */
export function VaultEditor({
  note,
  onSaved,
  onCancel,
}: {
  note: GhostVaultReadResult;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(note.markdown);
  const [base, setBase] = useState({ version: note.version, markdown: note.markdown });
  const [disk, setDisk] = useState<GhostVaultReadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const released = useRef(false);
  const dirty = draft !== base.markdown;

  useBlocker({
    shouldBlockFn: async () =>
      dirty &&
      !released.current &&
      !(await (requestConfirmDialog(gt`Leave without saving? Your changes to this note are lost.`, {
        variant: "destructive",
      }) ?? Promise.resolve(false))),
  });

  const save = async (baseVersion: string) => {
    setSaving(true);
    setError(null);
    try {
      await vaultSource.save({ path: note.path, markdown: draft, baseVersion });
      released.current = true;
      onSaved();
    } catch (cause) {
      const current = await dashboardSource.vaultRead({ path: note.path }).catch(() => null);
      if (current !== null && current.version !== baseVersion) setDisk(current);
      else setError(cause instanceof Error ? cause.message : String(cause));
    }
    setSaving(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "s" && (event.metaKey || event.ctrlKey) && !event.altKey) {
      event.preventDefault();
      if (!saving && disk === null) void save(base.version);
    }
  };

  return (
    <div className="mt-5">
      <div className="sticky top-0 z-10 -mx-2 mb-3 flex items-center gap-2 bg-background/80 px-2 py-2 backdrop-blur-sm">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {dirty ? <T>Unsaved changes</T> : <T>No changes yet</T>}
        </p>
        <Button
          size="compact"
          variant="ghost"
          onClick={() => {
            released.current = true;
            onCancel();
          }}
        >
          {dirty ? <T>Discard</T> : <T>Close</T>}
        </Button>
        <Button
          size="compact"
          disabled={!dirty || saving || disk !== null}
          onClick={() => void save(base.version)}
        >
          {saving ? <T>Saving</T> : <T>Save</T>}
        </Button>
      </div>
      {error === null ? null : (
        <p role="alert" className="mb-3 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {disk === null ? null : (
        <section role="alert" className="ghost-pane mb-4 p-4">
          <h2 className="text-sm font-medium">
            <T>This note changed on disk after you opened it</T>
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              Nothing was saved. Your text is still in the editor; the version on disk is below.
            </T>
          </p>
          <pre className="mt-3 max-h-64 overflow-auto rounded-md bg-foreground/5 p-3 text-xs whitespace-pre-wrap">
            {disk.markdown}
          </pre>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="compact"
              variant="ghost"
              onClick={() => {
                setDraft(disk.markdown);
                setBase({ version: disk.version, markdown: disk.markdown });
                setDisk(null);
              }}
            >
              <T>Take the disk version</T>
            </Button>
            <Button
              size="compact"
              variant="destructive-outline"
              onClick={() => {
                setBase({ version: disk.version, markdown: disk.markdown });
                setDisk(null);
                void save(disk.version);
              }}
            >
              <T>Save mine over it</T>
            </Button>
          </div>
        </section>
      )}
      <textarea
        aria-label={gt`Markdown of ${{ title: note.title }}`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={onKeyDown}
        spellCheck
        autoFocus
        className="field-sizing-content block min-h-[60vh] w-full resize-none bg-transparent text-base leading-relaxed outline-none"
      />
    </div>
  );
}
