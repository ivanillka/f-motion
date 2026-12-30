import { createHash, timingSafeEqual } from "node:crypto";
import {
  defaultVideoArchitecture,
  type StoryboardBeat,
  type StoryboardSource,
  type VideoArchitecture
} from "@f-engine/reel-engine";
import { ValidationError, type ProjectSnapshot } from "@f-engine/contracts";

export interface ExternalImportConfig {
  token: string;
  ownerId: string;
  webOrigin: string;
  mediaOrigins: string[];
  partnerFinalRenderEnabled: boolean;
}

function partnerFinalRenderFromEnv(env: Record<string, string | undefined>): boolean {
  const value = env.FENGINE_PARTNER_FINAL_RENDER?.trim().toLowerCase();
  return value === "1" || value === "true";
}

export type ExternalImportSoundtrackSkipReason =
  | "invalid_url"
  | "origin_not_allowed"
  | "unsupported_type"
  | "download_failed";

export interface ExternalImportSoundtrackReport {
  imported: boolean;
  reason?: ExternalImportSoundtrackSkipReason;
}

export interface ExternalDraft {
  externalId: string;
  brief: ProjectSnapshot["brief"];
  architecture: VideoArchitecture;
  source: StoryboardSource;
  mediaUrls: string[];
  mediaRequested: number;
  notifyUrl?: string;
  soundtrackRequested: boolean;
  soundtrackUrl?: string;
  soundtrackBpm: number;
  soundtrackOffsetMs: number;
  soundtrackLevel: number;
}

export interface ExternalImportMediaSkip {
  host: string;
  reason: "origin_not_allowed" | "invalid_url";
}

export interface ExternalImportMediaReport {
  requested: number;
  accepted: number;
  imported: number;
  skipped: ExternalImportMediaSkip[];
  dropped: number;
}

const ownerIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Influencer campaign filenames use spaces, underscores, and typographic marks (× —).
const externalIdPattern = /^(?=.{1,128}$)[\p{L}\p{N}][\p{L}\p{N} ._:\-×—–,()]*$/u;

function asText(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return undefined;
  const result = value.trim();
  return result || undefined;
}

function clipText(value: unknown, maximum: number, fallback: string): string {
  const text = asText(value);
  if (!text) return fallback.slice(0, maximum);
  return text.slice(0, maximum);
}

export function isExternalId(value: string): boolean {
  return externalIdPattern.test(value);
}

/** Host ids may include slashes or punctuation; keep a stable allowed form. */
export function sanitizeExternalId(value: unknown): string {
  const raw = asText(value) ?? "";
  const cleaned = raw
    .replace(/[^\p{L}\p{N} ._:\-×—–,()]/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^[^ \p{L}\p{N}]+/u, "")
    .trim()
    .slice(0, 128);
  if (cleaned && isExternalId(cleaned)) return cleaned;
  const digest = createHash("sha256").update(raw || "imported").digest("hex").slice(0, 24);
  return `imported:${digest}`;
}

function optionalText(value: unknown, maximum: number): string | undefined {
  const text = asText(value);
  if (!text) return undefined;
  return text.slice(0, maximum);
}

/** Hosts may send camelCase or snake_case for the same field. */
function field(body: Record<string, unknown>, snake: string, camel: string): unknown {
  return body[snake] !== undefined ? body[snake] : body[camel];
}

function architectureEnum<T extends string>(
  body: Record<string, unknown>,
  name: string,
  snake: string,
  camel: string,
  allowed: readonly T[],
  fallback: T
): T {
  const raw = field(body, snake, camel);
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== "string") {
    throw new ValidationError(
      `architecture.${name} invalid: ${JSON.stringify(raw)} (allowed: ${allowed.join(", ")})`
    );
  }
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (!(allowed as readonly string[]).includes(trimmed)) {
    throw new ValidationError(`architecture.${name} invalid: "${trimmed}" (allowed: ${allowed.join(", ")})`);
  }
  return trimmed as T;
}

