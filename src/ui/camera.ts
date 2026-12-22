// Where the picture sits on screen, and which part of it to render at what density. Plain
// numbers in, plain numbers out, so it is tested without a browser.

/** `zoom` CSS pixels per input pixel; input point (cx, cy) sits at the centre of the viewport. */
export interface Camera {
  zoom: number;
  cx: number;
  cy: number;
}

export interface Box {
  width: number;
  height: number;
}

/** Room taken by controls on each side, in CSS pixels. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type Rect = readonly [x: number, y: number, w: number, h: number];

/** The whole picture, centred in the room the controls leave. */
export function fitCamera(img: Box, vp: Box, ins: Insets): Camera {
  const roomW = Math.max(1, vp.width - ins.left - ins.right);
  const roomH = Math.max(1, vp.height - ins.top - ins.bottom);
  const zoom = Math.min(roomW / img.width, roomH / img.height);
  return {
    zoom,
    cx: img.width / 2 - (ins.left - ins.right) / 2 / zoom,
    cy: img.height / 2 - (ins.top - ins.bottom) / 2 / zoom,
  };
}

/** Zoom by `factor` keeping the input point under screen point (sx, sy) where it is. */
export function zoomAt(
  cam: Camera,
  factor: number,
  sx: number,
  sy: number,
  vp: Box,
  min: number,
  max: number,
): Camera {
  const zoom = Math.min(max, Math.max(min, cam.zoom * factor));
  const dx = sx - vp.width / 2;
  const dy = sy - vp.height / 2;
  return {
    zoom,
    cx: cam.cx + dx / cam.zoom - dx / zoom,
    cy: cam.cy + dy / cam.zoom - dy / zoom,
  };
}

/** Move the picture by (dx, dy) CSS pixels. */
export function panBy(cam: Camera, dx: number, dy: number): Camera {
  return { zoom: cam.zoom, cx: cam.cx - dx / cam.zoom, cy: cam.cy - dy / cam.zoom };
}

/**
 * The same zoom with the picture where it can be found: in its fitted place at the fitted size
 * (`fit`), anywhere that leaves some of it at the centre of the window from twice that on, and
 * in between on the way from one to the other.
 */
export function keepInView(cam: Camera, img: Box, fit: Camera): Camera {
  const { zoom } = cam;
  const free = Math.min(1, Math.max(0, zoom / fit.zoom - 1));
  const hold = (c: number, size: number, fitC: number) => {
    // Where the picture's centre is on screen, from the centre of the window.
    const home = (size / 2 - fitC) * fit.zoom;
    const reach = (size / 2) * zoom;
    const at = (size / 2 - c) * zoom;
    const low = home + (-reach - home) * free;
    const high = home + (reach - home) * free;
    return size / 2 - Math.min(high, Math.max(low, at)) / zoom;
  };
  return { zoom, cx: hold(cam.cx, img.width, fit.cx), cy: hold(cam.cy, img.height, fit.cy) };
}

export function toScreen(cam: Camera, vp: Box, x: number, y: number): [number, number] {
  return [(x - cam.cx) * cam.zoom + vp.width / 2, (y - cam.cy) * cam.zoom + vp.height / 2];
}

export interface RenderRegion {
  /** Whole input pixels, inside the picture. */
  view: readonly [number, number, number, number];
  /** Rendered pixels per input pixel. */
  density: number;
}

/**
 * What to render for showing `rect` at `devicePerInput` device pixels per input pixel: a little
 * more than the rectangle, snapped to a coarse grid so small pans reuse the last render, at the
 * density the screen needs (never more than `maxPixels` rendered pixels, `maxSide` pixels along a
 * side or `maxDensity`).
 */
export function renderRegion(
  rect: Rect,
  img: Box,
  devicePerInput: number,
  maxDensity: number,
  maxPixels: number,
  maxSide = Number.POSITIVE_INFINITY,
): RenderRegion | null {
  const [x, y, w, h] = rect;
  const grid = 2 ** Math.max(0, Math.floor(Math.log2(Math.max(w, h) / 8)));
  const margin = Math.max(w, h) / 8;
  const x0 = Math.max(0, Math.floor((x - margin) / grid) * grid);
  const y0 = Math.max(0, Math.floor((y - margin) / grid) * grid);
  const x1 = Math.min(img.width, Math.ceil((x + w + margin) / grid) * grid);
  const y1 = Math.min(img.height, Math.ceil((y + h + margin) / grid) * grid);
  if (x1 <= x0 || y1 <= y0) return null;
  const vw = x1 - x0;
  const vh = y1 - y0;
  let density = Math.max(1, Math.min(maxDensity, Math.ceil(devicePerInput - 1e-6)));
  const fit = Math.floor(Math.min(Math.sqrt(maxPixels / (vw * vh)), maxSide / Math.max(vw, vh)));
  if (density > fit) density = Math.max(1, fit);
  return { view: [x0, y0, vw, vh], density };
}
