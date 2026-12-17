export const ZOOMS = [1, 2, 3, 4, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64] as const;
const MAX_ZOOM = Math.max(...ZOOMS);

const FIT_SIDE = 48;
const FIT_TOP = 96;
const FIT_BOTTOM = 16;
const FIT_FILL = 0.8;
const FIT_AIR_FROM = 8;

export type Vec = { x: number; y: number };
export type Size = { width: number; height: number };
export type StageSize = Size & { dpr: number };
export type Stage = StageSize & { covered: number };

export type View =
  | { mode: "fit"; target: string | null }
  | {
    mode: "zoomed";
    target: string | null;
    zoom: number;
    pan: Vec;
  };

export type Geometry = { level: number; zoom: number; origin: Vec };

export type ViewAction =
  | { type: "zoom"; target: string | null; direction: 1 | -1; anchor?: Vec; stage: Stage; art: Size }
  | { type: "pan"; target: string | null; delta: Vec; stage: Stage; art: Size }
  | { type: "fit"; target: string | null };

const fitted = (target: string | null): View => ({ mode: "fit", target });

export function resolveView(view: View, target: string | null): View {
  return view.target === target ? view : fitted(target);
}

function clearHeight(stage: Stage): number {
  const room = stage.height - FIT_TOP - FIT_BOTTOM;
  return Math.max(room - stage.covered, room / 2);
}

function drawnZoom(level: number, dpr: number): number {
  return Math.max(1, Math.round(level * dpr)) / dpr;
}

function fitZoom(stage: Stage, art: Size): number {
  const room = Math.min((stage.width - 2 * FIT_SIDE) / art.width, clearHeight(stage) / art.height);
  let level = Math.min(Math.max(Math.floor(room >= FIT_AIR_FROM ? room * FIT_FILL : room), 1), MAX_ZOOM);
  while (level > 1 && drawnZoom(level, stage.dpr) > room) { level--; }
  return level;
}

function fitCenter(stage: Stage): Vec {
  return { x: stage.width / 2, y: FIT_TOP + clearHeight(stage) / 2 };
}

function panCenter(stage: Stage): Vec {
  return fitCenter({ ...stage, covered: 0 });
}

function panOf(view: View, stage: Stage): Vec {
  if (view.mode === "zoomed") { return view.pan; }
  const fit = fitCenter(stage);
  const from = panCenter(stage);
  return { x: fit.x - from.x, y: fit.y - from.y };
}

export function geometry(view: View, stage: Stage, art: Size): Geometry {
  const level = view.mode === "fit" ? fitZoom(stage, art) : view.zoom;
  const pan = panOf(view, stage);
  const zoom = drawnZoom(level, stage.dpr);
  const c = panCenter(stage);
  const snap = (css: number) => Math.round(css * stage.dpr) / stage.dpr;
  return {
    level,
    zoom,
    origin: {
      x: snap(c.x + pan.x - (art.width * zoom) / 2),
      y: snap(c.y + pan.y - (art.height * zoom) / 2),
    },
  };
}

export function nextZoom(zoom: number, direction: 1 | -1): number {
  const next = direction === 1 ? ZOOMS.find((z) => z > zoom) : ZOOMS.findLast((z) => z < zoom);
  return next ?? zoom;
}

export function cellAt(geo: Geometry, art: Size, point: Vec): Vec | null {
  const x = Math.floor((point.x - geo.origin.x) / geo.zoom);
  const y = Math.floor((point.y - geo.origin.y) / geo.zoom);
  return x >= 0 && y >= 0 && x < art.width && y < art.height ? { x, y } : null;
}

export function viewReducer(state: View, action: ViewAction): View {
  const view = resolveView(state, action.target);
  switch (action.type) {
    case "fit":
      return fitted(action.target);
    case "pan": {
      const { level } = geometry(view, action.stage, action.art);
      const pan = panOf(view, action.stage);
      return { mode: "zoomed", target: action.target, zoom: level, pan: { x: pan.x + action.delta.x, y: pan.y + action.delta.y } };
    }
    case "zoom": {
      const { stage, art } = action;
      const geo = geometry(view, stage, art);
      const level = nextZoom(geo.level, action.direction);
      if (level === geo.level) { return view; }
      const zoom = drawnZoom(level, stage.dpr);
      const anchor = action.anchor ?? fitCenter(stage);
      const ratio = zoom / geo.zoom;
      const origin = { x: anchor.x - (anchor.x - geo.origin.x) * ratio, y: anchor.y - (anchor.y - geo.origin.y) * ratio };
      const c = panCenter(stage);
      return {
        mode: "zoomed",
        target: action.target,
        zoom: level,
        pan: { x: origin.x + (art.width * zoom) / 2 - c.x, y: origin.y + (art.height * zoom) / 2 - c.y },
      };
    }
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
