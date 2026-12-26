import {
  MAX_STORYBOARD_SCENES,
  isMediaGlanceHints,
  isSoundtrack,
  isVideoArchitecture,
  isSpokenAudio,
  isVoiceover,
  isStoryboardScenes,
  type BrandMarkSize,
  type CaptionCue,
  type CommandEnvelope,
  type MediaGlanceHints,
  type MotionStrength,
  type ProjectSnapshot,
  type Scene,
  type SceneFit,
  type VideoArchitecture
} from "@f-engine/contracts";
import { defaultVideoArchitecture, recommendVideoArchitecture } from "./brief-architecture.js";
import {
  glanceMoodWords,
  resolveSceneMediaIntent,
  sceneMediaIntent,
  setMediaIntentAdapter,
  stockIntentFitScore,
  stockQueriesFromText,
  type MediaIntentAdapter,
  type SceneMediaIntent,
  type SceneMediaIntentInput
} from "./media-intent.js";

import {
  PHOTOS_TO_REEL_MAX_MS,
  PHOTOS_TO_REEL_MOTIONS,
  PHOTOS_TO_REEL_PATTERN,
  PHOTOS_TO_REEL_TITLE,
  PhotoReelTooLongError,
  parseBeatPattern,
  photoFitTarget,
  photoReelText,
  photosToReelScenes,
  photosToReelShotBeats,
  type PhotoFitLimits,
  type PhotosToReelPlan,
  type PhotosToReelSceneOptions,
  type PhotosToReelShot
} from "./photos-to-reel.js";
export {
  MAX_STORYBOARD_SCENES,
  PHOTOS_TO_REEL_MAX_MS,
  PHOTOS_TO_REEL_MOTIONS,
  PHOTOS_TO_REEL_PATTERN,
  PHOTOS_TO_REEL_TITLE,
  PhotoReelTooLongError,
  parseBeatPattern,
  photoFitTarget,
  photoReelText,
  photosToReelScenes,
  photosToReelShotBeats
};
export type { PhotoFitLimits, PhotosToReelPlan, PhotosToReelSceneOptions, PhotosToReelShot };

export {
  defaultVideoArchitecture,
  recommendVideoArchitecture
} from "./brief-architecture.js";
export {
  glanceMoodWords,
  isSceneMediaIntent,
  resolveSceneMediaIntent,
  sceneMediaIntent,
  setMediaIntentAdapter,
  stockIntentFitScore,
  stockQueriesFromText,
  type MediaIntentAdapter,
  type SceneMediaIntent,
  type SceneMediaIntentInput
} from "./media-intent.js";
export {
  SPOKEN_VOICE,
  SPOKEN_CUE_DRIFT_MS,
  SPOKEN_TAKE_MAX_MS,
  SPOKEN_TAKE_PAD_MS,
  spokenCaption,
  spokenLineKey,
  spokenLineSlots,
  spokenLinesToGenerate,
  spokenMixKey,
  spokenNarrationReady,
  spokenSceneMsForTake,
  spokenSceneTiming,
  spokenTakeCues,
  spokenTimelineMs
} from "./spoken-narration.js";
export type { SpokenLineSlot, SpokenSceneTiming } from "./spoken-narration.js";
export {
  intendedRenderAudioKinds,
  renderAudioStatusLabel
} from "./render-audio-status.js";
export type { RenderAudioKind } from "./render-audio-status.js";
export { MOTION_PRESETS, motionTuning, motionZoomRange } from "./motion.js";
export type { MotionTuning } from "./motion.js";
export {
  BRAND_MARK_OPACITY,
  brandMarkLayout,
  brandMarkLayouts
} from "./brand-mark.js";
export type { BrandMarkLayout } from "./brand-mark.js";
export * from "./overlay-type.js";
export * from "./overlay-caption-layout.js";
export * from "./check.js";
export type {
  BrandMarkSize,
  MediaGlanceHints,
  MotionStrength,
  SceneFit,
  VideoArchitecture
} from "@f-engine/contracts";
import { brandMarkLayout } from "./brand-mark.js";
import {
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  overlayAlign,
  overlaySafeWidth,
  overlaySideMargin,
  overlayType
} from "./overlay-type.js";
import { layoutSceneCaption, sceneMediaHasOwnText } from "./overlay-caption-layout.js";
import { motionTuning, motionZoomRange } from "./motion.js";

export interface Concept {
  id: string;
  title: string;
  treatment: string;
  hook: string;
  beat_summary: string;
  duration_seconds: 15 | 30 | 45;
  scene_count: 4 | 5 | 6;
  media_direction: string;
}

export interface RenderProfile {
  width: number;
  height: number;
  watermark?: string;
}

export interface RenderPlan {
  revision: number;
  width: number;
  height: number;
  watermark?: string;
  /** Reel-wide motion amount, resolved from the brief. Absent means gentle. */
  motion_strength?: MotionStrength;
  scenes: Array<Scene & { caption_cues: CaptionCue[] }>;
}

export interface StoryboardBeat {
  text: string;
  mediaUrl?: string;
  atSeconds?: number;
}

export interface StoryboardSource {
  caption?: string;
  callToAction?: string;
  visualHint?: string;
  glance?: MediaGlanceHints;
  /** Host-authored beats; one scene each when present. */
  beats?: readonly StoryboardBeat[];
  /** Own photos and clips waiting for a scene; every one of them gets one. */
  ownMediaCount?: number;
  /** Short descriptions read from those photos, in the order they were added. */
  photoNotes?: readonly string[];
  /** Words to put on screen, or a deliberate "none at all". */
  wordsOnScreen?: "fromBrief" | "none";
}

/** The stand-in purpose a photo-only chat gets, kept out of the captions. */
const PHOTO_PLACEHOLDER_BRIEF = /^video\s+from\s+\d+\s+(?:photos?|clips?)$/iu;

export function isPhotoPlaceholderBrief(value: string): boolean {
  return PHOTO_PLACEHOLDER_BRIEF.test(value.trim());
}

/** False when the owner asked for a video without words on screen. */
export function briefWantsWordsOnScreen(brief: string): boolean {
  return !/\b(?:no|without)\s+(?:words?|text|captions?|subtitles?)\b/iu.test(brief);
}

const STORY_ROLES = [
  "wide establishing view",
  "closer environmental detail",
  "key reveal or change",
  "closing wide shot"
] as const;

const ARCHITECTURE_FOOTAGE: Record<VideoArchitecture["structure"], string[]> = {
  story_arc: ["wide aerial establishing", "human detail close up", "people in motion", "dramatic turning point", "hopeful outcome", "memorable wide closing"],
  mystery: ["fog wide aerial establishing", "ancient symbol stone close up", "shadowy figure walking", "old documents map investigation", "dramatic silhouette reveal", "empty street dusk fog"],
  problem_solution: ["real environment wide", "person struggling close up", "difficult process detail", "solution demonstration", "visible improvement", "confident outcome wide"],
  chronological: ["historic location wide", "early activity detail", "people making progress", "major change in action", "finished result detail", "modern location wide"]
};

const FOOTAGE_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "by", "create", "for", "from", "in", "into", "is", "it", "make",
  "of", "on", "or", "story", "the", "this", "through", "to", "video", "with", "without"
]);

const FOOTAGE_ALIASES = new Map([
  ["cult", "hooded people"], ["cults", "hooded people"], ["culs", "hooded people"],
  ["europe", "european old town"], ["european", "european old town"],
  ["mystery", "mysterious"], ["mysteries", "mysterious"],
  ["sea", "ocean"], ["seas", "ocean"], ["mist", "fog"], ["misty", "fog"], ["foggy", "fog"]
]);

const TONE_FOOTAGE_WORD: Record<VideoArchitecture["tone"], string> = {
  cinematic: "cinematic",
  documentary: "documentary",
  energetic: "dynamic",
  calm: "peaceful"
};

function architectureIndexes(sceneCount: number): number[] {
  if (sceneCount === 4) return [0, 1, 4, 5];
  if (sceneCount === 5) return [0, 1, 2, 4, 5];
  if (sceneCount === 6) return [0, 1, 2, 3, 4, 5];
  // A photo-rich chat grows past the six-shot plan, so the roles cycle from the
  // midpoint instead of the whole storyboard collapsing back to six scenes.
  const indexes = [0, 1, 2, 3, 4, 5];
  while (indexes.length < sceneCount) indexes.push(2 + (indexes.length % 4));
  return indexes.slice(0, sceneCount);
}

function footageSubject(brief: string): string {
  const words = brief.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const result: string[] = [];
  const seen = new Set<string>();
  for (const word of words) {
    if (FOOTAGE_STOP_WORDS.has(word)) continue;
    for (const candidate of (FOOTAGE_ALIASES.get(word) ?? word).split(" ")) {
      if (candidate.length < 2 || seen.has(candidate)) continue;
      seen.add(candidate);
      result.push(candidate);
      if (result.length === 6) return result.join(" ");
    }
  }
  return result.join(" ") || "cinematic subject";
}

function footagePrompt(
  brief: string,
  cue: string,
  tone: VideoArchitecture["tone"],
  glance?: MediaGlanceHints
): string {
  const mood = glanceMoodWords(glance).slice(0, 2).join(" ");
  const words = `${footageSubject(brief)} ${cue} ${TONE_FOOTAGE_WORD[tone]} ${mood}`.split(" ");
  const unique = words.filter((word, index) => word && words.indexOf(word) === index);
  const query = unique.join(" ").trim();
  if (query.length <= 100) return query;
  return query.slice(0, 101).replace(/\s+\S*$/u, "").trim();
}

/** Longest auto caption we put on screen; the schema allows 180 but cards read best short. */
const CAPTION_MAX_CHARS = 120;

const MIN_SCENE_MS = 500;
const MAX_SCENE_MS = 15_000;

