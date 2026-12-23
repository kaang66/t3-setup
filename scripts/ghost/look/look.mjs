// oxlint-disable t3code/namespace-node-imports, t3code/no-global-process-runtime -- a standalone tool that runs outside the repo with nothing but Node
// The picture tool behind a user's own look, for Windows. Same commands and results as look.swift;
// the pictures are worked on in a hidden Microsoft Edge, which every Windows has.
//   look draft <Look folder> <passes folder> <initial> <photo> [photo]   a whole first look
//   look palette <photo>                              its main colors with weights
//   look cutout <photo> <out.png>                     the subject without its background
//   look crop <photo> <out> <w> <h> [x y zoom dim blur]   x/y 0...1 = center of the crop
//   look paint <pass.png> <photo> <out.png> [mark accent] [x y zoom]   photo as material
//   look icon <art.png> <ground photo or #hex> <out.png>  1024 px app icon
//   look ico <icon.png> <out.ico>                    a Windows icon in all its sizes
//   look render <page.html> <out.png> <w> <h> [wait seconds]   HTML to PNG, transparent ground
//   look preview <Look folder> <out folder>           the app wearing the look
import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

const here = import.meta.dirname;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A time limit that does not keep the finished tool running. */
const limit = (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref());

/** Runs inside the browser page; nothing outside of it is visible here. */
function studio() {
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const gamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const lch = ([r0, g0, b0]) => {
    const [r, g, b] = [linear(r0), linear(g0), linear(b0)];
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return {
      l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      c: Math.hypot(a, bb),
      h: Math.atan2(bb, a),
    };
  };
  const rgb = (c) => {
    const [a, b] = [c.c * Math.cos(c.h), c.c * Math.sin(c.h)];
    const l = (c.l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (c.l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (c.l - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const fit = (v) => gamma(Math.min(1, Math.max(0, v)));
    return [
      fit(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      fit(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      fit(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    ];
  };
  const hex = (c) =>
    `#${c
      .map((v) =>
        Math.floor(v * 255 + 0.5)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  const color = (text) => {
    const digits = text.replace(/^#/, "");
    if (!/^[0-9a-f]{6}$/i.test(digits)) throw new Error(`${text} is no #rrggbb color`);
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16) / 255);
  };
  const contrast = (a, b) => {
    const light = (c) => 0.2126 * linear(c[0]) + 0.7152 * linear(c[1]) + 0.0722 * linear(c[2]);
    const [x, y] = [light(a), light(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };

  const canvas = (w, h) => {
    const one = new OffscreenCanvas(Math.round(w), Math.round(h));
    const to = one.getContext("2d", { willReadFrequently: true });
    to.imageSmoothingQuality = "high";
    return [one, to];
  };
  const bytes = (base64) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const text64 = (data) => {
    let out = "";
    for (let i = 0; i < data.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
    }
    return btoa(out);
  };
  const load = async (base64) => createImageBitmap(new Blob([bytes(base64)]));
  const save = async (one, kind) => {
    const blob = await one.convertToBlob(
      kind === "jpg" ? { type: "image/jpeg", quality: 0.86 } : { type: "image/png" },
    );
    return text64(new Uint8Array(await blob.arrayBuffer()));
  };
  const pixels = (one) =>
    one.getContext("2d").getImageData(0, 0, one.width, one.height, { colorSpace: "srgb" }).data;

  /** Fills w × h with the photo. x, y (0...1, from the top left) is the point kept in the middle. */
  const cover = (photo, w, h, { x = 0.5, y = 0.5, zoom = 1 } = {}) => {
    const scale = Math.max(w / photo.width, h / photo.height) * Math.max(1, zoom);
    const [sw, sh] = [photo.width * scale, photo.height * scale];
    const left = Math.min(Math.max(sw * x - w / 2, 0), sw - w);
    const top = Math.min(Math.max(sh * y - h / 2, 0), sh - h);
    const [one, to] = canvas(w, h);
    to.drawImage(photo, -left, -top, sw, sh);
    return one;
  };
  const dimmed = (image, light, blur = 0, saturation = 1) => {
    const [one, to] = canvas(image.width, image.height);
    const tone = `saturate(${saturation}) brightness(${light})`;
    if (blur > 0) {
      // Blurring pulls in the empty outside, so the picture first runs over its own edge.
      const edge = Math.ceil(blur * 3);
      const { width: w, height: h } = image;
      const [wide, on] = canvas(w + 2 * edge, h + 2 * edge);
      on.drawImage(image, 0, 0, w, h, 0, 0, wide.width, wide.height);
      on.drawImage(image, edge, edge);
      to.filter = `blur(${blur}px) ${tone}`;
      to.drawImage(wide, -edge, -edge);
    } else {
      to.filter = tone;
      to.drawImage(image, 0, 0);
    }
    return one;
  };

  /** k-means over a small copy in OKLab; the starting points are spread by lightness. */
  const palette = (photo, count = 7) => {
    const small = pixels(cover(photo, 80, 80));
    const points = [];
    for (let i = 0; i < small.length; i += 4) {
      const c = lch([small[i] / 255, small[i + 1] / 255, small[i + 2] / 255]);
      points.push([c.l, c.c * Math.cos(c.h), c.c * Math.sin(c.h)]);
    }
    const sorted = points.toSorted((a, b) => a[0] - b[0]);
    const centers = Array.from(
      { length: count },
      (_, i) => sorted[Math.floor(((2 * i + 1) * sorted.length) / (2 * count))],
    );
    let sizes = [];
    for (let round = 0; round < 14; round++) {
      const sums = centers.map(() => [0, 0, 0]);
      sizes = centers.map(() => 0);
      for (const p of points) {
        let [best, near] = [0, Infinity];
        centers.forEach((c, i) => {
          // Color counts more than light, so a small bright accent gets a cluster of its own.
          const d = (p[0] - c[0]) ** 2 * 0.5 + ((p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2) * 4;
          if (d < near) [near, best] = [d, i];
        });
        sums[best] = sums[best].map((v, i) => v + p[i]);
        sizes[best]++;
      }
      sizes.forEach((n, i) => {
        if (n > 0) centers[i] = sums[i].map((v) => v / n);
      });
    }
    return centers
      .map(([l, a, b], i) => ({
        color: { l, c: Math.hypot(a, b), h: Math.atan2(b, a) },
        weight: sizes[i] / points.length,
      }))
      .filter((one) => one.weight > 0)
      .toSorted((a, b) => b.weight - a.weight);
  };

  /** Keeps the largest subject of a mask: a face in the crowd behind it is not the figure. */
  const largest = (mask, size) => {
    const part = new Int32Array(size * size);
    const areas = [0];
    const stack = [];
    for (let start = 0; start < mask.length; start++) {
      if (part[start] !== 0 || mask[start] < 128) continue;
      const id = areas.push(0) - 1;
      part[start] = id;
      stack.push(start);
      while (stack.length > 0) {
        const at = stack.pop();
        areas[id]++;
        const x = at % size;
        for (const next of [
          x > 0 ? at - 1 : -1,
          x < size - 1 ? at + 1 : -1,
          at - size,
          at + size,
        ]) {
          if (next >= 0 && next < mask.length && part[next] === 0 && mask[next] >= 128) {
            part[next] = id;
            stack.push(next);
          }
        }
      }
    }
    const most = Math.max(...areas);
    const share = areas.reduce((sum, n) => sum + n, 0) / mask.length;
    if (most / mask.length < 0.015 || share > 0.9) return null;
    const small = new Uint8Array(mask.length);
    // Soft edges have no part of their own; they stay when a kept part is within reach.
    const reach = Math.round(size / 100);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const at = y * size + x;
        const kept = (i) => part[i] > 0 && areas[part[i]] > most * 0.55;
        if (mask[at] >= 128) small[at] = kept(at) ? mask[at] : 0;
        else if (mask[at] > 0) {
          for (let step = 1; step <= reach && small[at] === 0; step++) {
            if (
              (x >= step && kept(at - step)) ||
              (x + step < size && kept(at + step)) ||
              (y >= step && kept(at - step * size)) ||
              (y + step < size && kept(at + step * size))
            ) {
              small[at] = mask[at];
            }
          }
        }
      }
    }
    return small;
  };
  const forModel = (photo, size) => {
    const [one, to] = canvas(size, size);
    to.drawImage(photo, 0, 0, size, size);
    return text64(new Uint8Array(pixels(one).buffer));
  };
  const cutout = (photo, base64, size) => {
    const mask = largest(bytes(base64), size);
    if (mask === null) return null;
    let [left, top, right, bottom] = [size, size, 0, 0];
    const data = new ImageData(size, size);
    mask.forEach((v, i) => {
      data.data[i * 4 + 3] = v;
      if (v < 26) return;
      const [x, y] = [i % size, Math.floor(i / size)];
      [left, right] = [Math.min(left, x), Math.max(right, x + 1)];
      [top, bottom] = [Math.min(top, y), Math.max(bottom, y + 1)];
    });
    const [veil, on] = canvas(size, size);
    on.putImageData(data, 0, 0);
    const scale = Math.min(1, 2400 / Math.max(photo.width, photo.height));
    const [w, h] = [photo.width * scale, photo.height * scale];
    const [one, to] = canvas(((right - left) / size) * w, ((bottom - top) / size) * h);
    const at = [(-left / size) * w, (-top / size) * h, w, h];
    to.drawImage(photo, ...at);
    to.globalCompositeOperation = "destination-in";
    to.drawImage(veil, ...at);
    return one;
  };

  /**
   * A pass holds three materials in its channels: red the body, green the marking, blue the accent.
   * Each cell of a strip gets the photo afresh, so every motif shows the same piece of it.
   */
  const paint = (pass, photo, mark, accent, where) => {
    const [w, h] = [pass.width, pass.height];
    const [sheet, on] = canvas(w, h);
    on.drawImage(pass, 0, 0);
    const form = pixels(sheet);
    const cloth = pixels(cover(photo, h, h, where));
    const levels = [];
    for (let i = 0; i < cloth.length; i += 4) {
      levels.push(0.2126 * cloth[i] + 0.7152 * cloth[i + 1] + 0.0722 * cloth[i + 2]);
    }
    levels.sort((a, b) => a - b);
    // A dark photo would sink into the sidebar: its bright parts are lifted to near white.
    const lift = Math.min(3.2, 215 / Math.max(levels[Math.floor((levels.length * 9) / 10)], 1));
    const [m, a] = [mark.map(linear), accent.map(linear)];
    const out = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (form[i + 3] === 0) continue;
        const part = [0, 1, 2].map((c) => linear(form[i + c] / 255));
        const t = (y * h + (x % h)) * 4;
        for (let c = 0; c < 3; c++) {
          const stuff = linear(Math.min(1, (cloth[t + c] / 255) * lift));
          const light = part[0] * (0.035 + stuff) + part[1] * m[c] + part[2] * a[c];
          out.data[i + c] = gamma(Math.min(1, light * 1.25)) * 255 + 0.5;
        }
        out.data[i + 3] = form[i + 3];
      }
    }
    on.putImageData(out, 0, 0);
    return sheet;
  };

  const fitted = (image, w, h) => {
    const scale = Math.min(w / image.width, h / image.height);
    const [sw, sh] = [image.width * scale, image.height * scale];
    const [one, to] = canvas(w, h);
    to.drawImage(image, (w - sw) / 2, (h - sh) / 2, sw, sh);
    return one;
  };
  /** The photo inside the app's first letter: the mark of a picture without a clear subject. */
  const letter = (initial, photo, size) => {
    const [one, to] = canvas(size, size);
    to.font = `900 ${size}px "Segoe UI Black", "Segoe UI", system-ui, sans-serif`;
    const sign = [...initial][0].toUpperCase();
    const box = to.measureText(sign);
    const [w, h] = [
      box.actualBoundingBoxLeft + box.actualBoundingBoxRight,
      box.actualBoundingBoxAscent + box.actualBoundingBoxDescent,
    ];
    const scale = (size * 0.94) / Math.max(w, h, 1);
    to.translate((size - w * scale) / 2, (size - h * scale) / 2);
    to.scale(scale, scale);
    to.fillText(sign, box.actualBoundingBoxLeft, box.actualBoundingBoxAscent);
    to.resetTransform();
    to.globalCompositeOperation = "source-in";
    to.drawImage(dimmed(cover(photo, size, size), 1.15), 0, 0);
    return one;
  };
  /** Windows shows icons without a margin around them, so the tile nearly fills its 1024 px. */
  const icon = (art, ground) => {
    const [one, to] = canvas(1024, 1024);
    to.beginPath();
    to.roundRect(32, 32, 960, 960, 200);
    to.clip();
    to.drawImage(cover(ground, 960, 960), 32, 32);
    to.drawImage(fitted(art, 740, 740), 142, 142);
    return one;
  };
  const flat = (c) => {
    const [one, to] = canvas(16, 16);
    to.fillStyle = hex(c);
    to.fillRect(0, 0, 16, 16);
    return one;
  };

  const draft = async ({ photos: files, passes, initial, mask, size }) => {
    const photos = await Promise.all(files.map(load));
    const [subject, place] = [photos[0], photos.at(-1)];
    const swatches = [...palette(place), ...(photos.length > 1 ? palette(subject) : [])];
    const most = (list, worth) =>
      list.reduce((best, one) => (worth(one) > worth(best) ? one : best), list[0]);
    const base = most(
      swatches.filter((one) => one.color.l < 0.55).concat(swatches.slice(0, 1)),
      (one) => (one.color.l < 0.55 ? one.weight : 0),
    ).color;
    const tone = (from, l, c) => rgb({ l, c: Math.min(from.c, c), h: from.h });
    const ground = tone(base, 0.155, 0.022);
    // The color a person would name first: strong, and not just a few pixels.
    const loud = most(swatches, (one) => one.color.c * one.weight ** 0.3).color;
    const accent = { l: Math.max(loud.l, 0.74), c: Math.min(loud.c, 0.15), h: loud.h };
    while (contrast(rgb(accent), ground) < 7 && accent.l < 0.93) accent.l += 0.02;

    // Words stand on the left and at the top, so the photo keeps its light to the lower right.
    const [stage, on] = canvas(2880, 1800);
    on.drawImage(dimmed(cover(place, 2880, 1800), 0.8), 0, 0);
    const shade = on.createLinearGradient(0, 500, 2500, 1300);
    const veil = (alpha) => `rgb(${ground.map((v) => v * 255).join(" ")} / ${alpha})`;
    shade.addColorStop(0, veil(0.9));
    shade.addColorStop(1, veil(0.12));
    on.fillStyle = shade;
    on.fillRect(0, 0, 2880, 1800);

    const figure = mask === null ? null : cutout(subject, mask, size);
    const mark = figure ?? letter(initial, subject, 1024);
    const engraved = tone(loud, 0.34, 0.06);
    const sheet = async (pass) => paint(await load(pass), subject, engraved, rgb(accent));
    const look = {
      name: "",
      colors: {
        background: hex(ground),
        surface: hex(tone(base, 0.215, 0.028)),
        sidebar: hex(tone(base, 0.13, 0.02)),
        text: hex(tone(loud, 0.955, 0.012)),
        quietText: hex(tone(loud, 0.75, 0.02)),
        accent: hex(rgb(accent)),
        accentText: hex(tone(loud, 0.17, 0.05)),
        message: hex(tone(loud, 0.27, 0.05)),
      },
      stagePosition: "60% 50%",
      reportRatio: "4 / 5",
    };
    return {
      "stage.jpg": await save(stage, "jpg"),
      "chat.jpg": await save(dimmed(cover(place, 1920, 1200), 0.17, 6, 0.8), "jpg"),
      "sidebar.jpg": await save(
        dimmed(cover(place, 720, 2000, { x: 0.3 }), 0.24, 1.5, 0.85),
        "jpg",
      ),
      "report.jpg": await save(cover(subject, 840, 1050), "jpg"),
      "figure.png": await save(fitted(mark, 1200, 1200), "png"),
      "mark.png": await save(fitted(mark, 256, 256), "png"),
      "icon.png": await save(
        icon(mark, figure === null ? flat(ground) : dimmed(place, 0.7)),
        "png",
      ),
      "glyphs.png": await save(await sheet(passes[0]), "png"),
      "projects.png": await save(await sheet(passes[1]), "png"),
      "look.json": btoa(`${JSON.stringify(look, null, 2)}\n`),
    };
  };

  return {
    draft,
    forModel: async (photo, size) => forModel(await load(photo), size),
    palette: async (photo) =>
      palette(await load(photo)).map(
        ({ color: c, weight }) =>
          `${hex(rgb(c))} ${(weight * 100).toFixed(0).padStart(3)} %  light ${c.l.toFixed(2)}  strong ${c.c.toFixed(3)}`,
      ),
    cutout: async (photo, mask, size) => {
      const one = cutout(await load(photo), mask, size);
      return one === null ? null : save(one, "png");
    },
    crop: async (photo, w, h, where, dim, blur, kind) =>
      save(dimmed(cover(await load(photo), w, h, where), dim, blur), kind),
    paint: async (pass, photo, mark, accent, where) =>
      save(paint(await load(pass), await load(photo), color(mark), color(accent), where), "png"),
    icon: async (art, ground, hexGround) =>
      save(icon(await load(art), hexGround ? flat(color(hexGround)) : await load(ground)), "png"),
    /** Small sizes as plain bitmaps, which every part of Windows reads; 256 px as PNG. */
    ico: async (picture) => {
      const art = await load(picture);
      const images = [];
      for (const size of [16, 24, 32, 48, 64, 128, 256]) {
        const one = fitted(art, size, size);
        if (size === 256) {
          images.push([size, bytes(await save(one, "png"))]);
          continue;
        }
        const row = Math.ceil(size / 32) * 4;
        const bitmap = new Uint8Array(40 + size * size * 4 + row * size);
        const head = new DataView(bitmap.buffer);
        head.setUint32(0, 40, true);
        head.setInt32(4, size, true);
        // The height counts the old one-bit mask below the picture too.
        head.setInt32(8, size * 2, true);
        head.setUint16(12, 1, true);
        head.setUint16(14, 32, true);
        const from = pixels(one);
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const i = (y * size + x) * 4;
            const [r, g, b, a] = from.subarray(i, i + 4);
            bitmap.set([b, g, r, a], 40 + ((size - 1 - y) * size + x) * 4);
          }
        }
        images.push([size, bitmap]);
      }
      const out = new Uint8Array(
        6 + 16 * images.length + images.reduce((n, [, d]) => n + d.length, 0),
      );
      const head = new DataView(out.buffer);
      head.setUint16(2, 1, true);
      head.setUint16(4, images.length, true);
      let at = 6 + 16 * images.length;
      images.forEach(([size, data], i) => {
        const entry = 6 + 16 * i;
        out[entry] = out[entry + 1] = size % 256;
        head.setUint16(entry + 4, 1, true);
        head.setUint16(entry + 6, 32, true);
        head.setUint32(entry + 8, data.length, true);
        head.setUint32(entry + 12, at, true);
        out.set(data, at);
        at += data.length;
      });
      return text64(out);
    },
    contrast: (a, b) => contrast(color(a), color(b)),
    convert: async (picture) => {
      const one = await load(picture);
      const [sheet, to] = canvas(one.width, one.height);
      to.drawImage(one, 0, 0);
      return save(sheet, "jpg");
    },
  };
}

