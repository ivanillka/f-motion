import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  stockBedCredit,
  stockBeds,
  type BrandMarkSize,
  type CaptionCue,
  type MotionPreset,
  type OverlayLook,
  type OverlayPlace,
  type ProjectSnapshot,
  type Scene,
  isCardSceneKind,
  sceneKindOf
} from "@f-engine/contracts";
import {
  coverCropFilter,
  brandMarkLayout,
  chunkOverlayWord,
  MOTION_PRESETS,
  motionTuning,
  motionZoomRange,
  OVERLAY_BLACK,
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  OVERLAY_WHITE,
  layoutSceneCaption,
  overlayFit,
  overlayPlacement,
  overlayStyleBox,
  overlayType,
  sceneMediaHasOwnText,
  layoutExplainerCard,
  photoFitTarget,
  RENDER_FPS,
  intendedRenderAudioKinds,
  renderAudioStatusLabel,
  renderPlan,
  spokenWordsForCues,
  VOICEOVER_DUCK,
  type MotionTuning,
  type OverlayTextFit,
  type RenderPlan,
  type RenderProfile,
  type SpokenWord
} from "@f-engine/reel-engine";

export const renderPhases = ["queued", "preparing", "rendering", "uploading", "complete"] as const;

export const allowedProbeTypes = new Set(["video/mp4", "image/jpeg", "image/png", "image/webp"]);

export interface DetectedMedia {
  type: string;
  bytes: number;
  width?: number;
  height?: number;
  duration_ms?: number;
  has_audio?: boolean;
  video_codec?: string;
  pixel_format?: string;
  audio_codec?: string;
  audio_channels?: number;
}

export interface MediaInput {
  path: string;
  type: string;
  // undefined hasAudio assumes audio present (backward-compatible unit fixtures).
  hasAudio?: boolean;
  width?: number;
  height?: number;
}

export interface SoundtrackMix {
  path: string;
  level: number;
  offsetMs: number;
  title?: string;
  artist?: string;
  license?: string;
  sourceUrl?: string;
  creditUrl?: string;
}

export interface MediaLimits {
  maxWidth: number;
  maxHeight: number;
  maxPixels: number;
  maxVideoDurationMs: number;
  probeTimeoutMs: number;
}

// ponytail: these ceilings cover 4K/16 MP phone and stock inputs and four
// maximum-length (15s) scenes. Upgrade by explicitly changing the matching
// MEDIA_* host configuration after profiling worker memory and render time.
export const defaultMediaLimits: MediaLimits = {
  maxWidth: 4096,
  maxHeight: 4096,
  maxPixels: 16_000_000,
  maxVideoDurationMs: 60_000,
  probeTimeoutMs: 10_000
};

const stillProbeTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

function declaredMatchesDetected(declared: string, detected: string): boolean {
  if (declared === detected) return true;
  // Partner/CDN stills often arrive as WebP with a JPEG content-type.
  return stillProbeTypes.has(declared) && stillProbeTypes.has(detected);
}

export function inspectMedia(
  declared: string,
  detected: DetectedMedia,
  maxBytes: number,
  limits: MediaLimits = defaultMediaLimits
): { accepted: boolean } {
  if (!allowedProbeTypes.has(detected.type) || !declaredMatchesDetected(declared, detected.type)) {
    return { accepted: false };
  }
  if (detected.bytes <= 0 || detected.bytes > maxBytes) return { accepted: false };
  if (!detected.width || detected.width <= 0 || !detected.height || detected.height <= 0) {
    return { accepted: false };
  }
  if (!Number.isInteger(detected.width) || !Number.isInteger(detected.height)
    || detected.width > limits.maxWidth || detected.height > limits.maxHeight
    || detected.width * detected.height > limits.maxPixels) {
    return { accepted: false };
  }
  if (detected.type === "video/mp4") {
    if (!detected.duration_ms || detected.duration_ms <= 0
      || detected.duration_ms > limits.maxVideoDurationMs) return { accepted: false };
  }
  return { accepted: true };
}

/**
 * Fitted size for a still that is over the media limits, or undefined when the
 * probe already fits or the media is not a still. Aspect ratio is kept and both
 * sides round down, so the result can never land back over a limit.
 */
export function stillScaleTarget(
  detected: Pick<DetectedMedia, "type" | "width" | "height">,
  limits: MediaLimits = defaultMediaLimits
): { width: number; height: number } | undefined {
  if (!stillProbeTypes.has(detected.type)) return undefined;
  if (!detected.width || !detected.height) return undefined;
  return photoFitTarget(detected.width, detected.height, limits);
}

function mimeFromProbe(
  formatName: string,
  streams: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>
): string {
  const video = streams.find((stream) => stream.codec_type === "video");
  if (!video) return "application/octet-stream";
  const codec = video.codec_name ?? "";
  const format = formatName.toLowerCase();
  if (codec === "png" || format.includes("png")) return "image/png";
  if (codec === "webp" || format.includes("webp")) return "image/webp";
  if (codec === "mjpeg" || codec === "jpeg" || format.includes("jpeg") || format.includes("mjpeg")) {
    if (!format.includes("mp4") && !format.includes("mov") && !format.includes("ismv")) {
      return "image/jpeg";
    }
  }
  if (format.includes("mp4") || format.includes("mov") || format.includes("ismv")
    || ["h264", "hevc", "mpeg4", "av1", "vp9"].includes(codec)) {
    return "video/mp4";
  }
  return "application/octet-stream";
}

/**
 * The encoders and probe default to PATH for the server. The desktop and CLI
 * builds can point at a bundled binary instead of changing the host PATH.
 */
export function ffmpegPath(): string {
  return process.env.FENGINE_FFMPEG_PATH?.trim() || "ffmpeg";
}

export function ffprobePath(): string {
  return process.env.FENGINE_FFPROBE_PATH?.trim() || "ffprobe";
}

