import { resourceMediaUrl } from "./api";
import type { Effect, LayerNode, OutputNode } from "./types";

export type ResourceImage = HTMLImageElement | HTMLCanvasElement;
export type ResourceImageMap = Record<string, ResourceImage>;
export type ResourceMap = ResourceImageMap;

export interface LayerBoundingBox {
  layerId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export type LayerBox = LayerBoundingBox;

export interface RenderOutputResult {
  width: number;
  height: number;
  boxes: LayerBoundingBox[];
}
export type RenderResult = RenderOutputResult;

const DEFAULT_OUTPUT_WIDTH = 640;
const DEFAULT_OUTPUT_HEIGHT = 480;

const BLEND_MODE_MAP: Record<string, GlobalCompositeOperation> = {
  "": "source-over",
  normal: "source-over",
  "source-over": "source-over",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
  colordoge: "color-dodge",
  colordodge: "color-dodge",
  "color-dodge": "color-dodge",
  colorburn: "color-burn",
  "color-burn": "color-burn",
  hardlight: "hard-light",
  "hard-light": "hard-light",
  softlight: "soft-light",
  "soft-light": "soft-light",
  difference: "difference",
  exclusion: "exclusion",
  sourcein: "source-in",
  "source-in": "source-in",
  sourceout: "source-out",
  "source-out": "source-out",
  sourceatop: "source-atop",
  "source-atop": "source-atop",
  destinationin: "destination-in",
  "destination-in": "destination-in",
  destinationout: "destination-out",
  "destination-out": "destination-out",
  destinationatop: "destination-atop",
  "destination-atop": "destination-atop",
  xor: "xor",
};

const resourceImageCache = new Map<string, Promise<HTMLImageElement | null>>();
const urlImageCache = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * Loads an image from a generic URL (such as cacheMediaUrl) with in-memory caching.
 */
export function loadImageUrl(url: string): Promise<HTMLImageElement | null> {
  const trimmed = url.trim();
  if (!trimmed) {
    return Promise.resolve(null);
  }
  const existing = urlImageCache.get(trimmed);
  if (existing) {
    return existing;
  }
  let settledFailed = false;
  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => {
      settledFailed = true;
      urlImageCache.delete(trimmed);
      resolve(null);
    };
    img.src = trimmed;
  });
  if (!settledFailed) {
    urlImageCache.set(trimmed, promise);
  }
  return promise;
}

/**
 * Loads a Skyscraper resource image from resourceMediaUrl(file) with in-memory caching.
 */
export function loadResourceImage(file: string): Promise<HTMLImageElement | null> {
  const trimmed = file.trim();
  if (!trimmed) {
    return Promise.resolve(null);
  }
  const existing = resourceImageCache.get(trimmed);
  if (existing) {
    return existing;
  }
  const promise = loadImageUrl(resourceMediaUrl(trimmed))
    .then((img) => {
      if (!img) {
        resourceImageCache.delete(trimmed);
      }
      return img;
    })
    .catch(() => {
      resourceImageCache.delete(trimmed);
      return null;
    });
  resourceImageCache.set(trimmed, promise);
  return promise;
}

/**
 * Collects all custom resource file paths referenced by an OutputNode and its nested layers/effects.
 */
export function collectResourceFiles(output: OutputNode | null | undefined): string[] {
  if (!output) return [];
  const files = new Set<string>();
  const standardTypes = new Set(["screenshot", "cover", "wheel", "marquee", "texture"]);

  if (output.resource && !standardTypes.has(output.resource)) {
    files.add(output.resource);
  }

  const visitLayer = (layer: LayerNode) => {
    if (layer.resource && !standardTypes.has(layer.resource)) {
      files.add(layer.resource);
    }
    for (const child of layer.children ?? []) {
      if (child.kind === "layer" && child.layer) {
        visitLayer(child.layer);
      } else if (child.kind === "effect" && child.effect) {
        const attrs = child.effect.attrs ?? {};
        if (attrs.file) {
          files.add(attrs.file);
        }
        if (attrs.side && !standardTypes.has(attrs.side)) {
          files.add(attrs.side);
        }
      }
    }
  };

  for (const layer of output.layers ?? []) {
    visitLayer(layer);
  }
  return Array.from(files);
}