function soundtrackRequested(body: Record<string, unknown>): boolean {
  return "soundtrack_url" in body || "soundtrackUrl" in body;
}

function boundedSoundtrackNumber(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number
): number {
  const numeric = typeof value === "string" ? Number(value.trim()) : typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(maximum, Math.max(minimum, numeric));
}

function durationSeconds(value: unknown): 15 | 30 | 45 {
  const numeric = typeof value === "string" ? Number(value.trim()) : typeof value === "number" ? value : Number.NaN;
  if (numeric === 15 || numeric === 30 || numeric === 45) return numeric;
  if (!Number.isFinite(numeric)) return defaultVideoArchitecture.durationSeconds;
  const options = [15, 30, 45] as const;
  return options.reduce((best, current) => Math.abs(current - numeric) < Math.abs(best - numeric) ? current : best);
}

function mediaUrlItem(item: unknown): string | undefined {
  if (typeof item === "string") return item.length <= 2_048 ? item : undefined;
  if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
  const record = item as Record<string, unknown>;
  // Influencer campaigns send { url } / { sourceUrl } per platform pick.
  const raw = record.url ?? record.source_url ?? record.sourceUrl;
  return typeof raw === "string" && raw.length <= 2_048 ? raw : undefined;
}

function normalizedMediaHref(href: string): string | undefined {
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function mediaUrls(value: unknown): string[] {
  const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  const urls: string[] = [];
  for (const item of items.slice(0, 8)) {
    const href = mediaUrlItem(item);
    if (!href) continue;
    const normalized = normalizedMediaHref(href);
    if (normalized) urls.push(normalized);
  }
  return [...new Set(urls)];
}

function mediaRequestCount(value: unknown): number {
  const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  return items.slice(0, 8).length;
}

function beatMediaHref(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2_048) return undefined;
  return normalizedMediaHref(value);
}

function parseBeatEntry(item: unknown): StoryboardBeat | undefined {
  if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
  const record = item as Record<string, unknown>;
  const text = optionalText(record.text, 500);
  if (!text) return undefined;
  const mediaRaw = record.media_url ?? record.mediaUrl;
  const mediaUrl = beatMediaHref(mediaRaw);
  const atRaw = record.at_seconds ?? record.atSeconds;
  let atSeconds: number | undefined;
  if (typeof atRaw === "number" && Number.isFinite(atRaw) && atRaw >= 0) atSeconds = atRaw;
  if (typeof atRaw === "string" && atRaw.trim()) {
    const parsed = Number(atRaw.trim());
    if (Number.isFinite(parsed) && parsed >= 0) atSeconds = parsed;
  }
  return {
    text,
    ...(mediaUrl ? { mediaUrl } : {}),
    ...(atSeconds !== undefined ? { atSeconds } : {})
  };
}

function parseBeats(value: unknown): StoryboardBeat[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const beats: StoryboardBeat[] = [];
  for (const item of value.slice(0, 8)) {
    const beat = parseBeatEntry(item);
    if (beat) beats.push(beat);
  }
  return beats.length ? beats : undefined;
}

function parseLinesAsBeats(value: unknown): StoryboardBeat[] | undefined {
  const lines = typeof value === "string"
    ? value.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
    : Array.isArray(value)
      ? value.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
      : [];
  const beats = lines.slice(0, 8).map((text) => ({ text: text.slice(0, 500) }));
  return beats.length ? beats : undefined;
}

function mediaUrlsWithBeatOrder(beats: StoryboardBeat[] | undefined, urls: string[]): string[] {
  if (!beats?.length) return urls;
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const beat of beats) {
    if (!beat.mediaUrl || seen.has(beat.mediaUrl)) continue;
    seen.add(beat.mediaUrl);
    ordered.push(beat.mediaUrl);
  }
  for (const url of urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    ordered.push(url);
  }
  return ordered.slice(0, 8);
}