/**
 * Turns a brief line into one plain sentence. Request framing ("make a short
 * reel about …") is dropped so the caption reads as copy, not as an instruction.
 */
function captionSentence(value: string): string {
  const subject = stripOverlayNoise(value)
    .replace(/^(?:please\s+)?(?:make|create|build)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:short\s+|quick\s+|simple\s+)?(?:reel|video|clip|story|slideshow)\b\s*(?:about|of|on|from|for)?\s*/iu, "")
    .replace(/^(?:a|an)\s+(?:short\s+|quick\s+|simple\s+)?(?:reel|video|clip|story|slideshow)\s+(?:about|of|on|from|for)\s+/iu, "")
    .replace(/^(?:short|quick)\s+(?:reel|video|clip)\s+/iu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/[.!?]+$/u, "");
  if (!subject) return "";
  const normalized = subject === subject.toLocaleUpperCase() ? subject.toLocaleLowerCase() : subject;
  const sentence = `${normalized.charAt(0).toLocaleUpperCase()}${normalized.slice(1)}`;
  const bounded = sentence.length > CAPTION_MAX_CHARS
    ? sentence.slice(0, CAPTION_MAX_CHARS - 1).replace(/\s+\S*$/u, "").trim()
    : sentence;
  return bounded ? `${bounded}.` : "";
}

function subjectCaption(brief: string): string {
  return captionSentence(brief);
}

function stripOverlayNoise(value: string): string {
  return value.replace(/https?:\/\/\S+/gi, "").replace(/\s+/gu, " ").trim();
}

function splitTitleParts(value: string): string[] {
  return value.split(/\s*[—–|:]\s+/u).map((part) => part.trim()).filter((part) => part.length >= 2);
}

const QUEUE_WRAPPER = /^(?:still\s+worth(?:\s+the)?\s+two\s+minutes|worth(?:\s+the)?\s+two\s+minutes|weekly\s+recap|daily\s+recap|recap|(?:day|week)\s*\d+)\s*[:—–-]\s*/i;
const GENERIC_CTA = /^(open|see|visit|view|watch|revisit)\s+(the\s+)?((full|complete|entire)\s+)?(gallery|piece|post|album)\b/i;

function isGenericCta(value: string): boolean {
  return GENERIC_CTA.test(stripOverlayNoise(value).replace(/[.!?]+$/u, ""));
}