export type MediaProbeErrorCode = "aborted" | "timeout" | "failed" | "invalid_output";

export class MediaProbeError extends Error {
  readonly name = "MediaProbeError";

  constructor(readonly code: MediaProbeErrorCode) {
    super(code === "aborted" ? "media probe aborted"
      : code === "timeout" ? "media probe timed out"
        : code === "invalid_output" ? "media probe returned invalid output"
          : "media probe failed");
  }
}

const MAX_PROBE_OUTPUT_BYTES = 1_000_000;
const PROBE_KILL_GRACE_MS = 1_000;

export async function probeMediaFile(
  path: string,
  signal?: AbortSignal,
  timeoutMs = defaultMediaLimits.probeTimeoutMs
): Promise<Omit<DetectedMedia, "bytes">> {
  if (signal?.aborted) throw new MediaProbeError("aborted");
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new MediaProbeError("failed");
  const raw = await new Promise<string>((resolve, reject) => {
    const child = spawn(ffprobePath(), [
      "-v", "error",
      "-show_entries", "format=duration,format_name:stream=codec_type,width,height,codec_name,pix_fmt,channels",
      "-of", "json",
      path
    ], { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    let spawnFailed = false;
    let termination: "aborted" | "timeout" | "failed" | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    child.stdout.setEncoding("utf8");
    const onData = (chunk: string) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > MAX_PROBE_OUTPUT_BYTES) terminate("failed");
    };
    const terminate = (reason: "aborted" | "timeout" | "failed") => {
      if (termination) return;
      termination = reason;
      stdout = "";
      child.stdout.off("data", onData);
      child.stdout.resume();
      if (child.kill("SIGTERM")) {
        killTimer = setTimeout(() => child.kill("SIGKILL"), PROBE_KILL_GRACE_MS);
        killTimer.unref();
      }
    };
    const onAbort = () => terminate("aborted");
    const timeout = setTimeout(() => terminate("timeout"), timeoutMs);
    timeout.unref();
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", onData);
    child.once("error", () => { spawnFailed = true; });
    child.once("close", (code) => {
      clearTimeout(timeout);
      if (killTimer) clearTimeout(killTimer);
      signal?.removeEventListener("abort", onAbort);
      child.stdout.off("data", onData);
      if (termination) reject(new MediaProbeError(termination));
      else if (spawnFailed || code !== 0) reject(new MediaProbeError("failed"));
      else resolve(stdout);
    });
  });
  type ProbeOutput = {
    format?: { duration?: string; format_name?: string };
    streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number; pix_fmt?: string; channels?: number }>;
  };
  let parsed: ProbeOutput;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object") throw new Error("invalid probe output");
    const candidate = value as ProbeOutput;
    if ((candidate.format !== undefined && (!candidate.format || typeof candidate.format !== "object"))
      || (candidate.streams !== undefined && !Array.isArray(candidate.streams))) {
      throw new Error("invalid probe output");
    }
    parsed = candidate;
  } catch {
    throw new MediaProbeError("invalid_output");
  }
  const streams = parsed.streams ?? [];
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.find((stream) => stream.codec_type === "audio");
  const type = mimeFromProbe(parsed.format?.format_name ?? "", streams);
  const width = video?.width;
  const height = video?.height;
  const durationSeconds = Number(parsed.format?.duration);
  const detected: Omit<DetectedMedia, "bytes"> = { type };
  if (width && height) {
    detected.width = width;
    detected.height = height;
  }
  if (Number.isFinite(durationSeconds) && durationSeconds > 0) {
    detected.duration_ms = Math.round(durationSeconds * 1000);
  }
  detected.has_audio = streams.some((stream) => stream.codec_type === "audio");
  if (video?.codec_name) detected.video_codec = video.codec_name;
  if (video?.pix_fmt) detected.pixel_format = video.pix_fmt;
  if (audio?.codec_name) detected.audio_codec = audio.codec_name;
  if (Number.isInteger(audio?.channels) && (audio?.channels ?? 0) > 0) detected.audio_channels = audio?.channels;
  return detected;
}

/** ponytail: fixed dB floor; upgrade to per-codec calibration if false negatives appear. */
export const AUDIO_AUDIBLE_MEAN_DB = -60;

export function isAudibleMeanVolume(meanDb: number | undefined): boolean {
  return typeof meanDb === "number" && Number.isFinite(meanDb) && meanDb > AUDIO_AUDIBLE_MEAN_DB;
}

export async function probeAudioMeanVolume(
  path: string,
  signal?: AbortSignal,
  timeoutMs = defaultMediaLimits.probeTimeoutMs
): Promise<number | undefined> {
  if (signal?.aborted) throw new MediaProbeError("aborted");
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) throw new MediaProbeError("failed");
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(ffmpegPath(), ["-i", path, "-af", "volumedetect", "-f", "null", "-"], {
      stdio: ["ignore", "ignore", "pipe"],
      signal
    });
    let output = "";
    let spawnFailed = false;
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => { output += chunk; });
    child.once("error", () => { spawnFailed = true; });
    child.once("close", (code) => {
      if (spawnFailed || code !== 0) reject(new MediaProbeError("failed"));
      else resolve(output);
    });
  });
  const match = stderr.match(/mean_volume:\s*(-?[\d.]+)/u);
  return match ? Number(match[1]) : undefined;
}

export function sceneClipHasRenderAudio(
  scene: Scene,
  mediaInputs: Record<string, MediaInput>
): boolean {
  if (!scene.media_id || scene.audio_level <= 0) return false;
  return mediaInputs[scene.media_id]?.hasAudio === true;
}