export function mediaSkipsFromRequest(
  value: unknown,
  allowedOrigins: readonly string[]
): ExternalImportMediaSkip[] {
  const items = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
  const skipped: ExternalImportMediaSkip[] = [];
  for (const item of items.slice(0, 8)) {
    const href = mediaUrlItem(item);
    if (!href) {
      skipped.push({ host: "(invalid)", reason: "invalid_url" });
      continue;
    }
    const normalized = normalizedMediaHref(href);
    if (!normalized) {
      try {
        skipped.push({ host: new URL(href).host, reason: "invalid_url" });
      } catch {
        skipped.push({ host: "(invalid)", reason: "invalid_url" });
      }
      continue;
    }
    if (!allowedOrigins.includes(new URL(normalized).origin)) {
      skipped.push({ host: new URL(normalized).host, reason: "origin_not_allowed" });
    }
  }
  return skipped;
}

export function parseExternalDraft(value: unknown): ExternalDraft {
  const body = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const externalId = sanitizeExternalId(field(body, "external_id", "externalId"));
  const title = clipText(
    body.title,
    120,
    externalId.replace(/^(followup|queue|task|influencer|host|imported):/i, "").trim() || "Imported draft"
  );
  const caption = optionalText(body.caption, 500);
  const callToAction = optionalText(field(body, "call_to_action", "callToAction"), 180);
  const visualHint = optionalText(field(body, "visual_hint", "visualHint"), 240);
  const purpose = optionalText(body.purpose, 500) ?? title;
  const architectureValue = body.architecture;
  const architectureBody = architectureValue && typeof architectureValue === "object" && !Array.isArray(architectureValue)
    ? architectureValue as Record<string, unknown>
    : {};
  const mediaField = field(body, "media_urls", "mediaUrls");
  const mediaRequested = mediaRequestCount(mediaField);
  const beatList = parseBeats(field(body, "beats", "beats"))
    ?? parseLinesAsBeats(field(body, "lines", "lines"));
  const parsedMediaUrls = mediaUrlsWithBeatOrder(beatList, mediaUrls(mediaField));
  const mediaDefault = parsedMediaUrls.length ? "own" as const : "stock" as const;
  const architecture: VideoArchitecture = {
    goal: architectureEnum(architectureBody, "goal", "goal", "goal", ["story", "explain", "promote", "educate"], "promote"),
    audience: architectureEnum(
      architectureBody,
      "audience",
      "audience",
      "audience",
      ["general", "social", "customers", "internal"],
      "social"
    ),
    structure: architectureEnum(
      architectureBody,
      "structure",
      "structure",
      "structure",
      ["story_arc", "mystery", "problem_solution", "chronological"],
      "story_arc"
    ),
    tone: architectureEnum(
      architectureBody,
      "tone",
      "tone",
      "tone",
      ["cinematic", "documentary", "energetic", "calm"],
      "cinematic"
    ),
    pace: architectureEnum(architectureBody, "pace", "pace", "pace", ["slow", "balanced", "fast"], "balanced"),
    durationSeconds: durationSeconds(
      field(architectureBody, "duration_seconds", "durationSeconds")
        ?? field(body, "duration_seconds", "durationSeconds")
        ?? defaultVideoArchitecture.durationSeconds
    ),
    // Host-supplied gallery/influencer media implies own footage unless overridden.
    media: architectureEnum(architectureBody, "media", "media", "media", ["stock", "own", "mixed"], mediaDefault),
    delivery: architectureEnum(
      architectureBody,
      "delivery",
      "delivery",
      "delivery",
      ["reel", "story", "youtube"] as const,
      "reel"
    )
  };
  const audience = optionalText(body.audience, 80) ?? "Social audience";
  const notifyUrl = optionalText(field(body, "notify_url", "notifyUrl"), 2_048);
  const requestedSoundtrack = soundtrackRequested(body);
  const soundtrackRaw = requestedSoundtrack ? field(body, "soundtrack_url", "soundtrackUrl") : undefined;
  const soundtrackText = typeof soundtrackRaw === "string" ? soundtrackRaw : undefined;
  const soundtrackHref = soundtrackText ? normalizedMediaHref(soundtrackText) : undefined;
  return {
    externalId,
    brief: { purpose, audience, tone: `${architecture.tone}, ${architecture.pace}`, frame: "reel" },
    architecture,
    source: {
      ...(beatList ? { beats: beatList } : {}),
      ...(caption ? { caption } : {}),
      ...(callToAction ? { callToAction } : {}),
      ...(visualHint ? { visualHint } : {})
    },
    mediaUrls: parsedMediaUrls,
    mediaRequested,
    soundtrackRequested: requestedSoundtrack,
    ...(requestedSoundtrack && soundtrackHref ? { soundtrackUrl: soundtrackHref } : {}),
    soundtrackBpm: boundedSoundtrackNumber(field(body, "soundtrack_bpm", "soundtrackBpm"), 60, 200, 120),
    soundtrackOffsetMs: boundedSoundtrackNumber(field(body, "soundtrack_offset_ms", "soundtrackOffsetMs"), 0, 600_000, 0),
    soundtrackLevel: boundedSoundtrackNumber(field(body, "soundtrack_level", "soundtrackLevel"), 0, 1, 0.8),
    ...(notifyUrl ? { notifyUrl } : {})
  };
}