function unwrapHostCopy(value: string, title: string): string {
  let text = stripOverlayNoise(value);
  text = text.replace(QUEUE_WRAPPER, "").trim();
  text = text.replace(/^["“']+/u, "").replace(/["”']+[.,!?]*$/u, "").trim();
  text = text.replace(/[.!?]+$/u, "").trim();
  const titleNorm = stripOverlayNoise(title).replace(/[.!?]+$/u, "").toLocaleLowerCase();
  const textNorm = text.toLocaleLowerCase();
  if (!textNorm || textNorm === titleNorm) return "";
  return text;
}

function tailoredCallToAction(callToAction: string | undefined, title: string): string | undefined {
  const name = (splitTitleParts(title)[0] ?? title.trim()).slice(0, 48).replace(/[.!?]+$/u, "");
  const trimmed = callToAction?.trim();
  if (!trimmed) return undefined;
  if (isGenericCta(trimmed) || !stripOverlayNoise(trimmed)) return name ? `See ${name}.` : undefined;
  return stripOverlayNoise(trimmed).slice(0, 180);
}

/** Short question that invites a comment. The reel ends on this line. */
export const COMMENT_CTA = "What would you add?";

function sentenceCase(value: string): string {
  const text = stripOverlayNoise(value);
  if (!text) return "";
  const normalized = text === text.toLocaleUpperCase() ? text.toLocaleLowerCase() : text;
  return `${normalized.charAt(0).toLocaleUpperCase()}${normalized.slice(1)}`.slice(0, 180);
}

/** Empty until the brief or import supplies a closing line. */
function resolveCta(source: StoryboardSource, brief: string): string {
  const raw = source.callToAction?.trim();
  if (!raw) return "";
  return tailoredCallToAction(raw, brief) ?? raw.slice(0, 180);
}

const LIST_MARK = /^(?:[-*•]|\d+[.)])\s+/u;

/** Bullet or numbered lines. A paragraph is not a checklist. */
function checklistLines(brief: string): string[] {
  const lines = brief.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  const marked = lines.filter((line) => LIST_MARK.test(line));
  if (marked.length < 2) return [];
  return marked
    .map((line) => sentenceCase(line.replace(LIST_MARK, "")))
    .filter((line) => line.length >= 2)
    .slice(0, 7);
}

/** Spoken length of one line. About 2.6 words a second, clamped to a scene. */
function shotMsForLine(line: string): number {
  const words = line.trim().split(/\s+/u).filter(Boolean).length || 1;
  return Math.min(15_000, Math.max(500, words * 380));
}

/**
 * Short narrative beats used when a brief yields fewer captions than scenes.
 * Prefer the role alone so cards do not repeat the title or glue with a colon.
 */
const STORY_CAPTION_ROLES = [
  "looking closer",
  "the turn that matters",
  "finding the rhythm",
  "what happens next",
  "where it lands",
  "the moment that stays"
] as const;

const ROLE_CAPTION_MAX_WORDS = 6;

/** Sentence-case role caption, at most six words, never the project title. */
function captionFromStoryRole(topic: string, role: string, seen: Set<string>): string {
  const subjectKey = stripOverlayNoise(topic)
    .replace(/[.!?]+$/u, "")
    .trim()
    .toLocaleLowerCase();
  const words = stripOverlayNoise(role).replace(/[.!?]+$/u, "").trim().split(/\s+/u).filter(Boolean)
    .slice(0, ROLE_CAPTION_MAX_WORDS);
  if (!words.length) return "";
  const phrase = `${words[0]![0]!.toLocaleUpperCase()}${words[0]!.slice(1)}${words.length > 1 ? ` ${words.slice(1).join(" ")}` : ""}`;
  const caption = `${phrase}.`;
  const key = phrase.toLocaleLowerCase();
  if (!key || key === subjectKey || seen.has(key) || isGenericCta(caption)) return "";
  seen.add(key);
  return caption;
}

function fillCaptions(brief: string, source: StoryboardSource, sceneCount: number, cta: string): string[] {
  const bodyCount = cta ? Math.max(0, sceneCount - 1) : sceneCount;
  // "Video from 5 photos" is a stand-in for an empty brief, not copy for a card.
  if (isPhotoPlaceholderBrief(brief) && !source.caption?.trim()) {
    const empty = Array.from({ length: bodyCount }, () => "");
    if (cta) empty.push(cta);
    return empty;
  }
  const unwrapped = unwrapHostCopy(source.caption ?? "", brief);
  const narrative = unwrapped || (isPhotoPlaceholderBrief(brief) ? "" : brief.trim());
  const fragments = narrative
    .split(/(?:[.!?]+(?:\s+|$)|[,;]\s*)/u)
    .map((part) => part.trim())
    .filter((part) => part.length >= 12 && !isGenericCta(part));
  const titleParts = isPhotoPlaceholderBrief(brief) ? [] : splitTitleParts(brief.trim());
  const unique: string[] = [];
  const seen = new Set<string>();
  const push = (value: string, asSentence: boolean) => {
    const text = stripOverlayNoise(value).replace(/[.!?]+$/u, "").trim();
    const key = text.toLocaleLowerCase();
    if (text.length < 2 || seen.has(key) || isGenericCta(text)) return;
    seen.add(key);
    unique.push(asSentence ? subjectCaption(text) : text.slice(0, 180));
  };
  const joinedTitle = titleParts.join(" ").toLocaleLowerCase();
  const briefNorm = stripOverlayNoise(brief).replace(/[.!?]+$/u, "").toLocaleLowerCase();
  for (const fragment of fragments) {
    const normalized = stripOverlayNoise(fragment).replace(/[.!?]+$/u, "").trim().toLocaleLowerCase();
    if (normalized === briefNorm || normalized === joinedTitle) continue;
    push(fragment, true);
  }
  // Title parts keep their exact form: imports show the host's title as written.
  // Only free-form sentences are normalized into a full plain sentence.
  for (const part of titleParts) push(part, titleParts.length === 1);
  if (!unique.length && narrative) push(narrative, true);
  const topic = narrative || brief.trim();
  const titleKey = stripOverlayNoise(brief).replace(/[.!?]+$/u, "").trim().toLocaleLowerCase();
  // Drop any unique line that is only the project title so cards stay distinct.
  const withoutTitle = unique.filter((caption) => {
    const key = caption.replace(/[.!?]+$/u, "").trim().toLocaleLowerCase();
    return key !== titleKey;
  });
  const captions: string[] = [];
  let roleSlot = 0;
  for (let order = 0; order < bodyCount; order += 1) {
    const written = withoutTitle[order] ?? "";
    if (written) {
      captions.push(written);
      continue;
    }
    // Short briefs fill remaining scenes from story roles alone, never the title.
    const role = STORY_CAPTION_ROLES[roleSlot % STORY_CAPTION_ROLES.length] ?? "what happens next";
    roleSlot += 1;
    captions.push(isPhotoPlaceholderBrief(brief) ? "" : captionFromStoryRole(topic, role, seen));
  }
  if (cta) captions.push(cta);
  return captions;
}

function promptWithRole(brief: string, role: string): string {
  const subject = brief.trim() || "Untitled subject";
  const suffix = `. ${role}`;
  return `${subject.slice(0, 240 - suffix.length).trim()}${suffix}`;
}

function beatMatchesCta(beatText: string, cta: string): boolean {
  const left = stripOverlayNoise(beatText).replace(/[.!?]+$/u, "").trim().toLocaleLowerCase();
  const right = stripOverlayNoise(cta).replace(/[.!?]+$/u, "").trim().toLocaleLowerCase();
  return Boolean(left && right && left === right);
}

function captionFromBeatText(text: string): string {
  const sentence = subjectCaption(text);
  if (sentence) return sentence;
  const trimmed = stripOverlayNoise(text).trim();
  if (!trimmed) return "";
  const bounded = trimmed.length > CAPTION_MAX_CHARS
    ? trimmed.slice(0, CAPTION_MAX_CHARS - 1).replace(/\s+\S*$/u, "").trim()
    : trimmed;
  return bounded ? `${bounded.replace(/[.!?]+$/u, "")}.` : "";
}

function beatGapDurationsMs(
  beats: readonly StoryboardBeat[],
  sceneCount: number,
  appendCta: boolean,
  durationSeconds: number
): number[] {
  const totalMs = durationSeconds * 1000;
  const timed = beats.length > 0 && beats.every((beat) => typeof beat.atSeconds === "number" && Number.isFinite(beat.atSeconds))
    && beats[0]!.atSeconds === 0
    && beats.every((beat, index, list) => index === 0 || beat.atSeconds! > list[index - 1]!.atSeconds!);
  const clampMs = (value: number) => Math.min(MAX_SCENE_MS, Math.max(MIN_SCENE_MS, value));
  if (timed) {
    const bodyMs: number[] = [];
    for (let index = 0; index < beats.length; index += 1) {
      const startMs = (beats[index]!.atSeconds ?? 0) * 1000;
      if (index < beats.length - 1) {
        bodyMs.push(clampMs(((beats[index + 1]!.atSeconds ?? 0) * 1000) - startMs));
        continue;
      }
      const remaining = totalMs - startMs;
      bodyMs.push(clampMs(remaining > 0 ? remaining : 3_000));
    }
    while (bodyMs.length < sceneCount) bodyMs.push(clampMs(Math.floor(totalMs / sceneCount)));
    return bodyMs.slice(0, sceneCount);
  }
  const share = Math.max(totalMs, sceneCount * MIN_SCENE_MS);
  const durationBase = Math.floor(share / sceneCount);
  const durationExtra = share % sceneCount;
  return Array.from({ length: sceneCount }, (_, order) => durationBase + (order < durationExtra ? 1 : 0));
}

function spokenScene(
  id: string,
  order: number,
  caption: string,
  visual_prompt: string,
  duration_ms: number
): Scene {
  return {
    id,
    order,
    caption,
    visual_prompt,
    duration_ms,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "zoom",
    audio_level: 1,
    ducking: false,
    ...(caption ? { overlay_look: "spoken" as const, overlay_place: "center" as const } : {})
  };
}

/** Deterministic host-neutral storyboard used by browser and trusted imports. */
export function buildStoryboardDraft(
  brief: string,
  makeId: () => string,
  architecture?: VideoArchitecture,
  source: StoryboardSource = {}
): Scene[] {
  const cta = resolveCta(source, brief);
  const explicitBeats = source.beats?.filter((beat) => beat.text.trim()).slice(0, 8) ?? [];
  if (explicitBeats.length) {
    const resolved = architecture ?? defaultVideoArchitecture;
    const beatCaptions = explicitBeats.map((beat) => captionFromBeatText(beat.text));
    const appendCta = Boolean(cta) && !beatMatchesCta(explicitBeats.at(-1)!.text, cta);
    const captions = appendCta ? [...beatCaptions, cta] : beatCaptions;
    const ownMediaCount = Math.max(0, Math.min(
      MAX_STORYBOARD_SCENES,
      Math.floor(source.ownMediaCount ?? 0)
    ));
    const sceneCount = Math.min(MAX_STORYBOARD_SCENES, Math.max(captions.length, ownMediaCount));
    while (captions.length < sceneCount) captions.push("");
    const architectureSceneIndexes = architectureIndexes(sceneCount);
    const visualSubject = [source.visualHint?.trim(), isPhotoPlaceholderBrief(brief) ? "" : brief]
      .filter(Boolean)
      .join(" ");
    const glance = source.glance;
    const visualPrompts: string[] = [];
    for (let index = 0; index < sceneCount; index += 1) {
      const beatHint = explicitBeats[index]?.text.trim() || visualSubject;
      if (architecture) {
        const roleIndex = architectureSceneIndexes[index] ?? 2 + (index % 4);
        visualPrompts.push(footagePrompt(
          beatHint,
          ARCHITECTURE_FOOTAGE[architecture.structure][roleIndex] ?? "cinematic scene",
          architecture.tone,
          glance
        ));
        continue;
      }
      visualPrompts.push(beatHint.slice(0, 240).trim() || promptWithRole(visualSubject, STORY_ROLES[index % STORY_ROLES.length] ?? "cinematic scene"));
    }
    const durations = beatGapDurationsMs(explicitBeats, sceneCount, appendCta, resolved.durationSeconds);
    if (appendCta && durations.length) {
      durations[durations.length - 1] = Math.min(
        MAX_SCENE_MS,
        Math.max(MIN_SCENE_MS, shotMsForLine(cta))
      );
    }
    return visualPrompts.map((visual_prompt, order) => spokenScene(
      makeId(),
      order,
      source.wordsOnScreen === "none" ? "" : (captions[order] ?? ""),
      visual_prompt,
      durations[order] ?? MIN_SCENE_MS
    ));
  }
  const items = checklistLines(brief);
  if (items.length >= 2) {
    const lines = (cta ? [...items, cta] : items).slice(0, 8);
    if (cta) lines[lines.length - 1] = cta;
    return lines.map((caption, order) => {
      const closing = Boolean(cta) && order === lines.length - 1;
      const visual = (closing ? `${items[0]} closing wide` : caption).slice(0, 240).trim();
      return spokenScene(makeId(), order, caption, visual || "Closing question", shotMsForLine(caption));
    });
  }
  const narrative = unwrapHostCopy(source.caption ?? "", brief)
    || (isPhotoPlaceholderBrief(brief) ? "" : brief);
  const visualSubject = [source.visualHint?.trim(), isPhotoPlaceholderBrief(brief) ? "" : brief]
    .filter(Boolean)
    .join(" ");
  const fragments = narrative
    .split(/(?:[.!?]+(?:\s+|$)|[,;]\s*)/u)
    .map((part) => part.trim())
    .filter((part) => part.length >= 12 && !isGenericCta(part))
    .slice(0, 6);
  const plannedCount = architecture
    ? (architecture.durationSeconds === 15 ? 4 : architecture.durationSeconds === 30 ? 5 : 6)
    : (fragments.length >= 3 ? fragments.length : STORY_ROLES.length);
  // Every photo the owner added gets one scene: the storyboard grows to hold
  // them instead of dropping whatever does not fit a fixed shot list.
  const ownMediaCount = Math.max(0, Math.min(
    MAX_STORYBOARD_SCENES,
    Math.floor(source.ownMediaCount ?? 0)
  ));
  const sceneCount = Math.min(MAX_STORYBOARD_SCENES, Math.max(plannedCount, ownMediaCount));
  const architectureSceneIndexes = architecture ? architectureIndexes(sceneCount) : [];
  const glance = source.glance;
  const visualPrompts: string[] = [];
  for (let index = 0; index < sceneCount; index += 1) {
    if (architecture) {
      const roleIndex = architectureSceneIndexes[index] ?? 2 + (index % 4);
      visualPrompts.push(footagePrompt(
        `${source.visualHint?.trim() || fragments[index] || visualSubject}`,
        ARCHITECTURE_FOOTAGE[architecture.structure][roleIndex] ?? "cinematic scene",
        architecture.tone,
        glance
      ));
      continue;
    }
    const fragment = fragments.length >= 3 ? fragments[index] : undefined;
    visualPrompts.push(fragment
      ? fragment.slice(0, 240).trim()
      : promptWithRole(visualSubject, STORY_ROLES[index % STORY_ROLES.length] ?? "cinematic scene"));
  }
  const baseDurationMs = (architecture?.durationSeconds ?? visualPrompts.length * 3) * 1000;
  // More photos than the plan holds means shorter beats, never fewer photos.
  const totalDurationMs = Math.max(baseDurationMs, sceneCount * MIN_SCENE_MS);
  const durationBase = Math.floor(totalDurationMs / visualPrompts.length);
  const durationExtra = totalDurationMs % visualPrompts.length;
  // Both paths use plain sentence captions. Without an architecture the old
  // word split turned "make a short reel about my summer trip" into request
  // fragments ("make a", "short reel"), not copy anyone wants on screen.
  const plainCaptions = fillCaptions(brief, source, visualPrompts.length, cta);
  const photoNotes = (source.photoNotes ?? [])
    // One note per photo: an empty slot keeps the following notes on their own
    // picture instead of sliding up to a photo they do not describe.
    .map((note) => note.trim())
    .slice(0, MAX_STORYBOARD_SCENES);
  const captionAt = (order: number): string => {
    // "No words on screen" is an answer, not a gap to fill later.
    if (source.wordsOnScreen === "none") return "";
    const written = plainCaptions[order] ?? "";
    if (written) return written;
    const note = photoNotes[order];
    if (!note) return "";
    return note.length > CAPTION_MAX_CHARS
      ? `${note.slice(0, CAPTION_MAX_CHARS - 1).replace(/\s+\S*$/u, "").trim()}.`
      : `${note.replace(/[.!?]+$/u, "")}.`;
  };
  const durations = visualPrompts.map((_, order) => durationBase + (order < durationExtra ? 1 : 0));
  return visualPrompts.map((visual_prompt, order) => spokenScene(
    makeId(),
    order,
    captionAt(order),
    visual_prompt,
    durations[order] ?? 500
  ));
}

export function conceptIdForArchitecture(architecture: Pick<VideoArchitecture, "durationSeconds">): "direct" | "story" | "rhythm" {
  return architecture.durationSeconds === 15 ? "direct" : architecture.durationSeconds === 45 ? "rhythm" : "story";
}

export { isVideoArchitecture } from "@f-engine/contracts";

export function conceptsFor(brief: ProjectSnapshot["brief"]): [Concept, Concept, Concept] {
  const subject = (brief.purpose.trim().split(/\n+/u)[0] ?? "").slice(0, 80) || "your subject";
  const short = subject.slice(0, 48);
  return [
    {
      id: "direct",
      title: "Direct",
      treatment: `${subject}: lead with the result`,
      hook: `Lead with the outcome, then show how ${short} gets there.`,
      beat_summary: "Problem → impact → friction → solution → proof → result",
      duration_seconds: 15,
      scene_count: 4,
      media_direction: "Concrete people and product shots; search for the result early."
    },
    {
      id: "story",
      title: "Story",
      treatment: `${subject}: establish, turn, resolve`,
      hook: `Establish the world of ${short}, turn once, then resolve.`,
      beat_summary: "Establish → detail → develop → turn → close",
      duration_seconds: 30,
      scene_count: 5,
      media_direction: "Wide establishing frames, human detail, then a decisive visual turn."
    },
    {
      id: "rhythm",
      title: "Rhythm",
      treatment: `${subject}: concise visual beats`,
      hook: `Cut through ${short} as short, punchy visual beats.`,
      beat_summary: "Start → progress → momentum → turn → result → today",
      duration_seconds: 45,
      scene_count: 6,
      media_direction: "Chronological places and action; keep every beat imageable and brief."
    }
  ];
}

/**
 * Deterministic first storyboard from a chosen concept and brief.
 * ponytail: formulaic concept→architecture mapping is the ceiling; upgrade to a
 * host-owned planner only after this licensed-stock journey is measured.
 */
export type PictureKind = "stock" | "footage" | "document";

/** Hook is stock. Later shots rotate through AI footage and a documental diagram. */
export function mixPicture(order: number): PictureKind {
  const kinds: PictureKind[] = ["stock", "footage", "document"];
  return kinds[((order % 3) + 3) % 3] ?? "stock";
}

/** Stock fill must leave AI footage and diagram shots for generation. */
export function sceneUsesStock(scene: { picture?: string }): boolean {
  return scene.picture !== "footage" && scene.picture !== "document";
}

/** One ready asset the caller already resolved for a scene. */
export interface FillSceneMedia {
  media_id: string;
  /** Short human title used only when the scene has no caption yet. */
  title?: string;
}

export interface FillEmptyScenesOptions {
  /** The owner's own photos and clips, in the order they were added. */
  own?: readonly FillSceneMedia[];
  /** Licensed stock already resolved for this storyboard, in match order. */
  stock?: readonly FillSceneMedia[];
}

export interface FilledScene {
  scene_id: string;
  media_id: string;
  source: "own" | "stock";
}

export interface FillEmptyScenesResult {
  scenes: Scene[];
  filled: FilledScene[];
  /** Scenes that still have no media after this pass, in storyboard order. */
  empty: string[];
}

function usableFillMedia(
  candidates: readonly FillSceneMedia[] | undefined,
  inUse: ReadonlySet<string>
): FillSceneMedia[] {
  const seen = new Set<string>();
  const usable: FillSceneMedia[] = [];
  for (const candidate of candidates ?? []) {
    const mediaId = candidate.media_id?.trim();
    if (!mediaId || inUse.has(mediaId) || seen.has(mediaId)) continue;
    seen.add(mediaId);
    usable.push({ media_id: mediaId, ...(candidate.title?.trim() ? { title: candidate.title.trim() } : {}) });
  }
  return usable;
}

/** One short sentence for an empty caption; the purpose is used at most once. */
function filledCaption(title: string | undefined, purpose: string): string {
  const line = (title ? sentenceCase(title) : captionSentence(purpose))
    .replace(/[.!?]+$/u, "")
    .trim();
  if (!line) return "";
  const bounded = line.length > CAPTION_MAX_CHARS - 1
    ? line.slice(0, CAPTION_MAX_CHARS - 1).replace(/\s+\S*$/u, "").trim()
    : line;
  return bounded ? `${bounded}.` : "";
}

/**
 * Gives every scene without media a picture: the owner's own library first,
 * spread so the reel does not open on three stock clips in a row, then the
 * caller's stock picks for whatever is left.
 *
 * Scenes that already have media are never touched, a caption the owner wrote
 * is never replaced, and a second pass over the same project is a no-op. Mix
 * reels keep their AI footage and diagram scenes free for generation.
 */
export function fillEmptyScenes(
  project: Pick<ProjectSnapshot, "scenes"> & { brief?: Pick<ProjectSnapshot["brief"], "purpose"> },
  options: FillEmptyScenesOptions = {}
): FillEmptyScenesResult {
  const ordered = [...project.scenes].sort((left, right) => left.order - right.order);
  const emptyIndexes = ordered.flatMap((scene, index) => scene.media_id?.trim() ? [] : [index]);
  // Assets the storyboard already shows are never spread a second time.
  const inUse = new Set(ordered.flatMap((scene) => scene.media_id?.trim() ? [scene.media_id.trim()] : []));
  const own = usableFillMedia(options.own, inUse);
  const stock = usableFillMedia(options.stock, inUse);
  const assignments = new Map<number, { media: FillSceneMedia; source: "own" | "stock" }>();

  // Even spread: three photos across nine scenes land on the third, fifth, and
  // eighth scene instead of bunching up at the opening.
  const ownCount = Math.min(own.length, emptyIndexes.length);
  for (let slot = 0; slot < ownCount; slot += 1) {
    const position = Math.round(((slot + 1) * (emptyIndexes.length + 1)) / (ownCount + 1)) - 1;
    const index = emptyIndexes[Math.min(emptyIndexes.length - 1, Math.max(0, position))];
    if (index === undefined || assignments.has(index)) continue;
    assignments.set(index, { media: own[slot]!, source: "own" });
  }

  let stockSlot = 0;
  for (const index of emptyIndexes) {
    if (stockSlot >= stock.length) break;
    if (assignments.has(index)) continue;
    const scene = ordered[index];
    if (!scene || !sceneUsesStock(scene)) continue;
    assignments.set(index, { media: stock[stockSlot]!, source: "stock" });
    stockSlot += 1;
  }

  const purpose = project.brief?.purpose?.trim() ?? "";
  const photoPlaceholder = isPhotoPlaceholderBrief(purpose);
  let purposeSpent = false;
  const filled: FilledScene[] = [];
  const scenes = ordered.map((scene, index) => {
    const pick = assignments.get(index);
    if (!pick) return scene;
    filled.push({ scene_id: scene.id, media_id: pick.media.media_id, source: pick.source });
    let caption = scene.caption;
    // Owner captions stay put. The photo-only fallback leaves cards empty on purpose.
    if (!caption.trim() && !photoPlaceholder) {
      const title = pick.media.title;
      // The purpose line lands once, so the reel does not repeat one sentence.
      const usePurpose = !title && Boolean(purpose) && !purposeSpent;
      if (title || usePurpose) {
        caption = filledCaption(title, usePurpose ? purpose : "");
        if (usePurpose && caption) purposeSpent = true;
      }
    }
    return {
      ...scene,
      media_id: pick.media.media_id,
      ...(caption !== scene.caption ? { caption } : {})
    };
  });

  return {
    scenes,
    filled,
    empty: scenes.flatMap((scene) => scene.media_id?.trim() ? [] : [scene.id])
  };
}

function clipPrompt(text: string): string {
  const trimmed = text.trim().replace(/\s+/gu, " ");
  if (trimmed.length <= 240) return trimmed;
  const cut = trimmed.slice(0, 240).replace(/\s+\S*$/u, "").trim();
  return cut || trimmed.slice(0, 240);
}

export function picturePrompt(picture: PictureKind, visual: string): string {
  const base = visual.trim() || "the subject";
  if (picture === "stock") return clipPrompt(base);
  const prefix = picture === "document"
    ? "Simple drawn diagram, scheme, or plan of "
    : "Moving shot of ";
  return clipPrompt(`${prefix}${base}`);
}

function applyMix(scene: Scene): Scene {
  const picture = mixPicture(scene.order);
  return { ...scene, picture, visual_prompt: picturePrompt(picture, scene.visual_prompt ?? scene.caption) };
}

export function planStoryboardScenes(
  brief: ProjectSnapshot["brief"],
  conceptId: string,
  makeId: () => string,
  architecture?: VideoArchitecture,
  source: StoryboardSource = {}
): Scene[] {
  const concept = conceptsFor(brief).find(({ id }) => id === conceptId);
  if (!concept) throw new Error("unknown concept");
  const resolved = architecture ?? brief.architecture ?? {
    goal: conceptId === "direct" ? "promote" : "story",
    audience: "general" as const,
    structure: conceptId === "story" ? "story_arc" as const : conceptId === "rhythm" ? "chronological" as const : "problem_solution" as const,
    tone: "cinematic" as const,
    pace: conceptId === "rhythm" ? "fast" as const : "balanced" as const,
    durationSeconds: concept.duration_seconds,
    media: "stock" as const
  };
  const scenes = buildStoryboardDraft(brief.purpose, makeId, resolved, {
    ...source,
    ...(!source.callToAction?.trim() && brief.cta ? { callToAction: brief.cta } : {}),
    glance: source.glance ?? brief.media_glance
  });
  return brief.mix === true ? scenes.map(applyMix) : scenes;
}

function boundedScene(scene: Scene): Scene {
  if (scene.caption.length > 180) throw new Error("caption exceeds 180 characters");
  if (!Number.isFinite(scene.duration_ms) || scene.duration_ms < 500 || scene.duration_ms > 15_000) {
    throw new Error("duration out of bounds");
  }
  if (![scene.focal_x, scene.focal_y, scene.audio_level].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) {
    throw new Error("normalized value out of bounds");
  }
  if (scene.visual_prompt !== undefined && (
    !scene.visual_prompt
    || scene.visual_prompt !== scene.visual_prompt.trim()
    || scene.visual_prompt.length > 240
  )) throw new Error("invalid visual prompt");
  if (scene.title !== undefined && (
    !scene.title
    || scene.title !== scene.title.trim()
    || scene.title.length > 60
  )) throw new Error("invalid title");
  if (scene.overlay_place !== undefined && scene.overlay_place !== "bottom"
    && scene.overlay_place !== "center" && scene.overlay_place !== "top") {
    throw new Error("invalid overlay place");
  }
  if (scene.overlay_look !== undefined && !isOverlayLookValue(scene.overlay_look)) {
    throw new Error("invalid overlay look");
  }
  if (scene.media_has_own_text !== undefined && typeof scene.media_has_own_text !== "boolean") {
    throw new Error("invalid media has own text");
  }
  if (scene.left_empty !== undefined && typeof scene.left_empty !== "boolean") {
    throw new Error("invalid left empty flag");
  }
  if (scene.fit !== undefined && scene.fit !== "cover" && scene.fit !== "contain") {
    throw new Error("invalid fit");
  }
  if (scene.picture !== undefined && scene.picture !== "stock" && scene.picture !== "footage" && scene.picture !== "document") {
    throw new Error("invalid picture");
  }
  if (scene.caption_cues && scene.caption_cues.length) validateCues(scene.caption_cues, scene.duration_ms);
  return scene;
}

/** Throws a `validation`-style error when explicit cues are malformed, overlap, or escape `[0, duration_ms]`. */
export function validateCues(cues: CaptionCue[], duration_ms: number): void {
  let previousEnd = 0;
  for (const cue of cues) {
    if (typeof cue.text !== "string" || !cue.text.trim()) throw new Error("invalid caption cue text");
    if (
      !Number.isFinite(cue.start_ms)
      || !Number.isFinite(cue.end_ms)
      || cue.start_ms < 0
      || cue.end_ms > duration_ms
      || cue.start_ms >= cue.end_ms
    ) {
      throw new Error("invalid caption cue range");
    }
    if (cue.start_ms < previousEnd) throw new Error("overlapping caption cues");
    previousEnd = cue.end_ms;
  }
}

const MIN_FRAGMENT_CHARS = 8;
const LONG_SENTENCE_CHARS = 60;

function splitCaption(caption: string): string[] {
  const trimmed = caption.trim();
  if (!trimmed) return [];
  const sentences = trimmed.split(/(?<=[.?!])\s+/).map((part) => part.trim()).filter(Boolean);
  const segments = sentences.flatMap((sentence) =>
    sentence.length > LONG_SENTENCE_CHARS
      ? sentence.split(/,\s*/).map((part) => part.trim()).filter(Boolean)
      : [sentence]
  );
  const merged: string[] = [];
  for (const segment of segments) {
    if (merged.length && segment.length < MIN_FRAGMENT_CHARS) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${segment}`;
    } else {
      merged.push(segment);
    }
  }
  return merged.length ? merged : [trimmed];
}

/** Largest-remainder apportionment: durations sum to exactly `total_ms`. */
function proportionalDurations(weights: number[], total_ms: number): number[] {
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const raw = weights.map((weight) => (weight / totalWeight) * total_ms);
  const durations = raw.map(Math.floor);
  const remainder = total_ms - durations.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (const { index } of order.slice(0, remainder)) {
    durations[index] = (durations[index] ?? 0) + 1;
  }
  return durations;
}

function deriveCues(caption: string, duration_ms: number): CaptionCue[] {
  const segments = splitCaption(caption);
  if (!segments.length) return [];
  const [only] = segments;
  if (segments.length === 1 && only !== undefined) {
    return [{ text: only, start_ms: 0, end_ms: duration_ms }];
  }

  const weights = segments.map((segment) => segment.length || 1);
  const durations = proportionalDurations(weights, duration_ms);

  const cues: CaptionCue[] = [];
  let cursor = 0;
  segments.forEach((text, index) => {
    const duration = durations[index] ?? 0;
    // ponytail: fragments too short to earn a whole millisecond fold into the
    // previous cue rather than emitting a zero-length Dialogue line. Ceiling:
    // this only bites when duration_ms is near the segment count (rare given
    // the 180-char caption cap and 500ms scene floor); real captions/durations
    // stay far from that edge.
    const previous = cues[cues.length - 1];
    if (duration <= 0 && previous) {
      previous.text += ` ${text}`;
      return;
    }
    const start = cursor;
    const end = Math.min(duration_ms, start + Math.max(duration, 1));
    cues.push({ text, start_ms: start, end_ms: end });
    cursor = end;
  });
  const last = cues[cues.length - 1];
  if (last) last.end_ms = duration_ms;
  return cues;
}

/** Resolved timed cue schedule for a scene: explicit (validated) or derived from `caption` + `duration_ms`. */
export function cuesForScene(scene: Scene): CaptionCue[] {
  if (scene.caption_cues && scene.caption_cues.length) {
    validateCues(scene.caption_cues, scene.duration_ms);
    return scene.caption_cues;
  }
  return deriveCues(scene.caption, scene.duration_ms);
}

/** Active spoken subtitle at scene-local elapsed time. */
export function cueAtElapsed(cues: CaptionCue[], elapsedMs: number): CaptionCue | undefined {
  if (!cues.length) return undefined;
  const t = Math.max(0, elapsedMs);
  const last = cues[cues.length - 1];
  return cues.find((cue) => t >= cue.start_ms && t < cue.end_ms) ?? (last && t >= last.start_ms ? last : undefined);
}

export interface SpokenWord {
  text: string;
  start_ms: number;
  end_ms: number;
}

/** Word timings inside one caption. The phrase stays intact; only the clock moves. */
export function spokenWords(caption: string, duration_ms: number): SpokenWord[] {
  const tokens = caption.trim().split(/\s+/u).filter(Boolean);
  if (!tokens.length || duration_ms <= 0) return [];
  if (tokens.length === 1) {
    return [{ text: tokens[0]!, start_ms: 0, end_ms: duration_ms }];
  }
  const weights = tokens.map((token) => Math.max(1, [...token].length));
  const durations = proportionalDurations(weights, duration_ms);
  const words: SpokenWord[] = [];
  let cursor = 0;
  tokens.forEach((text, index) => {
    const duration = durations[index] ?? 0;
    const previous = words[words.length - 1];
    if (duration <= 0 && previous) {
      previous.text += ` ${text}`;
      return;
    }
    const start = cursor;
    const end = Math.min(duration_ms, start + Math.max(duration, 1));
    words.push({ text, start_ms: start, end_ms: end });
    cursor = end;
  });
  const last = words[words.length - 1];
  if (last) last.end_ms = duration_ms;
  return words;
}

/** Word timings across sentence cues, still one on-screen phrase. */
export function spokenWordsForCues(cues: CaptionCue[]): SpokenWord[] {
  const words: SpokenWord[] = [];
  for (const cue of cues) {
    const inner = spokenWords(cue.text, Math.max(0, cue.end_ms - cue.start_ms));
    for (const word of inner) {
      words.push({
        text: word.text,
        start_ms: cue.start_ms + word.start_ms,
        end_ms: cue.start_ms + word.end_ms
      });
    }
  }
  return words;
}

export function spokenWordIndex(words: SpokenWord[], elapsedMs: number): number {
  if (!words.length) return -1;
  const t = Math.max(0, elapsedMs);
  let index = -1;
  for (let i = 0; i < words.length; i += 1) {
    if (t >= (words[i]?.start_ms ?? Number.POSITIVE_INFINITY)) index = i;
    else break;
  }
  // A pause between written word times keeps the finished word lit, which is
  // exactly what the worker's karaoke tag does until the next word starts.
  return index >= 0 ? index : 0;
}

/** Music-bed gain while a voice-over is attached. ponytail: constant duck; upgrade to sidechain. */
export const VOICEOVER_DUCK = 0.22;

function isOverlayLookValue(value: unknown): boolean {
  return value === "caption" || value === "title" || value === "poster" || value === "spoken";
}

function isValidCueShape(value: unknown): boolean {
  return Array.isArray(value) && value.every((cue) =>
    cue
    && typeof cue === "object"
    && typeof (cue as Record<string, unknown>).text === "string"
    && typeof (cue as Record<string, unknown>).start_ms === "number"
    && typeof (cue as Record<string, unknown>).end_ms === "number"
  );
}

function validatedScene(value: unknown): Scene {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid scene");
  const scene = value as Record<string, unknown>;
  if (typeof scene.id !== "string"
    || !scene.id
    || !Number.isInteger(scene.order)
    || (scene.order as number) < 0
    || typeof scene.caption !== "string"
    || typeof scene.duration_ms !== "number"
    || typeof scene.focal_x !== "number"
    || typeof scene.focal_y !== "number"
    // Keep the accepted motions in step with the `MotionPreset` contract: the
    // photo reel alternates zoom and zoom_out, so the pull out must validate.
    || !["none", "push", "zoom", "zoom_out"].includes(String(scene.motion))
    || typeof scene.audio_level !== "number"
    || typeof scene.ducking !== "boolean"
    || ("media_id" in scene && (typeof scene.media_id !== "string" || !scene.media_id))
    || ("visual_prompt" in scene && typeof scene.visual_prompt !== "string")
    || ("title" in scene && typeof scene.title !== "string")
    || ("overlay_place" in scene && scene.overlay_place !== "bottom"
      && scene.overlay_place !== "center" && scene.overlay_place !== "top")
    || ("overlay_look" in scene && !isOverlayLookValue(scene.overlay_look))
    || ("media_has_own_text" in scene && typeof scene.media_has_own_text !== "boolean")
    || ("left_empty" in scene && typeof scene.left_empty !== "boolean")
    || ("fit" in scene && scene.fit !== "cover" && scene.fit !== "contain")
    || ("caption_cues" in scene && !isValidCueShape(scene.caption_cues))) {
    throw new Error("invalid scene");
  }
  return boundedScene(scene as unknown as Scene);
}

function copyScene(scene: Scene): Scene {
  return {
    ...scene,
    ...(scene.caption_cues ? { caption_cues: scene.caption_cues.map((cue) => ({ ...cue })) } : {})
  };
}

/**
 * Applies measured take timing (`scene_timing`) to Spoken scenes. The timing is
 * written by the narration run, so only a Spoken scene may take it, every id
 * must exist, and the merged scene still goes through scene validation.
 */
function withSpokenTiming(scenes: Scene[], value: unknown): Scene[] {
  if (!Array.isArray(value)) throw new Error("invalid scene timing");
  if (!value.length) return scenes;
  const patches = new Map<string, Record<string, unknown>>();
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("invalid scene timing");
    const patch = item as Record<string, unknown>;
    if (typeof patch.id !== "string"
      || !patch.id
      || typeof patch.duration_ms !== "number"
      || !Number.isFinite(patch.duration_ms)) {
      throw new Error("invalid scene timing");
    }
    patches.set(patch.id, patch);
  }
  for (const id of patches.keys()) {
    if (!scenes.some((scene) => scene.id === id)) throw new Error("unknown scene");
  }
  return scenes.map((scene) => {
    const patch = patches.get(scene.id);
    if (!patch) return scene;
    if (scene.overlay_look !== "spoken") throw new Error("invalid scene timing");
    return validatedScene({
      ...scene,
      duration_ms: patch.duration_ms,
      ...(patch.caption_cues === undefined ? {} : { caption_cues: patch.caption_cues })
    });
  });
}

function validatedStoryboard(value: unknown, requireVisualPrompt: boolean): Scene[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_STORYBOARD_SCENES) {
    throw new Error(`storyboard must contain 1 to ${MAX_STORYBOARD_SCENES} scenes`);
  }
  const scenes = value.map(validatedScene);
  if (!isStoryboardScenes(scenes, requireVisualPrompt)) throw new Error("invalid storyboard scenes");
  return scenes.map(copyScene);
}

export function applyCommand(snapshot: ProjectSnapshot, command: CommandEnvelope): ProjectSnapshot {
  if (command.project_id !== snapshot.id) throw new Error("project mismatch");
  if (command.base_revision !== snapshot.revision) throw new Error("stale revision");
  if (command.kind === "select_concept") {
    const conceptId = String(command.payload.concept_id ?? "");
    if (!conceptsFor(snapshot.brief).some(({ id }) => id === conceptId)) throw new Error("unknown concept");
    const architecture = isVideoArchitecture(command.payload.architecture)
      ? command.payload.architecture
      : snapshot.brief.architecture;
    const media_glance = isMediaGlanceHints(command.payload.media_glance)
      ? command.payload.media_glance
      : snapshot.brief.media_glance;
    let sceneSerial = 0;
    const seeding = snapshot.scenes.length === 0;
    const scenes = seeding
      ? planStoryboardScenes(
        snapshot.brief,
        conceptId,
        () => `${snapshot.id}-scene-${++sceneSerial}`,
        architecture,
        { glance: media_glance }
      )
      : snapshot.scenes;
    const brief = {
      ...snapshot.brief,
      ...(architecture ? { architecture } : {}),
      ...(media_glance ? { media_glance } : {})
    };
    return { ...snapshot, selected_concept_id: conceptId, brief, scenes, revision: snapshot.revision + 1 };
  }
  if (command.kind === "update_scene") {
    const scene = validatedScene(command.payload.scene);
    if (!snapshot.scenes.some(({ id }) => id === scene.id)) throw new Error("unknown scene");
    return { ...snapshot, scenes: snapshot.scenes.map((item) => item.id === scene.id ? scene : item), revision: snapshot.revision + 1 };
  }
  if (command.kind === "reorder_scene") {
    const sceneId = String(command.payload.scene_id ?? "");
    const to = Number(command.payload.to);
    if (!Number.isInteger(to) || to < 0 || to >= snapshot.scenes.length) throw new Error("invalid order");
    const scenes = snapshot.scenes.filter(({ id }) => id !== sceneId);
    const moved = snapshot.scenes.find(({ id }) => id === sceneId);
    if (!moved) throw new Error("unknown scene");
    scenes.splice(to, 0, moved);
    return { ...snapshot, scenes: scenes.map((scene, order) => ({ ...scene, order })), revision: snapshot.revision + 1 };
  }
  if (command.kind === "replace_storyboard") {
    return {
      ...snapshot,
      scenes: validatedStoryboard(command.payload.scenes, true),
      revision: snapshot.revision + 1
    };
  }
  if (command.kind === "add_scene") {
    if (snapshot.scenes.length >= MAX_STORYBOARD_SCENES) {
      throw new Error(`storyboard already has ${MAX_STORYBOARD_SCENES} scenes`);
    }
    const at = command.payload.at;
    if (!Number.isInteger(at) || (at as number) < 0 || (at as number) > snapshot.scenes.length) {
      throw new Error("invalid insertion order");
    }
    const scene = validatedScene(command.payload.scene);
    if (!scene.visual_prompt) throw new Error("visual prompt required");
    if (snapshot.scenes.some(({ id }) => id === scene.id)) throw new Error("duplicate scene id");
    const scenes = snapshot.scenes.map(copyScene);
    scenes.splice(at as number, 0, copyScene(scene));
    return {
      ...snapshot,
      scenes: scenes.map((item, order) => ({ ...item, order })),
      revision: snapshot.revision + 1
    };
  }
  if (command.kind === "remove_scene") {
    if (snapshot.scenes.length <= 1) throw new Error("storyboard must retain one scene");
    const sceneId = command.payload.scene_id;
    if (typeof sceneId !== "string" || !sceneId) throw new Error("invalid scene id");
    if (!snapshot.scenes.some(({ id }) => id === sceneId)) throw new Error("unknown scene");
    return {
      ...snapshot,
      scenes: snapshot.scenes
        .filter(({ id }) => id !== sceneId)
        .map((scene, order) => ({ ...copyScene(scene), order })),
      revision: snapshot.revision + 1
    };
  }
  if (command.kind === "update_soundtrack") {
    const raw = command.payload.soundtrack;
    const brief = { ...snapshot.brief };
    if (raw === null) {
      delete brief.soundtrack;
    } else if (isSoundtrack(raw)) {
      brief.soundtrack = raw;
    } else {
      throw new Error("invalid soundtrack");
    }
    return { ...snapshot, brief, revision: snapshot.revision + 1 };
  }
  if (command.kind === "update_voiceover") {
    const raw = command.payload.voiceover;
    const brief = { ...snapshot.brief };
    if (raw === null) {
      delete brief.voiceover;
    } else if (isVoiceover(raw)) {
      brief.voiceover = raw;
    } else {
      throw new Error("invalid voiceover");
    }
    if ("spoken_audio" in command.payload) {
      const audio = command.payload.spoken_audio;
      if (audio === null) delete brief.spoken_audio;
      else if (isSpokenAudio(audio)) brief.spoken_audio = audio.map((item) => ({ ...item }));
      else throw new Error("invalid spoken audio");
    }
    const scenes = "scene_timing" in command.payload
      ? withSpokenTiming(snapshot.scenes, command.payload.scene_timing)
      : snapshot.scenes;
    return { ...snapshot, brief, scenes, revision: snapshot.revision + 1 };
  }
  if (command.kind === "update_reel") {
    return applyReel(snapshot, command.payload);
  }
  throw new Error("unknown command");
}

function closingPrompt(purpose: string, fallback?: string): string {
  const prompt = (fallback?.trim() || purpose.trim() || "Closing question").replace(/\s+/gu, " ").trim().slice(0, 240);
  return prompt || "Closing question";
}

function freshSceneId(scenes: Scene[], base: string): string {
  const ids = new Set(scenes.map((scene) => scene.id));
  let id = base;
  let n = 2;
  while (ids.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  return id;
}

function applyReel(snapshot: ProjectSnapshot, payload: Record<string, unknown>): ProjectSnapshot {
  if (!("cta" in payload) && !("brand_mark" in payload)
    && !("brand_mark_size" in payload) && !("motion_strength" in payload)) {
    throw new Error("invalid reel options");
  }
  const brief = { ...snapshot.brief };
  let scenes = snapshot.scenes.map(copyScene);
  if ("brand_mark" in payload) {
    if (payload.brand_mark === true) brief.brand_mark = true;
    else if (payload.brand_mark === false) delete brief.brand_mark;
    else throw new Error("invalid brand mark");
  }
  // null clears the field, so the reel falls back to the gentle defaults.
  if ("brand_mark_size" in payload) {
    const size = payload.brand_mark_size;
    if (size === null) delete brief.brand_mark_size;
    else if (size === "compact" || size === "standard") brief.brand_mark_size = size;
    else throw new Error("invalid brand mark size");
  }
  if ("motion_strength" in payload) {
    const strength = payload.motion_strength;
    if (strength === null) delete brief.motion_strength;
    else if (strength === "gentle" || strength === "strong") brief.motion_strength = strength;
    else throw new Error("invalid motion strength");
  }
  if ("cta" in payload) {
    const raw = payload.cta;
    if (raw === null) {
      const previous = brief.cta;
      delete brief.cta;
      const last = scenes.at(-1);
      if (previous && last && last.caption === previous && scenes.length > 1) {
        scenes = scenes.slice(0, -1).map((scene, order) => ({ ...scene, order }));
      }
    } else if (typeof raw === "string") {
      const text = raw.trim().replace(/\s+/gu, " ");
      if (!text || text.length > 180) throw new Error("invalid cta");
      const cta = `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}`;
      const previous = brief.cta;
      brief.cta = cta;
      const last = scenes.at(-1);
      const outro = {
        caption: cta,
        overlay_look: "spoken" as const,
        overlay_place: "center" as const,
        duration_ms: shotMsForLine(cta)
      };
      if (last && previous && last.caption === previous) {
        scenes[scenes.length - 1] = {
          ...last,
          ...outro,
          duration_ms: last.caption === cta ? last.duration_ms : outro.duration_ms
        };
      } else if (last && last.caption === cta) {
        scenes[scenes.length - 1] = {
          ...last,
          ...outro,
          duration_ms: last.duration_ms
        };
      } else if (scenes.length >= MAX_STORYBOARD_SCENES && last) {
        // ponytail: the storyboard is full, so the outro replaces the last beat.
        scenes[scenes.length - 1] = { ...last, ...outro };
      } else {
        scenes.push({
          id: freshSceneId(scenes, `${snapshot.id}-cta`),
          order: scenes.length,
          visual_prompt: closingPrompt(snapshot.brief.purpose, last?.visual_prompt),
          focal_x: 0.5,
          focal_y: 0.5,
          motion: "zoom",
          audio_level: 1,
          ducking: false,
          ...outro
        });
      }
    } else {
      throw new Error("invalid cta");
    }
  }
  return { ...snapshot, brief, scenes, revision: snapshot.revision + 1 };
}

export function coverCropFilter(width: number, height: number, focal_x: number, focal_y: number): string[] {
  return [
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}:(iw-ow)*${focal_x}:(ih-oh)*${focal_y}`
  ];
}