export function renderOutputAudioStatus(
  snapshot: ProjectSnapshot,
  mediaInputs: Record<string, MediaInput>,
  outputAudible: boolean
): string {
  return renderAudioStatusLabel(
    intendedRenderAudioKinds(snapshot, (scene: Scene) => sceneClipHasRenderAudio(scene, mediaInputs)),
    outputAudible
  );
}

export function renderObjectKey(projectId: string, revision: number) {
  return `projects/${projectId}/renders/${revision}.mp4`;
}

export async function runFfmpeg(args: string[], signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(ffmpegPath(), args, { stdio: "ignore", signal });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
  });
}

/**
 * Re-encode one oversized still at the fitted size and return the new path. The
 * encoding family follows the probed type so the stored content type stays
 * honest, and callers replace the original only after this resolves.
 */
export async function downscaleStillFile(
  source: string,
  target: { width: number; height: number },
  type: string,
  signal?: AbortSignal
): Promise<string> {
  const extension = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const destination = `${source}.scaled.${extension}`;
  await runFfmpeg([
    "-y",
    "-v", "error",
    "-i", source,
    "-vf", `scale=${target.width}:${target.height}:flags=lanczos`,
    "-frames:v", "1",
    ...(type === "image/jpeg" ? ["-q:v", "3"] : []),
    destination
  ], signal);
  return destination;
}

function escapeDrawtext(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll(":", "\\:").replaceAll("'", "\\'");
}

// ponytail: subtitles=PATH is a filter option, so ":" and "'" need the same
// escaping drawtext values do. Temp ASS paths come from our own outputPath
// (derived from mkdtemp callers), so this is defense in depth, not the
// primary guard.
function escapeFilterPath(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll(":", "\\:").replaceAll("'", "\\'");
}

// ponytail: ASS Dialogue text has no native escape for a literal "{"/"}"
// (they open override tags) or "\" (it can start \N/\n/\h codes). Swapping
// them for same-font ASCII look-alikes avoids libass font-fallback panel seams.
function escapeAssText(value: string): string {
  return value
    .replaceAll("\\", "/")
    .replaceAll("{", "(")
    .replaceAll("}", ")")
    .replace(/\r\n|\r|\n/g, "\\N");
}

const MOTION_FPS = 30;
// MOTION_PRESETS in @f-engine/reel-engine is the one table the studio preview
// and this filter read, so a scene moves the same amount in both. Gentle is the
// default: the old 1.30 push cropped any text printed near a picture's edges.
const MOTION_SAMPLE_SCALE = 2;

function lanczosCoverCrop(width: number, height: number, focal_x: number, focal_y: number): string[] {
  return coverCropFilter(width, height, focal_x, focal_y).map((part) =>
    part.startsWith("scale=") && !part.includes("flags=") ? `${part}:flags=lanczos` : part
  );
}

/** Ease-in-out progress 0..1 over output frame `on` (zoompan's counter). */
function easeExpr(frames: number): string {
  return `(0.5-0.5*cos(PI*on/${frames - 1}))`;
}

function motionFilter(
  motion: MotionPreset,
  durationSeconds: number,
  width: number,
  height: number,
  source: Pick<MediaInput, "width" | "height"> | undefined,
  tuning: MotionTuning = MOTION_PRESETS.gentle
): string | undefined {
  if (motion === "none") return undefined;
  const frames = Math.max(2, Math.round(durationSeconds * MOTION_FPS));
  const ease = easeExpr(frames);
  const range = motionZoomRange(tuning).toFixed(4);
  const centred = "x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'";
  if (motion === "zoom") {
    return `zoompan=z='${tuning.zoomStart}+${range}*${ease}':${centred}:d=1:s=${width}x${height}:fps=${MOTION_FPS}`;
  }
  // Photo reels alternate zoom in and zoom out, so the pull out is the same
  // eased travel in reverse and lands on the plain cover.
  if (motion === "zoom_out") {
    return `zoompan=z='${tuning.zoomEnd}-${range}*${ease}':${centred}:d=1:s=${width}x${height}:fps=${MOTION_FPS}`;
  }
  // ponytail: "push" is a Ken Burns pan, not a transition. Wide sources pan X;
  // tall/unknown pan Y so the extra cover-crop pixels actually move. The pan
  // stays inside the overscaled cover, so it never shows an edge.
  const wide = Boolean(source?.width && source.height && source.width > source.height);
  if (wide) {
    return `zoompan=z=${tuning.panScale}:x='(iw-iw/zoom)*${ease}':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${MOTION_FPS}`;
  }
  return `zoompan=z=${tuning.panScale}:x='iw/2-(iw/zoom/2)':y='(ih-ih/zoom)*${ease}':d=1:s=${width}x${height}:fps=${MOTION_FPS}`;
}

const overlayFontsDir = fileURLToPath(new URL("../assets/fonts", import.meta.url));

/**
 * Absolute font directory the caption filter passes as `fontsdir=`. The local
 * CLI checks this exists before spawning FFmpeg so a missing asset reads as a
 * setup error instead of an opaque libass failure.
 */
export function captionFontsDir(): string {
  return overlayFontsDir;
}

// The faces, sizes, insets, and fit rules live in @f-engine/reel-engine, so
// the studio preview and this ASS builder cannot drift apart.
function assStyle(
  name: string,
  look: OverlayLook,
  role: "title" | "caption",
  playResWidth: number
): string {
  const face = overlayType[look][role];
  const box = overlayStyleBox(look, playResWidth);
  return `Style: ${name},${face.assFont},${face.size},${OVERLAY_WHITE},${face.secondary},${OVERLAY_BLACK},${face.back},0,0,0,0,100,100,${face.spacing},0,${face.borderStyle},${face.outline},${face.shadow},${box.align},${box.marginL},${box.marginR},${box.marginV},1`;
}

function overlayAssStyles(
  look: OverlayLook,
  playResWidth = OVERLAY_PLAYRES_WIDTH
): { title: string; caption: string } {
  return {
    title: assStyle("Title", look, "title", playResWidth),
    caption: assStyle("Caption", look, "caption", playResWidth)
  };
}

