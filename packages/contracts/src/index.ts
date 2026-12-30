import type { SceneKind } from "./scene-kind.js";
import { validateSceneKindFields } from "./scene-kind.js";

export const contractVersion = 1 as const;

/** Partner and command validation failures map to HTTP 422 in the API. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

/**
 * Scenes one project storyboard can hold. Manual storyboards and photo reels
 * share the cap, and a photo reel spends its last scene on the end card, so the
 * studio takes at most 31 photos. Render cost follows total frames, not the
 * scene count, because the worker renders one clip at a time.
 */
export const MAX_STORYBOARD_SCENES = 32;

export type AccountState = "active" | "suspended" | "deletion_pending";
export type MotionPreset = "none" | "push" | "zoom" | "zoom_out";
/**
 * How far a reel lets its stills move. Absent means gentle, so every reel
 * recorded before this field calms down instead of cropping its text.
 */
export const motionStrengths = ["gentle", "strong"] as const;
export type MotionStrength = (typeof motionStrengths)[number];
/** How a picture fills the frame. Absent means cover, the full-bleed crop. */
export const sceneFits = ["cover", "contain"] as const;
export type SceneFit = (typeof sceneFits)[number];
/** Brand mark lockup size. Absent means compact, the quiet corner mark. */
export const brandMarkSizes = ["compact", "standard"] as const;
export type BrandMarkSize = (typeof brandMarkSizes)[number];
export const overlayPlaces = ["bottom", "center", "top"] as const;
export type OverlayPlace = (typeof overlayPlaces)[number];
export const overlayLooks = ["caption", "title", "poster", "spoken"] as const;
export type OverlayLook = (typeof overlayLooks)[number];
export const pictureKinds = ["stock", "footage", "document"] as const;
export type PictureKind = (typeof pictureKinds)[number];

export {
  sceneKinds,
  type SceneKind,
  sceneKindOf,
  isCardSceneKind,
  sceneNeedsMedia,
  sceneCardContentReady,
  validateSceneKindFields,
  cardFieldsOnlyOnCards
} from "./scene-kind.js";

export interface CaptionCue {
  text: string;
  start_ms: number;
  end_ms: number;
}

export interface Scene {
  id: string;
  order: number;
  caption: string;
  duration_ms: number;
  focal_x: number;
  focal_y: number;
  motion: MotionPreset;
  audio_level: number;
  ducking: boolean;
  media_id?: string;
  /** Search/generation intent, separate from viewer-facing caption copy. */
  visual_prompt?: string;
  /** Optional timed schedule over `caption`; absent/empty means "derive it". */
  caption_cues?: CaptionCue[];
  /** Optional large overlay above `caption`. */
  title?: string;
  /** Where title/caption sit; omitted means bottom. */
  overlay_place?: OverlayPlace;
  /** Visual treatment; omitted means caption pill. */
  overlay_look?: OverlayLook;
  /** When true, the caption sits in the lower safe band away from media text. */
  media_has_own_text?: boolean;
  /** Mix reels only. Stock footage, AI footage, or a documental diagram. */
  picture?: PictureKind;
  /**
   * Contain insets the whole picture over a blurred fill so nothing leaves the
   * frame. Absent means cover, the full-bleed crop.
   */
  fit?: SceneFit;
  /** Owner chose to keep this scene without media before export. */
  left_empty?: boolean;
  /** Explainer card type; omitted means a picture scene. */
  kind?: SceneKind;
  /** Title card headline. */
  card_heading?: string;
  /** Title card supporting copy. */
  card_body?: string;
  /** Code card source. */
  code_text?: string;
  /** Optional language label on a code card. */
  code_lang?: string;
  /** 1-based line to highlight on a code card. */
  code_highlight_line?: number;
  /** Terminal card command line. */
  terminal_command?: string;
  /** Terminal card output (newline separated). */
  terminal_output?: string;
  /** Bullet card lines. */
  bullet_items?: string[];
  /** CTA card main line. */
  cta_line?: string;
  /** CTA card fine print under the main line. */
  cta_small_print?: string;
}

/**
 * Catalogue tempo for each bed is the tempo of the 32 second excerpt in
 * apps/web/public/music, measured with librosa beat tracking plus a fine comb
 * scan of the onset envelope. The beat grid follows these numbers, so a wrong
 * value drifts away from the audio. See docs/review/stock-bed-bpm.
 */