export type OutputFrame = "reel" | "desktop";

/** Absent frame stays a vertical reel. Both is two cover crops, not one stretched picture. */
export function outputFrames(frame: "reel" | "desktop" | "both" | undefined): OutputFrame[] {
  if (frame === "desktop") return ["desktop"];
  if (frame === "both") return ["reel", "desktop"];
  return ["reel"];
}

/** Swap the configured sides so each frame keeps the same pixel budget. */
export function frameRenderProfile(base: RenderProfile, frame: OutputFrame): RenderProfile {
  const long = Math.max(base.width, base.height);
  const short = Math.min(base.width, base.height);
  return validateRenderProfile({
    ...base,
    width: frame === "desktop" ? long : short,
    height: frame === "desktop" ? short : long
  });
}

export function renderProfilesForBrief(
  base: RenderProfile,
  frame: "reel" | "desktop" | "both" | undefined
): RenderProfile[] {
  const profiles = outputFrames(frame).map((item) => frameRenderProfile(base, item));
  return profiles.filter((profile, index) =>
    profiles.findIndex((other) => other.width === profile.width && other.height === profile.height) === index);
}

export function validateRenderProfile(profile: RenderProfile): RenderProfile {
  if (
    !Number.isInteger(profile?.width)
    || !Number.isInteger(profile?.height)
    || profile.width < 16
    || profile.width > 7680
    || profile.height < 16
    || profile.height > 7680
  ) {
    throw new Error("render dimensions out of bounds");
  }
  if (profile.watermark !== undefined && (
    typeof profile.watermark !== "string"
    || !profile.watermark
    || profile.watermark !== profile.watermark.trim()
    || profile.watermark.length > 120
  )) {
    throw new Error("invalid render watermark");
  }
  return profile;
}