/** `\N` inside a word is the only line break ASS honors without a space. */
function breakOverlayWord(word: string, chunk: number): string {
  return chunkOverlayWord(word, chunk).map(escapeAssText).join("\\N");
}

function overlayAssText(text: string, chunk?: number): string {
  if (!chunk) return escapeAssText(text);
  return text.split(" ").map((word) => breakOverlayWord(word, chunk)).join(" ");
}

function assDialogue(
  style: string,
  startMs: number,
  endMs: number,
  text: string,
  marginV: number,
  an: number,
  fit: OverlayTextFit = {}
): string {
  const tags = [fit.fontSize ? `\\fs${fit.fontSize}` : "", an !== 2 ? `\\an${an}` : ""]
    .filter(Boolean)
    .join("");
  const tag = tags ? `{${tags}}` : "";
  return `Dialogue: 0,${assTimestamp(startMs)},${assTimestamp(endMs)},${style},,0,0,${marginV},,${tag}${overlayAssText(text, fit.chunk)}`;
}

function assKaraokeDialogue(
  style: string,
  words: SpokenWord[],
  marginV: number,
  an: number,
  marginL = 0,
  marginR = 0,
  fit: OverlayTextFit = {}
): string {
  const startMs = words[0]?.start_ms ?? 0;
  const endMs = words[words.length - 1]?.end_ms ?? 0;
  const align = [fit.fontSize ? `\\fs${fit.fontSize}` : "", an !== 2 ? `\\an${an}` : ""]
    .filter(Boolean)
    .join("");
  const text = words.map((word, index) => {
    // Karaoke time accumulates, so a word keeps the floor until the next one
    // starts. A pause between written word times therefore stays a pause
    // instead of pulling every later highlight early.
    const until = words[index + 1]?.start_ms ?? word.end_ms;
    const cs = Math.max(1, Math.round((until - word.start_ms) / 10));
    const open = index === 0 && align ? `{${align}\\k${cs}}` : `{\\k${cs}}`;
    return `${open}${overlayAssText(word.text, fit.chunk)}`;
  }).join(" ");
  return `Dialogue: 0,${assTimestamp(startMs)},${assTimestamp(endMs)},${style},,${marginL},${marginR},${marginV},,${text}`;
}

/** Formats milliseconds as an ASS timestamp: `h:mm:ss.cc` (centiseconds). */
function assTimestamp(ms: number): string {
  const centiseconds = Math.round(ms / 10);
  const hundredths = centiseconds % 100;
  const totalSeconds = Math.floor(centiseconds / 100);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

/**
 * Deterministic ASS subtitle document with one `Dialogue` line per timed
 * cue. Portrait stays PlayRes 720x1280. A landscape plan uses its own
 * PlayRes so captions are not mapped through a portrait script.
 * Every line keeps the same side inset, bottom text clears the watermark
 * band, and a line whose longest word cannot fit the inset drops its font size
 * instead of running off the frame; the studio preview reads the same module.
 */
export function buildCaptionAss(
  cues: CaptionCue[],
  overlay: {
    title?: string;
    caption?: string;
    place?: OverlayPlace;
    look?: OverlayLook;
    durationMs?: number;
    mediaHasOwnText?: boolean;
  } = {},
  playRes?: { width: number; height: number }
): string {
  const look = overlay.look === "title" || overlay.look === "poster" || overlay.look === "spoken"
    ? overlay.look
    : "caption";
  const face = overlayType[look].title;
  let title = overlay.title?.trim() ?? "";
  let captionCues = cues;
  if (look === "spoken") title = "";
  if (look === "title" && !title) {
    title = overlay.caption?.trim() ?? "";
    captionCues = [];
  }
  if (face.uppercase && title) title = title.toUpperCase();
  const place = overlay.place
    ?? (look === "title" ? "center" : "bottom");
  const layout = overlayPlacement(look, place, Boolean(title), captionCues.length > 0);
  const landscape = Boolean(playRes && playRes.width > playRes.height);
  const playResWidth = landscape && playRes ? playRes.width : OVERLAY_PLAYRES_WIDTH;
  const playResHeight = landscape && playRes ? playRes.height : OVERLAY_PLAYRES_HEIGHT;
  const styles = overlayAssStyles(look, playResWidth);
  const titleEnd = overlay.durationMs ?? captionCues.at(-1)?.end_ms ?? 0;
  const captionWords = spokenWordsForCues(captionCues);
  const titleFit = title ? overlayFit(look, "title", [title], playResWidth) : {};
  const captionPhrase = captionWords.map((word) => word.text).join(" ");
  const captionLayout = captionPhrase && (look === "caption" || look === "title")
    ? layoutSceneCaption({
      text: captionPhrase,
      look,
      place,
      hasTitle: Boolean(title),
      mediaHasOwnText: overlay.mediaHasOwnText ?? false,
      playResWidth,
      playResHeight
    })
    : undefined;
  const captionFit: OverlayTextFit = (() => {
    const base = captionLayout?.fit
      ?? (captionWords.length
        ? overlayFit(look, "caption", captionWords.map((word) => word.text), playResWidth)
        : {});
    // WrapStyle 0 cannot break one token; the style-size chunk fit wins over layout.
    if (captionPhrase && !/\s/u.test(captionPhrase)) {
      const hard = overlayFit(look, "caption", [captionPhrase], playResWidth);
      if (hard.chunk) {
        return {
          ...(hard.fontSize ? { fontSize: hard.fontSize } : {}),
          chunk: hard.chunk
        };
      }
    }
    return base;
  })();
  const captionFace = overlayType[look].caption;
  const useFittedMargin = Boolean(captionLayout && (
    captionLayout.fontSize !== captionFace.size
    || captionLayout.lines > 1
    || overlay.mediaHasOwnText
  ));
  const captionMarginV = captionFit.chunk
    ? layout.captionV
    : useFittedMargin && captionLayout
      ? captionLayout.captionV
      : layout.captionV;
  const dialogues = [
    ...(title && titleEnd > 0
      ? [assDialogue("Title", 0, titleEnd, title, layout.titleV, layout.align, titleFit)]
      : []),
    ...(captionWords.length
      ? [assKaraokeDialogue(
        "Caption",
        captionWords,
        captionMarginV,
        layout.align,
        layout.marginL,
        layout.marginR,
        captionFit
      )]
      : [])
  ];
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playResWidth}`,
    `PlayResY: ${landscape && playRes ? playRes.height : OVERLAY_PLAYRES_HEIGHT}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styles.title,
    styles.caption,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...dialogues,
    ""
  ].join("\n");
}

