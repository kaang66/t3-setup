import { useEffect, useRef } from "react";

/**
 * The ground behind the home page and, with `bare`, behind a chat. The plain look leaves it dark;
 * the user's own look puts its picture there, which follows the pointer a little.
 */
export function GhostStage({ bare = false }: { bare?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window listener writes the pointer into two CSS variables
  useEffect(() => {
    const follow = (event: PointerEvent) => {
      const element = stage.current;
      if (!element || event.pointerType !== "mouse") return;
      element.style.setProperty("--px", String((event.clientX / window.innerWidth) * 2 - 1));
      element.style.setProperty("--py", String((event.clientY / window.innerHeight) * 2 - 1));
    };
    window.addEventListener("pointermove", follow, { passive: true });
    return () => window.removeEventListener("pointermove", follow);
  }, []);
  return (
    <div ref={stage} className="ghost-stage" data-bare={bare || undefined} aria-hidden="true">
      <span className="ghost-stage-swirl" />
    </div>
  );
}