export const stockBeds = [
  {
    id: "pulse",
    title: "Funkorama",
    artist: "Kevin MacLeod",
    bpm: 101,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100474"
  },
  {
    id: "drive",
    title: "Space Fighter Loop",
    artist: "Kevin MacLeod",
    bpm: 95,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100672"
  },
  {
    id: "air",
    title: "Dreamy Flashback",
    artist: "Kevin MacLeod",
    bpm: 110,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100532"
  },
  {
    id: "glow",
    title: "Easy Lemon",
    artist: "Kevin MacLeod",
    bpm: 82,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1200076"
  },
  {
    id: "night",
    title: "Wallpaper",
    artist: "Kevin MacLeod",
    bpm: 93,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100843"
  },
  {
    id: "rise",
    title: "Hot Swing",
    artist: "Kevin MacLeod",
    bpm: 144,
    license: "CC BY 3.0",
    licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
    sourceUrl: "https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100202"
  },
  {
    id: "banger",
    title: "Banger",
    artist: "e s c p",
    bpm: 170,
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    sourceUrl: "https://www.free-stock-music.com/fsm-team-banger.html",
    creditUrl: "https://www.escp.space https://escp-music.bandcamp.com"
  },
  {
    id: "rush",
    title: "Hyper Ultra-Racing",
    artist: "cynicmusic",
    bpm: 168,
    license: "CC0 1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    sourceUrl: "https://opengameart.org/content/hyper-ultra-racing"
  }
] as const;
export type StockBed = (typeof stockBeds)[number];
export type StockBedId = StockBed["id"];
export const stockBedIds = stockBeds.map((bed) => bed.id);

/** Credit line for a catalogue bed. Uses ASCII commas only (no U+2014). */
export function stockBedCredit(bed: {
  title: string;
  artist: string;
  license: string;
  creditUrl?: string;
}): string {
  const base = `${bed.title} by ${bed.artist}, ${bed.license}, excerpt`;
  return bed.creditUrl ? `${base} (${bed.creditUrl})` : base;
}

/** Closest catalogue bed within ±5 BPM of `bpm`, or undefined when none match. */
export function suggestedStockBed(bpm: number): StockBed | undefined {
  let best: StockBed | undefined;
  let bestDelta = Infinity;
  for (const bed of stockBeds) {
    const delta = Math.abs(bed.bpm - bpm);
    if (delta > 5) continue;
    if (delta < bestDelta) {
      best = bed;
      bestDelta = delta;
    }
  }
  return best;
}

export interface Soundtrack {
  kind: "stock" | "upload";
  bpm: number;
  offset_ms: number;
  level: number;
  stock_id?: StockBedId;
  media_id?: string;
}

/** Narration mixed over the cut. `spoken_key` is set when this file was stored for Spoken captions. */
export interface Voiceover {
  media_id: string;
  offset_ms: number;
  level: number;
  /** Fingerprint of the Spoken lines this file was mixed for. Absent means the file is user-owned. */
  spoken_key?: string;
}

/** Stored speech for one Spoken line, or the timeline mix of those lines. */
export interface SpokenAudioRef {
  role: "line" | "mix";
  key: string;
  media_id: string;
}

export interface VideoArchitecture {
  goal: "story" | "explain" | "promote" | "educate";
  audience: "general" | "social" | "customers" | "internal";
  structure: "story_arc" | "mystery" | "problem_solution" | "chronological";
  tone: "cinematic" | "documentary" | "energetic" | "calm";
  pace: "slow" | "balanced" | "fast";
  durationSeconds: 15 | 30 | 45;
  media: "stock" | "own" | "mixed";
  /** Vertical social vs YouTube-style landscape stock search. */
  delivery?: "reel" | "story" | "youtube";
}

/** Aggregate glance from local media sampling; host supplies, engine never reads files. */
export interface MediaGlanceHints {
  luminance?: number;
  warmth?: number;
  orientation?: "portrait" | "landscape" | "square";
}