function findBrowser() {
  const { env } = process;
  const places =
    process.platform === "win32"
      ? [env["ProgramFiles(x86)"], env.ProgramFiles, env.LOCALAPPDATA]
          .filter(Boolean)
          .flatMap((root) => [
            path.join(root, "Microsoft/Edge/Application/msedge.exe"),
            path.join(root, "Google/Chrome/Application/chrome.exe"),
          ])
      : ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  const found = [env.LOOK_BROWSER, ...places].find((file) => file && existsSync(file));
  if (!found) throw new Error("this needs Microsoft Edge or Google Chrome, and neither is here");
  return found;
}

/** A hidden browser with a page of its own, driven over the DevTools protocol. */
async function withBrowser(work) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "look-"));
  const child = spawn(
    findBrowser(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-gpu",
      "--mute-audio",
      "--force-color-profile=srgb",
      "--allow-file-access-from-files",
      "about:blank",
    ],
    { stdio: "ignore", windowsHide: true },
  );
  let gone = null;
  child.once("error", (cause) => (gone = cause));
  let socket;
  try {
    let port = null;
    for (const end = Date.now() + 30_000; port === null; await sleep(50)) {
      if (gone) throw gone;
      if (Date.now() > end) throw new Error("the hidden browser did not start within 30 s");
      const file = await fs
        .readFile(path.join(profile, "DevToolsActivePort"), "utf8")
        .catch(() => "");
      if (/^\d+\n\S/.test(file)) port = file.split("\n")[0];
    }
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    socket = new WebSocket(pages.find((one) => one.type === "page").webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error("no connection to the hidden browser"));
    });
    const waiting = new Map();
    const heard = new Map();
    let count = 0;
    socket.onmessage = ({ data }) => {
      const { id, result, error, method, params } = JSON.parse(data);
      if (id === undefined) return heard.get(method)?.(params);
      const { resolve, reject } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    };
    socket.onclose = () => {
      for (const { reject } of waiting.values()) reject(new Error("the hidden browser closed"));
      waiting.clear();
    };
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        waiting.set(++count, { resolve, reject });
        socket.send(JSON.stringify({ id: count, method, params }));
      });
    const evaluate = async (expression) => {
      const { result, exceptionDetails: bad } = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (bad) throw new Error((bad.exception?.description ?? bad.text).split("\n")[0]);
      return result.value;
    };
    await send("Page.enable");
    await evaluate(`globalThis.studio = (${studio})(); null`);
    return await work({
      send,
      evaluate,
      once: (method) => new Promise((resolve) => heard.set(method, resolve)),
      studio: (name, ...args) => evaluate(`studio.${name}(${args.map((a) => JSON.stringify(a))})`),
    });
  } finally {
    socket?.close();
    if (child.exitCode === null && !gone) {
      const ended = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await Promise.race([ended, limit(3000)]);
    }
    // Windows keeps files of a program locked for a moment after its end.
    await fs.rm(profile, { recursive: true, force: true, maxRetries: 8 }).catch(() => {});
  }
}

