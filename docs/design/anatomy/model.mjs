/** True pipeline numbers shared by the figure readout, motion and caption. */

export const OUTPUT_WIDTH = 1080;
export const OUTPUT_HEIGHT = 1920;
export const OUTPUT_ASPECT = "9:16";
export const RENDER_FPS = 30;

/** Five-scene preset at 30 s total: equal beats. */
export const PRESET_SCENE_COUNT = 5;
export const PRESET_TOTAL_MS = 30_000;
export const PRESET_SCENE_MS = PRESET_TOTAL_MS / PRESET_SCENE_COUNT;

export const OVERLAY_SAFE_TOP_FRAC = 0.15;
export const OVERLAY_SAFE_BOTTOM_FRAC = 0.2;
export const OVERLAY_CAPTION_MAX_LINES = 3;

export const CAPTION_EMPTY_HINT = "Add a short caption";

export const MOTION_GENTLE = { zoomStart: 1, zoomEnd: 1.06, panScale: 1.06 };
export const MOTION_STRONG = { zoomStart: 1, zoomEnd: 1.3, panScale: 1.25 };
export const MOTION_NONE = { zoomStart: 1, zoomEnd: 1, panScale: 1 };

export const SPOKEN_TAKE_PAD_MS = 120;

/** Demo scene 1: empty caption stays silent with the hint only. */
export const DEMO_SCENE1_CAPTION = "";
export const DEMO_SCENE1_BEAT_MS = PRESET_SCENE_MS;

/** Example take shorter than the beat: plays inside the beat, scene stays 6.0 s. */
export const DEMO_TAKE_MS = 2800;

/** Example take that would grow the scene (take + pad > beat). */
export function spokenSceneMsForTake(takeMs) {
  const take = Math.ceil(takeMs);
  return Math.max(500, take + SPOKEN_TAKE_PAD_MS);
}

export function sceneDurationAfterTake(beatMs, takeMs) {
  const needed = spokenSceneMsForTake(takeMs);
  return Math.max(beatMs, needed);
}

export function zoomAtProgress(strength, progress) {
  const t = strength === "strong" ? MOTION_STRONG : strength === "none" ? MOTION_NONE : MOTION_GENTLE;
  const ease = progress * progress * (3 - 2 * progress);
  return t.zoomStart + (t.zoomEnd - t.zoomStart) * ease;
}

export function readoutLine(state) {
  const {
    phase,
    sceneLit = 0,
    takeMs = 0,
    takeProgress = 0,
    strength = "gentle",
    zoom = 1,
    cardOut = false,
  } = state;
  const safeTop = Math.round(OUTPUT_HEIGHT * OVERLAY_SAFE_TOP_FRAC);
  const safeBottom = Math.round(OUTPUT_HEIGHT * OVERLAY_SAFE_BOTTOM_FRAC);
  const beat = (PRESET_SCENE_MS / 1000).toFixed(1);
  if (phase === "idle") {
    return `${OUTPUT_WIDTH}x${OUTPUT_HEIGHT} · ${RENDER_FPS} fps · ${PRESET_SCENE_COUNT} scenes x ${beat} s`;
  }
  if (phase === "feed") return `stills onto rail · slot ${sceneLit || 1} of ${PRESET_SCENE_COUNT}`;
  if (phase === "voice") {
    const inside = takeMs + SPOKEN_TAKE_PAD_MS <= DEMO_SCENE1_BEAT_MS ? "inside beat" : "grew past beat";
    return `scene 1 take ${(takeProgress * takeMs).toFixed(0)} ms · ${inside} · pad ${SPOKEN_TAKE_PAD_MS} ms`;
  }
  if (phase === "gate") {
    return `9:16 gate · zoom ${zoom.toFixed(2)} (${strength}) · safe ${safeTop}/${safeBottom} px`;
  }
  if (phase === "render") return `ffmpeg + libass · same plan as preview`;
  if (phase === "done" || cardOut) {
    return `card ${OUTPUT_WIDTH}x${OUTPUT_HEIGHT} · ${PRESET_TOTAL_MS / 1000}s reel · gentle ${MOTION_GENTLE.zoomStart.toFixed(2)}-${MOTION_GENTLE.zoomEnd.toFixed(2)}`;
  }
  return `${OUTPUT_WIDTH}x${OUTPUT_HEIGHT} · ${RENDER_FPS} fps`;
}