export function mapBlendMode(mode?: string): GlobalCompositeOperation {
  const key = (mode ?? "").trim().toLowerCase();
  return BLEND_MODE_MAP[key] ?? "source-over";
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function getImageSize(img: ResourceImage): { width: number; height: number } {
  if (img instanceof HTMLImageElement) {
    return {
      width: Math.max(1, img.naturalWidth || img.width || 1),
      height: Math.max(1, img.naturalHeight || img.height || 1),
    };
  }
  return {
    width: Math.max(1, img.width || 1),
    height: Math.max(1, img.height || 1),
  };
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function parseIntAttr(val: string | undefined, fallback: number): number {
  if (val === undefined || val === "") return fallback;
  const n = parseInt(val, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseFloatAttr(val: string | undefined, fallback: number): number {
  if (val === undefined || val === "") return fallback;
  const n = parseFloat(val);
  return Number.isFinite(n) ? n : fallback;
}

function configureSmoothing(ctx: CanvasRenderingContext2D, transform?: string) {
  if (transform === "fast") {
    ctx.imageSmoothingEnabled = false;
  } else {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
  }
}

/**
 * Computes scaled target dimensions for a source image using Skyscraper's
 * mpixels / width / height / aspect rules.
 */
function scaleImageToCanvas(
  src: ResourceImage,
  opts: {
    width?: number | null;
    height?: number | null;
    mpixels?: number | null;
    aspect?: string;
    transform?: string;
  }
): HTMLCanvasElement {
  const { width: srcW, height: srcH } = getImageSize(src);
  const hasW = opts.width != null && opts.width > 0;
  const hasH = opts.height != null && opts.height > 0;
  const aspect = opts.aspect || "keep";

  let targetW = srcW;
  let targetH = srcH;

  if (opts.mpixels != null && opts.mpixels > 0) {
    const mp = opts.mpixels;
    const scale = Math.sqrt(mp / ((srcW * srcH) / 1e6));
    targetW = Math.max(1, Math.round(srcW * scale));
    targetH = Math.max(1, Math.round(srcH * scale));
  } else if (hasW && hasH) {
    const reqW = opts.width as number;
    const reqH = opts.height as number;
    if (aspect === "ignore") {
      targetW = reqW;
      targetH = reqH;
    } else if (aspect === "keepexpand") {
      const out = createCanvas(reqW, reqH);
      const ctx = out.getContext("2d");
      if (ctx) {
        configureSmoothing(ctx, opts.transform);
        const scale = Math.max(reqW / srcW, reqH / srcH);
        const drawW = srcW * scale;
        const drawH = srcH * scale;
        const dx = (reqW - drawW) / 2;
        const dy = (reqH - drawH) / 2;
        ctx.drawImage(src, dx, dy, drawW, drawH);
      }
      return out;
    } else {
      // "keep" (Skyscraper default)
      const scale = Math.min(reqW / srcW, reqH / srcH);
      targetW = Math.max(1, Math.round(srcW * scale));
      targetH = Math.max(1, Math.round(srcH * scale));
    }
  } else if (hasW) {
    targetW = opts.width as number;
    targetH = Math.max(1, Math.round(srcH * (targetW / srcW)));
  } else if (hasH) {
    targetH = opts.height as number;
    targetW = Math.max(1, Math.round(srcW * (targetH / srcH)));
  }

  const out = createCanvas(targetW, targetH);
  const ctx = out.getContext("2d");
  if (ctx) {
    configureSmoothing(ctx, opts.transform);
    ctx.drawImage(src, 0, 0, targetW, targetH);
  }
  return out;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function createTintedSilhouette(
  src: HTMLCanvasElement,
  color: string
): HTMLCanvasElement {
  const sil = createCanvas(src.width, src.height);
  const ctx = sil.getContext("2d");
  if (!ctx) return sil;
  ctx.drawImage(src, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, sil.width, sil.height);
  return sil;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return [0, 0, l];
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) {
    h = (gn - bn) / d + (gn < bn ? 6 : 0);
  } else if (max === gn) {
    h = (bn - rn) / d + 2;
  } else {
    h = (rn - gn) / d + 4;
  }
  h /= 6;
  return [h, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0) {
    const v = Math.round(clamp(l * 255, 0, 255));
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const r = Math.round(clamp(hue2rgb(p, q, h + 1 / 3) * 255, 0, 255));
  const g = Math.round(clamp(hue2rgb(p, q, h) * 255, 0, 255));
  const b = Math.round(clamp(hue2rgb(p, q, h - 1 / 3) * 255, 0, 255));
  return [r, g, b];
}

function applyPixelPass(
  src: HTMLCanvasElement,
  fn: (r: number, g: number, b: number, a: number) => [number, number, number, number]
): HTMLCanvasElement {
  const out = createCanvas(src.width, src.height);
  const ctx = out.getContext("2d");
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const [nr, ng, nb, na] = fn(d[i], d[i + 1], d[i + 2], d[i + 3]);
    d[i] = nr;
    d[i + 1] = ng;
    d[i + 2] = nb;
    d[i + 3] = na;
  }
  ctx.putImageData(imgData, 0, 0);
  return out;
}

interface LayerSurface {
  canvas: HTMLCanvasElement;
  logicalW: number;
  logicalH: number;
}

function applyEffect(
  surface: LayerSurface,
  effect: Effect,
  resources: ResourceImageMap
): LayerSurface {
  const { canvas } = surface;
  const attrs = effect.attrs ?? {};
  const w = canvas.width;
  const h = canvas.height;

  switch (effect.type) {
    case "rounded": {
      const radius = Math.max(0, parseIntAttr(attrs.radius, 0));
      if (radius <= 0) return surface;
      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      drawRoundedRectPath(ctx, 0, 0, w, h, radius);
      ctx.clip();
      ctx.drawImage(canvas, 0, 0);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "shadow": {
      const distance = clamp(parseIntAttr(attrs.distance, 0), 0, 255);
      const softness = clamp(parseIntAttr(attrs.softness, 0), 0, 100);
      const opacity = clamp(parseIntAttr(attrs.opacity, 70), 0, 100);
      const pad = distance + softness;
      const out = createCanvas(w + pad, h + pad);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;

      const silhouette = createTintedSilhouette(canvas, "#000000");
      ctx.save();
      ctx.globalAlpha = opacity / 100;
      if (softness > 0) {
        ctx.filter = `blur(${softness}px)`;
      }
      ctx.drawImage(silhouette, distance, distance);
      ctx.restore();

      ctx.drawImage(canvas, 0, 0);
      // Keep logical alignment size before shadow overhang, matching Skyscraper.
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "stroke": {
      const width = Math.max(0, parseIntAttr(attrs.width, 0));
      if (width <= 0) return surface;

      let strokeColor = attrs.color?.trim() || "";
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(strokeColor)) {
        const r = clamp(parseIntAttr(attrs.red, 0), 0, 255);
        const g = clamp(parseIntAttr(attrs.green, 0), 0, 255);
        const b = clamp(parseIntAttr(attrs.blue, 0), 0, 255);
        strokeColor = `rgb(${r}, ${g}, ${b})`;
      }

      const out = createCanvas(w + width * 2, h + width * 2);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;

      const silhouette = createTintedSilhouette(canvas, strokeColor);
      const steps = clamp(width * 8, 16, 48);
      for (let ring = 1; ring <= width; ring += Math.max(1, width / 3)) {
        const r = Math.min(width, ring);
        for (let i = 0; i < steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          ctx.drawImage(
            silhouette,
            width + Math.cos(angle) * r,
            width + Math.sin(angle) * r
          );
        }
      }
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        ctx.drawImage(
          silhouette,
          width + Math.cos(angle) * width,
          width + Math.sin(angle) * width
        );
      }
      ctx.drawImage(canvas, width, width);
      return {
        canvas: out,
        logicalW: surface.logicalW + width * 2,
        logicalH: surface.logicalH + width * 2,
      };
    }

    case "blur": {
      const softness = clamp(parseFloatAttr(attrs.softness, 0), 0, 100);
      if (softness <= 0) return surface;
      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.filter = `blur(${softness}px)`;
      ctx.drawImage(canvas, 0, 0);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "brightness": {
      const val = clamp(parseIntAttr(attrs.value, 0), -255, 255);
      if (val === 0) return surface;
      const out = applyPixelPass(canvas, (r, g, b, a) => [
        clamp(r + val, 0, 255),
        clamp(g + val, 0, 255),
        clamp(b + val, 0, 255),
        a,
      ]);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "contrast": {
      const c = clamp(parseIntAttr(attrs.value, 0), -255, 255);
      if (c === 0) return surface;
      const factor = (259 * (c + 255)) / (255 * Math.max(1, 259 - c));
      const out = applyPixelPass(canvas, (r, g, b, a) => [
        clamp(Math.round(factor * (r - 128) + 128), 0, 255),
        clamp(Math.round(factor * (g - 128) + 128), 0, 255),
        clamp(Math.round(factor * (b - 128) + 128), 0, 255),
        a,
      ]);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "balance": {
      const dr = clamp(parseIntAttr(attrs.red, 0), -255, 255);
      const dg = clamp(parseIntAttr(attrs.green, 0), -255, 255);
      const db = clamp(parseIntAttr(attrs.blue, 0), -255, 255);
      if (dr === 0 && dg === 0 && db === 0) return surface;
      const out = applyPixelPass(canvas, (r, g, b, a) => [
        clamp(r + dr, 0, 255),
        clamp(g + dg, 0, 255),
        clamp(b + db, 0, 255),
        a,
      ]);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "saturation": {
      const val = clamp(parseIntAttr(attrs.value, 0), -255, 255);
      if (val === 0) return surface;
      const out = applyPixelPass(canvas, (r, g, b, a) => {
        const [hh, s, l] = rgbToHsl(r, g, b);
        let ns = s;
        if (val < 0) {
          ns = s * (1 + val / 255);
        } else if (s > 0) {
          ns = s + (1 - s) * (val / 255);
        }
        const [nr, ng, nb] = hslToRgb(hh, clamp(ns, 0, 1), l);
        return [nr, ng, nb, a];
      });
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "hue": {
      const deg = ((parseIntAttr(attrs.value, 0) % 360) + 360) % 360;
      if (deg === 0) return surface;
      const shift = deg / 360;
      const out = applyPixelPass(canvas, (r, g, b, a) => {
        const [hh, s, l] = rgbToHsl(r, g, b);
        const [nr, ng, nb] = hslToRgb((hh + shift) % 1, s, l);
        return [nr, ng, nb, a];
      });
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "colorize": {
      const deg = ((parseIntAttr(attrs.hue, 0) % 360) + 360) % 360;
      const satAttr = clamp(parseIntAttr(attrs.saturation, 64), -127, 127);
      const targetH = deg / 360;
      const targetS = clamp((satAttr + 127) / 254, 0, 1);
      const out = applyPixelPass(canvas, (r, g, b, a) => {
        const [, , l] = rgbToHsl(r, g, b);
        const [nr, ng, nb] = hslToRgb(targetH, targetS, l);
        return [nr, ng, nb, a];
      });
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "opacity": {
      const val = clamp(parseIntAttr(attrs.value, 100), 0, 100);
      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.globalAlpha = val / 100;
      ctx.drawImage(canvas, 0, 0);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "rotate": {
      const degrees = clamp(parseFloatAttr(attrs.degrees, 0), -360, 360);
      const axis = (attrs.axis || "z").toLowerCase();
      if (degrees === 0) return surface;
      const rad = (degrees * Math.PI) / 180;

      if (axis === "x" || axis === "y") {
        const cos = Math.max(0.06, Math.abs(Math.cos(rad)));
        const sin = Math.sin(rad);
        const newW = axis === "y" ? Math.max(1, Math.round(w * cos)) : w;
        const newH = axis === "x" ? Math.max(1, Math.round(h * cos)) : h;
        const pad = Math.round(Math.min(w, h) * 0.08 * Math.abs(sin));
        const out = createCanvas(
          newW + (axis === "x" ? pad * 2 : 0),
          newH + (axis === "y" ? pad * 2 : 0)
        );
        const ctx = out.getContext("2d");
        if (!ctx) return surface;

        if (axis === "y") {
          const strips = Math.min(newW, 120);
          for (let i = 0; i < strips; i++) {
            const t = strips === 1 ? 0.5 : i / (strips - 1);
            const persp = 1 - Math.abs(sin) * 0.16 * (sin >= 0 ? 1 - t : t);
            const sx = (i / strips) * w;
            const sw = Math.max(1, w / strips);
            const dx = (i / strips) * newW;
            const dw = Math.max(1, newW / strips + 0.5);
            const dh = h * persp;
            const dy = (out.height - dh) / 2;
            ctx.drawImage(canvas, sx, 0, sw, h, dx, dy, dw, dh);
          }
        } else {
          const strips = Math.min(newH, 120);
          for (let i = 0; i < strips; i++) {
            const t = strips === 1 ? 0.5 : i / (strips - 1);
            const persp = 1 - Math.abs(sin) * 0.16 * (sin >= 0 ? 1 - t : t);
            const sy = (i / strips) * h;
            const sh = Math.max(1, h / strips);
            const dy = (i / strips) * newH;
            const dh = Math.max(1, newH / strips + 0.5);
            const dw = w * persp;
            const dx = (out.width - dw) / 2;
            ctx.drawImage(canvas, 0, sy, w, sh, dx, dy, dw, dh);
          }
        }
        return { canvas: out, logicalW: out.width, logicalH: out.height };
      }

      // Z-axis 2D rotation
      const absCos = Math.abs(Math.cos(rad));
      const absSin = Math.abs(Math.sin(rad));
      const newW = Math.max(1, Math.ceil(w * absCos + h * absSin));
      const newH = Math.max(1, Math.ceil(w * absSin + h * absCos));
      const out = createCanvas(newW, newH);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.translate(newW / 2, newH / 2);
      ctx.rotate(rad);
      ctx.drawImage(canvas, -w / 2, -h / 2);
      return { canvas: out, logicalW: newW, logicalH: newH };
    }

    case "scanlines": {
      const scale = clamp(parseFloatAttr(attrs.scale, 1), 0.1, 2.0);
      const opacity = clamp(parseIntAttr(attrs.opacity, 100), 0, 100);
      const mode = attrs.mode || "multiply";
      const file = attrs.file?.trim();

      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.drawImage(canvas, 0, 0);

      const overlay = createCanvas(w, h);
      const octx = overlay.getContext("2d");
      if (octx) {
        const resImg = file ? resources[file] : undefined;
        if (resImg) {
          const { width: rw, height: rh } = getImageSize(resImg);
          const tw = Math.max(1, Math.round(rw * scale));
          const th = Math.max(1, Math.round(rh * scale));
          for (let yy = 0; yy < h; yy += th) {
            for (let xx = 0; xx < w; xx += tw) {
              octx.drawImage(resImg, xx, yy, tw, th);
            }
          }
        } else {
          const pitch = Math.max(2, Math.round(4 * scale));
          const lineH = Math.max(1, Math.round(pitch / 2));
          octx.fillStyle = "rgba(0, 0, 0, 0.55)";
          for (let yy = 0; yy < h; yy += pitch) {
            octx.fillRect(0, yy, w, lineH);
          }
        }
      }

      ctx.save();
      ctx.globalCompositeOperation = mapBlendMode(mode);
      ctx.globalAlpha = opacity / 100;
      ctx.drawImage(overlay, 0, 0);
      ctx.restore();
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "frame": {
      const file = attrs.file?.trim();
      const fx = parseIntAttr(attrs.x, 0);
      const fy = parseIntAttr(attrs.y, 0);
      const fw = attrs.width ? Math.max(1, parseIntAttr(attrs.width, w)) : w;
      const fh = attrs.height ? Math.max(1, parseIntAttr(attrs.height, h)) : h;
      const aspect = attrs.aspect || "ignore";

      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.drawImage(canvas, 0, 0);

      const frameImg = file ? resources[file] : undefined;
      if (frameImg) {
        const scaled = scaleImageToCanvas(frameImg, {
          width: fw,
          height: fh,
          aspect,
        });
        ctx.drawImage(scaled, fx, fy);
      } else {
        // Stylized arcade bezel fallback when external PNG is not on disk
        const border = Math.max(4, Math.round(Math.min(fw, fh) * 0.035));
        ctx.save();
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = border;
        ctx.strokeRect(
          fx + border / 2,
          fy + border / 2,
          Math.max(1, fw - border),
          Math.max(1, fh - border)
        );
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 2;
        ctx.strokeRect(
          fx + border + 1,
          fy + border + 1,
          Math.max(1, fw - (border + 1) * 2),
          Math.max(1, fh - (border + 1) * 2)
        );
        ctx.restore();
      }
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "mask": {
      const file = attrs.file?.trim();
      const mx = parseIntAttr(attrs.x, 0);
      const my = parseIntAttr(attrs.y, 0);
      const mw = attrs.width ? Math.max(1, parseIntAttr(attrs.width, w)) : w;
      const mh = attrs.height ? Math.max(1, parseIntAttr(attrs.height, h)) : h;
      const aspect = attrs.aspect || "ignore";

      const maskImg = file ? resources[file] : undefined;
      if (!maskImg) {
        return surface;
      }

      const scaled = scaleImageToCanvas(maskImg, {
        width: mw,
        height: mh,
        aspect,
      });

      const maskLayer = createCanvas(w, h);
      const mctx = maskLayer.getContext("2d");
      if (mctx) {
        mctx.drawImage(scaled, mx, my);
      }

      const out = createCanvas(w, h);
      const ctx = out.getContext("2d");
      if (!ctx) return surface;
      ctx.drawImage(canvas, 0, 0);
      ctx.globalCompositeOperation = "destination-in";
      ctx.drawImage(maskLayer, 0, 0);
      return { canvas: out, logicalW: surface.logicalW, logicalH: surface.logicalH };
    }

    case "gamebox": {
      return applyGameboxEffect(surface, attrs, resources);
    }

    default:
      return surface;
  }
}

function applyGameboxEffect(
  surface: LayerSurface,
  attrs: Record<string, string | undefined>,
  resources: ResourceImageMap
): LayerSurface {
  const front = surface.canvas;
  const fw = front.width;
  const fh = front.height;
  const spineW = Math.max(16, Math.round(fw * 0.17));
  const frontDrawW = Math.max(24, Math.round(fw * 0.86));

  // Subtle 2-point perspective tapers: crease is closest vertical edge
  const pad = 2;
  const spineLiftTop = Math.max(4, Math.round(fh * 0.025));
  const spineLiftBot = Math.max(10, Math.round(fh * 0.065));
  const frontLiftTop = Math.max(3, Math.round(fh * 0.02));
  const frontLiftBot = Math.max(8, Math.round(fh * 0.05));

  const creaseX = pad + spineW;
  const creaseTopY = pad + Math.max(spineLiftTop, frontLiftTop);
  const creaseBotY = creaseTopY + fh;

  const spineTopL = creaseTopY - spineLiftTop;
  const spineBotL = creaseBotY - spineLiftBot;
  const frontTopR = creaseTopY - frontLiftTop;
  const frontBotR = creaseBotY - frontLiftBot;

  const outW = pad * 2 + spineW + frontDrawW;
  const outH = creaseBotY + pad;

  const out = createCanvas(outW, outH);
  const ctx = out.getContext("2d");
  if (!ctx) return surface;
  configureSmoothing(ctx, "smooth");

  // Build spine graphic from `side` resource (rotated if specified) or sleek cover-matched fallback
  const spineCanvas = createCanvas(spineW, fh);
  const sctx = spineCanvas.getContext("2d");
  if (sctx) {
    configureSmoothing(sctx, "smooth");
    const sideKey = attrs.side?.trim() || "";
    const sideImg = sideKey ? resources[sideKey] : undefined;
    const rotDeg = parseIntAttr(attrs.rotate, 90);
    const sideScaling = (attrs.sidescaling || "both").toLowerCase();

    if (sideImg) {
      const { width: sw, height: sh } = getImageSize(sideImg);
      sctx.fillStyle = "#111622";
      sctx.fillRect(0, 0, spineW, fh);
      sctx.save();
      sctx.translate(spineW / 2, fh / 2);
      sctx.rotate((rotDeg * Math.PI) / 180);
      const isQuarterTurn = Math.abs(rotDeg % 180) === 90;
      const effW = isQuarterTurn ? fh : spineW;
      const effH = isQuarterTurn ? spineW : fh;
      let dw = effW * 0.92;
      let dh = effH * 0.92;
      if (sideScaling === "width") {
        dh = (sh / sw) * dw;
      } else if (sideScaling === "height") {
        dw = (sw / sh) * dh;
      } else {
        const s = Math.min(effW / sw, effH / sh) * 0.92;
        dw = sw * s;
        dh = sh * s;
      }
      sctx.drawImage(sideImg, -dw / 2, -dh / 2, dw, dh);
      sctx.restore();
    } else {
      // Sleek cover-harmonized spine with top/bottom metallic bands and center title stripe
      const sampleW = Math.max(4, Math.round(fw * 0.1));
      sctx.drawImage(front, 0, 0, sampleW, fh, 0, 0, spineW, fh);
      sctx.fillStyle = "rgba(8, 11, 22, 0.42)";
      sctx.fillRect(0, 0, spineW, fh);

      // Sleek vertical accent title stripe along spine center
      const stripeW = Math.max(3, Math.round(spineW * 0.28));
      const stripeX = Math.round((spineW - stripeW) / 2);
      const stripeTop = Math.round(fh * 0.14);
      const stripeH = Math.round(fh * 0.72);
      const stripeGrad = sctx.createLinearGradient(0, stripeTop, 0, stripeTop + stripeH);
      stripeGrad.addColorStop(0, "rgba(255, 255, 255, 0.08)");
      stripeGrad.addColorStop(0.5, "rgba(255, 255, 255, 0.24)");
      stripeGrad.addColorStop(1, "rgba(255, 255, 255, 0.08)");
      sctx.fillStyle = stripeGrad;
      sctx.fillRect(stripeX, stripeTop, stripeW, stripeH);

      // Top & bottom console case caps
      const capH = Math.max(8, Math.round(fh * 0.065));
      sctx.fillStyle = "rgba(226, 232, 240, 0.18)";
      sctx.fillRect(0, 0, spineW, capH);
      sctx.fillRect(0, fh - capH, spineW, capH);
    }

    // Darken spine ~35% for realistic 3D lighting + subtle curvature shading
    const spineShade = sctx.createLinearGradient(0, 0, spineW, 0);
    spineShade.addColorStop(0, "rgba(0, 0, 0, 0.44)");
    spineShade.addColorStop(0.35, "rgba(0, 0, 0, 0.30)");
    spineShade.addColorStop(0.75, "rgba(0, 0, 0, 0.34)");
    spineShade.addColorStop(1, "rgba(0, 0, 0, 0.48)");
    sctx.fillStyle = spineShade;
    sctx.fillRect(0, 0, spineW, fh);
  }

  // Helper to draw a textured face across an arbitrary vertical-trapezoid quad
  // with crisp anti-aliased clipping.
  const drawQuadStrips = (
    srcCanvas: HTMLCanvasElement,
    x0: number,
    yTop0: number,
    yBot0: number,
    x1: number,
    yTop1: number,
    yBot1: number,
    maxStrips: number
  ) => {
    const faceW = x1 - x0;
    const strips = Math.max(1, Math.min(Math.round(faceW), maxStrips));
    const sw = srcCanvas.width / strips;
    const dwBase = faceW / strips;
    for (let i = 0; i < strips; i++) {
      const t = strips === 1 ? 0 : i / strips;
      const tMid = (i + 0.5) / strips;
      const topY = yTop0 + (yTop1 - yTop0) * tMid;
      const botY = yBot0 + (yBot1 - yBot0) * tMid;
      const dx = x0 + faceW * t;
      const dw = dwBase + 0.85;
      const dh = Math.max(1, botY - topY);
      ctx.drawImage(srcCanvas, i * sw, 0, Math.max(0.5, sw), srcCanvas.height, dx, topY, dw, dh);
    }
  };

  // 1. Draw Left Spine Face (clipped cleanly to anti-aliased quad)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pad, spineTopL);
  ctx.lineTo(creaseX + 0.5, creaseTopY);
  ctx.lineTo(creaseX + 0.5, creaseBotY);
  ctx.lineTo(pad, spineBotL);
  ctx.closePath();
  ctx.clip();
  drawQuadStrips(spineCanvas, pad, spineTopL, spineBotL, creaseX + 0.5, creaseTopY, creaseBotY, 64);
  ctx.restore();

  // 2. Draw Front Cover Face (angled cleanly in opposite perspective)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(creaseX, creaseTopY);
  ctx.lineTo(creaseX + frontDrawW, frontTopR);
  ctx.lineTo(creaseX + frontDrawW, frontBotR);
  ctx.lineTo(creaseX, creaseBotY);
  ctx.closePath();
  ctx.clip();
  drawQuadStrips(
    front,
    creaseX,
    creaseTopY,
    creaseBotY,
    creaseX + frontDrawW,
    frontTopR,
    frontBotR,
    180
  );

  // Subtle top-left to bottom-right plastic glossy sheen gradient
  const sheen = ctx.createLinearGradient(
    creaseX,
    creaseTopY,
    creaseX + frontDrawW,
    frontBotR
  );
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.16)");
  sheen.addColorStop(0.28, "rgba(255, 255, 255, 0.08)");
  sheen.addColorStop(0.48, "rgba(255, 255, 255, 0.0)");
  sheen.addColorStop(0.75, "rgba(15, 23, 42, 0.04)");
  sheen.addColorStop(1, "rgba(0, 0, 0, 0.12)");
  ctx.fillStyle = sheen;
  ctx.fillRect(creaseX, Math.min(creaseTopY, frontTopR), frontDrawW, fh + spineLiftBot);

  // Diagonal specular reflection ribbon
  ctx.fillStyle = "rgba(255, 255, 255, 0.07)";
  ctx.beginPath();
  ctx.moveTo(creaseX + frontDrawW * 0.12, creaseTopY - 10);
  ctx.lineTo(creaseX + frontDrawW * 0.42, creaseTopY - 10);
  ctx.lineTo(creaseX + frontDrawW * 0.08, creaseBotY + 10);
  ctx.lineTo(creaseX, creaseBotY + 10);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 3. Crisp 1px specular bevel highlight along the vertical spine crease + crease shadow
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(0, 0, 0, 0.48)";
  ctx.beginPath();
  ctx.moveTo(creaseX - 0.5, creaseTopY + 1);
  ctx.lineTo(creaseX - 0.5, creaseBotY - 1);
  ctx.stroke();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
  ctx.beginPath();
  ctx.moveTo(creaseX + 0.5, creaseTopY + 1);
  ctx.lineTo(creaseX + 0.5, creaseBotY - 1);
  ctx.stroke();

  // Clean anti-aliased outer perimeter outline
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(15, 23, 42, 0.62)";
  ctx.beginPath();
  ctx.moveTo(pad, spineTopL);
  ctx.lineTo(creaseX, creaseTopY);
  ctx.lineTo(creaseX + frontDrawW, frontTopR);
  ctx.lineTo(creaseX + frontDrawW, frontBotR);
  ctx.lineTo(creaseX, creaseBotY);
  ctx.lineTo(pad, spineBotL);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  return { canvas: out, logicalW: outW, logicalH: outH };
}

function computePlacement(
  parentW: number,
  parentH: number,
  logicalW: number,
  logicalH: number,
  layer: LayerNode
): { x: number; y: number } {
  let x = 0;
  if (layer.align === "center") {
    x = Math.round((parentW - logicalW) / 2);
  } else if (layer.align === "right") {
    x = parentW - logicalW;
  }
  x += layer.x ?? 0;

  let y = 0;
  if (layer.valign === "middle") {
    y = Math.round((parentH - logicalH) / 2);
  } else if (layer.valign === "bottom") {
    y = parentH - logicalH;
  }
  y += layer.y ?? 0;

  return { x, y };
}

function renderLayerSurface(
  layer: LayerNode,
  parentW: number,
  parentH: number,
  resources: ResourceImageMap
): { surface: LayerSurface; childBoxes: LayerBoundingBox[] } {
  let baseCanvas: HTMLCanvasElement;
  const resKey = (layer.resource ?? "").trim();
  const resImg = resKey ? resources[resKey] : undefined;

  if (resImg) {
    baseCanvas = scaleImageToCanvas(resImg, {
      width: layer.width,
      height: layer.height,
      mpixels: layer.mpixels,
      aspect: layer.aspect,
      transform: layer.transform,
    });
  } else {
    // Transparent container layer (or missing resource)
    const fallbackW =
      layer.width && layer.width > 0 ? layer.width : resKey ? 1 : parentW;
    const fallbackH =
      layer.height && layer.height > 0 ? layer.height : resKey ? 1 : parentH;
    baseCanvas = createCanvas(fallbackW, fallbackH);
  }

  let surface: LayerSurface = {
    canvas: baseCanvas,
    logicalW: baseCanvas.width,
    logicalH: baseCanvas.height,
  };

  const childBoxes: LayerBoundingBox[] = [];

  for (const child of layer.children ?? []) {
    if (child.kind === "effect" && child.effect) {
      surface = applyEffect(surface, child.effect, resources);
      if (child.effect.type === "stroke") {
        const strokeW = Math.max(0, parseIntAttr(child.effect.attrs?.width, 0));
        if (strokeW > 0) {
          for (const cb of childBoxes) {
            cb.x += strokeW;
            cb.y += strokeW;
          }
        }
      }
    } else if (child.kind === "layer" && child.layer) {
      const nested = renderLayerSurface(
        child.layer,
        surface.logicalW,
        surface.logicalH,
        resources
      );
      const pos = computePlacement(
        surface.logicalW,
        surface.logicalH,
        nested.surface.logicalW,
        nested.surface.logicalH,
        child.layer
      );

      const ctx = surface.canvas.getContext("2d");
      if (ctx) {
        ctx.save();
        ctx.globalCompositeOperation = mapBlendMode(child.layer.mode);
        ctx.globalAlpha = clamp(child.layer.opacity ?? 100, 0, 100) / 100;
        ctx.drawImage(nested.surface.canvas, pos.x, pos.y);
        ctx.restore();
      }

      childBoxes.push({
        layerId: child.layer.id,
        x: pos.x,
        y: pos.y,
        width: nested.surface.logicalW,
        height: nested.surface.logicalH,
      });
      for (const grand of nested.childBoxes) {
        childBoxes.push({
          ...grand,
          x: grand.x + pos.x,
          y: grand.y + pos.y,
        });
      }
    }
  }

  return { surface, childBoxes };
}

function resolveOutputDimensions(
  output: OutputNode,
  resources: ResourceImageMap
): { width: number; height: number } {
  const hasLayers = (output.layers?.length ?? 0) > 0;
  const fallbackResKey = (output.resource || output.type || "").trim();
  const fallbackImg = !hasLayers && fallbackResKey ? resources[fallbackResKey] : undefined;

  let w =
    output.width && output.width > 0
      ? output.width
      : fallbackImg
        ? getImageSize(fallbackImg).width
        : DEFAULT_OUTPUT_WIDTH;
  let h =
    output.height && output.height > 0
      ? output.height
      : fallbackImg
        ? getImageSize(fallbackImg).height
        : DEFAULT_OUTPUT_HEIGHT;

  if (output.width && output.width > 0 && !output.height && fallbackImg) {
    const nat = getImageSize(fallbackImg);
    h = Math.max(1, Math.round(nat.height * (output.width / nat.width)));
  } else if (output.height && output.height > 0 && !output.width && fallbackImg) {
    const nat = getImageSize(fallbackImg);
    w = Math.max(1, Math.round(nat.width * (output.height / nat.height)));
  }

  if (output.mpixels != null && output.mpixels > 0) {
    const scale = Math.sqrt(output.mpixels / ((w * h) / 1e6));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
  }

  return { width: w, height: h };
}

/**
 * Renders a Skyscraper OutputNode onto the supplied HTMLCanvasElement and returns
 * the resolved output dimensions plus screen-space bounding boxes for every layer.
 */
export function renderOutputToCanvas(
  canvas: HTMLCanvasElement,
  output: OutputNode,
  resources: ResourceImageMap
): RenderOutputResult {
  const { width, height } = resolveOutputDimensions(output, resources);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { width, height, boxes: [] };
  }

  ctx.clearRect(0, 0, width, height);
  configureSmoothing(ctx, output.transform);

  const layers = output.layers ?? [];
  if (layers.length === 0) {
    const resKey = (output.resource || output.type || "").trim();
    const img = resKey ? resources[resKey] : undefined;
    if (img) {
      const scaled = scaleImageToCanvas(img, {
        width,
        height,
        aspect: output.aspect || "keep",
        transform: output.transform,
      });
      const dx = Math.round((width - scaled.width) / 2);
      const dy = Math.round((height - scaled.height) / 2);
      ctx.drawImage(scaled, dx, dy);
    }
    return { width, height, boxes: [] };
  }

  const boxes: LayerBoundingBox[] = [];
  for (const layer of layers) {
    const { surface, childBoxes } = renderLayerSurface(
      layer,
      width,
      height,
      resources
    );
    const pos = computePlacement(
      width,
      height,
      surface.logicalW,
      surface.logicalH,
      layer
    );

    ctx.save();
    ctx.globalCompositeOperation = mapBlendMode(layer.mode);
    ctx.globalAlpha = clamp(layer.opacity ?? 100, 0, 100) / 100;
    ctx.drawImage(surface.canvas, pos.x, pos.y);
    ctx.restore();

    boxes.push({
      layerId: layer.id,
      x: pos.x,
      y: pos.y,
      width: surface.logicalW,
      height: surface.logicalH,
    });
    for (const cb of childBoxes) {
      boxes.push({
        ...cb,
        x: cb.x + pos.x,
        y: cb.y + pos.y,
      });
    }
  }

  return { width, height, boxes };
}

/**
 * Renders an OutputNode at full logical resolution onto an offscreen canvas and
 * returns a crisp aspect-preserving PNG data URL sized to fit within maxW x maxH.
 */
export function renderPresetThumbnailDataURL(
  output: OutputNode,
  resources: ResourceMap,
  maxW = 240,
  maxH = 150
): string {
  const fullCanvas = createCanvas(1, 1);
  const rendered = renderOutputToCanvas(fullCanvas, output, resources);
  const srcW = Math.max(1, rendered.width || fullCanvas.width);
  const srcH = Math.max(1, rendered.height || fullCanvas.height);

  const safeMaxW = Math.max(1, Math.round(maxW));
  const safeMaxH = Math.max(1, Math.round(maxH));
  const scale = Math.min(safeMaxW / srcW, safeMaxH / srcH, 1);
  const thumbW = Math.max(1, Math.round(srcW * scale));
  const thumbH = Math.max(1, Math.round(srcH * scale));

  const thumbCanvas = createCanvas(thumbW, thumbH);
  const tctx = thumbCanvas.getContext("2d");
  if (tctx) {
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(fullCanvas, 0, 0, srcW, srcH, 0, 0, thumbW, thumbH);
  }
  return thumbCanvas.toDataURL("image/png");
}

/* -------------------------------------------------------------------------- */
/* Procedural Retro-Game Sample Artwork Generator                             */
/* -------------------------------------------------------------------------- */

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function drawStarfield(
  ctx: CanvasRenderingContext2D,
  w: number,
  maxY: number,
  count: number,
  seed: number,
  twinkleCount = 6
) {
  const rand = makePrng(seed);
  for (let i = 0; i < count; i++) {
    const sx = Math.floor(rand() * w);
    const sy = Math.floor(rand() * maxY);
    const size = rand() > 0.84 ? 2 : 1;
    const tone = rand();
    ctx.fillStyle =
      tone > 0.78
        ? "#67e8f9"
        : tone > 0.56
          ? "#fde68a"
          : tone > 0.42
            ? "#f9a8d4"
            : "rgba(255, 255, 255, 0.88)";
    ctx.fillRect(sx, sy, size, size);
  }

  // Crisp 4-point 16-bit cross twinkles
  for (let i = 0; i < twinkleCount; i++) {
    const tx = Math.floor(18 + rand() * (w - 36));
    const ty = Math.floor(18 + rand() * Math.max(20, maxY - 36));
    const arm = rand() > 0.5 ? 4 : 3;
    ctx.fillStyle = i % 2 === 0 ? "#e0f2fe" : "#fef08a";
    ctx.fillRect(tx - arm, ty, arm * 2 + 1, 1);
    ctx.fillRect(tx, ty - arm, 1, arm * 2 + 1);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(tx, ty, 1, 1);
  }
}

function drawRingedPlanet(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  tilt = -0.28
) {
  ctx.save();
  // Back half of ring
  ctx.strokeStyle = "rgba(253, 224, 71, 0.42)";
  ctx.lineWidth = Math.max(3, Math.round(radius * 0.11));
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius * 1.85, radius * 0.4, tilt, Math.PI, Math.PI * 2);
  ctx.stroke();

  // Planet body with atmospheric rim
  const bodyGrad = ctx.createRadialGradient(
    cx - radius * 0.32,
    cy - radius * 0.32,
    radius * 0.15,
    cx,
    cy,
    radius
  );
  bodyGrad.addColorStop(0, "#fde047");
  bodyGrad.addColorStop(0.45, "#f97316");
  bodyGrad.addColorStop(0.82, "#9d174d");
  bodyGrad.addColorStop(1, "#311042");
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // Subtle 16-bit horizontal cloud bands clipped to sphere
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "rgba(255, 255, 255, 0.10)";
  ctx.fillRect(cx - radius, cy - radius * 0.35, radius * 2, Math.max(2, radius * 0.14));
  ctx.fillStyle = "rgba(15, 23, 42, 0.18)";
  ctx.fillRect(cx - radius, cy + radius * 0.12, radius * 2, Math.max(2, radius * 0.18));
  ctx.restore();

  // Front half of ring
  ctx.strokeStyle = "rgba(254, 240, 138, 0.82)";
  ctx.lineWidth = Math.max(3, Math.round(radius * 0.11));
  ctx.beginPath();
  ctx.ellipse(cx, cy, radius * 1.85, radius * 0.4, tilt, 0, Math.PI);
  ctx.stroke();
  ctx.restore();
}

function drawStarship(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number,
  angleRad = 0
) {
  ctx.save();
  ctx.translate(cx, cy);
  if (angleRad !== 0) {
    ctx.rotate(angleRad);
  }
  ctx.scale(scale, scale);

  // Twin glowing thruster plumes
  const drawFlame = (fx: number) => {
    const outer = ctx.createLinearGradient(fx, 18, fx, 54);
    outer.addColorStop(0, "#fef08a");
    outer.addColorStop(0.45, "#f97316");
    outer.addColorStop(1, "rgba(244, 63, 94, 0)");
    ctx.fillStyle = outer;
    ctx.beginPath();
    ctx.moveTo(fx - 6, 18);
    ctx.lineTo(fx, 54);
    ctx.lineTo(fx + 6, 18);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(fx - 3, 18);
    ctx.lineTo(fx, 34);
    ctx.lineTo(fx + 3, 18);
    ctx.closePath();
    ctx.fill();
  };
  drawFlame(-10);
  drawFlame(10);

  // Outer swept delta wings
  const wingGrad = ctx.createLinearGradient(-44, -10, 44, 24);
  wingGrad.addColorStop(0, "#1e3a8a");
  wingGrad.addColorStop(0.5, "#2563eb");
  wingGrad.addColorStop(1, "#1e40af");
  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.lineTo(44, 16);
  ctx.lineTo(30, 25);
  ctx.lineTo(15, 16);
  ctx.lineTo(-15, 16);
  ctx.lineTo(-30, 25);
  ctx.lineTo(-44, 16);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#93c5fd";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Wingtip laser pods
  ctx.fillStyle = "#e2e8f0";
  ctx.fillRect(-42, 4, 4, 14);
  ctx.fillRect(38, 4, 4, 14);
  ctx.fillStyle = "#22d3ee";
  ctx.fillRect(-41, 0, 2, 5);
  ctx.fillRect(39, 0, 2, 5);

  // Amber/gold wing stripes
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.moveTo(-34, 13);
  ctx.lineTo(-22, 18);
  ctx.lineTo(-15, 3);
  ctx.lineTo(-23, -1);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(34, 13);
  ctx.lineTo(22, 18);
  ctx.lineTo(15, 3);
  ctx.lineTo(23, -1);
  ctx.closePath();
  ctx.fill();

  // Main metallic fuselage
  const hullGrad = ctx.createLinearGradient(-15, -42, 15, 22);
  hullGrad.addColorStop(0, "#ffffff");
  hullGrad.addColorStop(0.45, "#cbd5e1");
  hullGrad.addColorStop(1, "#475569");
  ctx.fillStyle = hullGrad;
  ctx.beginPath();
  ctx.moveTo(0, -46);
  ctx.lineTo(15, 15);
  ctx.lineTo(9, 22);
  ctx.lineTo(-9, 22);
  ctx.lineTo(-15, 15);
  ctx.closePath();
  ctx.fill();

  // Nose highlight & panel seam
  ctx.strokeStyle = "rgba(15, 23, 42, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, -44);
  ctx.lineTo(0, 20);
  ctx.stroke();

  // Glowing cyan cockpit canopy
  const canopyGrad = ctx.createLinearGradient(-4, -22, 4, 2);
  canopyGrad.addColorStop(0, "#a5f3fc");
  canopyGrad.addColorStop(0.5, "#22d3ee");
  canopyGrad.addColorStop(1, "#0369a1");
  ctx.fillStyle = canopyGrad;
  ctx.beginPath();
  ctx.ellipse(0, -10, 5.5, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(255, 255, 255, 0.7)";
  ctx.beginPath();
  ctx.ellipse(-1.8, -14, 1.8, 4.5, -0.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawEnemySaucer(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  scale: number
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);

  // Under-hull energy glow
  const glow = ctx.createRadialGradient(0, 10, 2, 0, 10, 28);
  glow.addColorStop(0, "rgba(244, 63, 94, 0.65)");
  glow.addColorStop(1, "rgba(244, 63, 94, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(-30, -4, 60, 30);

  // Lower saucer dish
  const hullGrad = ctx.createLinearGradient(-34, -8, 34, 12);
  hullGrad.addColorStop(0, "#c084fc");
  hullGrad.addColorStop(0.5, "#6d28d9");
  hullGrad.addColorStop(1, "#312e81");
  ctx.fillStyle = hullGrad;
  ctx.beginPath();
  ctx.ellipse(0, 2, 34, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#f5d0fe";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Glowing glass dome
  const domeGrad = ctx.createRadialGradient(-4, -10, 2, 0, -6, 16);
  domeGrad.addColorStop(0, "#fef08a");
  domeGrad.addColorStop(0.55, "#10b981");
  domeGrad.addColorStop(1, "#065f46");
  ctx.fillStyle = domeGrad;
  ctx.beginPath();
  ctx.ellipse(0, -4, 15, 11, 0, Math.PI, Math.PI * 2);
  ctx.closePath();
  ctx.fill();

  // Equator running lights
  const lightXs = [-22, -11, 0, 11, 22];
  for (let i = 0; i < lightXs.length; i++) {
    ctx.fillStyle = i % 2 === 0 ? "#fde047" : "#f43f5e";
    ctx.fillRect(lightXs[i] - 2, 0, 4, 4);
  }

  ctx.restore();
}

function drawPixelHeart(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  filled: boolean
) {
  const s = size;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = filled ? "#f43f5e" : "#334155";
  ctx.beginPath();
  ctx.moveTo(0, s * 0.32);
  ctx.bezierCurveTo(-s * 0.05, 0, -s * 0.55, 0, -s * 0.55, s * 0.35);
  ctx.bezierCurveTo(-s * 0.55, s * 0.65, -s * 0.15, s * 0.85, 0, s);
  ctx.bezierCurveTo(s * 0.15, s * 0.85, s * 0.55, s * 0.65, s * 0.55, s * 0.35);
  ctx.bezierCurveTo(s * 0.55, 0, s * 0.05, 0, 0, s * 0.32);
  ctx.closePath();
  ctx.fill();
  if (filled) {
    ctx.fillStyle = "#fecdd3";
    ctx.fillRect(-s * 0.34, s * 0.2, Math.max(2, s * 0.15), Math.max(2, s * 0.15));
  }
  ctx.restore();
}

function drawRivet(ctx: CanvasRenderingContext2D, cx: number, cy: number, r = 5) {
  ctx.save();
  ctx.fillStyle = "#090d16";
  ctx.beginPath();
  ctx.arc(cx, cy, r + 1.5, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, 1, cx, cy, r);
  grad.addColorStop(0, "#f8fafc");
  grad.addColorStop(0.55, "#94a3b8");
  grad.addColorStop(1, "#334155");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function generateScreenshotSample(): HTMLCanvasElement {
  const w = 640;
  const h = 480;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const horizonY = 334;

  // Deep indigo-to-magenta sunset sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
  sky.addColorStop(0, "#05071a");
  sky.addColorStop(0.38, "#161142");
  sky.addColorStop(0.72, "#4a1259");
  sky.addColorStop(0.92, "#be185d");
  sky.addColorStop(1, "#f97316");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizonY);

  // Twinkling pixel starfield in upper sky
  drawStarfield(ctx, w, horizonY - 85, 130, 1993, 8);

  // Segmented retro synthwave sunset disc behind mountains
  ctx.save();
  const sunX = 320;
  const sunY = 278;
  const sunR = 66;
  const sunGrad = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sunGrad.addColorStop(0, "#fef08a");
  sunGrad.addColorStop(0.45, "#fb923c");
  sunGrad.addColorStop(1, "#ec4899");
  ctx.fillStyle = sunGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.fill();
  // Horizontal sunset scan-cut stripes
  ctx.fillStyle = "#5b1358";
  for (const band of [
    { y: 274, h: 3 },
    { y: 286, h: 4 },
    { y: 299, h: 6 },
    { y: 314, h: 8 },
  ]) {
    ctx.fillRect(sunX - sunR, band.y, sunR * 2, band.h);
  }
  ctx.restore();

  // Distant ringed planet in upper-right
  drawRingedPlanet(ctx, 515, 112, 34);

  // Layered parallax neon mountains
  const drawMountainLayer = (
    peaks: number[],
    heights: number[],
    fill: string,
    rimColor: string
  ) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    for (let i = 0; i < peaks.length; i++) {
      ctx.lineTo(peaks[i], horizonY - heights[i]);
    }
    ctx.lineTo(w, horizonY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = rimColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < peaks.length; i++) {
      if (i === 0) ctx.moveTo(peaks[i], horizonY - heights[i]);
      else ctx.lineTo(peaks[i], horizonY - heights[i]);
    }
    ctx.stroke();
  };

  drawMountainLayer(
    [0, 55, 115, 185, 255, 315, 385, 455, 535, 595, 640],
    [22, 68, 34, 82, 42, 70, 32, 86, 44, 62, 26],
    "#180d36",
    "rgba(244, 114, 182, 0.7)"
  );
  drawMountainLayer(
    [0, 40, 95, 155, 220, 290, 355, 425, 495, 570, 640],
    [12, 42, 18, 52, 24, 38, 16, 48, 22, 44, 14],
    "#0c0720",
    "rgba(34, 211, 238, 0.6)"
  );

  // Synthwave horizon grid
  const groundGrad = ctx.createLinearGradient(0, horizonY, 0, h);
  groundGrad.addColorStop(0, "#190934");
  groundGrad.addColorStop(1, "#070414");
  ctx.fillStyle = groundGrad;
  ctx.fillRect(0, horizonY, w, h - horizonY);

  ctx.strokeStyle = "rgba(236, 72, 153, 0.58)";
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 11; i++) {
    const t = i / 11;
    const yy = horizonY + t * t * (h - horizonY);
    ctx.beginPath();
    ctx.moveTo(0, yy);
    ctx.lineTo(w, yy);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(34, 211, 238, 0.35)";
  for (let i = -9; i <= 9; i++) {
    ctx.beginPath();
    ctx.moveTo(w / 2 + i * 28, horizonY);
    ctx.lineTo(w / 2 + i * 116, h);
    ctx.stroke();
  }
  // Glowing horizon seam
  ctx.fillStyle = "#f472b6";
  ctx.fillRect(0, horizonY - 1, w, 2);

  // Glowing plasma shots (side-scroller left-to-right fire)
  ctx.save();
  ctx.shadowColor = "#22d3ee";
  ctx.shadowBlur = 10;
  const bolts = [
    { x: 222, y: 204, len: 34 },
    { x: 222, y: 234, len: 34 },
    { x: 306, y: 218, len: 42 },
    { x: 392, y: 214, len: 28 },
  ];
  for (const b of bolts) {
    ctx.fillStyle = "#06b6d4";
    ctx.fillRect(b.x, b.y - 3, b.len, 6);
    ctx.fillStyle = "#ecfeff";
    ctx.fillRect(b.x + 3, b.y - 1.5, b.len - 6, 3);
  }
  ctx.restore();

  // Enemy saucers on right side
  drawEnemySaucer(ctx, 488, 214, 1.18);
  drawEnemySaucer(ctx, 438, 128, 0.72);
  drawEnemySaucer(ctx, 558, 286, 0.76);

  // Hero starfighter sprite flying left-to-right (rotated +90 deg)
  drawStarship(ctx, 155, 220, 1.15, Math.PI / 2);

  // Crisp arcade top HUD bar
  ctx.fillStyle = "rgba(5, 7, 20, 0.84)";
  ctx.fillRect(0, 0, w, 40);
  ctx.fillStyle = "rgba(56, 189, 248, 0.55)";
  ctx.fillRect(0, 39, w, 1);

  ctx.textBaseline = "middle";
  ctx.font = "bold 15px monospace";
  ctx.fillStyle = "#f43f5e";
  ctx.fillText("1P", 18, 20);
  ctx.fillStyle = "#f8fafc";
  ctx.fillText("084200", 46, 20);

  ctx.textAlign = "center";
  ctx.fillStyle = "#fbbf24";
  ctx.fillText("STAGE 2-3", w / 2, 20);

  // Health hearts & segmented shield bar on right
  ctx.textAlign = "left";
  drawPixelHeart(ctx, 458, 13, 14, true);
  drawPixelHeart(ctx, 478, 13, 14, true);
  drawPixelHeart(ctx, 498, 13, 14, true);

  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(520, 12, 102, 16);
  for (let seg = 0; seg < 6; seg++) {
    ctx.fillStyle = seg < 5 ? "#22d3ee" : "#1e293b";
    ctx.fillRect(524 + seg * 16, 15, 12, 10);
  }

  return canvas;
}

function generateCoverSample(): HTMLCanvasElement {
  const w = 360;
  const h = 480;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Dark outer console case background
  ctx.fillStyle = "#060913";
  ctx.fillRect(0, 0, w, h);

  // Inner illustration area
  const pad = 10;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, innerW, innerH);
  ctx.clip();

  // Deep cosmic gradient
  const spaceGrad = ctx.createLinearGradient(0, 50, w, h);
  spaceGrad.addColorStop(0, "#090d24");
  spaceGrad.addColorStop(0.5, "#1e1b4b");
  spaceGrad.addColorStop(0.85, "#4c1d95");
  spaceGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = spaceGrad;
  ctx.fillRect(pad, pad, innerW, innerH);

  // Rich nebula clouds
  const nebPink = ctx.createRadialGradient(255, 180, 14, 255, 180, 170);
  nebPink.addColorStop(0, "rgba(236, 72, 153, 0.45)");
  nebPink.addColorStop(0.55, "rgba(139, 92, 246, 0.22)");
  nebPink.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = nebPink;
  ctx.fillRect(pad, pad, innerW, innerH);

  const nebCyan = ctx.createRadialGradient(95, 235, 10, 95, 235, 145);
  nebCyan.addColorStop(0, "rgba(34, 211, 238, 0.34)");
  nebCyan.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = nebCyan;
  ctx.fillRect(pad, pad, innerW, innerH);

  drawStarfield(ctx, w, 340, 110, 1994, 6);
  drawRingedPlanet(ctx, 258, 145, 48, -0.32);

  // Diagonal action light streak behind starfighter
  ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
  ctx.beginPath();
  ctx.moveTo(0, 310);
  ctx.lineTo(w, 130);
  ctx.lineTo(w, 165);
  ctx.lineTo(0, 345);
  ctx.closePath();
  ctx.fill();

  // Hero starfighter soaring diagonally up-right
  drawStarship(ctx, 160, 220, 1.55, 0.46);

  // Sleek metallic-slate top banner ("SUPER 16-BIT")
  const bannerGrad = ctx.createLinearGradient(0, pad, 0, pad + 46);
  bannerGrad.addColorStop(0, "#475569");
  bannerGrad.addColorStop(0.45, "#334155");
  bannerGrad.addColorStop(1, "#0f172a");
  ctx.fillStyle = bannerGrad;
  ctx.fillRect(pad, pad, innerW, 46);

  // Banner accent lines
  ctx.fillStyle = "#f59e0b";
  ctx.fillRect(pad, pad + 44, innerW, 3);
  ctx.fillStyle = "#22d3ee";
  ctx.fillRect(pad, pad + 47, innerW, 1.5);

  // Red/gold side pips on top banner
  ctx.fillStyle = "#ef4444";
  ctx.fillRect(pad + 14, pad + 18, 28, 8);
  ctx.fillRect(w - pad - 42, pad + 18, 28, 8);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 15px sans-serif";
  ctx.fillStyle = "#f8fafc";
  ctx.fillText("SUPER 16-BIT", w / 2, pad + 23);

  // Lower title vignette
  const titleBg = ctx.createLinearGradient(0, 290, 0, h - pad);
  titleBg.addColorStop(0, "rgba(6, 9, 19, 0)");
  titleBg.addColorStop(0.45, "rgba(6, 9, 19, 0.78)");
  titleBg.addColorStop(1, "rgba(6, 9, 19, 0.96)");
  ctx.fillStyle = titleBg;
  ctx.fillRect(pad, 290, innerW, h - pad - 290);

  // Bold gold/amber serif/display title "STAR VANGUARD"
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const drawDisplayLine = (text: string, y: number, font: string) => {
    ctx.font = font;
    ctx.lineJoin = "round";
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#020617";
    ctx.strokeText(text, w / 2, y);

    const g = ctx.createLinearGradient(0, y - 22, 0, y + 22);
    g.addColorStop(0, "#fffbeb");
    g.addColorStop(0.35, "#fde047");
    g.addColorStop(0.65, "#f59e0b");
    g.addColorStop(1, "#b45309");
    ctx.fillStyle = g;
    ctx.fillText(text, w / 2, y);
  };

  drawDisplayLine("STAR", 342, "900 32px Georgia, serif");
  drawDisplayLine("VANGUARD", 382, "900 40px Georgia, serif");

  ctx.font = "bold 11px monospace";
  ctx.fillStyle = "#67e8f9";
  ctx.fillText("GALACTIC ASSAULT CARTRIDGE", w / 2, 414);
  ctx.restore();

  // Bottom-left Seal of Quality badge
  ctx.save();
  ctx.fillStyle = "#0f172a";
  ctx.strokeStyle = "#fbbf24";
  ctx.lineWidth = 2;
  drawRoundedRectPath(ctx, pad + 14, h - pad - 40, 108, 26, 13);
  ctx.fill();
  ctx.stroke();
  ctx.font = "bold 9px monospace";
  ctx.fillStyle = "#fde047";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("SEAL OF QUALITY", pad + 68, h - pad - 27);
  ctx.restore();

  // Bottom-right Age Rating badge
  ctx.save();
  drawRoundedRectPath(ctx, w - pad - 56, h - pad - 44, 42, 32, 4);
  ctx.fillStyle = "#f8fafc";
  ctx.fill();
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = "#0f172a";
  ctx.fillRect(w - pad - 56, h - pad - 44, 42, 10);
  ctx.font = "bold 7px sans-serif";
  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("RATING", w - pad - 35, h - pad - 39);
  ctx.font = "900 16px sans-serif";
  ctx.fillStyle = "#0f172a";
  ctx.fillText("E", w - pad - 35, h - pad - 22);
  ctx.restore();

  ctx.restore();

  // Clean dark edge framing with subtle bevel
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad - 0.5, pad - 0.5, innerW + 1, innerH + 1);
  ctx.strokeStyle = "#020617";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, w - 2, h - 2);

  return canvas;
}

function generateWheelSample(): HTMLCanvasElement {
  const w = 460;
  const h = 170;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Render crisp glowing gold-to-orange lettering onto an offscreen canvas so
  // the specular shine bar clips strictly to the glyph alpha (transparent BG!).
  const textLayer = createCanvas(w, h);
  const tctx = textLayer.getContext("2d");
  if (tctx) {
    tctx.save();
    tctx.translate(w / 2 - 22, h / 2 + 4);
    tctx.rotate(-0.045);
    tctx.textAlign = "center";
    tctx.textBaseline = "middle";
    tctx.lineJoin = "round";

    // Upper "STAR"
    tctx.font = "900 italic 30px sans-serif";
    const starGrad = tctx.createLinearGradient(0, -48, 0, -18);
    starGrad.addColorStop(0, "#fffbeb");
    starGrad.addColorStop(0.5, "#fde047");
    starGrad.addColorStop(1, "#f97316");
    tctx.fillStyle = starGrad;
    tctx.fillText("STAR", -12, -31);

    // Main "VANGUARD"
    tctx.font = "900 italic 54px sans-serif";
    const mainGrad = tctx.createLinearGradient(0, -14, 0, 40);
    mainGrad.addColorStop(0, "#ffffff");
    mainGrad.addColorStop(0.28, "#fde047");
    mainGrad.addColorStop(0.62, "#f59e0b");
    mainGrad.addColorStop(1, "#ea580c");
    tctx.fillStyle = mainGrad;
    tctx.fillText("VANGUARD", 0, 14);

    // Subtle specular shine bar clipped strictly to text pixels
    tctx.globalCompositeOperation = "source-atop";
    const shineGrad = tctx.createLinearGradient(-190, -30, 190, 20);
    shineGrad.addColorStop(0, "rgba(255,255,255,0)");
    shineGrad.addColorStop(0.42, "rgba(255,255,255,0)");
    shineGrad.addColorStop(0.5, "rgba(255,255,255,0.52)");
    shineGrad.addColorStop(0.58, "rgba(255,255,255,0)");
    shineGrad.addColorStop(1, "rgba(255,255,255,0)");
    tctx.fillStyle = shineGrad;
    tctx.fillRect(-230, -70, 460, 140);
    tctx.restore();
  }

  // Thick dark outline + soft drop shadow on main transparent canvas
  ctx.save();
  ctx.translate(w / 2 - 22, h / 2 + 4);
  ctx.rotate(-0.045);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  ctx.shadowColor = "rgba(2, 6, 23, 0.65)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 4;

  ctx.font = "900 italic 30px sans-serif";
  ctx.lineWidth = 8;
  ctx.strokeStyle = "#020617";
  ctx.strokeText("STAR", -12, -31);

  ctx.font = "900 italic 54px sans-serif";
  ctx.lineWidth = 11;
  ctx.strokeStyle = "#020617";
  ctx.strokeText("VANGUARD", 0, 14);
  ctx.restore();

  // Composite specular-lit gold text over the thick dark outline
  ctx.drawImage(textLayer, 0, 0);

  // Cyan "EX" emblem badge on right (high contrast on both dark and light backdrops)
  ctx.save();
  ctx.translate(w - 58, h / 2 - 6);
  ctx.rotate(-0.06);

  drawRoundedRectPath(ctx, -30, -24, 60, 48, 11);
  ctx.fillStyle = "#020617";
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#020617";
  ctx.stroke();

  const badgeGrad = ctx.createLinearGradient(0, -20, 0, 20);
  badgeGrad.addColorStop(0, "#22d3ee");
  badgeGrad.addColorStop(0.55, "#0284c7");
  badgeGrad.addColorStop(1, "#0369a1");
  drawRoundedRectPath(ctx, -27, -21, 54, 42, 9);
  ctx.fillStyle = badgeGrad;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#e0f2fe";
  ctx.stroke();

  ctx.font = "900 italic 25px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#082f49";
  ctx.strokeText("EX", 0, 1);
  ctx.fillStyle = "#ffffff";
  ctx.fillText("EX", 0, 1);
  ctx.restore();

  return canvas;
}

function generateMarqueeSample(): HTMLCanvasElement {
  const w = 520;
  const h = 150;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Dark cosmic backdrop
  const bg = ctx.createRadialGradient(w / 2, h / 2, 16, w / 2, h / 2, 290);
  bg.addColorStop(0, "#312e81");
  bg.addColorStop(0.55, "#17143b");
  bg.addColorStop(1, "#070914");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Warm amber light rays radiating from center
  ctx.save();
  ctx.translate(w / 2, h / 2);
  const rayCount = 16;
  for (let i = 0; i < rayCount; i++) {
    const a0 = (i / rayCount) * Math.PI * 2;
    const a1 = a0 + (Math.PI * 2) / (rayCount * 2.4);
    const rayGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, 280);
    rayGrad.addColorStop(0, "rgba(251, 191, 36, 0.24)");
    rayGrad.addColorStop(0.7, "rgba(245, 158, 11, 0.08)");
    rayGrad.addColorStop(1, "rgba(245, 158, 11, 0)");
    ctx.fillStyle = rayGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a0) * 320, Math.sin(a0) * 320);
    ctx.lineTo(Math.cos(a1) * 320, Math.sin(a1) * 320);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  drawStarfield(ctx, w, h, 48, 1995, 4);

  // Illuminated cabinet trim
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.strokeStyle = "#22d3ee";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // Decorative corner rivets
  drawRivet(ctx, 18, 18, 4.5);
  drawRivet(ctx, w - 18, 18, 4.5);
  drawRivet(ctx, 18, h - 18, 4.5);
  drawRivet(ctx, w - 18, h - 18, 4.5);

  // Bold centered "STAR VANGUARD" arcade logotype
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  ctx.font = "900 italic 48px sans-serif";
  ctx.shadowColor = "rgba(251, 191, 36, 0.45)";
  ctx.shadowBlur = 14;
  ctx.lineWidth = 9;
  ctx.strokeStyle = "#020617";
  ctx.strokeText("STAR VANGUARD", w / 2, h / 2 - 8);
  ctx.shadowBlur = 0;

  const grad = ctx.createLinearGradient(0, h / 2 - 34, 0, h / 2 + 18);
  grad.addColorStop(0, "#fffbeb");
  grad.addColorStop(0.35, "#fde047");
  grad.addColorStop(0.68, "#f59e0b");
  grad.addColorStop(1, "#ef4444");
  ctx.fillStyle = grad;
  ctx.fillText("STAR VANGUARD", w / 2, h / 2 - 8);

  ctx.font = "bold 11px monospace";
  ctx.fillStyle = "#67e8f9";
  ctx.fillText("INSERT COIN  •  16-BIT ARCADE SYSTEM  •  1-2 PLAYERS", w / 2, h - 24);
  ctx.restore();

  return canvas;
}

function generateTextureSample(): HTMLCanvasElement {
  const w = 280;
  const h = 340;
  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Molded dark-slate cartridge shell
  const shellGrad = ctx.createLinearGradient(0, 0, w, h);
  shellGrad.addColorStop(0, "#333a4a");
  shellGrad.addColorStop(0.5, "#242936");
  shellGrad.addColorStop(1, "#181c26");
  ctx.fillStyle = shellGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle molded outer shell bevel
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, w - 4, h - 4);

  // Molded top grip ridges
  for (let y = 16; y < 70; y += 10) {
    ctx.fillStyle = "#12151e";
    ctx.fillRect(20, y, w - 40, 4);
    ctx.fillStyle = "#475569";
    ctx.fillRect(20, y + 4, w - 40, 2);
  }

  // Recessed cartridge label
  const lx = 24;
  const ly = 86;
  const lw = w - 48;
  const lh = 210;
  ctx.save();
  drawRoundedRectPath(ctx, lx, ly, lw, lh, 10);
  ctx.fillStyle = "#0b0f1c";
  ctx.fill();
  ctx.clip();

  // Mini cosmic backdrop inside label
  const lblBg = ctx.createLinearGradient(lx, ly, lx + lw, ly + lh);
  lblBg.addColorStop(0, "#0f172a");
  lblBg.addColorStop(0.55, "#1e1b4b");
  lblBg.addColorStop(1, "#3b0764");
  ctx.fillStyle = lblBg;
  ctx.fillRect(lx, ly, lw, lh);
  drawStarfield(ctx, w, ly + 135, 36, 1996, 2);

  // Holographic prism header strip
  const holo = ctx.createLinearGradient(lx, ly, lx + lw, ly);
  holo.addColorStop(0, "#ec4899");
  holo.addColorStop(0.35, "#f59e0b");
  holo.addColorStop(0.68, "#22d3ee");
  holo.addColorStop(1, "#8b5cf6");
  ctx.fillStyle = holo;
  ctx.fillRect(lx, ly + 14, lw, 9);

  // Mini hero starfighter silhouette
  drawStarship(ctx, w / 2, ly + 72, 0.8, 0.25);

  // Label title "STAR VANGUARD · 16-MEG"
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "900 italic 22px sans-serif";
  ctx.strokeStyle = "#020617";
  ctx.lineWidth = 5;
  ctx.strokeText("STAR VANGUARD", w / 2, ly + 134);
  const titleGrad = ctx.createLinearGradient(0, ly + 120, 0, ly + 148);
  titleGrad.addColorStop(0, "#fef08a");
  titleGrad.addColorStop(1, "#f59e0b");
  ctx.fillStyle = titleGrad;
  ctx.fillText("STAR VANGUARD", w / 2, ly + 134);

  // 16-MEG pill badge
  drawRoundedRectPath(ctx, w / 2 - 48, ly + 152, 96, 20, 5);
  ctx.fillStyle = "#0284c7";
  ctx.fill();
  ctx.font = "bold 11px monospace";
  ctx.fillStyle = "#f8fafc";
  ctx.fillText("16-MEG ROM", w / 2, ly + 162);

  ctx.font = "10px monospace";
  ctx.fillStyle = "#94a3b8";
  ctx.fillText("STAR VANGUARD · 16-MEG", w / 2, ly + 190);
  ctx.restore();

  // Crisp label border
  drawRoundedRectPath(ctx, lx, ly, lw, lh, 10);
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Bottom molded directional arrow
  ctx.fillStyle = "#12151e";
  ctx.beginPath();
  ctx.moveTo(w / 2 - 12, h - 26);
  ctx.lineTo(w / 2 + 12, h - 26);
  ctx.lineTo(w / 2, h - 10);
  ctx.closePath();
  ctx.fill();

  return canvas;
}

/**
 * Generates crisp procedural retro-game placeholder canvases for all standard
 * Skyscraper resource types.
 */
export function createSampleResources(): ResourceImageMap {
  return {
    screenshot: generateScreenshotSample(),
    cover: generateCoverSample(),
    wheel: generateWheelSample(),
    marquee: generateMarqueeSample(),
    texture: generateTextureSample(),
  };
}
