import { useEffect, useRef } from "react";

import { observeResize } from "~/lib/observeResize";

import { createDots, type Dots, pulse, stepDots } from "./sendDots.logic";

/** How far the dots reach past the button, in px. dashboard.css insets the canvas by the same. */
const BLEED = 10;

/**
 * The send key as a field of glowing dots that part around the pointer. Draws only while something moves; at rest it is a still picture.
 */
export function SendDots() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a canvas drawn from pointer and size events until unmount
  useEffect(() => {
    const canvas = canvasRef.current;
    const button = canvas?.parentElement;
    const context = canvas?.getContext("2d");
    if (!canvas || !button || !context) return;

    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    const pointer = { x: 0, y: 0, inside: false };
    let dots: Dots | null = null;
    let frame = 0;
    let fadeUntil = 0;

    const draw = () => {
      frame = 0;
      if (!dots) return;
      const moving = stepDots(dots, pointer.inside && !calm.matches ? pointer : null);
      const { width, height } = canvas;
      const scale = window.devicePixelRatio;
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(canvas).color;
      for (let index = 0; index < dots.count; index++) {
        const lift = Math.hypot(
          dots.x[index]! - dots.homeX[index]!,
          dots.y[index]! - dots.homeY[index]!,
        );
        context.globalAlpha = Math.min(1, dots.light[index]! + lift * 0.09);
        context.fillRect(dots.x[index]!, dots.y[index]!, 1.35, 1.35);
      }
      if (moving || performance.now() < fadeUntil) start();
    };
    const start = () => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };

    const stopResize = observeResize(canvas, () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      canvas.width = width * window.devicePixelRatio;
      canvas.height = height * window.devicePixelRatio;
      // A theme of its own hides the canvas; it then has no size and nothing to draw.
      dots = width === 0 ? null : createDots(width, height, BLEED);
      start();
    });

    const move = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      pointer.x = event.clientX - box.left;
      pointer.y = event.clientY - box.top;
      pointer.inside = true;
      start();
    };
    const leave = () => {
      pointer.inside = false;
      start();
    };
    // The colour fades in CSS: another leader, or the first word that makes the task sendable.
    // The picture follows it to the end, with one pulse from the middle.
    const fade = () => {
      fadeUntil = performance.now() + 400;
      if (dots && !calm.matches) {
        pulse(dots, canvas.clientWidth / 2, canvas.clientHeight / 2);
      }
      start();
    };
    button.addEventListener("pointermove", move);
    button.addEventListener("pointerleave", leave);
    canvas.addEventListener("transitionrun", fade);

    return () => {
      cancelAnimationFrame(frame);
      stopResize();
      button.removeEventListener("pointermove", move);
      button.removeEventListener("pointerleave", leave);
      canvas.removeEventListener("transitionrun", fade);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden className="ghost-send-dots" />;
}
