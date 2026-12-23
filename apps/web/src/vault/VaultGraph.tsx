import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { noteTitleFromPath } from "../dashboard/dashboard.logic";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import { createChromeBeads } from "./chromeBeads";
import { ALPHA_MIN, createLayout, tick } from "./graphLayout";

const CLICK_SLOP = 4;
const LABEL_ZOOM = 1.4;
const MIN_ZOOM = 0.08;
const MAX_ZOOM = 6;

/** Half a star's height, never under 14 px on screen. */
const glintReach = (radius: number, zoom: number) => Math.max(radius * 2.6, 14 / zoom);
/** How many notes carry a star. */
const HUBS = 6;
const radiusOf = (degree: number) => 2.5 + Math.sqrt(degree) * 1.6;

/**
 * Notes as dots and links as lines. Runs the layout only while it settles or while a dot is
 * dragged, then draws again only on hover, pan and zoom.
 */
export function VaultGraph({
  paths,
  links,
  active,
  onOpen,
  className,
}: {
  paths: ReadonlyArray<string>;
  links: ReadonlyArray<readonly [number, number]>;
  active: string | null;
  onOpen: (path: string) => void;
  className?: string;
}) {
  const gt = useGT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const open = useEffectEvent(onOpen);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a canvas, its pointer input and an animation frame loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const layout = createLayout(paths.length, links);
    const titles = paths.map(noteTitleFromPath);
    const activeIndex = active === null ? -1 : paths.indexOf(active);
    const neighbours = paths.map(() => [] as number[]);
    for (const [a, b] of links) {
      neighbours[a]!.push(b);
      neighbours[b]!.push(a);
    }

    // The notes most others link to: they carry a star and always show their name.
    const hubs = new Set(
      paths
        .map((_, index) => index)
        .filter((index) => layout.degree[index]! >= 8)
        .toSorted((a, b) => layout.degree[b]! - layout.degree[a]!)
        .slice(0, HUBS),
    );
    const chrome = {
      dark: createChromeBeads(true),
      light: createChromeBeads(false),
    };

    const view = { zoom: 1, x: 0, y: 0, moved: false, width: 0, height: 0 };
    let hovered = -1;
    let frame = 0;

    const fit = () => {
      if (paths.length === 0 || view.width === 0) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < layout.count; i++) {
        minX = Math.min(minX, layout.x[i]!);
        maxX = Math.max(maxX, layout.x[i]!);
        minY = Math.min(minY, layout.y[i]!);
        maxY = Math.max(maxY, layout.y[i]!);
      }
      const pad = 40;
      view.zoom = Math.min(
        2,
        (view.width - pad * 2) / Math.max(maxX - minX, 1),
        (view.height - pad * 2) / Math.max(maxY - minY, 1),
      );
      view.x = view.width / 2 - ((minX + maxX) / 2) * view.zoom;
      view.y = view.height / 2 - ((minY + maxY) / 2) * view.zoom;
    };

    const draw = () => {
      const style = getComputedStyle(canvas);
      const ink = style.getPropertyValue("--foreground").trim() || "#888";
      const quiet = style.getPropertyValue("--muted-foreground").trim() || "#888";
      const accent = style.getPropertyValue("--primary").trim() || ink;
      const ratio = window.devicePixelRatio || 1;
      const root = document.documentElement;
      // A theme of its own keeps plain dots in its own colors.
      const metal =
        root.dataset.themeId === undefined
          ? chrome[root.classList.contains("dark") ? "dark" : "light"]
          : null;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, view.width, view.height);
      context.setTransform(
        ratio * view.zoom,
        0,
        0,
        ratio * view.zoom,
        ratio * view.x,
        ratio * view.y,
      );
      const lit = hovered === -1 ? null : new Set([hovered, ...neighbours[hovered]!]);
      const lineWidth = 1 / view.zoom;

      context.lineWidth = lineWidth;
      context.strokeStyle = quiet;
      context.globalAlpha = lit ? 0.08 : metal ? 0.2 : 0.28;
      context.beginPath();
      for (let l = 0; l < layout.links.length; l += 2) {
        const a = layout.links[l]!;
        const b = layout.links[l + 1]!;
        context.moveTo(layout.x[a]!, layout.y[a]!);
        context.lineTo(layout.x[b]!, layout.y[b]!);
      }
      context.stroke();
      if (lit) {
        context.globalAlpha = 0.85;
        context.strokeStyle = accent;
        context.lineWidth = lineWidth * 1.5;
        context.beginPath();
        for (const other of neighbours[hovered]!) {
          context.moveTo(layout.x[hovered]!, layout.y[hovered]!);
          context.lineTo(layout.x[other]!, layout.y[other]!);
        }
        context.stroke();
      }

      for (let i = 0; i < layout.count; i++) {
        const highlighted = i === activeIndex || i === hovered;
        context.globalAlpha = lit && !lit.has(i) ? 0.2 : 1;
        const radius = radiusOf(layout.degree[i]!);
        if (metal) {
          const x = layout.x[i]!;
          const y = layout.y[i]!;
          context.drawImage(metal.bead, x - radius, y - radius, radius * 2, radius * 2);
          if (highlighted || hubs.has(i)) {
            const reach = glintReach(radius, view.zoom);
            context.drawImage(metal.glint, x - reach, y - reach, reach * 2, reach * 2);
          }
          continue;
        }
        context.fillStyle = highlighted ? accent : lit?.has(i) ? ink : quiet;
        context.beginPath();
        context.arc(layout.x[i]!, layout.y[i]!, radius, 0, Math.PI * 2);
        context.fill();
      }

      // Labels at a fixed screen size: all of them once zoomed in, else the hovered neighbourhood.
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.font = `11px ${style.fontFamily}`;
      context.textAlign = "center";
      context.textBaseline = "top";
      context.lineJoin = "round";
      context.lineWidth = 4;
      context.strokeStyle = style.getPropertyValue("--background").trim() || "transparent";
      context.fillStyle = ink;
      // A hub's neighbours stay unnamed until zoomed in, or their labels pile up.
      const nameNeighbours =
        hovered !== -1 && (neighbours[hovered]!.length <= 24 || view.zoom >= LABEL_ZOOM);
      for (let i = 0; i < layout.count; i++) {
        const always = view.zoom >= LABEL_ZOOM || i === activeIndex || hubs.has(i);
        if (lit ? !lit.has(i) || (i !== hovered && !nameNeighbours) : !always) continue;
        const sx = layout.x[i]! * view.zoom + view.x;
        const radius = radiusOf(layout.degree[i]!);
        const starred = metal && (i === activeIndex || i === hovered || hubs.has(i));
        const below = starred ? glintReach(radius, view.zoom) * 0.9 : radius;
        const sy = (layout.y[i]! + below) * view.zoom + view.y + 3;
        if (sx < -100 || sx > view.width + 100 || sy < -20 || sy > view.height + 20) continue;
        context.globalAlpha = lit && i !== hovered ? 0.75 : 1;
        // A rim in the page's color keeps a name readable over the links behind it.
        context.strokeText(titles[i]!, sx, sy);
        context.fillText(titles[i]!, sx, sy);
      }
      context.globalAlpha = 1;
    };

    const step = () => {
      frame = 0;
      tick(layout);
      if (!view.moved) fit();
      draw();
      if (layout.alpha > ALPHA_MIN || layout.pinned !== -1) frame = requestAnimationFrame(step);
    };
    const redraw = () => {
      if (frame === 0)
        frame = requestAnimationFrame(() => {
          frame = 0;
          draw();
        });
    };
    const reheat = (alpha: number) => {
      layout.alpha = Math.max(layout.alpha, alpha);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(step);
    };

    const stopResize = observeResize(canvas, () => {
      const ratio = window.devicePixelRatio || 1;
      view.width = canvas.clientWidth;
      view.height = canvas.clientHeight;
      canvas.width = Math.round(view.width * ratio);
      canvas.height = Math.round(view.height * ratio);
      if (!view.moved) fit();
      draw();
    });

    const toWorld = (event: { clientX: number; clientY: number }) => {
      const box = canvas.getBoundingClientRect();
      return {
        x: (event.clientX - box.left - view.x) / view.zoom,
        y: (event.clientY - box.top - view.y) / view.zoom,
      };
    };
    const nodeAt = (event: { clientX: number; clientY: number }) => {
      const point = toWorld(event);
      let best = -1;
      let bestDistance = Infinity;
      for (let i = 0; i < layout.count; i++) {
        const distance = Math.hypot(layout.x[i]! - point.x, layout.y[i]! - point.y);
        // A few pixels of slack around small dots.
        if (distance < radiusOf(layout.degree[i]!) + 4 / view.zoom && distance < bestDistance) {
          best = i;
          bestDistance = distance;
        }
      }
      return best;
    };

    let press: {
      node: number;
      x: number;
      y: number;
      viewX: number;
      viewY: number;
      far: boolean;
    } | null = null;
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      press = {
        node: nodeAt(event),
        x: event.clientX,
        y: event.clientY,
        viewX: view.x,
        viewY: view.y,
        far: false,
      };
    };
    const onMove = (event: PointerEvent) => {
      if (!press) {
        const next = nodeAt(event);
        if (next !== hovered) {
          hovered = next;
          canvas.style.cursor = next === -1 ? "grab" : "pointer";
          redraw();
        }
        return;
      }
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      if (!press.far && Math.hypot(dx, dy) < CLICK_SLOP) return;
      press.far = true;
      if (press.node === -1) {
        view.moved = true;
        view.x = press.viewX + dx;
        view.y = press.viewY + dy;
        canvas.style.cursor = "grabbing";
        redraw();
        return;
      }
      const point = toWorld(event);
      layout.pinned = press.node;
      layout.x[press.node] = point.x;
      layout.y[press.node] = point.y;
      view.moved = true;
      reheat(0.3);
    };
    const onUp = (event: PointerEvent) => {
      if (!press) return;
      const { node, far } = press;
      press = null;
      layout.pinned = -1;
      canvas.style.cursor = hovered === -1 ? "grab" : "pointer";
      if (!far && node !== -1 && event.type === "pointerup") open(paths[node]!);
    };
    const onLeave = () => {
      if (press || hovered === -1) return;
      hovered = -1;
      redraw();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = canvas.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const zoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, view.zoom * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002))),
      );
      view.x = px - ((px - view.x) / view.zoom) * zoom;
      view.y = py - ((py - view.y) / view.zoom) * zoom;
      view.zoom = zoom;
      view.moved = true;
      redraw();
    };
    const onDoubleClick = () => {
      view.moved = false;
      fit();
      redraw();
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDoubleClick);
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      stopResize();
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDoubleClick);
    };
  }, [paths, links, active]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={gt`Graph of ${{ count: paths.length }} notes and their links`}
      className={cn("block size-full cursor-grab touch-none", className)}
    />
  );
}