/** Reel export frame rate. Cut planning and clip encode must share one grid. */
export const RENDER_FPS = 30;

/** Same 60–200 BPM contract the soundtrack validator enforces. */
export function clampBpm(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 120;
  return Math.min(200, Math.max(60, Math.round(n)));
}

export function beatMs(bpm: unknown): number {
  return 60_000 / clampBpm(bpm);
}

export interface BeatGridCut {
  scene_id: string;
  /** Whole beats this shot owns. */
  beats: number;
  start_frame: number;
  /** Absolute cut, rounded to a frame from the cumulative beat time. */
  end_frame: number;
  /** Difference from the previous cut, so frame rounding never accumulates. */
  duration_ms: number;
}

function boundedBeatDuration(durationMs: number): number {
  if (!Number.isFinite(durationMs)) return 3_000;
  return Math.min(MAX_SCENE_MS, Math.max(MIN_SCENE_MS, durationMs));
}

/**
 * Every shot's whole-beat count and frame-exact length. Cut times are rounded
 * from the cumulative beat timeline and then differenced; rounding each shot
 * on its own lets half a frame of error per cut accumulate into a late reel.
 */
export function beatGridCuts(
  scenes: readonly Pick<Scene, "id" | "order" | "duration_ms">[],
  bpm: unknown,
  fps = RENDER_FPS
): BeatGridCut[] {
  if (!Number.isFinite(fps) || fps <= 0) throw new Error("invalid beat grid frame rate");
  const beat = beatMs(bpm);
  // Keep every shot inside the scene contract even when one beat is shorter.
  const minBeats = Math.max(1, Math.ceil(MIN_SCENE_MS / beat));
  const maxBeats = Math.max(minBeats, Math.floor(MAX_SCENE_MS / beat));
  const order = scenes.map((_, index) => index)
    .sort((a, b) => (scenes[a]!.order - scenes[b]!.order) || (a - b));
  const cuts: BeatGridCut[] = [];
  let beats = 0;
  let startFrame = 0;
  for (const index of order) {
    const scene = scenes[index]!;
    const shotBeats = Math.min(
      maxBeats,
      Math.max(minBeats, Math.round(boundedBeatDuration(scene.duration_ms) / beat))
    );
    beats += shotBeats;
    const endFrame = Math.round((beats * beat / 1000) * fps);
    cuts[index] = {
      scene_id: scene.id,
      beats: shotBeats,
      start_frame: startFrame,
      end_frame: endFrame,
      duration_ms: ((endFrame - startFrame) / fps) * 1000
    };
    startFrame = endFrame;
  }
  return cuts;
}

