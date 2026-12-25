/** Second create flow is the default; classic stays on ?flow=v1 or Settings. */

export const CREATE_FLOW_V2_STORAGE_KEY = "fengine-create-flow-v2";

/**
 * True when the owner has not opted into the classic screen.
 * Empty storage and an explicit "1" both mean the second flow.
 */
export function readCreateFlowV2Preference(storage: Pick<Storage, "getItem"> | null | undefined = typeof localStorage !== "undefined" ? localStorage : null): boolean {
  try {
    return storage?.getItem(CREATE_FLOW_V2_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

/**
 * Persist the second-flow preference.
 * on true clears the key (default). on false stores "0" for classic.
 */
export function writeCreateFlowV2Preference(
  on: boolean,
  storage: Pick<Storage, "setItem" | "removeItem"> | null | undefined = typeof localStorage !== "undefined" ? localStorage : null
): void {
  try {
    if (!storage) return;
    if (on) storage.removeItem(CREATE_FLOW_V2_STORAGE_KEY);
    else storage.setItem(CREATE_FLOW_V2_STORAGE_KEY, "0");
  } catch {
    /* ignore quota */
  }
}

export function createFlowV2FromSearch(search: string): boolean {
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    return params.get("flow") === "v2";
  } catch {
    return false;
  }
}

/** True when the query asks for the classic create screen. */
export function classicFlowFromSearch(search: string): boolean {
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    return params.get("flow") === "v1";
  } catch {
    return false;
  }
}

/**
 * Second flow unless classic is forced.
 * ?flow=v1 wins, then storage "0", else on (including empty storage, "1", throws, ?flow=v2).
 */
export function isCreateFlowV2Enabled(input: {
  search?: string;
  storage?: Pick<Storage, "getItem"> | null;
}): boolean {
  const search = input.search ?? (typeof location !== "undefined" ? location.search : "");
  if (classicFlowFromSearch(search)) return false;
  if (createFlowV2FromSearch(search)) return true;
  const storage = input.storage === undefined
    ? (typeof localStorage !== "undefined" ? localStorage : null)
    : input.storage;
  try {
    if (storage?.getItem(CREATE_FLOW_V2_STORAGE_KEY) === "0") return false;
  } catch {
    return true;
  }
  return true;
}

/** Motion control on the v2 scene drawer. */
export type V2MotionChoice = "auto" | "gentle" | "bold";

/**
 * Map Auto / Gentle / Bold to existing engine motion values.
 * Auto keeps the current gentle 1.00 to 1.06 zoom.
 * Gentle maps to existing gentle. Bold maps to strong.
 */
export function mapV2Motion(choice: V2MotionChoice): {
  motion: "zoom";
  motion_strength: "gentle" | "strong";
} {
  if (choice === "bold") {
    return { motion: "zoom", motion_strength: "strong" };
  }
  return { motion: "zoom", motion_strength: "gentle" };
}

export function v2MotionFromBrief(brief: {
  motion_strength?: string | null;
}): V2MotionChoice {
  if (brief.motion_strength === "strong") return "bold";
  if (brief.motion_strength === "gentle") return "gentle";
  return "auto";
}

export type V2PresetId = "warm15" | "quick9" | "last";

export interface V2Preset {
  id: V2PresetId;
  label: string;
  sceneCount: number;
  durationSec: number;
  styleHint: string;
}

export const V2_PRESETS: readonly V2Preset[] = [
  { id: "warm15", label: "5 photos / 15s / warm", sceneCount: 5, durationSec: 15, styleHint: "warm and calm" },
  { id: "quick9", label: "3 photos / 9s / quick", sceneCount: 3, durationSec: 9, styleHint: "quick and clear" },
  { id: "last", label: "My last style", sceneCount: 5, durationSec: 15, styleHint: "as last time" }
];

export type ReelStylePreset = "clean" | "editorial" | "bold";

/** Maps reel style presets onto existing brand_mark_size values. */
export function applyReelStylePreset(preset: ReelStylePreset): {
  brand_mark: true;
  brand_mark_size: "compact" | "standard";
} {
  if (preset === "bold" || preset === "editorial") {
    return { brand_mark: true, brand_mark_size: "standard" };
  }
  return { brand_mark: true, brand_mark_size: "compact" };
}

/** Keep owner spelling; only rewrite captions that match a generated set. */
export function applyCaptionSet(
  scenes: ReadonlyArray<{ id: string; caption: string }>,
  nextCaptions: readonly string[],
  generatedBefore: ReadonlyArray<string>
): Array<{ id: string; caption: string }> {
  const generated = new Set(generatedBefore.map((text) => text.trim().toLocaleLowerCase()));
  return scenes.map((scene, index) => {
    const current = scene.caption.trim();
    const wasGenerated = !current || generated.has(current.toLocaleLowerCase());
    if (!wasGenerated) return { id: scene.id, caption: scene.caption };
    const next = nextCaptions[index]?.trim();
    if (!next) return { id: scene.id, caption: scene.caption };
    return { id: scene.id, caption: next };
  });
}

const CAPTION_SET_ROLES: readonly (readonly string[])[] = [
  ["looking closer", "the turn that matters", "finding the rhythm", "what happens next", "where it lands"],
  ["a quiet start", "the beat shifts", "hold this look", "one more beat", "share it now"],
  ["soft open", "lean in", "the reveal", "linger here", "ask them"]
];

function roleCaption(role: string): string {
  const words = role.trim().split(/\s+/u).filter(Boolean).slice(0, 6);
  if (!words.length) return "";
  const head = words[0]!;
  const phrase = `${head[0]!.toLocaleUpperCase()}${head.slice(1)}${words.length > 1 ? ` ${words.slice(1).join(" ")}` : ""}`;
  return `${phrase}.`;
}

/** Three caption sets offered when the brief yields fewer captions than scenes. */
export function generateCaptionSets(sceneCount: number): Array<{ id: string; label: string; captions: string[] }> {
  return CAPTION_SET_ROLES.map((roles, index) => ({
    id: `set-${index + 1}`,
    label: `Captions ${index + 1}`,
    captions: Array.from({ length: sceneCount }, (_, sceneIndex) =>
      roleCaption(roles[sceneIndex % roles.length] ?? "looking closer"))
  }));
}

/** Architecture duration for a preset scene count (not the on-card seconds label). */
export function presetArchitectureDuration(preset: V2Preset): 15 | 30 | 45 {
  if (preset.sceneCount >= 5) return 30;
  if (preset.sceneCount >= 4) return 15;
  return 15;
}

/** Purpose line that steers architecture toward the chosen preset. */
export function purposeWithPreset(line: string, preset: V2Preset): string {
  const base = line.trim() || "a short reel";
  // Style and length hints stay off the purpose so they are never scene captions.
  return `${base}. ${preset.sceneCount} scenes.`.slice(0, 2000);
}

/** One line for the Send voice toggle when narration is on. */
export function v2NarrationCostNote(preset: V2Preset): string {
  const lines = preset.sceneCount;
  return `Narration uses your FAL key for about ${lines} spoken line${lines === 1 ? "" : "s"}.`;
}