export interface ProjectBrief {
  purpose: string;
  audience: string;
  tone: string;
  soundtrack?: Soundtrack;
  voiceover?: Voiceover;
  architecture?: VideoArchitecture;
  media_glance?: MediaGlanceHints;
  /** Spoken closing line. The last thing heard and seen. */
  cta?: string;
  /** Landing cube lockup in the top-right corner. Absent means off. */
  brand_mark?: boolean;
  /** Lockup width. Absent means compact. */
  brand_mark_size?: BrandMarkSize;
  /** Reel-wide motion amount. Absent means gentle. */
  motion_strength?: MotionStrength;
  /** Output frame. Absent means a vertical reel. Both renders each frame, cover-cropped. */
  frame?: "reel" | "desktop" | "both";
  /** Stock footage, AI footage, and documental diagrams in one reel. Absent means off. */
  mix?: true;
  /** Cached Spoken-line audio. Absent until the studio has prepared narration. */
  spoken_audio?: SpokenAudioRef[];
}

export type CommandKind =
  | "select_concept"
  | "update_scene"
  | "reorder_scene"
  | "replace_storyboard"
  | "add_scene"
  | "remove_scene"
  | "update_soundtrack"
  | "update_voiceover"
  | "update_reel";

export interface ProjectSnapshot {
  schema_version: 1;
  id: string;
  owner_id: string;
  revision: number;
  brief: ProjectBrief;
  selected_concept_id?: string;
  scenes: Scene[];
}

export interface ProjectSummary {
  id: string;
  revision: number;
  brief: ProjectSnapshot["brief"];
}

export interface CommandEnvelope {
  command_id: string;
  project_id: string;
  base_revision: number;
  client_timestamp: string;
  kind: CommandKind;
  payload: Record<string, unknown>;
}

export interface RenderProgress {
  job_id: string;
  event_id: string;
  phase: "queued" | "preparing" | "rendering" | "uploading" | "complete" | "cancelled";
  percent: number;
}