export interface PhotosToReelInput {
  /** Photos picked in the studio, in playback order. */
  photoCount: unknown;
  bpm: unknown;
  /** Beat counts such as "2,3,8". Unreadable input falls back to the default. */
  pattern?: unknown;
  title?: unknown;
  /** End card text. Falls back to the plain reel CTA. */
  endCard?: unknown;
}

/**
 * Beat snapped photo reel: one shot per photo plus an end card last. Shot
 * lengths repeat the beat pattern through the same cumulative grid the rest of
 * the engine cuts on, so `renderPlan` finds the reel already snapped and leaves
 * every shot length alone. Motions alternate zoom in, zoom out and pan.
 */
export function photosToReelPlan(input: PhotosToReelInput): PhotosToReelPlan {
  const photoCount = Math.trunc(Number(input.photoCount));
  if (!Number.isInteger(photoCount) || photoCount < 1) {
    throw new Error("photo reel needs at least one photo");
  }
  if (photoCount + 1 > MAX_STORYBOARD_SCENES) {
    throw new Error(`photo reel takes up to ${MAX_STORYBOARD_SCENES - 1} photos plus the end card`);
  }
  const bpm = clampBpm(input.bpm);
  const pattern = parseBeatPattern(input.pattern);
  const beat = beatMs(bpm);
  const placeholders = photosToReelShotBeats(photoCount, pattern)
    .map((beats, index) => ({ id: `photo-${index}`, order: index, duration_ms: beats * beat }));
  const cuts = beatGridCuts(placeholders, bpm);
  const shots: PhotosToReelShot[] = cuts.map((cut, index) => ({
    index,
    role: index === photoCount ? "end_card" : "photo",
    beats: cut.beats,
    start_frame: cut.start_frame,
    end_frame: cut.end_frame,
    duration_ms: cut.duration_ms,
    motion: PHOTOS_TO_REEL_MOTIONS[index % PHOTOS_TO_REEL_MOTIONS.length]!
  }));
  const last = shots[shots.length - 1]!;
  const totalMs = (last.end_frame / RENDER_FPS) * 1000;
  if (totalMs > PHOTOS_TO_REEL_MAX_MS) throw new PhotoReelTooLongError(totalMs, PHOTOS_TO_REEL_MAX_MS);
  return {
    bpm,
    pattern,
    title: photoReelText(input.title, 60) || PHOTOS_TO_REEL_TITLE,
    end_card: photoReelText(input.endCard, 180) || COMMENT_CTA,
    shots,
    total_frames: last.end_frame,
    total_ms: totalMs
  };
}

