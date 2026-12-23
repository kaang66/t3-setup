import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { contextTone } from "./ThreadDetailsUsage";

/** The context always in sight next to the send button, measured against auto-compaction. */
export function ComposerContextMeter({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const threshold = usage.autoCompactThreshold ?? null;
  const limit = threshold !== null && threshold > 0 ? threshold : (usage.maxTokens ?? null);
  const percent =
    limit !== null && limit > 0
      ? Math.min(100, Math.round((usage.usedTokens / limit) * 100))
      : null;
  const tone = contextTone(usage.usedTokens, threshold, usage.usedPercentage ?? null);
  const used = formatContextWindowTokens(usage.usedTokens, locale);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            data-ghost-context-meter={tone ?? "ok"}
            aria-label={
              percent !== null ? gt`Context ${{ percent }}% full` : gt`Context ${{ used }}`
            }
            className={cn(
              "shrink-0 cursor-default select-none px-1 text-2xs tabular-nums",
              tone === "error"
                ? "text-error-foreground"
                : tone === "warning"
                  ? "text-warning-foreground"
                  : "text-muted-foreground",
            )}
          />
        }
      >
        {percent !== null ? (
          <>
            <span className="@max-md/composer-footer:hidden">{used} · </span>
            {percent}%
          </>
        ) : (
          used
        )}
      </TooltipTrigger>
      <TooltipPopup>
        <span className="flex max-w-64 flex-col gap-0.5">
          <span>
            {gt`Context: ${{ used }} of ${{ max: formatContextWindowTokens(usage.maxTokens ?? null, locale) }} tokens`}
          </span>
          {threshold !== null && threshold > 0 ? (
            <span className="text-muted-foreground">
              {formatContextWindowCompactionMessage(threshold, m, locale)}
            </span>
          ) : null}
        </span>
      </TooltipPopup>
    </Tooltip>
  );
}