export interface ApiError {
  type: "conflict" | "validation" | "forbidden" | "not_found";
  message: string;
  authoritative_snapshot?: ProjectSnapshot;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isSoundtrack(value: unknown): value is Soundtrack {
  if (!isRecord(value)
    || !isFiniteNumber(value.bpm)
    || value.bpm < 60
    || value.bpm > 200
    || !isFiniteNumber(value.offset_ms)
    || value.offset_ms < 0
    || value.offset_ms > 600_000
    || !isFiniteNumber(value.level)
    || value.level < 0
    || value.level > 1) {
    return false;
  }
  if (value.kind === "stock") {
    return typeof value.stock_id === "string" && (stockBedIds as readonly string[]).includes(value.stock_id);
  }
  if (value.kind === "upload") {
    return typeof value.media_id === "string" && !!value.media_id && value.media_id.length <= 80;
  }
  return false;
}

const spokenKeyPattern = /^[a-f0-9]{8,64}$/;

/**
 * Spoken audio entries a full storyboard can produce: one line per scene with a
 * Spoken caption (keys are unique, so MAX_STORYBOARD_SCENES lines at most) plus
 * the mixed track.
 */
export const MAX_SPOKEN_AUDIO_ENTRIES = MAX_STORYBOARD_SCENES + 1;

export function isSpokenAudio(value: unknown): value is SpokenAudioRef[] {
  if (!Array.isArray(value) || value.length > MAX_SPOKEN_AUDIO_ENTRIES) return false;
  const seen = new Set<string>();
  return value.every((item) => {
    if (!isRecord(item) || (item.role !== "line" && item.role !== "mix")) return false;
    if (typeof item.key !== "string" || !spokenKeyPattern.test(item.key)) return false;
    if (typeof item.media_id !== "string" || !item.media_id || item.media_id.length > 80) return false;
    const id = `${item.role}:${item.key}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function isVoiceover(value: unknown): value is Voiceover {
  return isRecord(value)
    && typeof value.media_id === "string"
    && !!value.media_id
    && value.media_id.length <= 80
    && isFiniteNumber(value.offset_ms)
    && value.offset_ms >= 0
    && value.offset_ms <= 600_000
    && isFiniteNumber(value.level)
    && value.level >= 0
    && value.level <= 1
    && (!("spoken_key" in value) || (typeof value.spoken_key === "string" && spokenKeyPattern.test(value.spoken_key)));
}

function isOverlayPlace(value: unknown): value is OverlayPlace {
  return value === "bottom" || value === "center" || value === "top";
}

function isOverlayLook(value: unknown): value is OverlayLook {
  return value === "caption" || value === "title" || value === "poster" || value === "spoken";
}

function isSceneKindValue(value: unknown): boolean {
  return value === "picture"
    || value === "title"
    || value === "code"
    || value === "terminal"
    || value === "bullets"
    || value === "cta";
}

function isCaptionCue(value: unknown, durationMs: number, previousEnd: number): value is CaptionCue {
  if (!isRecord(value)) return false;
  return typeof value.text === "string"
    && !!value.text.trim()
    && isFiniteNumber(value.start_ms)
    && isFiniteNumber(value.end_ms)
    && value.start_ms >= previousEnd
    && value.start_ms < value.end_ms
    && value.end_ms <= durationMs;
}

function isScene(value: unknown, order: number): value is Scene {
  if (!isRecord(value)
    || typeof value.id !== "string"
    || !value.id
    || value.order !== order
    || typeof value.caption !== "string"
    || value.caption.length > 180
    || !isFiniteNumber(value.duration_ms)
    || value.duration_ms < 500
    || value.duration_ms > 15_000
    || !isFiniteNumber(value.focal_x)
    || value.focal_x < 0
    || value.focal_x > 1
    || !isFiniteNumber(value.focal_y)
    || value.focal_y < 0
    || value.focal_y > 1
    || !["none", "push", "zoom", "zoom_out"].includes(String(value.motion))
    || !isFiniteNumber(value.audio_level)
    || value.audio_level < 0
    || value.audio_level > 1
    || typeof value.ducking !== "boolean"
    || ("media_id" in value && (typeof value.media_id !== "string" || !value.media_id))
    || ("visual_prompt" in value && (typeof value.visual_prompt !== "string"
      || !value.visual_prompt
      || value.visual_prompt !== value.visual_prompt.trim()
      || value.visual_prompt.length > 240))) {
    return false;
  }
  if ("title" in value && (typeof value.title !== "string"
    || !value.title
    || value.title !== value.title.trim()
    || value.title.length > 60)) {
    return false;
  }
  if ("overlay_place" in value && !isOverlayPlace(value.overlay_place)) return false;
  if ("overlay_look" in value && !isOverlayLook(value.overlay_look)) return false;
  if ("media_has_own_text" in value && typeof value.media_has_own_text !== "boolean") return false;
  if ("left_empty" in value && typeof value.left_empty !== "boolean") return false;
  if ("fit" in value && value.fit !== "cover" && value.fit !== "contain") return false;
  if ("picture" in value && value.picture !== "stock" && value.picture !== "footage" && value.picture !== "document") {
    return false;
  }
  const kind = ("kind" in value && value.kind !== undefined) ? value.kind : "picture";
  if (!isSceneKindValue(kind)) return false;
  if (!validateSceneKindFields(value, kind as SceneKind)) return false;
  if (!("caption_cues" in value)) return true;
  if (!Array.isArray(value.caption_cues)) return false;
  let previousEnd = 0;
  for (const cue of value.caption_cues) {
    if (!isCaptionCue(cue, value.duration_ms, previousEnd)) return false;
    previousEnd = cue.end_ms;
  }
  return true;
}

/** Validates a planning brief for one beat before persistence as a Scene. */
export interface SceneBrief {
  id: string;
  order: number;
  /** Narrative purpose for this beat (planner-facing). */
  purpose: string;
  caption: string;
  visual_prompt: string;
  duration_ms: number;
  mood?: string;
  camera?: string;
}

export function isSceneBrief(value: unknown): value is SceneBrief {
  if (!isRecord(value)
    || typeof value.id !== "string"
    || !value.id
    || !Number.isInteger(value.order)
    || (value.order as number) < 0
    || typeof value.purpose !== "string"
    || !value.purpose.trim()
    || value.purpose.length > 240
    || typeof value.caption !== "string"
    || value.caption.length > 180
    || typeof value.visual_prompt !== "string"
    || !value.visual_prompt.trim()
    || value.visual_prompt !== value.visual_prompt.trim()
    || value.visual_prompt.length > 240
    || !isFiniteNumber(value.duration_ms)
    || value.duration_ms < 500
    || value.duration_ms > 15_000
    || ("mood" in value && (typeof value.mood !== "string" || value.mood.length > 80))
    || ("camera" in value && (typeof value.camera !== "string" || value.camera.length > 80))) {
    return false;
  }
  return true;
}

/** 4–6 ordered scene briefs with unique IDs, contiguous order, and total ≤ 60s. */
export function isStoryboardPlan(value: unknown): value is SceneBrief[] {
  if (!Array.isArray(value) || value.length < 4 || value.length > 6) return false;
  const ids = new Set<string>();
  let total = 0;
  for (const [order, brief] of value.entries()) {
    if (!isSceneBrief(brief) || brief.order !== order || ids.has(brief.id)) return false;
    ids.add(brief.id);
    total += brief.duration_ms;
  }
  return total >= 4 * 500 && total <= 60_000;
}

/** Validates an authoritative lifecycle payload, not historical empty projects. */
export function isStoryboardScenes(value: unknown, requireVisualPrompt = false): value is Scene[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STORYBOARD_SCENES) return false;
  const ids = new Set<string>();
  return value.every((scene, order) => {
    if (!isScene(scene, order) || ids.has(scene.id) || (requireVisualPrompt && !scene.visual_prompt)) return false;
    ids.add(scene.id);
    return true;
  });
}

export function isMediaGlanceHints(value: unknown): value is MediaGlanceHints {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (!("luminance" in item) || (isFiniteNumber(item.luminance) && item.luminance >= 0 && item.luminance <= 1))
    && (!("warmth" in item) || isFiniteNumber(item.warmth))
    && (!("orientation" in item) || item.orientation === "portrait" || item.orientation === "landscape" || item.orientation === "square");
}

export function isVideoArchitecture(value: unknown): value is VideoArchitecture {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (["story", "explain", "promote", "educate"] as const).includes(item.goal as VideoArchitecture["goal"])
    && (["general", "social", "customers", "internal"] as const).includes(item.audience as VideoArchitecture["audience"])
    && (["story_arc", "mystery", "problem_solution", "chronological"] as const).includes(item.structure as VideoArchitecture["structure"])
    && (["cinematic", "documentary", "energetic", "calm"] as const).includes(item.tone as VideoArchitecture["tone"])
    && (["slow", "balanced", "fast"] as const).includes(item.pace as VideoArchitecture["pace"])
    && ([15, 30, 45] as const).includes(item.durationSeconds as VideoArchitecture["durationSeconds"])
    && (["stock", "own", "mixed"] as const).includes(item.media as VideoArchitecture["media"])
    && (!("delivery" in item) || item.delivery === "reel" || item.delivery === "story" || item.delivery === "youtube");
}

export function isProjectBrief(value: unknown): value is ProjectBrief {
  if (!isRecord(value)
    || typeof value.purpose !== "string"
    || typeof value.audience !== "string"
    || typeof value.tone !== "string"
    || ("soundtrack" in value && value.soundtrack != null && !isSoundtrack(value.soundtrack))
    || ("voiceover" in value && value.voiceover != null && !isVoiceover(value.voiceover))
    || ("architecture" in value && value.architecture != null && !isVideoArchitecture(value.architecture))
    || ("media_glance" in value && value.media_glance != null && !isMediaGlanceHints(value.media_glance))
    || ("cta" in value && (typeof value.cta !== "string"
      || !value.cta.trim()
      || value.cta !== value.cta.trim()
      || value.cta.length > 180))
    || ("brand_mark" in value && value.brand_mark !== true)
    || ("brand_mark_size" in value && value.brand_mark_size !== "compact" && value.brand_mark_size !== "standard")
    || ("motion_strength" in value && value.motion_strength !== "gentle" && value.motion_strength !== "strong")
    || ("frame" in value && value.frame !== "reel" && value.frame !== "desktop" && value.frame !== "both")
    || ("mix" in value && value.mix !== true)
    || ("spoken_audio" in value && value.spoken_audio != null && !isSpokenAudio(value.spoken_audio))) {
    return false;
  }
  return true;
}

/** Validates persisted render input at the API/worker trust boundary. */
export function isProjectSnapshot(value: unknown): value is ProjectSnapshot {
  if (!isRecord(value)
    || value.schema_version !== contractVersion
    || typeof value.id !== "string"
    || !value.id
    || typeof value.owner_id !== "string"
    || !value.owner_id
    || !Number.isInteger(value.revision)
    || (value.revision as number) < 0
    || !isProjectBrief(value.brief)
    || ("selected_concept_id" in value
      && (typeof value.selected_concept_id !== "string" || !value.selected_concept_id))
    || !Array.isArray(value.scenes)) {
    return false;
  }
  return value.scenes.every((scene, order) => isScene(scene, order));
}

export function acceptsFixture(value: unknown): boolean {
  return isProjectSnapshot(value);
}