export function externalMediaUrlAllowed(value: string, allowedOrigins: readonly string[]): boolean {
  try { return allowedOrigins.includes(new URL(value).origin); } catch { return false; }
}

export function mediaIdForExternalImport(projectId: string, sourceUrl: string): string {
  return projectIdForExternalImport(projectId, sourceUrl);
}

export function projectIdForExternalImport(ownerId: string, externalId: string): string {
  const bytes = createHash("sha256").update(ownerId).update("\0").update(externalId).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function authenticatesExternalImport(authorization: string | undefined, expectedToken: string): boolean {
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  if (!match?.[1]) return false;
  const received = Buffer.from(match[1]);
  const expected = Buffer.from(expectedToken);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function externalImportConfigFromEnv(
  env: Record<string, string | undefined>
): ExternalImportConfig | undefined {
  const token = env.FENGINE_IMPORT_TOKEN?.trim();
  const ownerId = env.FENGINE_IMPORT_OWNER_ID?.trim();
  const rawOrigin = env.FENGINE_WEB_ORIGIN?.trim();
  if (!token && !ownerId && !rawOrigin) return undefined;
  if (!token || token.length < 32) throw new Error("FENGINE_IMPORT_TOKEN must contain at least 32 characters");
  if (!ownerId || !ownerIdPattern.test(ownerId)) throw new Error("invalid FENGINE_IMPORT_OWNER_ID");
  if (!rawOrigin) throw new Error("missing FENGINE_WEB_ORIGIN");
  const origin = new URL(rawOrigin);
  if ((env.FENGINE_ENV === "hosted" && origin.protocol !== "https:") || origin.username || origin.password) {
    throw new Error("invalid FENGINE_WEB_ORIGIN");
  }
  const rawMediaOrigins = env.FENGINE_IMPORT_MEDIA_ORIGINS?.trim();
  const mediaOrigins = rawMediaOrigins ? rawMediaOrigins.split(",").map((value) => {
    const mediaOrigin = new URL(value.trim());
    if (mediaOrigin.protocol !== "https:" || mediaOrigin.username || mediaOrigin.password || mediaOrigin.pathname !== "/") {
      throw new Error("invalid FENGINE_IMPORT_MEDIA_ORIGINS");
    }
    return mediaOrigin.origin;
  }) : [];
  return {
    token,
    ownerId,
    webOrigin: origin.origin,
    mediaOrigins: [...new Set(mediaOrigins)],
    partnerFinalRenderEnabled: partnerFinalRenderFromEnv(env)
  };
}

/** Hosted studio lives at /app/; marketing at / forwards leftover ?project= there. */
export function externalProjectUrl(webOrigin: string, projectId: string): string {
  const url = new URL("/app/", webOrigin);
  url.searchParams.set("project", projectId);
  return url.toString();
}