const SIZE = 1024;

/** How much each pixel belongs to the subject (0...255), from the ISNet model beside the tool. */
async function subjectMask(browser, photo) {
  const root = process.env.LOOK_MODULES ?? `${here}/`;
  const ort = createRequire(root)("onnxruntime-node");
  const session = await ort.InferenceSession.create(path.join(here, "subject.onnx"));
  const raw = Buffer.from(await browser.studio("forModel", photo, SIZE), "base64");
  const area = SIZE * SIZE;
  const input = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    for (let c = 0; c < 3; c++) input[c * area + i] = raw[i * 4 + c] / 255 - 0.5;
  }
  const tensor = new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]);
  const result = await session.run({ [session.inputNames[0]]: tensor });
  const mask = result[session.outputNames[0]].data;
  let [low, high] = [Infinity, -Infinity];
  for (const v of mask) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  // Without a subject the model stays unsure everywhere; stretching that would invent one.
  if (high < 0.5) return null;
  const out = Buffer.alloc(area);
  for (let i = 0; i < area; i++) out[i] = ((mask[i] - low) / (high - low)) * 255 + 0.5;
  return out.toString("base64");
}

const read = (file) =>
  fs.readFile(file, "base64").catch(() => {
    throw new Error(`cannot read ${file}`);
  });