const CARD_BACK = "&H61323232";
const CARD_HIGHLIGHT = "&H00E8B86D";
const CARD_MUTED = "&H80B0B0B0";

function cardAssStyle(
  name: string,
  font: string,
  size: number,
  primary: string,
  borderStyle: 1 | 3,
  outline: number
): string {
  return `Style: ${name},${font},${size},${primary},${CARD_MUTED},${OVERLAY_BLACK},${borderStyle === 3 ? CARD_BACK : OVERLAY_BLACK},0,0,0,0,100,100,0,0,${borderStyle},${outline},0,7,40,40,40,1`;
}

function cardAssStyles(): string[] {
  return [
    cardAssStyle("CardHead", "Inter Display ExtraBold", 40, OVERLAY_WHITE, 1, 2),
    cardAssStyle("CardBody", "Inter SemiBold", 26, OVERLAY_WHITE, 1, 0),
    cardAssStyle("CardMono", "Inter SemiBold", 22, OVERLAY_WHITE, 1, 0),
    cardAssStyle("CardMuted", "Inter SemiBold", 20, CARD_MUTED, 1, 0),
    cardAssStyle("CardChrome", "Inter SemiBold", 18, CARD_MUTED, 3, 12),
    cardAssStyle("CardHi", "Inter SemiBold", 22, CARD_HIGHLIGHT, 1, 0),
    cardAssStyle("CardCap", "Inter SemiBold", 22, OVERLAY_WHITE, 3, 8)
  ];
}

function cardRunStyle(role: string, highlight?: boolean): string {
  if (highlight) return "CardHi";
  if (role === "headline") return "CardHead";
  if (role === "mono") return "CardMono";
  if (role === "muted" || role === "chrome") return role === "chrome" ? "CardChrome" : "CardMuted";
  return "CardBody";
}

function assPosDialogue(
  style: string,
  endMs: number,
  text: string,
  x: number,
  y: number,
  an: number,
  fontSize?: number
): string {
  const sizeTag = fontSize ? `\\fs${fontSize}` : "";
  const payload = text ? overlayAssText(text.replaceAll("\\N", "\n").replaceAll("\n", "\\N")) : " ";
  const tag = `{\\pos(${Math.round(x)},${Math.round(y)})\\an${an}${sizeTag}}`;
  return `Dialogue: 0,${assTimestamp(0)},${assTimestamp(endMs)},${style},,0,0,0,,${tag}${payload}`;
}

/**
 * Deterministic ASS for one explainer card scene. Layout numbers come from the
 * shared reel-engine card module.
 */
export function buildCardAss(
  scene: Scene,
  playRes: { width: number; height: number },
  durationMs: number
): string {
  const laid = layoutExplainerCard({
    scene,
    playResWidth: playRes.width,
    playResHeight: playRes.height
  });
  if (!laid) {
    return buildCaptionAss([], { durationMs }, playRes);
  }
  const landscape = playRes.width > playRes.height;
  const playResWidth = landscape ? playRes.width : OVERLAY_PLAYRES_WIDTH;
  const playResHeight = landscape ? playRes.height : OVERLAY_PLAYRES_HEIGHT;
  const dialogues = laid.runs.flatMap((run) => {
    if (run.role === "chrome" && !run.text) {
      const centerX = run.x + run.width / 2;
      const centerY = run.y + run.height / 2;
      return [assPosDialogue("CardChrome", durationMs, "", centerX, centerY, 5, run.fontSize)];
    }
    const centerX = run.align === 8 ? run.x + run.width / 2 : run.x;
    const anchorY = run.y;
    return [assPosDialogue(
      cardRunStyle(run.role, run.highlight),
      durationMs,
      run.text,
      centerX,
      anchorY,
      run.align,
      run.fontSize
    )];
  });
  if (laid.caption) {
    const cap = laid.caption;
    const cx = cap.x + cap.width / 2;
    dialogues.push(assPosDialogue("CardCap", durationMs, cap.text, cx, cap.y, cap.align, cap.fit.fontSize ?? cap.fontSize));
  }
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${playResWidth}`,
    `PlayResY: ${playResHeight}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    ...cardAssStyles(),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...dialogues,
    ""
  ].join("\n");
}

function vfArgs(filters: string[]): string[] {
  return filters.length ? ["-vf", filters.join(",")] : [];
}

function captionFilters(captionAssPath?: string): string[] {
  if (!captionAssPath) return [];
  return [`subtitles=${escapeFilterPath(captionAssPath)}:fontsdir=${escapeFilterPath(overlayFontsDir)}`];
}

function watermarkFilters(watermark: string): string[] {
  return [
    "drawbox=x=24:y=ih-100:w=iw-48:h=64:color=black@0.65:t=fill",
    `drawtext=text='${escapeDrawtext(watermark)}':x=(w-text_w)/2:y=h-78:fontcolor=white:fontsize=28`
  ];
}