/**
 * True when every scene already sits on a whole-beat length within one frame.
 * Studio snapping produces exactly this shape; a reel that was never snapped
 * can have arbitrary durations and must render at those durations unchanged.
 */
function isBeatSnapped(
  scenes: readonly Pick<Scene, "duration_ms">[],
  bpm: unknown,
  fps = RENDER_FPS
): boolean {
  const beat = beatMs(bpm);
  const frameMs = 1000 / fps;
  return scenes.every((scene) => {
    const beats = Math.round(scene.duration_ms / beat);
    return beats >= 1 && Math.abs(scene.duration_ms - beats * beat) <= frameMs + 1e-6;
  });
}

/** Explicit cues trimmed to a shortened scene: drop trailing cues, clamp the last end. */
function cuesWithinDuration(cues: CaptionCue[], durationMs: number): CaptionCue[] {
  const kept = cues
    .filter((cue) => cue.start_ms < durationMs)
    .map((cue) => ({ ...cue }));
  const last = kept[kept.length - 1];
  if (last && last.end_ms > durationMs) last.end_ms = durationMs;
  return kept;
}

export function renderPlan(snapshot: ProjectSnapshot, profile: RenderProfile): RenderPlan {
  validateRenderProfile(profile);
  const soundtrack = snapshot.brief.soundtrack;
  const scenes = snapshot.scenes.map((scene) => ({ ...boundedScene(scene) }));
  if (soundtrack && isBeatSnapped(scenes, soundtrack.bpm)) {
    const cuts = beatGridCuts(scenes, soundtrack.bpm);
    for (const [index, cut] of cuts.entries()) {
      const scene = scenes[index]!;
      if (cut.duration_ms === scene.duration_ms) continue;
      scene.duration_ms = cut.duration_ms;
      if (scene.caption_cues?.length) {
        scene.caption_cues = cuesWithinDuration(scene.caption_cues, cut.duration_ms);
      }
    }
  }
  return {
    revision: snapshot.revision,
    width: profile.width,
    height: profile.height,
    ...(profile.watermark === undefined ? {} : { watermark: profile.watermark }),
    ...(snapshot.brief.motion_strength === "strong" ? { motion_strength: "strong" as const } : {}),
    scenes: scenes.map((scene) => ({ ...scene, caption_cues: cuesForScene(scene) }))
  };
}
/** A frame size in pixels, used for the mark box and the overlay proportions. */
export interface SeekFrame {
  width: number;
  height: number;
}