const write = (file, base64) => fs.writeFile(file, Buffer.from(base64, "base64"));
const kindOf = (file) => {
  const end = path.extname(file).toLowerCase();
  if (end === ".png") return "png";
  if (end === ".jpg" || end === ".jpeg") return "jpg";
  throw new Error(`write .png or .jpg, not ${file}`);
};

async function render(browser, page, out, width, height, pause, script) {
  const kind = kindOf(out);
  await browser.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await browser.send("Emulation.setDefaultBackgroundColorOverride", {
    color: { r: 0, g: 0, b: 0, a: 0 },
  });
  const loaded = browser.once("Page.loadEventFired");
  const { errorText } = await browser.send("Page.navigate", {
    url: pathToFileURL(path.resolve(page)).href,
  });
  if (errorText) throw new Error(`cannot open ${page}: ${errorText}`);
  await Promise.race([
    loaded,
    limit(30_000).then(() => Promise.reject(new Error("the page did not load within 30 s"))),
  ]);
  if (script) await browser.evaluate(`${script}; null`);
  await sleep(pause * 1000);
  const { data } = await browser.send("Page.captureScreenshot", { format: "png" });
  if (kind === "png") return write(out, data);
  await browser.evaluate(`globalThis.studio = (${studio})(); null`);
  return write(out, await browser.studio("convert", data));
}