/** Wordmark with the small tumbling cube beside it. Loop is the 36s splash tumble. */
export function brandMarkAssetPath(): string {
  return fileURLToPath(new URL("../assets/brand/f-motion-mark.webm", import.meta.url));
}

/**
 * Wordmark in the top right corner. Compact is a fifth of the frame at 45%
 * alpha, which keeps it clear of the top caption band; standard is the old
 * full-strength card for callers that ask for it.
 */
export function brandMarkOverlay(
  width: number,
  height: number,
  size?: BrandMarkSize
): { width: number; x: number; y: number; opacity: number } {
  const layout = brandMarkLayout(size);
  return {
    width: Math.max(48, Math.round(width * layout.width)),
    x: Math.round(width * layout.right),
    y: Math.round(height * layout.top),
    opacity: layout.opacity
  };
}

// `h264` lets FFmpeg select the available software encoder (libx264 in the
// production GPL build and OpenH264 in the local development image).
// ponytail: OpenH264 rejects `-crf`; raise bitrate instead. 8M is for 1080×1920.
// Pin every clip to RENDER_FPS so a 24/60 fps source cannot shift a beat cut.
const clipVideoEncode = ["-c:v", "h264", "-r", String(RENDER_FPS), "-b:v", "8M", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];
const clipAudioEncode = ["-c:a", "aac", "-ar", "44100", "-ac", "2"];

function concatOutputArgs(encodeVideo: boolean, mixdown?: boolean): string[] {
  if (encodeVideo) return [...clipVideoEncode, ...clipAudioEncode];
  if (mixdown) return ["-c:v", "copy", ...clipAudioEncode, "-movflags", "+faststart"];
  return ["-c:v", "copy", "-c:a", "copy", "-movflags", "+faststart"];
}

// ponytail: voice-over ducks the licensed bed by a constant gain while attached.
// Upgrade: sidechaincompress when dialogue is actually present on the VO input.
function audioFilterArgs(audioLevel: number): string[] {
  const level = Math.min(1, Math.max(0, audioLevel));
  return level === 1 ? [] : ["-af", `volume=${level}`];
}

function silentAudioInput(duration: number): string[] {
  return ["-f", "lavfi", "-t", String(duration), "-i", "anullsrc=r=44100:cl=stereo"];
}

function clipOutputArgs(videoMap: string, audioMap: string): string[] {
  return ["-map", videoMap, "-map", audioMap, ...clipVideoEncode, ...clipAudioEncode];
}

// Fallback for renderPreview() called without a snapshot (local demo fixture only).
const emptyScene: Scene = {
  id: "empty",
  order: 0,
  caption: "",
  duration_ms: 200,
  focal_x: 0.5,
  focal_y: 0.5,
  motion: "none",
  audio_level: 1,
  ducking: false
};

/**
 * Contain keeps the whole picture: a blurred cover of the same source fills the
 * frame and carries the motion, and the picture itself is scaled to fit inside
 * the frame without being zoomed. Overlay text is burned after the composite in
 * both fits, so the motion never scales or crops it.
 */
function containChain(
  plan: RenderPlan,
  scene: Scene,
  motion: string | undefined,
  captions: string[]
): string {
  const sample = motion ? MOTION_SAMPLE_SCALE : 1;
  const backdrop = [
    ...lanczosCoverCrop(
      plan.width * sample,
      plan.height * sample,
      scene.focal_x,
      scene.focal_y
    ),
    ...(motion ? [motion] : []),
    `gblur=sigma=${Math.max(8, Math.round(plan.height / 60))}`,
    "eq=brightness=-0.14:saturation=0.85"
  ];
  const picture = [
    `scale=${plan.width}:${plan.height}:force_original_aspect_ratio=decrease:flags=lanczos`,
    "setsar=1"
  ];
  const composite = `overlay=(W-w)/2:(H-h)/2:shortest=1${captions.length ? `,${captions.join(",")}` : ""},setsar=1`;
  return [
    "[0:v]split=2[fill][whole]",
    `[fill]${backdrop.join(",")}[back]`,
    `[whole]${picture.join(",")}[fit]`,
    `[back][fit]${composite}[vout]`
  ].join(";");
}

export function sceneClipArguments(
  plan: RenderPlan,
  scene: Scene,
  media: MediaInput | undefined,
  clipPath: string,
  captionAssPath?: string
): string[] {
  const duration = Math.max(0.2, scene.duration_ms / 1000);
  const captions = captionFilters(captionAssPath);
  const tuning = motionTuning(plan.motion_strength);
  const motion = motionFilter(scene.motion, duration, plan.width, plan.height, media, tuning);
  if (media) {
    const still = media.type === "image/jpeg" || media.type === "image/png" || media.type === "image/webp";
    const padAudio = still || media.hasAudio === false;
    const input = still
      ? ["-loop", "1", "-framerate", String(RENDER_FPS), "-t", String(duration), "-i", media.path]
      : ["-stream_loop", "-1", "-t", String(duration), "-i", media.path];
    const audioInput = padAudio ? silentAudioInput(duration) : [];
    const audioMap = padAudio ? "1:a" : "0:a";
    if (scene.fit === "contain") {
      return [
        "-y",
        ...input,
        ...audioInput,
        "-filter_complex", containChain(plan, scene, motion, captions),
        ...audioFilterArgs(scene.audio_level),
        ...clipOutputArgs("[vout]", audioMap),
        clipPath
      ];
    }
    // Ken Burns from a 2× cover so zoompan is not sampling an already-tiny crop.
    const sample = motion ? MOTION_SAMPLE_SCALE : 1;
    const cover = [
      ...lanczosCoverCrop(plan.width * sample, plan.height * sample, scene.focal_x, scene.focal_y),
      ...(motion ? [motion] : []),
      ...captions
    ];
    return [
      "-y",
      ...input,
      ...audioInput,
      ...vfArgs(cover),
      ...audioFilterArgs(scene.audio_level),
      ...clipOutputArgs("0:v", audioMap),
      clipPath
    ];
  }
  return [
    "-y",
    "-f", "lavfi",
    "-i", `color=c=#202027:s=${plan.width}x${plan.height}:d=${duration}:r=${RENDER_FPS}`,
    ...silentAudioInput(duration),
    ...vfArgs([...(motion ? [motion] : []), ...captions]),
    ...audioFilterArgs(scene.audio_level),
    ...clipOutputArgs("0:v", "1:a"),
    clipPath
  ];
}

