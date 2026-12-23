import { cn } from "~/lib/utils";

export type ChatStatusMarkState = "working" | "done";

/**
 * The app's chat status, larger than the plain status dot: a ring with a beating core while the
 * agent works, a green check once its turn is done. Callers put the words in a tooltip or beside it.
 */
export function ChatStatusMark({
  state,
  label,
  className,
}: {
  readonly state: ChatStatusMarkState;
  /** Omit when the words sit beside the mark; it is then hidden from screen readers. */
  readonly label?: string | undefined;
  readonly className?: string;
}) {
  const a11y = label === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": label };
  if (state === "working") {
    return (
      <svg {...a11y} viewBox="0 0 12 12" className={cn("size-3 shrink-0 text-info", className)}>
        <circle cx="6" cy="6" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle
          cx="6"
          cy="6"
          r="2.6"
          fill="currentColor"
          className="motion-safe:animate-status-pulse"
        />
      </svg>
    );
  }
  return (
    <svg {...a11y} viewBox="0 0 12 12" className={cn("size-3 shrink-0 text-success", className)}>
      <circle cx="6" cy="6" r="6" fill="currentColor" />
      <path
        d="M3.4 6.2 5.2 8 8.7 4.3"
        fill="none"
        stroke="var(--sidebar, #0d0f12)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