/** The brief fields that decide motion, mark size, and the moved frame. */
export interface SeekBrief {
  motion_strength?: MotionStrength;
  brand_mark_size?: BrandMarkSize;
}

export type SeekOverlayLook = "caption" | "title" | "poster" | "spoken";
export type SeekOverlayPlace = "top" | "center" | "bottom";

/**
 * Where the worker prints the copy, as fractions of the frame width. The studio
 * preview and the export read the same numbers, so scrubbing to a moment shows
 * the type at the size and safe width the finished reel will use.
 */
export interface SeekOverlayLayout {
  look: SeekOverlayLook;
  place: SeekOverlayPlace;
  /** The ASS canvas the worker prints this look on. */
  playRes: { width: number; height: number };
  /** Clear space on each side, as a fraction of the frame width. */
  safeInset: number;
  /** Text width between the insets, as a fraction of the frame width. */
  safeWidth: number;
  /** Title size as a fraction of the frame width, like an ASS PlayRes unit. */
  titleSize: number;
  /** Caption size as a fraction of the frame width. */
  captionSize: number;
  /** ASS alignment number the worker's styles use for this look and place. */
  align: number;
  /** Caption marginV in PlayRes units after the safe fit, when set. */
  captionMarginV?: number;
  /** Caption bounding box in PlayRes units after the safe fit, when set. */
  captionBox?: { x: number; y: number; width: number; height: number };
}

/** The corner credit, both as fractions and as a DOM box in `frame`. */
export interface SeekMark {
  width: number;
  right: number;
  top: number;
  opacity: number;
  box: { x: number; y: number; width: number; height: number };
}

/**
 * One moment of a scene, in the terms every later prompt needs: the preset's
 * eased zoom, where the picture sits, the visible crop of the source, the mark
 * box, the overlay layout, and the spoken word that is current at that time.
 */
export interface SeekVisual {
  elapsedMs: number;
  durationMs: number;
  /** Scene progress, 0 at the first frame and 1 at the last. */
  progress: number;
  /** The worker's cosine ease, `0.5 - 0.5 * cos(PI * progress)`. */
  eased: number;
  zoom: number;
  /** CSS translate as a fraction of the frame; positive moves the picture right or down. */
  translate: { x: number; y: number };
  /** The point of the picture the frame centre shows, in the worker's zoompan terms. */
  pan: { x: number; y: number };
  /** Visible source region as fractions of the whole picture, when the source size is known. */
  crop?: { x: number; y: number; width: number; height: number };
  mark: SeekMark;
  overlay: SeekOverlayLayout;
  spoken: { words: SpokenWord[]; index: number };
}

function seekOverlayLook(scene: Scene): SeekOverlayLook {
  return scene.overlay_look === "title"
    || scene.overlay_look === "poster"
    || scene.overlay_look === "spoken"
    ? scene.overlay_look
    : "caption";
}

function seekOverlayPlace(scene: Scene, look: SeekOverlayLook): SeekOverlayPlace {
  if (look === "spoken") return "center";
  if (scene.overlay_place === "top" || scene.overlay_place === "center") return scene.overlay_place;
  return look === "title" ? "center" : "bottom";
}

/**
 * Everything the worker draws at `elapsedMs` of one scene, without the FFmpeg
 * filter. The live stage and later prompts (106, 107, 110, 111) call this so the
 * preview can be scrubbed and still land on the frame the export will render:
 * the same cosine ease, the same preset range, the same overscan travel, the
 * same 6% safe inset, and the same spoken word that is highlighted.
 */
export function seekSceneVisual(
  scene: Scene,
  elapsedMs: number,
  brief: SeekBrief = {},
  frame: SeekFrame = { width: 1080, height: 1920 },
  source?: SeekFrame
): SeekVisual {
  const durationMs = Math.max(1, scene.duration_ms);
  const elapsed = Math.min(durationMs, Math.max(0, elapsedMs));
  const progress = elapsed / durationMs;
  const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
  const tuning = motionTuning(brief.motion_strength);
  const range = motionZoomRange(tuning);
  let zoom = 1;
  let along: "x" | "y" | undefined;
  if (scene.motion === "zoom") {
    zoom = tuning.zoomStart + range * eased;
  } else if (scene.motion === "zoom_out") {
    zoom = tuning.zoomEnd - range * eased;
  } else if (scene.motion === "push") {
    zoom = tuning.panScale;
    // The worker pans a wide picture sideways and anything else down, including
    // an unknown source, so the preview uses the same test on the same pixels.
    const wide = Boolean(source && source.width > 0 && source.height > 0 && source.width > source.height);
    along = wide ? "x" : "y";
  }
  // zoompan walks its window from the leading edge of the overscan to the
  // trailing one, so the frame centre shows a point (1 - 1/zoom) * (ease - 0.5)
  // away from the picture centre. A zoom keeps its window centred.
  const travel = along ? (1 - 1 / zoom) * (eased - 0.5) : 0;
  const pan = { x: along === "x" ? travel : 0, y: along === "y" ? travel : 0 };
  // The picture moves the other way, and a CSS translate is applied before the
  // scale, so the frame-space travel is `-zoom * pan`.
  const translate = { x: -zoom * pan.x, y: -zoom * pan.y };
  let crop: SeekVisual["crop"];
  if (source && source.width > 0 && source.height > 0 && frame.width > 0 && frame.height > 0) {
    const cover = Math.max(frame.width / source.width, frame.height / source.height);
    const baseWidth = frame.width / (cover * source.width);
    const baseHeight = frame.height / (cover * source.height);
    const focalX = Math.min(1, Math.max(0, scene.focal_x));
    const focalY = Math.min(1, Math.max(0, scene.focal_y));
    // FFmpeg crops the cover frame at the focal point, then zoompan walks the
    // window across what is left, exactly as the two offsets below spell out.
    const left = (1 - baseWidth) * focalX + baseWidth * (1 - 1 / zoom) * (along === "x" ? eased : 0.5);
    const top = (1 - baseHeight) * focalY + baseHeight * (1 - 1 / zoom) * (along === "y" ? eased : 0.5);
    crop = { x: left, y: top, width: baseWidth / zoom, height: baseHeight / zoom };
  }

  const markLayout = brandMarkLayout(brief.brand_mark_size);
  const markWidth = Math.max(48, Math.round(frame.width * markLayout.width));
  const mark: SeekMark = {
    width: markLayout.width,
    right: markLayout.right,
    top: markLayout.top,
    opacity: markLayout.opacity,
    box: {
      // The worker overlays the 960x200 asset at `main_w - overlay_w - x`, so
      // the box starts that inset from the right edge and keeps the asset ratio.
      x: frame.width - markWidth - Math.round(frame.width * markLayout.right),
      y: Math.round(frame.height * markLayout.top),
      width: markWidth,
      height: Math.round((markWidth * 200) / 960)
    }
  };
  const look = seekOverlayLook(scene);
  const place = seekOverlayPlace(scene, look);
  const playRes = frame.width > frame.height
    ? { width: frame.width, height: frame.height }
    : { width: OVERLAY_PLAYRES_WIDTH, height: OVERLAY_PLAYRES_HEIGHT };
  const side = overlaySideMargin(playRes.width, look);
  const type = overlayType[look];
  const overlay: SeekOverlayLayout = {
    look,
    place,
    playRes,
    safeInset: side / playRes.width,
    safeWidth: overlaySafeWidth(playRes.width, look) / playRes.width,
    titleSize: type.title.size / playRes.width,
    captionSize: type.caption.size / playRes.width,
    align: overlayAlign(look, place)
  };
  const captionLine = scene.caption.replace(/\s+/gu, " ").trim();
  if (captionLine && (look === "caption" || look === "title")) {
    const laid = layoutSceneCaption({
      text: captionLine,
      look,
      place,
      hasTitle: Boolean(scene.title?.trim()),
      mediaHasOwnText: sceneMediaHasOwnText(scene),
      playResWidth: playRes.width,
      playResHeight: playRes.height
    });
    if (laid) {
      overlay.place = laid.place;
      overlay.align = laid.align;
      overlay.captionSize = laid.fontSize / playRes.width;
      overlay.captionMarginV = laid.captionV;
      overlay.captionBox = laid.box;
    }
  }
  const words = spokenWordsForCues(cuesForScene(scene));
  return {
    elapsedMs: elapsed,
    durationMs,
    progress,
    eased,
    zoom,
    translate,
    pan,
    crop,
    mark,
    overlay,
    spoken: { words, index: spokenWordIndex(words, elapsed) }
  };
}