export function stockBedPath(id: string): string | undefined {
  const path = join(fileURLToPath(new URL("../assets/music", import.meta.url)), `${id}.mp3`);
  return existsSync(path) ? path : undefined;
}

export function resolveSoundtrackMix(
  snapshot: ProjectSnapshot,
  mediaInputs: Record<string, MediaInput>
): SoundtrackMix | undefined {
  const bed = snapshot.brief.soundtrack;
  if (!bed) return undefined;
  if (bed.kind === "upload") {
    const input = bed.media_id ? mediaInputs[bed.media_id] : undefined;
    if (!input) throw new Error("soundtrack media input missing");
    return { path: input.path, level: bed.level, offsetMs: bed.offset_ms };
  }
  const catalog = stockBeds.find((item) => item.id === bed.stock_id);
  const path = bed.stock_id ? stockBedPath(bed.stock_id) : undefined;
  if (!path) throw new Error("stock music bed missing");
  return {
    path,
    level: bed.level,
    offsetMs: bed.offset_ms,
    title: catalog?.title,
    artist: catalog?.artist,
    license: catalog?.license,
    sourceUrl: catalog?.sourceUrl,
    creditUrl: catalog && "creditUrl" in catalog ? catalog.creditUrl : undefined
  };
}

export function resolveVoiceoverMix(
  snapshot: ProjectSnapshot,
  mediaInputs: Record<string, MediaInput>
): SoundtrackMix | undefined {
  const vo = snapshot.brief.voiceover;
  if (!vo) return undefined;
  const input = mediaInputs[vo.media_id];
  if (!input) throw new Error("voiceover media input missing");
  return { path: input.path, level: vo.level, offsetMs: vo.offset_ms };
}

export function soundtrackMetadata(mix: SoundtrackMix): string[] {
  const credit = mix.artist && mix.title
    ? stockBedCredit({
      title: mix.title,
      artist: mix.artist,
      license: mix.license ?? "licensed",
      ...(mix.creditUrl ? { creditUrl: mix.creditUrl } : {})
    })
    : "Licensed soundtrack";
  return [
    ...(mix.title ? ["-metadata", `title=${mix.title}`] : []),
    ...(mix.artist ? ["-metadata", `artist=${mix.artist}`] : []),
    "-metadata", `copyright=${credit}`,
    ...(mix.sourceUrl ? ["-metadata", `comment=${mix.sourceUrl}`] : [])
  ];
}

function brandVideoChain(
  mark: { width: number; x: number; y: number; opacity: number },
  draws: string[]
): { filter: string; label: string } {
  const parts = [
    `[1:v]scale=${mark.width}:-1:flags=lanczos,format=yuva420p,colorchannelmixer=aa=${mark.opacity.toFixed(2)}[mark]`,
    `[0:v][mark]overlay=main_w-overlay_w-${mark.x}:${mark.y}:shortest=1:format=auto[branded]`
  ];
  if (!draws.length) return { filter: parts.join(";"), label: "branded" };
  parts.push(`[branded]${draws.join(",")}[vout]`);
  return { filter: parts.join(";"), label: "vout" };
}

export function concatArguments(
  listPath: string,
  plan: RenderPlan,
  snapshot: ProjectSnapshot,
  outputPath: string,
  soundtrack?: SoundtrackMix,
  voiceover?: SoundtrackMix
): string[] {
  const comment = `comment=project ${snapshot.id} revision ${snapshot.revision}`;
  const draws = plan.watermark ? watermarkFilters(plan.watermark) : [];
  const mark = snapshot.brief.brand_mark
    ? brandMarkOverlay(plan.width, plan.height, snapshot.brief.brand_mark_size)
    : undefined;
  const encodeVideo = draws.length > 0 || Boolean(mark);
  if (!soundtrack && !voiceover && !mark) {
    return [
      "-y",
      "-f", "concat",
      "-safe", "0",
      "-i", listPath,
      ...vfArgs(draws),
      "-metadata", comment,
      ...concatOutputArgs(encodeVideo, false),
      outputPath
    ];
  }
  const extras: string[] = [];
  const chains: string[] = [];
  const mixInputs = ["[0:a]"];
  let next = mark ? 2 : 1;
  if (soundtrack) {
    const duck = voiceover && voiceover.level > 0 ? VOICEOVER_DUCK : 1;
    const level = Math.round(Math.min(1, Math.max(0, soundtrack.level)) * duck * 1000) / 1000;
    if (soundtrack.offsetMs > 0) extras.push("-ss", (soundtrack.offsetMs / 1000).toFixed(3));
    extras.push("-stream_loop", "-1", "-i", soundtrack.path);
    chains.push(`[${next}:a]volume=${level}[bed]`);
    mixInputs.push("[bed]");
    next += 1;
  }
  if (voiceover) {
    const level = Math.min(1, Math.max(0, voiceover.level));
    if (voiceover.offsetMs > 0) extras.push("-ss", (voiceover.offsetMs / 1000).toFixed(3));
    extras.push("-i", voiceover.path);
    chains.push(`[${next}:a]volume=${level}[vo]`);
    mixInputs.push("[vo]");
  }
  const branded = mark ? brandVideoChain(mark, draws) : undefined;
  const drawn = !branded && draws.length ? { filter: `[0:v]${draws.join(",")}[vout]`, label: "vout" } : undefined;
  const video = branded ?? drawn;
  const audioChain = soundtrack || voiceover
    ? `${chains.join(";")};${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[a]`
    : "";
  const filter = [video?.filter, audioChain].filter(Boolean).join(";");
  return [
    "-y",
    "-f", "concat",
    "-safe", "0",
    "-i", listPath,
    ...(mark ? ["-c:v", "libvpx-vp9", "-stream_loop", "-1", "-i", brandMarkAssetPath()] : []),
    ...extras,
    "-filter_complex", filter,
    "-map", video ? `[${video.label}]` : "0:v",
    "-map", audioChain ? "[a]" : "0:a",
    "-metadata", comment,
    ...(soundtrack ? soundtrackMetadata(soundtrack) : []),
    ...concatOutputArgs(encodeVideo, Boolean(soundtrack || voiceover)),
    outputPath
  ];
}