/** The same reading of look.json as the app's server (look.ts), with what it would leave out. */
async function tokens(browser, folder) {
  const look = JSON.parse(await fs.readFile(path.join(folder, "look.json"), "utf8"));
  const colors = look.colors ?? {};
  const [all, problems, valid] = [{}, [], {}];
  for (const key of "background surface sidebar text quietText accent accentText message".split(
    " ",
  )) {
    if (typeof colors[key] === "string" && /^#[0-9a-fA-F]{6}$/.test(colors[key])) {
      all[`--own-${key}`] = valid[key] = colors[key];
    } else problems.push(`colors.${key} must be a color like #1a2b3c`);
  }
  for (const [text, ground, least] of [
    ["text", "background", 7],
    ["text", "surface", 7],
    ["text", "message", 7],
    ["text", "sidebar", 7],
    ["quietText", "background", 4.5],
    ["quietText", "sidebar", 4.5],
    ["accent", "background", 4.5],
    ["accentText", "accent", 4.5],
  ]) {
    if (!valid[text] || !valid[ground]) continue;
    const reached = await browser.studio("contrast", valid[text], valid[ground]);
    if (reached < least) {
      problems.push(
        `colors.${text} on colors.${ground} has a contrast of ${reached.toFixed(1)}, it needs ${least.toFixed(1)}`,
      );
    }
  }
  for (const [key, name, form] of [
    ["stagePosition", "--look-stage-at", /^\d{1,3}% \d{1,3}%$/],
    ["stagePositionSmall", "--look-stage-at-small", /^\d{1,3}% \d{1,3}%$/],
    ["reportRatio", "--look-report-ratio", /^\d{1,4} \/ \d{1,4}$/],
    ["reportWidth", "--look-report-width", /^\d{1,2}(\.\d{1,2})?rem$/],
  ]) {
    if (look[key] === undefined) continue;
    if (typeof look[key] === "string" && form.test(look[key])) all[name] = look[key];
    else problems.push(`${key} has the wrong form`);
  }
  return { all, problems };
}