export interface SceneClip {
  scene: Scene;
  path: string;
  args: string[];
  assPath?: string;
  assContents?: string;
}

export interface RenderJob {
  clips: SceneClip[];
  listPath: string;
  listContents: string;
  concatArgs: string[];
}

function concatListLine(clipPath: string): string {
  return `file '${clipPath.replaceAll("'", "'\\''")}'\n`;
}

export function buildRenderJob(
  snapshot: ProjectSnapshot,
  outputPath: string,
  mediaInputs: Record<string, MediaInput>,
  tempDir: string,
  profile: RenderProfile
): RenderJob {
  const plan = renderPlan(snapshot, profile);
  const scenes = plan.scenes.length
    ? [...plan.scenes].sort((a, b) => a.order - b.order)
    : [emptyScene];
  const clips = scenes.map((scene, index) => {
    // Gray lavfi is only for explicit unit fixtures (emptyScene / no media_id).
    // A declared media_id with no resolved input must fail closed, not substitute gray.
    if (scene.media_id && !mediaInputs[scene.media_id]) {
      throw new Error("scene media input missing");
    }
    const media = scene.media_id ? mediaInputs[scene.media_id] : undefined;
    const path = join(tempDir, `scene-${index}.mp4`);
    const cues = scene.caption_cues ?? [];
    const title = scene.title?.trim();
    const look = scene.overlay_look;
    const cardScene = isCardSceneKind(sceneKindOf(scene));
    const burnCaption = !cardScene
      && Boolean(title || look === "title" || look === "spoken" || cues.length);
    const assPath = cardScene || burnCaption ? join(tempDir, `scene-${index}.ass`) : undefined;
    const assContents = cardScene
      ? buildCardAss(scene, { width: plan.width, height: plan.height }, scene.duration_ms)
      : burnCaption
        ? buildCaptionAss(cues, {
          title,
          caption: scene.caption,
          place: scene.overlay_place,
          look,
          durationMs: scene.duration_ms,
          mediaHasOwnText: sceneMediaHasOwnText(scene)
        }, { width: plan.width, height: plan.height })
        : undefined;
    return {
      scene,
      path,
      assPath,
      assContents,
      args: sceneClipArguments(plan, scene, media, path, assPath)
    };
  });
  const listPath = join(tempDir, "concat-list.txt");
  const listContents = clips.map((clip) => concatListLine(clip.path)).join("");
  return {
    clips,
    listPath,
    listContents,
    concatArgs: concatArguments(
      listPath,
      plan,
      snapshot,
      outputPath,
      resolveSoundtrackMix(snapshot, mediaInputs),
      resolveVoiceoverMix(snapshot, mediaInputs)
    )
  };
}

export async function renderPreview(
  outputPath: string,
  snapshot?: ProjectSnapshot,
  signal?: AbortSignal,
  mediaInputs: Record<string, MediaInput> = {},
  profile?: RenderProfile
): Promise<void> {
  const fallback: ProjectSnapshot = {
    schema_version: 1,
    id: "fixture",
    owner_id: "fixture",
    revision: 0,
    brief: { purpose: "Fixture", audience: "Fixture", tone: "Neutral" },
    scenes: []
  };
  if (!profile) throw new Error("render profile required");
  const job = buildRenderJob(
    snapshot ?? fallback,
    outputPath,
    mediaInputs,
    dirname(outputPath),
    profile
  );
  await runRenderJob(job, outputPath, signal);
}

/**
 * Runs a job built by {@link buildRenderJob} and removes its per-scene files.
 * The worker and the local CLI both call this, so one encoder loop stays the
 * only place that writes clips, captions, and the concat list.
 */
export async function runRenderJob(
  job: RenderJob,
  outputPath: string,
  signal?: AbortSignal
): Promise<void> {
  try {
    for (const clip of job.clips) {
      if (clip.assPath && clip.assContents) await writeFile(clip.assPath, clip.assContents, "utf8");
      await runFfmpeg(clip.args, signal);
    }
    await writeFile(job.listPath, job.listContents);
    await runFfmpeg(job.concatArgs, signal);
  } catch (error) {
    await unlink(outputPath).catch(() => undefined);
    throw error;
  } finally {
    await Promise.all([
      ...job.clips.map((clip) => unlink(clip.path).catch(() => undefined)),
      ...job.clips.map((clip) => clip.assPath ? unlink(clip.assPath).catch(() => undefined) : Promise.resolve()),
      unlink(job.listPath).catch(() => undefined)
    ]);
  }
}

export class IdempotentResults {
  readonly #results = new Map<string, Readonly<Record<string, unknown>>>();
  complete(key: string, value: Record<string, unknown>) {
    const existing = this.#results.get(key);
    if (existing) return existing;
    const immutable = Object.freeze(structuredClone(value));
    this.#results.set(key, immutable);
    return immutable;
  }
}