async function preview(browser, folder, out) {
  const { all, problems } = await tokens(browser, folder);
  for (const file of await fs.readdir(folder)) {
    const { name, ext } = path.parse(file);
    if (![".png", ".jpg", ".jpeg", ".webp"].includes(ext.toLowerCase())) continue;
    all[`--look-${name}`] = `url("${pathToFileURL(path.resolve(folder, file)).href}")`;
  }
  const css = await fs.readFile(path.join(folder, "look.css"), "utf8").catch(() => "");
  if (/@import|@charset|url\(|<\/style/i.test(css)) {
    problems.push("look.css: no @import and no url(), pictures come as var(--look-extra-NAME)");
  }
  await fs.mkdir(out, { recursive: true });
  for (const [name, page, w, h] of [
    ["home", "home", 1440, 900],
    ["home-small", "home", 900, 720],
    ["chat", "chat", 1440, 900],
  ]) {
    const script = `wear(${JSON.stringify(page)}, ${JSON.stringify(all)}, ${JSON.stringify(css)})`;
    const file = path.join(out, `${name}.png`);
    await render(browser, path.join(here, "preview.html"), file, w, h, 0.8, script);
  }
  console.log(problems.length === 0 ? "look.json is fine" : problems.join("\n"));
}

const [command, ...args] = process.argv.slice(2);
const need = (n) => {
  if (args.length < n) throw new Error("too few arguments");
};
const number = (i, standard) => {
  if (args[i] === undefined) return standard;
  const v = Number(args[i]);
  if (!Number.isFinite(v)) throw new Error(`${args[i]} is not a number`);
  return v;
};
const spot = (from) => ({
  x: number(from, 0.5),
  y: number(from + 1, 0.5),
  zoom: number(from + 2, 1),
});

const commands = {
  draft: [
    4,
    async (browser) => {
      const [folder, passes, initial, ...paths] = args;
      const photos = await Promise.all(paths.slice(0, 2).map(read));
      const mask = await subjectMask(browser, photos[0]).catch((cause) => {
        // A first letter filled with the photo is a good mark too, so the look goes on without it.
        console.error(`look: no cutout, ${cause.message}`);
        return null;
      });
      const files = await browser.studio("draft", {
        photos,
        passes: await Promise.all(
          ["glyphs.png", "projects.png"].map((name) => read(path.join(passes, name))),
        ),
        initial,
        mask,
        size: SIZE,
      });
      for (const [name, data] of Object.entries(files)) await write(path.join(folder, name), data);
    },
  ],
  palette: [
    1,
    async (browser) =>
      console.log((await browser.studio("palette", await read(args[0]))).join("\n")),
  ],
  cutout: [
    2,
    async (browser) => {
      const photo = await read(args[0]);
      const mask = await subjectMask(browser, photo);
      const cut = mask === null ? null : await browser.studio("cutout", photo, mask, SIZE);
      if (cut === null) throw new Error("no clear subject in this picture");
      await write(args[1], cut);
    },
  ],
  crop: [
    4,
    async (browser) =>
      write(
        args[1],
        await browser.studio(
          "crop",
          await read(args[0]),
          number(2, 0),
          number(3, 0),
          spot(4),
          number(7, 1),
          number(8, 0),
          kindOf(args[1]),
        ),
      ),
  ],
  paint: [
    3,
    async (browser) =>
      write(
        args[2],
        await browser.studio(
          "paint",
          await read(args[0]),
          await read(args[1]),
          args[3] ?? "#141210",
          args[4] ?? "#e8e2d6",
          spot(5),
        ),
      ),
  ],
  icon: [
    3,
    async (browser) => {
      const plain = args[1].startsWith("#") ? args[1] : null;
      const ground = plain ? null : await read(args[1]);
      await write(args[2], await browser.studio("icon", await read(args[0]), ground, plain));
    },
  ],
  ico: [2, async (browser) => write(args[1], await browser.studio("ico", await read(args[0])))],
  render: [
    4,
    async (browser) =>
      render(browser, args[0], args[1], number(2, 0), number(3, 0), number(4, 0.6)),
  ],
  preview: [2, async (browser) => preview(browser, args[0], args[1])],
};

try {
  const found = Object.hasOwn(commands, command ?? "") ? commands[command] : null;
  if (!found) throw new Error(`commands: ${Object.keys(commands).join(", ")} (see the skill)`);
  need(found[0]);
  await withBrowser(found[1]);
} catch (cause) {
  console.error(`look: ${cause.message}`);
  process.exitCode = 1;
}
