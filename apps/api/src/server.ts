import express from "express";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStoryboardDraft, checkProject, conceptsFor, cuesForScene, outputFrames, sceneUsesStock, spokenMixKey, spokenNarrationReady, spokenWordsForCues } from "@f-engine/reel-engine";
import { FalImageError, FalProviderError } from "@f-engine/fal-host";
import type { CommandEnvelope, ProjectSnapshot, Voiceover } from "@f-engine/contracts";
import type { SpokenSceneTiming } from "@f-engine/reel-engine";
import { isMediaGlanceHints, isVideoArchitecture, type MediaGlanceHints, type VideoArchitecture } from "@f-engine/contracts";
import {
  AccountUnavailableError,
  UnauthorizedError,
  assertAccountActive,
  authenticateBearer,
  type AccountStateLookup,
  type AuthConfig,
  type EnsureUser
} from "./auth.js";
import {
  ConflictError,
  NotFoundError,
  ProjectService,
  ValidationError,
  type ProjectRepository
} from "./domain.js";
import {
  allowedAudioTypes,
  allowedMediaTypes,
  ExternalMediaImportError,
  importExternalMedia,
  importExternalSoundtrack,
  isReadyPictureAsset,
  isScenePictureAsset,
  reserveExternalMedia,
  maximumMediaBytes,
  logStockPickFeedback,
  pexelsOrientation,
  rankPexelsResults,
  resolveSceneStockIntent,
  sceneMediaView,
  sealUploadedAudio,
  PexelsRequestError,
  type PexelsClient,
  type PostgresMediaRepository,
  type PrivateObjectStore
} from "./media-storage.js";
import {
  importMixkitTrack,
  mixkitTrackById,
  publicMixkitTrack,
  searchMixkitCatalog,
  musicSearchQuery
} from "./mixkit-music.js";
import {
  PostgresRenderRepository,
  RenderCapacityError,
  RenderInputIncompleteError,
  type PortraitPreviewFile,
  type RenderEnqueueOptions,
  type RenderJobRecord,
  type RenderKind
} from "./render-repository.js";
import type { AccessPolicy } from "./access-policy.js";
import {
  falCredentialHttpError,
  type FalCredentialService
} from "./fal-credentials.js";
import {
  falGenerationHttpError,
  type FalGenerationService
} from "./fal-generation.js";
import {
  photoCaptionHttpError,
  type PhotoCaptionService
} from "./fal-photo-captions.js";
import {
  PexelsProviderError,
  pexelsCredentialHttpError,
  type PexelsCredentialService
} from "./pexels-credentials.js";
import {
  CivitaiProviderError,
  civitaiCredentialHttpError,
  type CivitaiCredentialService
} from "./civitai-credentials.js";
import {
  CivitaiRequestError,
  defaultCivitaiPolicy,
  civitaiLevelRank,
  civitaiPeriods,
  civitaiSorts,
  civitaiNsfwLevels,
  pickCivitaiCandidate,
  rankCivitaiResults,
  type CivitaiClient,
  type CivitaiNsfwLevel,
  type CivitaiPeriod,
  type CivitaiPolicy,
  type CivitaiSort
} from "./civitai.js";
import {
  CivitaiSettingsValidationError,
  defaultCivitaiOwnerSettings,
  type CivitaiSettingsService
} from "./civitai-settings.js";
import {
  authenticatesExternalImport,
  externalMediaUrlAllowed,
  externalProjectUrl,
  mediaIdForExternalImport,
  mediaSkipsFromRequest,
  parseExternalDraft,
  projectIdForExternalImport,
  sanitizeExternalId,
  type ExternalImportConfig,
  type ExternalImportMediaReport,
  type ExternalImportSoundtrackReport
} from "./external-import.js";
import { ApiKeyValidationError, type ApiKeyService } from "./api-keys.js";
import { QuotaExceededError, type PostgresHostUsageService } from "./host-usage.js";
import { parseNotifyUrl, type RenderNotifyConfig } from "./render-notify.js";
import {
  SetupClosedError,
  SelfhostValidationError,
  type SelfhostOwnerAuth
} from "./selfhost-auth.js";
import { ProjectBusyError, type ProjectPurgeResult } from "./project-purge.js";
import { checkFactsFor } from "./project-check.js";
import { composeOne, runBatch, type ComposeOneDeps } from "./compose-one.js";
import { mountCreateFlowRoutes } from "./create-flow.js";
import {
  ensureSpokenVoiceover,
  SpokenVoiceUnavailableError,
  spokenAudioFromMedia,
  spokenVoiceReasonFromError,
  spokenVoiceStatus,
  type SpokenAudioStore,
  type SpokenSynthesizer,
  type SpokenVoiceReason,
  type SpokenVoiceStatus
} from "./spoken-narration.js";
import { narrationSynthesizerForOwner, type VoiceProvider } from "./voice-provider.js";

export interface MediaDependencies {
  repository: PostgresMediaRepository;
  store: PrivateObjectStore;
  pexelsForOwner?: (ownerId: string) => Promise<PexelsClient>;
  /** Test/local adapter only; hosted startup never constructs a shared client. */
  pexels?: PexelsClient;
  civitaiForOwner?: (ownerId: string, policy: CivitaiPolicy) => Promise<CivitaiClient>;
  civitai?: CivitaiClient;
}

export type HostUsageService = Pick<PostgresHostUsageService, "status" | "consumeRender" | "ensureFreeGrant">;

interface AppBaseOptions {
  projects: ProjectRepository;
  media?: MediaDependencies;
  renders?: Pick<PostgresRenderRepository, "create" | "cancel" | "events" | "result"> & {
    latestPortraitPreview?(ownerId: string, projectId: string): Promise<PortraitPreviewFile | undefined>;
    latestPortraitFinal?(ownerId: string, projectId: string): Promise<PortraitPreviewFile | undefined>;
  };
  ready?: () => boolean | Promise<boolean>;
  workerOrigin?: string;
  externalImports?: ExternalImportConfig;
  renderNotify?: RenderNotifyConfig;
  /** Test adapter for trusted remote-media imports. */
  externalMediaRequest?: typeof fetch;
  falCredentials?: FalCredentialService;
  falGeneration?: FalGenerationService;
  /** Owner-key FAL vision reads that describe the photos Create was given. */
  photoCaptions?: PhotoCaptionService;
  pexelsCredentials?: PexelsCredentialService;
  civitaiCredentials?: CivitaiCredentialService;
  civitaiSettings?: CivitaiSettingsService;
  civitaiPolicy?: CivitaiPolicy;
  apiKeys?: ApiKeyService;
  hostUsage?: HostUsageService;
  ownerAuth?: SelfhostOwnerAuth;
  /** Hosted/self-host path: collect object keys, refuse busy jobs, cascade DB, then S3. */
  purgeProject?: (ownerId: string, projectId: string) => Promise<ProjectPurgeResult | undefined>;
  /** Test double. Hosted startup uses the project media store. */
  spokenAudio?: SpokenAudioStore;
  /** Test double. Hosted startup speaks with the owner's Kokoro voice. */
  spokenSynthesizer?: SpokenSynthesizer;
  /** How long one Kokoro line may queue before FAL is called unavailable. */
  speechTimeoutMs?: number;
  /** How long a read waits for the voice before it answers with voice_status. */
  narrationWaitMs?: number;
  /** fal (default) uses owner FAL BYOK; kokoro uses FENGINE_KOKORO_URL with no FAL key. */
  voiceProvider?: VoiceProvider;
  kokoroUrl?: string;
}

export interface AppOptions extends AppBaseOptions {
  authConfig: AuthConfig;
  accountState: AccountStateLookup;
  ensureUser?: EnsureUser;
  accessPolicy?: AccessPolicy;
  apiKeyLookup?: (token: string) => Promise<string | undefined>;
}

export interface TestAppOptions extends Omit<AppBaseOptions, "projects"> {
  ownerId?: string;
  accountState?: string;
  projects?: ProjectRepository;
}

type Identify = (authorization: string | undefined) => Promise<string>;

function isAnonymousOwnerRoute(request: express.Request): boolean {
  const candidates = [request.originalUrl, request.url, `${request.baseUrl ?? ""}${request.url}`];
  return candidates.some((value) => {
    const path = String(value).split("?")[0];
    return path === "/api/setup" || path === "/api/auth/login"
      || path === "/setup" || path === "/auth/login"
      || path === "/v1/setup" || path === "/v1/auth/login";
  });
}

const SCENE_PICTURE_REQUIRED = "A scene picture must be an image or a video.";

async function assertReadySceneMedia(
  ownerId: string,
  command: CommandEnvelope,
  media: MediaDependencies | undefined
): Promise<void> {
  const candidates = command.kind === "replace_storyboard"
    ? command.payload.scenes
    : ["update_scene", "add_scene"].includes(command.kind)
      ? [command.payload.scene]
      : [];
  if (command.kind === "update_soundtrack" || command.kind === "update_voiceover") {
    const payloadKey = command.kind === "update_soundtrack" ? "soundtrack" : "voiceover";
    const attached = command.payload[payloadKey];
    if (attached && typeof attached === "object" && !Array.isArray(attached)) {
      const mediaId = payloadKey === "soundtrack"
        ? (attached as { kind?: unknown; media_id?: unknown }).kind === "upload"
          ? (attached as { media_id?: unknown }).media_id
          : undefined
        : (attached as { media_id?: unknown }).media_id;
      if (mediaId !== undefined) {
        if (typeof mediaId !== "string" || !mediaId) throw new ValidationError("media_id invalid");
        if (!media?.repository) throw new ValidationError("media_id not ready");
        const asset = await media.repository.get(ownerId, command.project_id, mediaId);
        if (!asset || asset.state !== "ready") throw new ValidationError("media_id not ready");
      }
    }
    return;
  }
  if (!Array.isArray(candidates)) return;
  for (const scene of candidates) {
    if (!scene || typeof scene !== "object" || Array.isArray(scene)) continue;
    const mediaId = (scene as { media_id?: unknown }).media_id;
    if (mediaId === undefined || mediaId === null) continue;
    if (typeof mediaId !== "string" || !mediaId) throw new ValidationError("media_id invalid");
    if (!media?.repository) throw new ValidationError("media_id not ready");
    const asset = await media.repository.get(ownerId, command.project_id, mediaId);
    if (!asset || asset.state !== "ready") throw new ValidationError("media_id not ready");
    if (!isReadyPictureAsset(asset)) throw new ValidationError(SCENE_PICTURE_REQUIRED);
  }
}

/** Scene picture slots count only ready images and videos; audio does not fill them. */
async function sceneHoldsPicture(
  ownerId: string,
  projectId: string,
  mediaId: string | undefined,
  media: MediaDependencies | undefined
): Promise<boolean> {
  if (!mediaId || !media?.repository) return false;
  const asset = await media.repository.get(ownerId, projectId, mediaId);
  return isReadyPictureAsset(asset);
}

async function assertScenePictureMediaId(
  ownerId: string,
  projectId: string,
  mediaId: string | undefined,
  media: MediaDependencies | undefined
): Promise<void> {
  if (!mediaId) return;
  if (!media?.repository) throw new ValidationError(SCENE_PICTURE_REQUIRED);
  const asset = await media.repository.get(ownerId, projectId, mediaId);
  if (!isScenePictureAsset(asset)) throw new ValidationError(SCENE_PICTURE_REQUIRED);
}

function commandEnvelope(value: unknown, projectId: string): CommandEnvelope {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ValidationError("invalid command");
  const command = value as Record<string, unknown>;
  if (typeof command.command_id !== "string"
    || !command.command_id
    || !Number.isInteger(command.base_revision)
    || typeof command.client_timestamp !== "string"
    || !["select_concept", "update_scene", "reorder_scene", "replace_storyboard", "add_scene", "remove_scene", "update_soundtrack", "update_voiceover", "update_reel"].includes(String(command.kind))
    || !command.payload
    || typeof command.payload !== "object"
    || Array.isArray(command.payload)) {
    throw new ValidationError("invalid command");
  }
  const base_revision = command.base_revision as number;
  if (base_revision < 0) throw new ValidationError("invalid command");
  return {
    command_id: command.command_id,
    project_id: projectId,
    base_revision,
    client_timestamp: command.client_timestamp,
    kind: command.kind as CommandEnvelope["kind"],
    payload: command.payload as Record<string, unknown>
  };
}

function outputFrameChoice(value: unknown): "reel" | "desktop" | "both" | undefined {
  return value === "reel" || value === "desktop" || value === "both" ? value : undefined;
}

function projectBrief(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ValidationError("invalid brief");
  }
  const body = value as Record<string, unknown>;
  if (typeof body.purpose !== "string") throw new ValidationError("invalid brief");
  const purpose = body.purpose.trim();
  if (!purpose || purpose.length > 500) throw new ValidationError("invalid brief");
  const field = (name: "audience" | "tone", fallback: string) => {
    const raw = body[name];
    if (raw === undefined) return fallback;
    if (typeof raw !== "string") throw new ValidationError("invalid brief");
    const result = raw.trim();
    if (!result || result.length > 80) throw new ValidationError("invalid brief");
    return result;
  };
  const architecture = body.architecture;
  const media_glance = body.media_glance;
  const frame = outputFrameChoice(body.frame);
  if (body.frame !== undefined && !frame) throw new ValidationError("invalid brief");
  if (body.mix !== undefined && body.mix !== true) throw new ValidationError("invalid brief");
  return {
    purpose,
    audience: field("audience", "Customers"),
    tone: field("tone", "Warm"),
    ...(architecture !== undefined && isVideoArchitecture(architecture) ? { architecture } : {}),
    ...(media_glance !== undefined && isMediaGlanceHints(media_glance) ? { media_glance } : {}),
    ...(frame ? { frame } : {}),
    ...(body.mix === true ? { mix: true as const } : {})
  };
}

function pexelsQuery(value: unknown): string {
  if (typeof value !== "string") throw new ValidationError("invalid Pexels query");
  const query = value.trim();
  if (!query || query.length > 100) throw new ValidationError("invalid Pexels query");
  return query;
}

function civitaiQuery(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new ValidationError("invalid Civitai query");
  const query = value.trim();
  if (query.length > 100) throw new ValidationError("invalid Civitai query");
  return query;
}

function civitaiUsername(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") throw new ValidationError("invalid Civitai username");
  const username = value.trim();
  if (!/^[A-Za-z0-9_.-]{1,64}$/u.test(username)) throw new ValidationError("invalid Civitai username");
  return username;
}

function civitaiNsfwLevel(value: unknown, fallback: CivitaiNsfwLevel): CivitaiNsfwLevel {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !civitaiNsfwLevels.includes(value as CivitaiNsfwLevel)) {
    throw new ValidationError("invalid Civitai NSFW level");
  }
  return value as CivitaiNsfwLevel;
}

function civitaiSortValue(value: unknown): CivitaiSort {
  if (value === undefined || value === null || value === "") return "Most Reactions";
  if (typeof value !== "string" || !civitaiSorts.includes(value as CivitaiSort)) {
    throw new ValidationError("invalid Civitai sort");
  }
  return value as CivitaiSort;
}

function civitaiPeriodValue(value: unknown): CivitaiPeriod {
  if (value === undefined || value === null || value === "") return "Month";
  if (typeof value !== "string" || !civitaiPeriods.includes(value as CivitaiPeriod)) {
    throw new ValidationError("invalid Civitai period");
  }
  return value as CivitaiPeriod;
}

function civitaiLimitValue(value: unknown): number {
  if (value === undefined || value === null || value === "") return 12;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new ValidationError("invalid Civitai limit");
  return limit;
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await fn(items[index]!);
    }
  }));
  return out;
}

function productVersion(): string {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version as string;
  } catch {
    return "unknown";
  }
}

function buildApp(options: AppBaseOptions, identify: Identify) {
  const app = express();
  const projects = options.projects;
  const ready = options.ready ?? (() => true);
  /**
   * Photo caption reads carry downscaled stills as data URIs, so this one route
   * gets its own JSON parser with a larger limit ahead of the global parser.
   * `/v1` is rewritten to `/api` further down, after the body is already read.
   */
  const photoCaptionJson = express.json({ limit: "12mb" });
  app.use((request, response, next) => {
    const path = String(request.url).split("?")[0];
    if (path === "/api/photo-captions" || path === "/v1/photo-captions") {
      return photoCaptionJson(request, response, next);
    }
    next();
  });
  app.use(express.json());
  // /v1 is the agent-facing alias of /api; keep one route table.
  app.use((request, _response, next) => {
    if (request.url === "/v1" || request.url.startsWith("/v1/") || request.url.startsWith("/v1?")) {
      request.url = `/api${request.url.slice(3)}`;
    }
    next();
  });
  app.use((request, response, next) => {
    const requestId = request.header("x-request-id") || randomUUID();
    response.setHeader("x-request-id", requestId);
    next();
  });
  // Compatibility: /v1/* executes the same handlers as /api/* (auth + routes).
  app.use((request, _response, next) => {
    const url = request.url;
    if (url === "/v1" || url.startsWith("/v1/") || url.startsWith("/v1?")) {
      request.url = `/api${url.slice(3)}`;
    }
    next();
  });
  app.get("/healthz", (_request, response) => response.json({ status: "ok", version: productVersion() }));
  app.get("/readyz", async (_request, response) => {
    const isReady = await Promise.resolve(ready()).catch(() => false);
    const body = { status: isReady ? "ready" : "unavailable", version: productVersion() };
    if (isReady) return response.json(body);
    response.status(503).json(body);
  });
  const integration = options.externalImports;

  function requestedExternalId(value: unknown): string | undefined {
    if (Array.isArray(value)) return requestedExternalId(value[0]);
    if (typeof value !== "string" || !value.trim()) return undefined;
    return sanitizeExternalId(value);
  }

  async function portraitRenderFile(
    ownerId: string,
    projectId: string,
    revision: number,
    kind: "preview" | "final",
    lookup: (ownerId: string, projectId: string) => Promise<PortraitPreviewFile | undefined>
  ) {
    const found = await lookup(ownerId, projectId);
    if (!found || found.height <= found.width || found.revision !== revision || !options.media) return undefined;
    const url = await options.media.store.signedGet(found.objectKey);
    return {
      job_id: found.jobId,
      play_url: url,
      download_url: url,
      width: found.width,
      height: found.height,
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      kind
    };
  }

  function portraitPreview(ownerId: string, projectId: string, revision: number) {
    return portraitRenderFile(ownerId, projectId, revision, "preview", (id, pid) =>
      options.renders?.latestPortraitPreview?.(id, pid) ?? Promise.resolve(undefined));
  }

  function portraitFinal(ownerId: string, projectId: string, revision: number) {
    return portraitRenderFile(ownerId, projectId, revision, "final", (id, pid) =>
      options.renders?.latestPortraitFinal?.(id, pid) ?? Promise.resolve(undefined));
  }

  interface PartnerPlayback {
    expires_at: string;
    total_ms: number;
    scenes: Array<{
      id: string;
      order: number;
      duration_ms: number;
      start_ms: number;
      caption: string;
      overlay_look: "caption" | "title" | "poster" | "spoken";
      overlay_place: "bottom" | "center" | "top";
      focal_x: number;
      focal_y: number;
      motion: ProjectSnapshot["scenes"][number]["motion"];
      media: { url: string; type?: string; muted: true } | null;
      words: Array<{ text: string; start_ms: number; end_ms: number }>;
    }>;
    voiceover: { url: string; offset_ms: number; level: number } | null;
  }

  function partnerSpokenAudio() {
    if (options.spokenAudio) return options.spokenAudio;
    const repository = options.media?.repository;
    if (!repository || !options.media?.store || !("pool" in repository) || !repository.pool) return undefined;
    return spokenAudioFromMedia(repository, options.media.store);
  }

  function saveSpokenNarration(
    ownerId: string,
    base: ProjectSnapshot,
    voiceover: Voiceover | null,
    spokenAudio: ProjectSnapshot["brief"]["spoken_audio"],
    sceneTiming?: SpokenSceneTiming[]
  ) {
    return projects.command(ownerId, {
      command_id: randomUUID(),
      project_id: base.id,
      base_revision: base.revision,
      client_timestamp: new Date().toISOString(),
      kind: "update_voiceover",
      payload: {
        voiceover,
        spoken_audio: spokenAudio ?? [],
        ...(sceneTiming?.length ? { scene_timing: sceneTiming } : {})
      }
    });
  }

  async function narrationSynthesizer(ownerId: string): Promise<SpokenSynthesizer | undefined> {
    return narrationSynthesizerForOwner({
      spokenSynthesizer: options.spokenSynthesizer,
      voiceProvider: options.voiceProvider,
      kokoroUrl: options.kokoroUrl,
      falCredentials: options.falCredentials,
      speechTimeoutMs: options.speechTimeoutMs
    }, ownerId);
  }

  /** Reads wait this long for the voice, then hand the rest to the next read. */
  const narrationWaitMs = options.narrationWaitMs ?? 10_000;

  /**
   * One voice preparation per project at a time. Two reads of the same draft
   * share the run, so the lines are spoken and stored once instead of racing
   * each other into the same revision.
   */
  const inflightNarration = new Map<string, Promise<{ project: ProjectSnapshot; generated: number }>>();
  const lastNarrationFailure = new Map<string, SpokenVoiceReason>();

  /**
   * Speaks the missing Spoken lines and stores the mix. A save that loses a
   * race for the project revision is not a failed read: another writer already
   * stored lines on that revision, so re-read the project and report it.
   */
  function narrationRun(
    ownerId: string,
    project: ProjectSnapshot,
    audio: SpokenAudioStore
  ): Promise<{ project: ProjectSnapshot; generated: number }> {
    const key = `${ownerId}:${project.id}`;
    const shared = inflightNarration.get(key);
    if (shared) return shared;
    const run = (async () => {
      try {
        const synthesize = await narrationSynthesizer(ownerId);
        const result = await ensureSpokenVoiceover(
          ownerId,
          project,
          audio,
          (base, voiceover, spokenAudio, sceneTiming) =>
            saveSpokenNarration(ownerId, base, voiceover, spokenAudio, sceneTiming),
          synthesize
        );
        if (spokenNarrationReady(result.project)) lastNarrationFailure.delete(key);
        return result;
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
        const latest = await projects.get(ownerId, project.id);
        if (!latest) throw error;
        return { project: latest, generated: 0 };
      }
    })();
    inflightNarration.set(key, run);
    run.finally(() => {
      if (inflightNarration.get(key) === run) inflightNarration.delete(key);
    }).catch(() => undefined);
    return run;
  }

  /** A raced save hands back the winner's project: attached, or still preparing. */
  function narrationStatus(project: ProjectSnapshot): SpokenVoiceStatus {
    const status = spokenVoiceStatus(project);
    if (status.attached || status.ready) return status;
    return spokenVoiceStatus(project, "preparing");
  }

  /** Voice state for studio reads and render gates without calling FAL. */
  function studioVoiceStatus(ownerId: string, project: ProjectSnapshot): SpokenVoiceStatus {
    const status = spokenVoiceStatus(project);
    if (status.ready || !spokenMixKey(project.scenes)) return status;
    const key = `${ownerId}:${project.id}`;
    if (inflightNarration.has(key)) return spokenVoiceStatus(project, "preparing");
    const failed = lastNarrationFailure.get(key);
    if (failed) return spokenVoiceStatus(project, failed);
    return spokenVoiceStatus(project, "preparing");
  }

  /**
   * Spoken lines are mixed here so a host can play them before the studio is
   * opened. A read never fails on the provider: a slow queue answers
   * voice_status preparing while the take finishes in the background, and the
   * next read attaches the stored lines.
   */
  async function ensurePartnerNarration(
    ownerId: string,
    project: ProjectSnapshot
  ): Promise<{ project: ProjectSnapshot; voice_status: SpokenVoiceStatus }> {
    const audio = partnerSpokenAudio();
    if (!audio) return { project, voice_status: spokenVoiceStatus(project) };
    const attempt = narrationRun(ownerId, project, audio).then((result) => result.project);
    // The wait is a deadline for the read, not for the take: the same promise
    // keeps storing lines, so a later read attaches them.
    const settled = await withNarrationWait(attempt, narrationWaitMs);
    if (settled === undefined) {
      void attempt.then(
        () => undefined,
        (error: unknown) => reportNarrationFailure(ownerId, project, error)
      );
      return { project, voice_status: spokenVoiceStatus(project, "preparing") };
    }
    if (settled.ok) return { project: settled.value, voice_status: narrationStatus(settled.value) };
    const reason = spokenVoiceReasonFromError(settled.error);
    if (!reason) throw settled.error;
    reportNarrationFailure(ownerId, project, settled.error);
    return { project, voice_status: spokenVoiceStatus(project, reason) };
  }

  /** The voice is a status, not a 500: log it and let the read answer. */
  function reportNarrationFailure(ownerId: string, project: ProjectSnapshot, error: unknown): void {
    const reason = spokenVoiceReasonFromError(error) ?? "unknown";
    const wire = spokenVoiceReasonFromError(error);
    if (wire) lastNarrationFailure.set(`${ownerId}:${project.id}`, wire);
    console.error(
      "spoken narration unavailable",
      project.id,
      ownerId,
      reason,
      error instanceof Error ? error.message : error
    );
  }

  /** undefined means the voice is still being spoken. */
  async function withNarrationWait(
    task: Promise<ProjectSnapshot>,
    waitMs: number
  ): Promise<{ ok: true; value: ProjectSnapshot } | { ok: false; error: unknown } | undefined> {
    if (!(waitMs > 0)) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        task.then(
          (value) => ({ ok: true as const, value }),
          (error: unknown) => ({ ok: false as const, error })
        ),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), waitMs);
          timer.unref?.();
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function playbackOverlay(scene: ProjectSnapshot["scenes"][number]): {
    overlay_look: PartnerPlayback["scenes"][number]["overlay_look"];
    overlay_place: PartnerPlayback["scenes"][number]["overlay_place"];
  } {
    const overlay_look = scene.overlay_look === "title"
      || scene.overlay_look === "poster"
      || scene.overlay_look === "spoken"
      ? scene.overlay_look
      : "caption";
    const overlay_place = overlay_look === "spoken"
      ? "center"
      : scene.overlay_place === "top" || scene.overlay_place === "center"
        ? scene.overlay_place
        : overlay_look === "title" ? "center" : "bottom";
    return { overlay_look, overlay_place };
  }

  async function playbackMedia(ownerId: string, projectId: string, mediaId: string | undefined) {
    const repository = options.media?.repository;
    if (!mediaId || !repository || typeof repository.get !== "function" || !options.media) return null;
    const asset = await repository.get(ownerId, projectId, mediaId);
    if (!asset) return null;
    const signed = asset.state === "ready" && asset.sealedObjectKey
      ? await options.media.store.signedGet(asset.sealedObjectKey)
      : undefined;
    const view = sceneMediaView(asset, signed);
    const url = view.previewUrl ?? view.attribution?.previewUrl;
    if (!url) return null;
    return {
      url,
      ...(view.detected?.type ? { type: view.detected.type } : {}),
      muted: true as const
    };
  }

  /** The center player: muted scene media, caption words, and a separate voice clip. No render. */
  async function partnerPlayback(ownerId: string, project: ProjectSnapshot): Promise<PartnerPlayback> {
    let start = 0;
    const scenes: PartnerPlayback["scenes"] = [];
    for (const scene of project.scenes) {
      const overlay = playbackOverlay(scene);
      scenes.push({
        id: scene.id,
        order: scene.order,
        duration_ms: scene.duration_ms,
        start_ms: start,
        caption: scene.caption,
        overlay_look: overlay.overlay_look,
        overlay_place: overlay.overlay_place,
        focal_x: scene.focal_x,
        focal_y: scene.focal_y,
        motion: scene.motion,
        media: await playbackMedia(ownerId, project.id, scene.media_id),
        words: spokenWordsForCues(cuesForScene(scene))
      });
      start += scene.duration_ms;
    }
    const voice = project.brief.voiceover;
    const voiceMedia = voice ? await playbackMedia(ownerId, project.id, voice.media_id) : null;
    return {
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      total_ms: start,
      scenes,
      voiceover: voice && voiceMedia
        ? { url: voiceMedia.url, offset_ms: voice.offset_ms, level: voice.level }
        : null
    };
  }

  function nextCallForPreview(projectId: string, externalId: string, queued: boolean) {
    if (!options.renders) {
      return {
        method: "POST" as const,
        path: `/v1/projects/${projectId}/render`,
        body: { kind: "preview" as const },
        auth: "Authorization: Bearer <owner API key>",
        then: "GET /v1/render-jobs/{job_id}/download"
      };
    }
    if (queued) {
      return {
        method: "GET" as const,
        path: "/v1/integrations/project-imports",
        query: { external_id: externalId },
        auth: "Authorization: Bearer <FENGINE_IMPORT_TOKEN>"
      };
    }
    return {
      method: "POST" as const,
      path: "/v1/integrations/project-imports/preview",
      body: { external_id: externalId },
      auth: "Authorization: Bearer <FENGINE_IMPORT_TOKEN>"
    };
  }

  function partnerVoiceStatusOnImport(
    ownerId: string,
    project: ProjectSnapshot
  ): SpokenVoiceStatus {
    const status = spokenVoiceStatus(project);
    const audio = partnerSpokenAudio();
    if (!audio) return status;
    if (status.attached || status.ready) return narrationStatus(project);
    void narrationRun(ownerId, project, audio).catch((error: unknown) => reportNarrationFailure(ownerId, project, error));
    return spokenVoiceStatus(project, "preparing");
  }

  async function hostDraftBody(
    ownerId: string,
    webOrigin: string,
    project: { id: string; revision: number },
    created: boolean,
    externalId: string,
    queued = false,
    playback?: PartnerPlayback,
    voiceStatus?: SpokenVoiceStatus,
    importEcho?: {
      architecture?: VideoArchitecture;
      media?: ExternalImportMediaReport;
      soundtrack?: ExternalImportSoundtrackReport;
    }
  ) {
    const projectUrl = externalProjectUrl(webOrigin, project.id);
    const preview = await portraitPreview(ownerId, project.id, project.revision);
    const finalFile = await portraitFinal(ownerId, project.id, project.revision);
    return {
      created,
      project_id: project.id,
      project_url: projectUrl,
      projectUrl,
      revision: project.revision,
      preview: preview ?? null,
      ...(finalFile ? { final: finalFile } : {}),
      ...(preview ? {} : { next_call: nextCallForPreview(project.id, externalId, queued) }),
      ...(playback ? { playback } : {}),
      ...(voiceStatus ? { voice_status: voiceStatus } : {}),
      ...(importEcho?.architecture ? { architecture: importEcho.architecture } : {}),
      ...(importEcho?.media ? { media: importEcho.media } : {}),
      ...(importEcho?.soundtrack ? { soundtrack: importEcho.soundtrack } : {})
    };
  }

  if (integration) app.get("/api/integrations/project-imports", async (request, response, next) => {
    if (!authenticatesExternalImport(request.header("authorization"), integration.token)) {
      return response.status(401).json({ type: "unauthorized", message: "authentication required" });
    }
    const externalId = requestedExternalId(request.query.external_id ?? request.query.externalId);
    if (!externalId) {
      return response.status(422).json({ type: "validation", message: "external_id is required" });
    }
    try {
      const found = await projects.findByExternalId(integration.ownerId, externalId);
      if (!found) {
        return response.status(404).json({ type: "not_found", message: "No draft is bound to that external id." });
      }
      const narration = await ensurePartnerNarration(integration.ownerId, found);
      const project = narration.project;
      const playback = await partnerPlayback(integration.ownerId, project);
      const binding = await projects.hostImportBinding(integration.ownerId, project.id);
      response.json(await hostDraftBody(
        integration.ownerId,
        integration.webOrigin,
        project,
        false,
        externalId,
        false,
        playback,
        narration.voice_status,
        binding ? { architecture: binding.architecture, media: binding.media } : undefined
      ));
    } catch (error) { next(error); }
  });
  if (integration) app.post("/api/integrations/project-imports/preview", async (request, response, next) => {
    if (!authenticatesExternalImport(request.header("authorization"), integration.token)) {
      return response.status(401).json({ type: "unauthorized", message: "authentication required" });
    }
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown>
      : {};
    const externalId = requestedExternalId(body.external_id ?? body.externalId);
    if (!externalId) {
      return response.status(422).json({ type: "validation", message: "external_id is required" });
    }
    const kindRaw = body.kind;
    const renderKind: RenderKind = kindRaw === undefined ? "preview" : String(kindRaw) as RenderKind;
    if (kindRaw !== undefined && !["preview", "final"].includes(String(kindRaw))) {
      return response.status(422).json({ type: "validation", message: "invalid render kind" });
    }
    if (renderKind === "final" && !integration.partnerFinalRenderEnabled) {
      return response.status(403).json({
        type: "forbidden",
        message: "final partner renders are not enabled"
      });
    }
    let playback: PartnerPlayback | undefined;
    try {
      const found = await projects.findByExternalId(integration.ownerId, externalId);
      if (!found) {
        return response.status(404).json({ type: "not_found", message: "No draft is bound to that external id." });
      }
      const narration = await ensurePartnerNarration(integration.ownerId, found);
      const project = narration.project;
      playback = await partnerPlayback(integration.ownerId, project);
      if (!options.renders) {
        return response.json(await hostDraftBody(
          integration.ownerId,
          integration.webOrigin,
          project,
          false,
          externalId,
          false,
          playback,
          narration.voice_status
        ));
      }
      // Host download billing stays with the host. Do not debit render units here.
      const job = await options.renders.create(integration.ownerId, project.id, renderKind, { externalId });
      if (!job) {
        return response.status(404).json({ type: "not_found", message: "No draft is bound to that external id." });
      }
      const portrait = (job.outputs?.length ? job.outputs : [job]).find((output) =>
        (output.renderProfile?.height ?? 0) > (output.renderProfile?.width ?? 0)) ?? job;
      const payload = await hostDraftBody(
        integration.ownerId,
        integration.webOrigin,
        project,
        false,
        externalId,
        true,
        playback,
        narration.voice_status
      );
      response.status(payload.preview ? 200 : 202).json({
        ...payload,
        job_id: portrait.jobId,
        state: portrait.state
      });
    } catch (error) {
      if (error instanceof RenderInputIncompleteError || error instanceof RenderCapacityError) {
        let project: { id: string } | undefined;
        try {
          project = await projects.findByExternalId(integration.ownerId, externalId);
        } catch {
          project = undefined;
        }
        const projectUrl = project ? externalProjectUrl(integration.webOrigin, project.id) : undefined;
        if (error instanceof RenderCapacityError) {
          return response.status(429).json({
            type: "render_capacity",
            message: "Finish or cancel an existing render before starting another.",
            ...(project && projectUrl ? { project_id: project.id, projectUrl, project_url: projectUrl } : {}),
            ...(playback ? { playback } : {})
          });
        }
        return response.status(422).json({
          type: "render_input_incomplete",
          message: error.message,
          ...(project && projectUrl ? { project_id: project.id, projectUrl, project_url: projectUrl } : {}),
          ...(playback ? { playback } : {})
        });
      }
      next(error);
    }
  });
  if (integration) app.post("/api/integrations/project-imports", async (request, response, next) => {
    if (!authenticatesExternalImport(request.header("authorization"), integration.token)) {
      return response.status(401).json({ type: "unauthorized", message: "authentication required" });
    }
    const rawBody = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body as Record<string, unknown>
      : {};
    let draft;
    try {
      draft = parseExternalDraft(rawBody);
    } catch (error) {
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      throw error;
    }
    let storedNotifyUrl: string | undefined;
    if (draft.notifyUrl) {
      if (!options.renderNotify) {
        return response.status(422).json({ type: "validation", message: "notify_url is not configured" });
      }
      storedNotifyUrl = parseNotifyUrl(draft.notifyUrl, options.renderNotify.origins);
      if (!storedNotifyUrl) {
        return response.status(422).json({ type: "validation", message: "invalid notify_url" });
      }
    }
    console.error("external import received", draft.externalId);
    const rawMediaField = rawBody.media_urls !== undefined ? rawBody.media_urls : rawBody.mediaUrls;
    const mediaSkipped = mediaSkipsFromRequest(rawMediaField, integration.mediaOrigins);
    let mediaReport: ExternalImportMediaReport | undefined;
    let soundtrackReport: ExternalImportSoundtrackReport | undefined;
    const reply = async (
      project: ProjectSnapshot,
      created: boolean,
      imported: number,
      allowed: number,
      echo?: ExternalImportMediaReport
    ) => {
      console.error("external import accepted", draft.externalId, `${imported}/${allowed}`);
      const report = echo ?? mediaReport;
      response.status(created ? 201 : 200).json(await hostDraftBody(
        integration.ownerId,
        integration.webOrigin,
        project,
        created,
        draft.externalId,
        false,
        undefined,
        partnerVoiceStatusOnImport(integration.ownerId, project),
        {
          architecture: draft.architecture,
          ...(report ? { media: report } : {}),
          ...(soundtrackReport ? { soundtrack: soundtrackReport } : {})
        }
      ));
    };
    try {
      const bound = await projects.findByExternalId(integration.ownerId, draft.externalId);
      const projectId = bound?.id ?? projectIdForExternalImport(integration.ownerId, draft.externalId);
      const prior = bound ?? await projects.get(integration.ownerId, projectId);
      let project = prior ?? await projects.create(integration.ownerId, draft.brief, projectId);
      const allowedMediaUrls = draft.mediaUrls.filter((url) => externalMediaUrlAllowed(url, integration.mediaOrigins));
      if (allowedMediaUrls.length !== draft.mediaUrls.length) {
        const skippedHosts = [...new Set(draft.mediaUrls
          .filter((url) => !externalMediaUrlAllowed(url, integration.mediaOrigins))
          .map((url) => {
            try { return new URL(url).host; } catch { return "(invalid)"; }
          }))];
        console.error(
          "external import skipped origins",
          draft.externalId,
          draft.mediaUrls.length - allowedMediaUrls.length,
          skippedHosts.join(",") || "(none)"
        );
      }
      const storySource = {
        ...draft.source,
        ownMediaCount: allowedMediaUrls.length
      };
      const generatedScenes = buildStoryboardDraft(draft.brief.purpose, randomUUID, draft.architecture, storySource);
      mediaReport = {
        requested: draft.mediaRequested,
        accepted: allowedMediaUrls.length,
        imported: 0,
        skipped: mediaSkipped,
        dropped: Math.max(0, allowedMediaUrls.length - generatedScenes.length)
      };
      await projects.bindHostImport(integration.ownerId, project.id, {
        externalId: draft.externalId,
        ...(storedNotifyUrl ? { notifyUrl: storedNotifyUrl } : {})
      });
      const importedMediaIds: string[] = [];
      if (allowedMediaUrls.length && options.media) {
        const media = options.media;
        for (const url of allowedMediaUrls) {
          const id = mediaIdForExternalImport(projectId, url);
          try {
            await reserveExternalMedia(integration.ownerId, projectId, id, media.repository);
            importedMediaIds.push(id);
          } catch (error) {
            console.error("external media reserve skipped", error instanceof Error ? error.message : error);
          }
        }
      } else if (allowedMediaUrls.length) {
        console.error("external import media unavailable, text-only draft", draft.externalId);
      }
      const textOnlyImportedDraft = project.scenes.length > 0 && project.scenes.every((scene) => !scene.media_id);
      const legacyAutoPrompts = project.scenes.length > 0 && project.scenes.every((scene) =>
        scene.visual_prompt === "Selected gallery media"
          || scene.visual_prompt?.startsWith("Selected gallery image ")
          || scene.visual_prompt?.startsWith("use secondary image"));
      const legacyMediaRepair = project.scenes.length > 0
        && project.scenes.every((scene) => scene.media_id)
        && legacyAutoPrompts
        && project.scenes.some((scene) => scene.caption.includes("https://") || scene.visual_prompt?.startsWith("use secondary image"));
      // Queue Edit must land on the host's current media pick, not a stale attach.
      // Assign uniquely by index and never wrap one still across every beat.
      const expectedMediaId = (index: number) => importedMediaIds[index];
      const hostMediaMismatch = importedMediaIds.length > 0 && project.scenes.length > 0 && project.scenes.some((scene, index) =>
        scene.media_id !== expectedMediaId(index));
      const hostCopyMismatch = project.scenes.length > 0 && generatedScenes.some((scene, index) =>
        scene.caption !== project.scenes[index]?.caption
        || scene.overlay_look !== project.scenes[index]?.overlay_look
        || scene.overlay_place !== project.scenes[index]?.overlay_place);
      const rebuildImportedDraft = textOnlyImportedDraft || legacyMediaRepair || hostMediaMismatch || hostCopyMismatch;
      const currentScenes = rebuildImportedDraft
        ? generatedScenes.map((scene, index) => ({
            ...scene,
            ...(project.scenes[index]?.id ? { id: project.scenes[index].id } : {}),
            ...(project.scenes[index]?.media_id ? { media_id: project.scenes[index].media_id } : {})
          }))
        : project.scenes.length ? project.scenes : generatedScenes;
      const scenes = [];
      for (const [index, scene] of currentScenes.entries()) {
        const mediaId = expectedMediaId(index);
        let next = scene;
        if (mediaId && (!scene.media_id || rebuildImportedDraft || !project.scenes.length)) {
          next = { ...scene, media_id: mediaId, visual_prompt: `Selected gallery image ${index + 1}` };
        } else if (rebuildImportedDraft && !mediaId) {
          const { media_id: _drop, ...withoutMedia } = scene;
          next = { ...withoutMedia, visual_prompt: `Selected gallery image ${index + 1}` };
        }
        // Partner imports may only write picture slots; audio stays out of scenes.
        await assertScenePictureMediaId(integration.ownerId, project.id, next.media_id, options.media);
        scenes.push(next);
      }
      const storyboardChanged = scenes.length !== project.scenes.length || scenes.some((scene, index) => {
        const priorScene = project.scenes[index];
        return scene.media_id !== priorScene?.media_id
          || scene.caption !== priorScene?.caption
          || scene.visual_prompt !== priorScene?.visual_prompt;
      });
      if (!project.scenes.length || storyboardChanged) {
        try {
          project = await projects.command(integration.ownerId, {
            command_id: randomUUID(),
            project_id: project.id,
            base_revision: project.revision,
            client_timestamp: new Date().toISOString(),
            kind: "replace_storyboard",
            payload: { scenes }
          });
        } catch (error) {
          console.error("external import storyboard skipped", error instanceof Error ? error.message : error);
        }
      }
      mediaReport = {
        ...mediaReport,
        imported: importedMediaIds.length,
        dropped: Math.max(0, allowedMediaUrls.length - scenes.length)
      };
      if (draft.soundtrackRequested) {
        if (!draft.soundtrackUrl) {
          soundtrackReport = { imported: false, reason: "invalid_url" };
        } else if (!options.media) {
          soundtrackReport = { imported: false, reason: "download_failed" };
        } else {
          const soundtrackId = mediaIdForExternalImport(projectId, draft.soundtrackUrl);
          const soundtrackResult = await importExternalSoundtrack(
            integration.ownerId,
            projectId,
            soundtrackId,
            draft.soundtrackUrl,
            options.media.repository,
            options.media.store,
            integration.mediaOrigins,
            options.externalMediaRequest
          );
          soundtrackReport = {
            imported: soundtrackResult.imported,
            ...(soundtrackResult.reason ? { reason: soundtrackResult.reason } : {})
          };
          if (soundtrackResult.imported && soundtrackResult.mediaId) {
            try {
              project = await projects.command(integration.ownerId, {
                command_id: randomUUID(),
                project_id: project.id,
                base_revision: project.revision,
                client_timestamp: new Date().toISOString(),
                kind: "update_soundtrack",
                payload: {
                  soundtrack: {
                    kind: "upload",
                    media_id: soundtrackResult.mediaId,
                    bpm: draft.soundtrackBpm,
                    offset_ms: draft.soundtrackOffsetMs,
                    level: draft.soundtrackLevel
                  }
                }
              });
            } catch (error) {
              console.error("external soundtrack attach skipped", error instanceof Error ? error.message : error);
              soundtrackReport = { imported: false, reason: "download_failed" };
            }
          }
        }
      }
      await projects.bindHostImport(integration.ownerId, project.id, {
        externalId: draft.externalId,
        ...(storedNotifyUrl ? { notifyUrl: storedNotifyUrl } : {}),
        architecture: draft.architecture,
        media: mediaReport
      });
      await reply(project, !prior, importedMediaIds.length, allowedMediaUrls.length, mediaReport);
      if (allowedMediaUrls.length && importedMediaIds.length && options.media) {
        const media = options.media;
        void mapLimit(allowedMediaUrls, 2, async (url) => {
          const id = mediaIdForExternalImport(projectId, url);
          try {
            await importExternalMedia(
              integration.ownerId,
              projectId,
              id,
              url,
              media.repository,
              media.store,
              options.externalMediaRequest,
              undefined,
              integration.mediaOrigins
            );
          } catch (error) {
            console.error("external media import skipped", error instanceof Error ? error.message : error);
          }
        }).then(
          () => console.error("external import", draft.externalId, `${importedMediaIds.length}/${allowedMediaUrls.length}`),
          (error: unknown) => console.error("external import failed after reply", error instanceof Error ? error.message : error)
        );
      } else {
        console.error("external import", draft.externalId, `${importedMediaIds.length}/${allowedMediaUrls.length}`);
      }
    } catch (error) {
      if (response.headersSent) {
        console.error("external import failed after reply", error instanceof Error ? error.message : error);
        return;
      }
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      // After a valid token, always hand back a draft URL.
      try {
        const bound = await projects.findByExternalId(integration.ownerId, draft.externalId);
        const projectId = bound?.id ?? projectIdForExternalImport(integration.ownerId, draft.externalId);
        const prior = bound ?? await projects.get(integration.ownerId, projectId);
        const project = prior ?? await projects.create(integration.ownerId, draft.brief, projectId);
        console.error("external import salvaged", draft.externalId, error instanceof Error ? error.message : error);
        await reply(project, !prior, 0, 0, {
          requested: draft.mediaRequested,
          accepted: 0,
          imported: 0,
          skipped: mediaSkipped,
          dropped: 0
        });
      } catch (salvageError) {
        console.error("external import salvage failed", salvageError instanceof Error ? salvageError.message : salvageError);
        next(salvageError);
      }
    }
  });
  const ownerAuth = options.ownerAuth;
  if (ownerAuth) {
    const ownerAuthError = (response: express.Response, error: unknown, next: express.NextFunction) => {
      if (error instanceof SelfhostValidationError) {
        return response.status(400).json({ type: "validation", message: error.message });
      }
      if (error instanceof SetupClosedError) {
        return response.status(409).json({ type: "conflict", message: error.message });
      }
      if (error instanceof UnauthorizedError) {
        return response.status(401).json({ type: "unauthorized", message: error.message });
      }
      next(error);
    };
    app.get("/api/setup", async (_request, response, next) => {
      try {
        response.json({ needed: await ownerAuth.setupNeeded() });
      } catch (error) { next(error); }
    });
    app.post("/api/setup", async (request, response, next) => {
      try {
        response.status(201).json(await ownerAuth.setup(request.body));
      } catch (error) { ownerAuthError(response, error, next); }
    });
    app.post("/api/auth/login", async (request, response, next) => {
      try {
        response.json(await ownerAuth.login(request.body));
      } catch (error) { ownerAuthError(response, error, next); }
    });
  }
  app.use("/api", async (request, response, next) => {
    if (isAnonymousOwnerRoute(request)) return next();
    try {
      response.locals.ownerId = await identify(request.header("authorization"));
      next();
    } catch (error) {
      if (error instanceof UnauthorizedError) return response.status(401).json({ type: "unauthorized", message: error.message });
      if (error instanceof AccountUnavailableError) return response.status(403).json({ type: "forbidden", message: error.message });
      next(error);
    }
  });
  if (ownerAuth) {
    app.post("/api/auth/logout", async (request, response, next) => {
      try {
        await ownerAuth.logout(request.header("authorization"));
        response.status(204).end();
      } catch (error) { next(error); }
    });
  }
  mountCreateFlowRoutes(app, {
    pexelsCredentials: options.pexelsCredentials,
    falCredentials: options.falCredentials
  });
  const falUnavailable = (response: express.Response) => response.status(503).json({
    type: "provider_unavailable",
    message: "FAL connection is not enabled on this deployment."
  });
  const exactObject = (value: unknown, keys: string[]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const actual = Object.keys(value as Record<string, unknown>);
    return actual.length === keys.length && keys.every((key) => actual.includes(key));
  };
  const emptyBody = (value: unknown) => value === undefined || exactObject(value, []);
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const waitMediaReady = async (ownerId: string, projectId: string, assetId: string, timeoutMs = 60_000) => {
    if (!options.media) throw new Error("media is not configured");
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const asset = await options.media.repository.get(ownerId, projectId, assetId);
      if (asset?.state === "ready") return asset;
      if (asset && asset.state !== "admitted" && asset.state !== "inspecting") {
        throw new Error(`media ${assetId} ${asset.state}`);
      }
      await sleep(50);
    }
    throw new Error(`media ${assetId} still inspecting`);
  };
  const pexelsForOwner = async (media: MediaDependencies, ownerId: string) => {
    if (media.pexelsForOwner) return media.pexelsForOwner(ownerId);
    if (media.pexels) return media.pexels;
    throw new PexelsProviderError("unavailable");
  };
  const civitaiForOwner = async (media: MediaDependencies, ownerId: string, policy: CivitaiPolicy) => {
    if (media.civitaiForOwner) return media.civitaiForOwner(ownerId, policy);
    if (media.civitai) return media.civitai;
    throw new CivitaiProviderError("unavailable");
  };
  const civitaiSettingsForOwner = async (ownerId: string) => {
    if (options.civitaiSettings) return options.civitaiSettings.get(ownerId);
    return {
      ...defaultCivitaiOwnerSettings,
      allowedCreators: [...defaultCivitaiOwnerSettings.allowedCreators],
      serverMaxNsfwLevel: (options.civitaiPolicy ?? defaultCivitaiPolicy).nsfwLevel
    };
  };
  const civitaiHasKey = async (ownerId: string): Promise<boolean> => {
    if (!options.civitaiCredentials) return true;
    try {
      return (await options.civitaiCredentials.status(ownerId)).connected;
    } catch {
      return false;
    }
  };
  const civitaiKeylessLevel = (level: CivitaiNsfwLevel, hasKey: boolean): CivitaiNsfwLevel =>
    hasKey || civitaiLevelRank(level) <= civitaiLevelRank("Soft") ? level : "Soft";
  const civitaiPolicyForOwner = (
    settings: Awaited<ReturnType<typeof civitaiSettingsForOwner>>,
    level: CivitaiNsfwLevel
  ): CivitaiPolicy => ({
    ...(options.civitaiPolicy ?? defaultCivitaiPolicy),
    nsfwLevel: level,
    allowedCreators: settings.allowedCreators,
    minShortSide: settings.minShortSide
  });
  const composeDeps = (ownerId: string): ComposeOneDeps => ({
    projects,
    fillStock: options.media ? async (owner, projectId) => {
      const project = await projects.get(owner, projectId);
      if (!project) throw new Error("not found");
      const pexels = await pexelsForOwner(options.media!, owner);
      const used = new Set<number>();
      for (const scene of [...project.scenes].sort((left, right) => left.order - right.order)) {
        if (await sceneHoldsPicture(owner, projectId, scene.media_id, options.media)) continue;
        const hits = await pexels.search(scene.visual_prompt?.trim() || scene.caption.trim() || project.brief.purpose);
        const selected = hits.find((hit) => !used.has(hit.id));
        if (!selected) continue;
        used.add(selected.id);
        const asset = await pexels.copy(owner, projectId, selected, options.media!.repository, options.media!.store);
        const ready = await waitMediaReady(owner, projectId, asset.id);
        const latest = await projects.get(owner, projectId);
        const current = latest?.scenes.find((item) => item.id === scene.id);
        if (!latest || !current) continue;
        const duration = typeof ready.detected?.duration_ms === "number"
          ? Math.min(15_000, Math.max(500, Math.round(ready.detected.duration_ms)))
          : current.duration_ms;
        await projects.command(owner, {
          command_id: randomUUID(),
          project_id: projectId,
          base_revision: latest.revision,
          client_timestamp: new Date().toISOString(),
          kind: "update_scene",
          payload: { scene: { ...current, media_id: asset.id, duration_ms: duration } }
        });
      }
    } : undefined,
    requestRender: options.renders ? async (owner, projectId, kind) => {
      const project = await projects.get(owner, projectId);
      if (!project) throw new Error("not found");
      const frameCount = outputFrames(project.brief.frame).length;
      if (options.hostUsage) {
        const usage = await options.hostUsage.status(owner);
        const cost = (kind === "final" ? usage.costs.final : usage.costs.preview) * frameCount;
        if (usage.balance < cost) {
          const error = new QuotaExceededError();
          Object.assign(error, { type: "quota_exceeded" });
          throw error;
        }
      }
      const job = await options.renders!.create(owner, projectId, kind);
      if (!job) throw new Error("not found");
      const outputs = job.outputs?.length ? job.outputs : [job];
      if (options.hostUsage) {
        for (const output of outputs) {
          try {
            await options.hostUsage.consumeRender(owner, kind, output.jobId);
          } catch (error) {
            if (error instanceof QuotaExceededError) {
              await options.renders!.cancel(owner, output.jobId);
              Object.assign(error, { type: "quota_exceeded" });
            }
            throw error;
          }
        }
      }
      return { job_id: job.jobId, kind: job.kind, frames: acceptedFrames(job) };
    } : undefined,
    waitRender: options.renders ? async (owner, jobId) => {
      const deadline = Date.now() + 15 * 60_000;
      let lastEventId = "";
      let last = { phase: "queued" };
      const terminal = new Set(["complete", "cancelled", "failed"]);
      while (Date.now() < deadline) {
        const events = await options.renders!.events(owner, jobId, lastEventId || undefined);
        if (!events) throw new Error("not found");
        for (const event of events) {
          last = { phase: event.phase };
          lastEventId = event.eventId;
          if (terminal.has(event.phase)) return last;
        }
        await sleep(50);
      }
      throw new Error("render wait timed out");
    } : undefined,
    download: options.renders && options.media ? async (owner, jobId) => {
      const result = await options.renders!.result(owner, jobId);
      if (!result) throw new Error("not found");
      return {
        url: await options.media!.store.signedGet(result.objectKey),
        expires_at: new Date(Date.now() + 300_000).toISOString(),
        kind: result.kind
      };
    } : undefined,
    purge: async (owner, projectId) => {
      if (options.purgeProject) return options.purgeProject(owner, projectId);
      const deleted = await projects.delete(owner, projectId);
      return deleted ? { project_id: projectId, deleted: true, storage_failures: [] } : undefined;
    }
  });
  const pexelsHttpError = (error: unknown) => pexelsCredentialHttpError(error)
    ?? (error instanceof PexelsRequestError
      ? { status: 503, body: { type: "provider_unavailable", message: "Pexels could not be reached. Try again later." } }
      : undefined);
  const civitaiHttpError = (error: unknown) => civitaiCredentialHttpError(error)
    ?? (error instanceof CivitaiRequestError
      ? { status: 503, body: { type: "provider_unavailable", message: "Civitai could not be reached. Try again later." } }
      : undefined);
  app.get("/api/me/usage", async (_request, response, next) => {
    try {
      if (!options.hostUsage) return response.status(503).json({ type: "unavailable", message: "usage unavailable" });
      response.json(await options.hostUsage.status(String(response.locals.ownerId)));
    } catch (error) { next(error); }
  });
  app.get("/api/me/api-keys", async (_request, response, next) => {
    try {
      if (!options.apiKeys) return response.status(503).json({ type: "unavailable", message: "api keys unavailable" });
      response.json({ keys: await options.apiKeys.list(String(response.locals.ownerId)) });
    } catch (error) { next(error); }
  });
  app.post("/api/me/api-keys", async (request, response, next) => {
    try {
      if (!options.apiKeys) return response.status(503).json({ type: "unavailable", message: "api keys unavailable" });
      if (request.body !== undefined && request.body !== null
        && (typeof request.body !== "object" || Array.isArray(request.body)
          || Object.keys(request.body).some((key) => key !== "label"))) {
        return response.status(422).json({ type: "validation", message: "invalid label" });
      }
      const created = await options.apiKeys.create(
        String(response.locals.ownerId),
        (request.body as { label?: unknown } | undefined)?.label
      );
      response.status(201).json(created);
    } catch (error) {
      if (error instanceof ApiKeyValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.delete("/api/me/api-keys/:keyId", async (request, response, next) => {
    try {
      if (!options.apiKeys) return response.status(503).json({ type: "unavailable", message: "api keys unavailable" });
      const revoked = await options.apiKeys.revoke(String(response.locals.ownerId), request.params.keyId);
      if (!revoked) return response.status(404).json({ type: "not_found", message: "not found" });
      response.status(204).end();
    } catch (error) { next(error); }
  });
  app.get("/api/providers/fal/credential", async (_request, response, next) => {
    try {
      if (!options.falCredentials) return falUnavailable(response);
      response.json(await options.falCredentials.status(String(response.locals.ownerId)));
    } catch (error) { next(error); }
  });
  app.put("/api/providers/fal/credential", async (request, response, next) => {
    try {
      if (!options.falCredentials) return falUnavailable(response);
      if (!exactObject(request.body, ["api_key"])) {
        return response.status(422).json({ type: "validation", message: "Enter a valid FAL API key." });
      }
      response.json(await options.falCredentials.connect(
        String(response.locals.ownerId),
        (request.body as { api_key?: unknown }).api_key
      ));
    } catch (error) {
      const mapped = falCredentialHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/providers/fal/credential/test", async (request, response, next) => {
    try {
      if (!options.falCredentials) return falUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      response.json(await options.falCredentials.test(String(response.locals.ownerId)));
    } catch (error) {
      const mapped = falCredentialHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.delete("/api/providers/fal/credential", async (request, response, next) => {
    try {
      if (!options.falCredentials) return falUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      await options.falCredentials.disconnect(String(response.locals.ownerId));
      response.status(204).end();
    } catch (error) {
      const mapped = falCredentialHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  const pexelsUnavailable = (response: express.Response) => response.status(503).json({
    type: "provider_unavailable",
    message: "Pexels connection is not enabled on this deployment."
  });
  const civitaiUnavailable = (response: express.Response) => response.status(503).json({
    type: "provider_unavailable",
    message: "Civitai connection is not enabled on this deployment."
  });

  const falGenUnavailable = (response: import("express").Response) =>
    response.status(503).json({ type: "provider_unavailable", message: "FAL generation is not enabled on this deployment." });
  app.post("/api/projects/:projectId/scenes/:sceneId/fal/image-quotes", async (request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      if (!exactObject(request.body, ["prompt"])) {
        return response.status(422).json({ type: "validation", message: "invalid prompt" });
      }
      const job = await options.falGeneration.quoteImage(
        String(response.locals.ownerId),
        request.params.projectId,
        request.params.sceneId,
        (request.body as { prompt?: unknown }).prompt
      );
      response.status(201).json(job);
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/fal/speech-quotes", async (request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      if (!exactObject(request.body, ["prompt"])) {
        return response.status(422).json({ type: "validation", message: "invalid prompt" });
      }
      const job = await options.falGeneration.quoteSpeech(
        String(response.locals.ownerId),
        request.params.projectId,
        (request.body as { prompt?: unknown }).prompt
      );
      response.status(201).json(job);
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/scenes/:sceneId/fal/video-quotes", async (request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      if (!exactObject(request.body, ["source_media_id", "motion_prompt"])) {
        return response.status(422).json({ type: "validation", message: "invalid video quote" });
      }
      const body = request.body as { source_media_id?: unknown; motion_prompt?: unknown };
      const job = await options.falGeneration.quoteVideo(
        String(response.locals.ownerId),
        request.params.projectId,
        request.params.sceneId,
        body.source_media_id,
        body.motion_prompt
      );
      response.status(201).json(job);
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/generation-jobs/:jobId/confirm", async (request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      if (!exactObject(request.body, ["idempotency_key"])) {
        return response.status(422).json({ type: "validation", message: "invalid idempotency key" });
      }
      response.json(await options.falGeneration.confirm(
        String(response.locals.ownerId),
        request.params.jobId,
        (request.body as { idempotency_key?: unknown }).idempotency_key
      ));
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.get("/api/generation-jobs/:jobId", async (_request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      const job = await options.falGeneration.get(String(response.locals.ownerId), _request.params.jobId);
      if (!job) return response.status(404).json({ type: "not_found", message: "not found" });
      response.json(job);
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/generation-jobs/:jobId/cancel", async (request, response, next) => {
    try {
      if (!options.falGeneration) return falGenUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      response.json(await options.falGeneration.cancel(String(response.locals.ownerId), request.params.jobId));
    } catch (error) {
      const mapped = falGenerationHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  const photoCaptionsUnavailable = (response: express.Response) => response.status(503).json({
    type: "provider_unavailable",
    message: "FAL photo captions are not enabled on this deployment."
  });
  /**
   * Describe the photos the owner added, with the owner's own FAL key. Gate 0
   * holds: no managed AI, so no key means no read. The browser downscales first
   * and caches by file hash, so a retry never pays for the same photo twice.
   */
  app.post("/api/photo-captions", async (request, response, next) => {
    try {
      if (!options.photoCaptions) return photoCaptionsUnavailable(response);
      if (!exactObject(request.body, ["photos"])) {
        return response.status(422).json({ type: "validation", message: "Send the photos to describe." });
      }
      response.json(await options.photoCaptions.describePhotos(
        String(response.locals.ownerId),
        (request.body as { photos?: unknown }).photos
      ));
    } catch (error) {
      const mapped = photoCaptionHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.get("/api/providers/pexels/credential", async (_request, response, next) => {
    try {
      if (!options.pexelsCredentials) return pexelsUnavailable(response);
      response.json(await options.pexelsCredentials.status(String(response.locals.ownerId)));
    } catch (error) { next(error); }
  });
  app.put("/api/providers/pexels/credential", async (request, response, next) => {
    try {
      if (!options.pexelsCredentials) return pexelsUnavailable(response);
      if (!exactObject(request.body, ["api_key"])) {
        return response.status(422).json({ type: "validation", message: "Enter a valid Pexels API key." });
      }
      response.json(await options.pexelsCredentials.connect(
        String(response.locals.ownerId),
        (request.body as { api_key?: unknown }).api_key
      ));
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/providers/pexels/credential/test", async (request, response, next) => {
    try {
      if (!options.pexelsCredentials) return pexelsUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      response.json(await options.pexelsCredentials.test(String(response.locals.ownerId)));
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.delete("/api/providers/pexels/credential", async (request, response, next) => {
    try {
      if (!options.pexelsCredentials) return pexelsUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      await options.pexelsCredentials.disconnect(String(response.locals.ownerId));
      response.status(204).end();
    } catch (error) { next(error); }
  });
  app.get("/api/providers/civitai/credential", async (_request, response, next) => {
    try {
      if (!options.civitaiCredentials) return civitaiUnavailable(response);
      response.json(await options.civitaiCredentials.status(String(response.locals.ownerId)));
    } catch (error) { next(error); }
  });
  app.put("/api/providers/civitai/credential", async (request, response, next) => {
    try {
      if (!options.civitaiCredentials) return civitaiUnavailable(response);
      if (!exactObject(request.body, ["api_key"])) {
        return response.status(422).json({ type: "validation", message: "Enter a valid Civitai API key." });
      }
      response.json(await options.civitaiCredentials.connect(
        String(response.locals.ownerId),
        (request.body as { api_key?: unknown }).api_key
      ));
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/providers/civitai/credential/test", async (request, response, next) => {
    try {
      if (!options.civitaiCredentials) return civitaiUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      response.json(await options.civitaiCredentials.test(String(response.locals.ownerId)));
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.delete("/api/providers/civitai/credential", async (request, response, next) => {
    try {
      if (!options.civitaiCredentials) return civitaiUnavailable(response);
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      await options.civitaiCredentials.disconnect(String(response.locals.ownerId));
      response.status(204).end();
    } catch (error) { next(error); }
  });
  app.get("/api/providers/civitai/settings", async (_request, response, next) => {
    try {
      if (!options.civitaiSettings) return civitaiUnavailable(response);
      const settings = await options.civitaiSettings.get(String(response.locals.ownerId));
      response.json({
        max_nsfw_level: settings.maxNsfwLevel,
        allowed_creators: settings.allowedCreators,
        min_short_side: settings.minShortSide,
        videos_in_auto_fill: settings.videosInAutoFill,
        server_max_nsfw_level: settings.serverMaxNsfwLevel
      });
    } catch (error) {
      if (error instanceof CivitaiSettingsValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.put("/api/providers/civitai/settings", async (request, response, next) => {
    try {
      if (!options.civitaiSettings) return civitaiUnavailable(response);
      const settings = await options.civitaiSettings.update(String(response.locals.ownerId), request.body);
      response.json({
        max_nsfw_level: settings.maxNsfwLevel,
        allowed_creators: settings.allowedCreators,
        min_short_side: settings.minShortSide,
        videos_in_auto_fill: settings.videosInAutoFill,
        server_max_nsfw_level: settings.serverMaxNsfwLevel
      });
    } catch (error) {
      if (error instanceof CivitaiSettingsValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.get("/api/projects", async (_request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      response.json({ projects: await projects.list(ownerId) });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/projects/:projectId", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      const body: {
        project: typeof project;
        concepts?: ReturnType<typeof conceptsFor>;
        voice_status: SpokenVoiceStatus;
      } = { project, voice_status: studioVoiceStatus(ownerId, project) };
      if (project.scenes.length === 0) body.concepts = conceptsFor(project.brief);
      response.json(body);
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/projects/:projectId/spoken-narration", async (request, response, next) => {
    try {
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      const audio = options.spokenAudio
        ?? (options.media ? spokenAudioFromMedia(options.media.repository, options.media.store) : undefined);
      if (!audio) {
        return response.status(503).json({ type: "unavailable", message: "Spoken narration is not enabled on this deployment." });
      }
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      const result = await narrationRun(ownerId, project, audio);
      response.json({ ...result, voice_status: narrationStatus(result.project) });
    } catch (error) {
      if (error instanceof SpokenVoiceUnavailableError) {
        return response.status(409).json({
          type: "fal_not_connected",
          message: "Connect your FAL API key in Settings to play spoken lines."
        });
      }
      // A provider hiccup (queue timeout, refused download) is not a broken studio:
      // the stills stay playable and the host asks again for the voice.
      const voiceReason = spokenVoiceReasonFromError(error);
      if (voiceReason && (error instanceof FalImageError || error instanceof FalProviderError)) {
        const ownerId = String(response.locals.ownerId);
        const current = await projects.get(ownerId, request.params.projectId);
        if (current) {
          reportNarrationFailure(ownerId, current, error);
          return response.status(200).json({
            project: current,
            generated: 0,
            voice_status: spokenVoiceStatus(current, voiceReason)
          });
        }
      }
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.get("/api/projects/:projectId/check", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      const audio = options.spokenAudio
        ?? (options.media ? spokenAudioFromMedia(options.media.repository, options.media.store) : undefined);
      const facts = await checkFactsFor(ownerId, project, {
        media: options.media?.repository,
        spokenAudio: audio
      });
      response.json(checkProject(project, facts));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/projects/:projectId", async (request, response, next) => {
    try {
      if (!emptyBody(request.body)) {
        return response.status(422).json({ type: "validation", message: "This request does not accept fields." });
      }
      const ownerId = String(response.locals.ownerId);
      const projectId = request.params.projectId;
      if (options.purgeProject) {
        const result = await options.purgeProject(ownerId, projectId);
        if (!result) return response.status(404).json({ type: "not_found", message: "not found" });
        return response.json(result);
      }
      const deleted = await projects.delete(ownerId, projectId);
      if (!deleted) return response.status(404).json({ type: "not_found", message: "not found" });
      response.json({ project_id: projectId, deleted: true, storage_failures: [] });
    } catch (error) {
      if (error instanceof ProjectBusyError) {
        return response.status(409).json({ type: "conflict", message: error.message });
      }
      next(error);
    }
  });
  app.post("/api/compose", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const brief = projectBrief(request.body);
      const body = request.body && typeof request.body === "object" && !Array.isArray(request.body)
        ? request.body as Record<string, unknown>
        : {};
      const render = body.render === "final" ? "final" : body.render === "none" ? "none" : "preview";
      const result = await composeOne(composeDeps(ownerId), ownerId, {
        purpose: brief.purpose,
        audience: brief.audience,
        tone: brief.tone,
        fillStock: body.fill_stock === true || body.fillStock === true,
        render
      });
      response.status(201).json(result);
    } catch (error) {
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      if (error instanceof QuotaExceededError) {
        return response.status(402).json({ type: "quota_exceeded", message: error.message });
      }
      next(error);
    }
  });
  app.post("/api/batches", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return response.status(422).json({ type: "validation", message: "invalid batch" });
      }
      const rawItems = Array.isArray((body as { items?: unknown }).items)
        ? (body as { items: unknown[] }).items
        : undefined;
      if (!rawItems?.length) {
        return response.status(422).json({ type: "validation", message: "Batch has no items" });
      }
      const items = rawItems.map((item) => {
        const brief = projectBrief(item);
        const row = item && typeof item === "object" && !Array.isArray(item)
          ? item as Record<string, unknown>
          : {};
        return {
          purpose: brief.purpose,
          audience: brief.audience,
          tone: brief.tone,
          fillStock: row.fill_stock === true || row.fillStock === true
        };
      });
      const render = (body as { render?: unknown }).render === "preview" ? "preview" : "final";
      const result = await runBatch(composeDeps(ownerId), ownerId, items, {
        render,
        keepOnFailure: (body as { keep_on_failure?: unknown }).keep_on_failure === true,
        failFast: (body as { fail_fast?: unknown }).fail_fast === true
      });
      response.status(result.ok ? 200 : 207).json(result);
    } catch (error) {
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      if (error instanceof QuotaExceededError) {
        return response.status(402).json({ type: "quota_exceeded", message: error.message });
      }
      next(error);
    }
  });
  app.post("/api/projects", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const brief = projectBrief(request.body);
      const project = await projects.create(ownerId, brief);
      response.status(201).json({ project, concepts: conceptsFor(project.brief) });
    } catch (error) {
      if (error instanceof ValidationError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.post("/api/projects/:projectId/commands", async (request, response, next) => {
    const ownerId = String(response.locals.ownerId);
    try {
      const command = commandEnvelope(request.body, request.params.projectId);
      await assertReadySceneMedia(ownerId, command, options.media);
      response.json(await projects.command(ownerId, command));
    } catch (error) {
      if (error instanceof ConflictError) {
        return response.status(409).json({
          type: "conflict",
          message: error.message,
          authoritative_snapshot: error.authoritativeSnapshot
        });
      }
      if (error instanceof NotFoundError) return response.status(404).json({ type: "not_found", message: error.message });
      if (error instanceof ValidationError) return response.status(422).json({ type: "validation", message: error.message });
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/uploads", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      if (!await projects.get(ownerId, request.params.projectId)) {
        return response.status(404).json({ type: "not_found", message: "not found" });
      }
      const declaredType = String(request.body?.content_type ?? "");
      const maxBytes = Number(request.body?.bytes);
      if (!allowedMediaTypes.has(declaredType) && !allowedAudioTypes.has(declaredType)
        || !Number.isInteger(maxBytes)
        || maxBytes <= 0
        || maxBytes > maximumMediaBytes) {
        return response.status(422).json({ type: "validation", message: "upload declaration rejected" });
      }
      const id = randomUUID();
      const quarantineObjectKey = `projects/${request.params.projectId}/media-quarantine/${id}`;
      await options.media.repository.insert({
        id,
        ownerId,
        projectId: request.params.projectId,
        quarantineObjectKey,
        state: "admitted",
        declaredType,
        maxBytes
      });
      response.status(201).json({
        asset_id: id,
        method: "PUT",
        upload_url: await options.media.store.signedPut(quarantineObjectKey, declaredType, maxBytes),
        expires_in_seconds: 300
      });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/:assetId/complete", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const asset = await options.media.repository.get(ownerId, request.params.projectId, request.params.assetId);
      if (!asset) return response.status(404).json({ type: "not_found", message: "not found" });
      if (!await options.media.store.exists(asset.quarantineObjectKey)) {
        return response.status(404).json({ type: "not_found", message: "upload missing" });
      }
      if (allowedAudioTypes.has(asset.declaredType)) {
        const ready = await sealUploadedAudio(ownerId, request.params.projectId, asset, options.media.store, options.media.repository);
        const previewUrl = ready.sealedObjectKey ? await options.media.store.signedGet(ready.sealedObjectKey) : undefined;
        return response.json(sceneMediaView(ready, previewUrl));
      }
      if (!await options.media.repository.completeAdmission(ownerId, request.params.projectId, asset.id)) {
        return response.status(409).json({ type: "conflict", message: "media is not admissible" });
      }
      response.status(202).json({ asset_id: asset.id, state: "inspecting" });
    } catch (error) {
      if (error instanceof ExternalMediaImportError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  /**
   * Ready media already in this project. Studio fills empty scenes from it
   * before asking a stock provider, so the owner's own photos come first.
   */
  app.get("/api/projects/:projectId/media", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      if (!await projects.get(ownerId, request.params.projectId)) {
        return response.status(404).json({ type: "not_found", message: "not found" });
      }
      const assets = await options.media.repository.listReady(ownerId, request.params.projectId);
      response.json({ media: assets.map((asset) => sceneMediaView(asset)) });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/projects/:projectId/media/:assetId", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const asset = await options.media.repository.get(ownerId, request.params.projectId, request.params.assetId);
      if (!asset) return response.status(404).json({ type: "not_found", message: "not found" });
      const previewUrl = asset.state === "ready" && asset.sealedObjectKey
        ? await options.media.store.signedGet(asset.sealedObjectKey)
        : undefined;
      response.json(sceneMediaView(asset, previewUrl));
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/music/search", async (request, response, next) => {
    try {
      let query: string;
      try {
        query = musicSearchQuery(request.query.q);
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid music query"
        });
      }
      response.json({ results: searchMixkitCatalog(query).map(publicMixkitTrack) });
    } catch (error) {
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/music", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      if (!await projects.get(ownerId, request.params.projectId)) {
        return response.status(404).json({ type: "not_found", message: "not found" });
      }
      const track = mixkitTrackById((request.body as { mixkit_id?: unknown } | null)?.mixkit_id);
      if (!track) {
        return response.status(422).json({ type: "validation", message: "licensed track not in catalog" });
      }
      const asset = await importMixkitTrack(
        ownerId,
        request.params.projectId,
        track,
        options.media.store,
        options.media.repository
      );
      const previewUrl = asset.sealedObjectKey ? await options.media.store.signedGet(asset.sealedObjectKey) : undefined;
      response.json(sceneMediaView(asset, previewUrl));
    } catch (error) {
      if (error instanceof ExternalMediaImportError) {
        return response.status(422).json({ type: "validation", message: error.message });
      }
      next(error);
    }
  });
  app.get("/api/pexels/search", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      let query: string;
      try {
        query = pexelsQuery(request.query.q);
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid Pexels query"
        });
      }
      const ownerId = String(response.locals.ownerId);
      const orientation = request.query.orientation === "landscape" ? "landscape" : "portrait";
      const intent = await resolveSceneStockIntent(query);
      const results = rankPexelsResults(
        await (await pexelsForOwner(options.media, ownerId)).search(query, orientation),
        intent.intent_tokens,
        query
      );
      response.json({
        results: results.map(({ sourceUrl: _sourceUrl, contentType: _contentType, fit, ...result }) => ({
          ...result,
          fit
        }))
      });
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/pexels", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      if (!await projects.get(ownerId, request.params.projectId)) {
        return response.status(404).json({ type: "not_found", message: "not found" });
      }
      let query: string;
      try {
        query = pexelsQuery(request.body?.query);
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid Pexels query"
        });
      }
      const pexelsId = Number(request.body?.pexels_id);
      const pexels = await pexelsForOwner(options.media, ownerId);
      const selected = (await pexels.search(query)).find(({ id }) => id === pexelsId);
      if (!selected) return response.status(404).json({ type: "not_found", message: "Pexels result unavailable" });
      const asset = await pexels.copy(
        ownerId,
        request.params.projectId,
        selected,
        options.media.repository,
        options.media.store
      );
      response.status(201).json({ asset: sceneMediaView(asset) });
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/pexels/auto", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      const description = request.body?.description === undefined
        ? project.brief.purpose
        : projectBrief({ purpose: request.body.description }).purpose;

      const pexels = await pexelsForOwner(options.media, ownerId);
      const orientation = pexelsOrientation(project.brief.architecture);
      const intent = await resolveSceneStockIntent(
        description,
        undefined,
        undefined,
        project.brief.architecture,
        project.brief.media_glance
      );
      let selected: Awaited<ReturnType<PexelsClient["search"]>>[number] & { fit?: number } | undefined;
      let matchedQuery = "";
      let bestFit = -1;
      for (const query of intent.stock_queries) {
        const hits = rankPexelsResults(await pexels.search(query, orientation), intent.intent_tokens, query);
        for (const hit of hits) {
          if (hit.fit > bestFit) {
            selected = hit;
            matchedQuery = query;
            bestFit = hit.fit;
          }
        }
        if (bestFit >= 60) break;
      }
      if (!selected) {
        return response.status(404).json({
          type: "not_found",
          message: "No licensed stock matched this description"
        });
      }

      const asset = await pexels.copy(
        ownerId,
        request.params.projectId,
        selected,
        options.media.repository,
        options.media.store
      );
      const { sourceUrl: _sourceUrl, contentType: _contentType, ...match } = selected;
      response.status(201).json({
        asset: sceneMediaView(asset),
        match,
        query: matchedQuery,
        fit: selected.fit
      });
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/pexels/storyboard", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      if (!project.scenes.length) {
        return response.status(422).json({ type: "validation", message: "storyboard has no scenes" });
      }
      const exclude = new Set<number>();
      if (request.body && typeof request.body === "object" && !Array.isArray(request.body)
        && Array.isArray((request.body as { exclude_pexels_ids?: unknown }).exclude_pexels_ids)) {
        for (const id of (request.body as { exclude_pexels_ids: unknown[] }).exclude_pexels_ids) {
          if (Number.isInteger(id) && Number(id) > 0) exclude.add(Number(id));
        }
      }
      const pexels = await pexelsForOwner(options.media, ownerId);
      const usedPexelsIds = new Set(exclude);
      const results: Array<{
        scene_id: string;
        state: "matched" | "no_result" | "skipped";
        asset?: ReturnType<typeof sceneMediaView>;
        match?: Omit<Awaited<ReturnType<PexelsClient["search"]>>[number], "sourceUrl" | "contentType"> & { fit?: number };
        query?: string;
        fit?: number;
        message?: string;
      }> = [];
      const orientation = pexelsOrientation(project.brief.architecture);
      // Sequential on purpose: uniqueness across scenes depends on prior picks.
      // "Has media" means a ready picture; an audio take does not fill the slot.
      for (const scene of [...project.scenes].sort((a, b) => a.order - b.order)) {
        if (await sceneHoldsPicture(ownerId, request.params.projectId, scene.media_id, options.media)) {
          results.push({ scene_id: scene.id, state: "skipped", message: "scene already has media" });
          continue;
        }
        if (!sceneUsesStock(scene)) {
          results.push({ scene_id: scene.id, state: "skipped", message: "mix scene uses generated media" });
          continue;
        }
        const description = scene.visual_prompt?.trim() || scene.caption.trim() || project.brief.purpose;
        const intent = await resolveSceneStockIntent(
          project.brief.purpose,
          scene.caption,
          scene.visual_prompt,
          project.brief.architecture,
          project.brief.media_glance
        );
        let selected: Awaited<ReturnType<PexelsClient["search"]>>[number] & { fit?: number } | undefined;
        let matchedQuery = "";
        let bestFit = -1;
        let fallback: Awaited<ReturnType<PexelsClient["search"]>>[number] & { fit?: number } | undefined;
        let fallbackQuery = "";
        for (const query of intent.stock_queries) {
          const hits = rankPexelsResults(await pexels.search(query, orientation), intent.intent_tokens, query);
          for (const hit of hits) {
            if (usedPexelsIds.has(hit.id)) continue;
            if (!fallback) {
              fallback = hit;
              fallbackQuery = query;
            }
            if (hit.fit > bestFit) {
              selected = hit;
              matchedQuery = query;
              bestFit = hit.fit;
            }
          }
          if (bestFit >= 60) break;
        }
        selected ??= fallback;
        matchedQuery ||= fallbackQuery;
        if (!selected) {
          results.push({
            scene_id: scene.id,
            state: "no_result",
            message: "No licensed stock matched this scene"
          });
          continue;
        }
        usedPexelsIds.add(selected.id);
        const asset = await pexels.copy(
          ownerId,
          request.params.projectId,
          selected,
          options.media.repository,
          options.media.store
        );
        const { sourceUrl: _sourceUrl, contentType: _contentType, ...match } = selected;
        results.push({
          scene_id: scene.id,
          state: "matched",
          asset: sceneMediaView(asset),
          match,
          query: matchedQuery,
          fit: selected.fit
        });
      }
      response.status(200).json({ results });
    } catch (error) {
      const mapped = pexelsHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/scenes/:sceneId/media/pexels/feedback", async (request, response, next) => {
    try {
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      if (!project.scenes.some(({ id }) => id === request.params.sceneId)) {
        return response.status(404).json({ type: "not_found", message: "not found" });
      }
      const body = request.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return response.status(422).json({ type: "validation", message: "invalid stock feedback" });
      }
      const query = typeof body.query === "string" ? body.query.trim() : "";
      const chosen = Number(body.pexels_id);
      if (!query || query.length > 100 || !Number.isInteger(chosen) || chosen <= 0) {
        return response.status(422).json({ type: "validation", message: "invalid stock feedback" });
      }
      const fit = Number(body.fit);
      const candidates = Array.isArray(body.candidates)
        ? body.candidates.flatMap((item: unknown) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return [];
            const row = item as Record<string, unknown>;
            const id = Number(row.id);
            if (!Number.isInteger(id) || id <= 0) return [];
            const candidateFit = Number(row.fit);
            return [{
              id,
              ...(Number.isFinite(candidateFit) ? { fit: Math.min(100, Math.max(0, Math.round(candidateFit))) } : {})
            }];
          }).slice(0, 12)
        : undefined;
      logStockPickFeedback(ownerId, project.id, {
        scene_id: request.params.sceneId,
        query,
        chosen_pexels_id: chosen,
        ...(Number.isFinite(fit) ? { fit: Math.min(100, Math.max(0, Math.round(fit))) } : {}),
        ...(candidates?.length ? { candidates } : {})
      });
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/civitai/search", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      let query: string;
      let username: string | undefined;
      let sort: CivitaiSort;
      let period: CivitaiPeriod;
      let limit: number;
      try {
        query = civitaiQuery(request.query.q);
        username = civitaiUsername(request.query.username);
        sort = civitaiSortValue(request.query.sort);
        period = civitaiPeriodValue(request.query.period);
        limit = civitaiLimitValue(request.query.limit);
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid Civitai query"
        });
      }
      const modelId = request.query.model_id === undefined ? undefined : Number(request.query.model_id);
      if (modelId !== undefined && (!Number.isInteger(modelId) || modelId <= 0)) {
        return response.status(422).json({ type: "validation", message: "invalid Civitai model" });
      }
      const settings = await civitaiSettingsForOwner(ownerId);
      const hasKey = await civitaiHasKey(ownerId);
      let requestedLevel: CivitaiNsfwLevel;
      try {
        requestedLevel = civitaiNsfwLevel(request.query.nsfw, civitaiKeylessLevel(settings.maxNsfwLevel, hasKey));
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid Civitai NSFW level"
        });
      }
      if (civitaiLevelRank(requestedLevel) > civitaiLevelRank(settings.maxNsfwLevel)) {
        return response.status(422).json({ type: "validation", message: "Civitai NSFW level exceeds your setting" });
      }
      const orientation = request.query.orientation === "landscape" ? "landscape" : "portrait";
      const mediaType = request.query.media_type === "video" ? "video" as const : "image" as const;
      const cursor = typeof request.query.cursor === "string" ? request.query.cursor : undefined;
      const policy = civitaiPolicyForOwner(settings, requestedLevel);
      const client = await civitaiForOwner(options.media, ownerId, policy);
      const page = await client.search({
        ...(query ? { query } : {}),
        ...(username ? { username } : {}),
        sort,
        period,
        limit,
        orientation,
        mediaType,
        ...(cursor ? { cursor } : {}),
        ...(modelId ? { modelId } : {})
      });
      const intent = query ? await resolveSceneStockIntent(query) : { intent_tokens: [] as string[] };
      const ranked = await rankCivitaiResults(page.results, intent.intent_tokens, query);
      response.json({
        results: ranked.map(({ sourceUrl: _sourceUrl, prompt: _prompt, ...result }) => result),
        nsfw_level: requestedLevel,
        ...(page.nextCursor ? { next_cursor: page.nextCursor } : {}),
        ...(page.modelId ? { model_id: page.modelId } : {})
      });
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/civitai", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      let query: string;
      try {
        query = civitaiQuery(request.body?.query);
      } catch (error) {
        return response.status(422).json({
          type: "validation",
          message: error instanceof Error ? error.message : "invalid Civitai query"
        });
      }
      const civitaiId = Number(request.body?.civitai_id);
      if (!Number.isInteger(civitaiId) || civitaiId <= 0) {
        return response.status(422).json({ type: "validation", message: "invalid Civitai result" });
      }
      const orientation = pexelsOrientation(project.brief.architecture);
      const civitaiMediaType = request.body?.media_type === "video" ? "video" as const : "image" as const;
      const settings = await civitaiSettingsForOwner(ownerId);
      const hasKey = await civitaiHasKey(ownerId);
      const policy = civitaiPolicyForOwner(settings, civitaiKeylessLevel(settings.maxNsfwLevel, hasKey));
      const client = await civitaiForOwner(options.media, ownerId, policy);
      const selected = await client.imageById(civitaiId, orientation, civitaiMediaType)
        ?? (await client.search({ query, orientation, mediaType: civitaiMediaType })).results.find(({ id }) => id === civitaiId);
      if (!selected) return response.status(404).json({ type: "not_found", message: "Civitai result unavailable" });
      const asset = await client.copy(
        ownerId,
        request.params.projectId,
        selected,
        options.media.repository,
        options.media.store
      );
      response.status(201).json({ asset: sceneMediaView(asset) });
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/civitai/auto", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      const description = request.body?.description === undefined
        ? project.brief.purpose
        : projectBrief({ purpose: request.body.description }).purpose;
      const settings = await civitaiSettingsForOwner(ownerId);
      const hasKey = await civitaiHasKey(ownerId);
      const policy = civitaiPolicyForOwner(settings, civitaiKeylessLevel(settings.maxNsfwLevel, hasKey));
      const client = await civitaiForOwner(options.media, ownerId, policy);
      const orientation = pexelsOrientation(project.brief.architecture);
      const intent = await resolveSceneStockIntent(
        description,
        undefined,
        undefined,
        project.brief.architecture,
        project.brief.media_glance
      );
      const pick = await pickCivitaiCandidate(
        client,
        intent.stock_queries,
        intent.intent_tokens,
        orientation,
        new Set()
      );
      if (!pick) {
        return response.status(404).json({ type: "not_found", message: "No safe Civitai image matched this description" });
      }
      const asset = await client.copy(
        ownerId,
        request.params.projectId,
        pick.candidate,
        options.media.repository,
        options.media.store
      );
      const { sourceUrl: _sourceUrl, prompt: _prompt, ...match } = pick.candidate;
      response.status(201).json({
        asset: sceneMediaView(asset),
        match,
        query: pick.query,
        fit: pick.fit
      });
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/media/civitai/storyboard", async (request, response, next) => {
    try {
      if (!options.media) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      if (!project.scenes.length) {
        return response.status(422).json({ type: "validation", message: "storyboard has no scenes" });
      }
      const exclude = new Set<number>();
      if (request.body && typeof request.body === "object" && !Array.isArray(request.body)
        && Array.isArray((request.body as { exclude_civitai_ids?: unknown }).exclude_civitai_ids)) {
        for (const id of (request.body as { exclude_civitai_ids: unknown[] }).exclude_civitai_ids) {
          if (Number.isInteger(id) && Number(id) > 0) exclude.add(Number(id));
        }
      }
      const settings = await civitaiSettingsForOwner(ownerId);
      const hasKey = await civitaiHasKey(ownerId);
      const policy = civitaiPolicyForOwner(settings, civitaiKeylessLevel(settings.maxNsfwLevel, hasKey));
      const client = await civitaiForOwner(options.media, ownerId, policy);
      const usedCivitaiIds = new Set(exclude);
      const results: Array<{
        scene_id: string;
        state: "matched" | "no_result" | "skipped";
        asset?: ReturnType<typeof sceneMediaView>;
        match?: Omit<Awaited<ReturnType<CivitaiClient["search"]>>["results"][number], "sourceUrl" | "prompt"> & { fit?: number };
        query?: string;
        fit?: number;
        message?: string;
      }> = [];
      const orientation = pexelsOrientation(project.brief.architecture);
      // Picture slots only: audio media_id does not count as filled.
      for (const scene of [...project.scenes].sort((a, b) => a.order - b.order)) {
        if (await sceneHoldsPicture(ownerId, request.params.projectId, scene.media_id, options.media)) {
          results.push({ scene_id: scene.id, state: "skipped", message: "scene already has media" });
          continue;
        }
        if (!sceneUsesStock(scene)) {
          results.push({ scene_id: scene.id, state: "skipped", message: "mix scene uses generated media" });
          continue;
        }
        const intent = await resolveSceneStockIntent(
          project.brief.purpose,
          scene.caption,
          scene.visual_prompt,
          project.brief.architecture,
          project.brief.media_glance
        );
        const pick = await pickCivitaiCandidate(
          client,
          intent.stock_queries,
          intent.intent_tokens,
          orientation,
          usedCivitaiIds
        );
        if (!pick) {
          results.push({ scene_id: scene.id, state: "no_result", message: "No safe Civitai image matched this scene" });
          continue;
        }
        usedCivitaiIds.add(pick.candidate.id);
        const asset = await client.copy(
          ownerId,
          request.params.projectId,
          pick.candidate,
          options.media.repository,
          options.media.store
        );
        const { sourceUrl: _sourceUrl, prompt: _prompt, ...match } = pick.candidate;
        results.push({
          scene_id: scene.id,
          state: "matched",
          asset: sceneMediaView(asset),
          match: { ...match, fit: pick.fit },
          query: pick.query,
          fit: pick.fit
        });
      }
      response.status(200).json({ results });
    } catch (error) {
      const mapped = civitaiHttpError(error);
      if (mapped) return response.status(mapped.status).json(mapped.body);
      next(error);
    }
  });
  app.post("/api/projects/:projectId/render", async (request, response, next) => {
    try {
      if (!options.renders) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)
        || !["preview", "final"].includes(String(request.body.kind))) {
        return response.status(422).json({ type: "validation", message: "invalid render kind" });
      }
      const allowedKeys = new Set(["kind", "notify_url", "notifyUrl", "external_id", "externalId"]);
      if (Object.keys(request.body).some((key) => !allowedKeys.has(key))) {
        return response.status(422).json({ type: "validation", message: "invalid render kind" });
      }
      const kind = request.body.kind as RenderKind;
      const enqueue: RenderEnqueueOptions = {};
      const notifyRaw = request.body.notify_url ?? request.body.notifyUrl;
      if (notifyRaw !== undefined && notifyRaw !== null && notifyRaw !== "") {
        if (!options.renderNotify) {
          return response.status(422).json({ type: "validation", message: "notify_url is not configured" });
        }
        const notifyUrl = parseNotifyUrl(notifyRaw, options.renderNotify.origins);
        if (!notifyUrl) {
          return response.status(422).json({ type: "validation", message: "invalid notify_url" });
        }
        enqueue.notifyUrl = notifyUrl;
      }
      const externalRaw = request.body.external_id ?? request.body.externalId;
      if (typeof externalRaw === "string" && externalRaw.trim()) {
        enqueue.externalId = externalRaw.trim().slice(0, 128);
      }
      const project = await projects.get(ownerId, request.params.projectId);
      if (!project) return response.status(404).json({ type: "not_found", message: "not found" });
      if (spokenMixKey(project.scenes) && !spokenNarrationReady(project)) {
        const voice_status = studioVoiceStatus(ownerId, project);
        return response.status(422).json({
          type: "voice_not_ready",
          message: "Narration is not ready for this cut. Wait for voice_status.ready, or remove the voice.",
          voice_status
        });
      }
      const frameCount = outputFrames(project.brief.frame).length;
      if (options.hostUsage) {
        const usage = await options.hostUsage.status(ownerId);
        const cost = (kind === "final" ? usage.costs.final : usage.costs.preview) * frameCount;
        if (usage.balance < cost) {
          return response.status(402).json({
            type: "quota_exceeded",
            message: "host usage quota exceeded",
            unit: usage.unit,
            balance: usage.balance,
            required: cost
          });
        }
      }
      const job = await options.renders.create(ownerId, request.params.projectId, kind, enqueue);
      if (!job) return response.status(404).json({ type: "not_found", message: "not found" });
      const outputs = job.outputs?.length ? job.outputs : [job];
      if (options.hostUsage) {
        for (const output of outputs) {
          try {
            await options.hostUsage.consumeRender(ownerId, kind, output.jobId);
          } catch (error) {
            if (error instanceof QuotaExceededError) {
              await options.renders.cancel(ownerId, output.jobId);
              return response.status(402).json({
                type: "quota_exceeded",
                message: "host usage quota exceeded"
              });
            }
            throw error;
          }
        }
      }
      response.status(202).json({
        job_id: job.jobId,
        project_id: job.projectId,
        revision: job.revision,
        kind: job.kind,
        state: job.state,
        frames: acceptedFrames(job)
      });
    } catch (error) {
      if (error instanceof RenderCapacityError) {
        return response.status(429).json({
          type: "render_capacity",
          message: "Finish or cancel an existing render before starting another."
        });
      }
      if (error instanceof RenderInputIncompleteError) {
        return response.status(422).json({
          type: "render_input_incomplete",
          message: error.message
        });
      }
      next(error);
    }
  });
  app.post("/api/render-jobs/:jobId/cancel", async (request, response, next) => {
    try {
      if (!options.renders) return response.status(503).json({ type: "unavailable" });
      const job = await options.renders.cancel(String(response.locals.ownerId), request.params.jobId);
      if (!job) return response.status(404).json({ type: "not_found", message: "not found" });
      response.json({ job_id: job.jobId, state: job.state });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/render-jobs/:jobId/events", async (request, response, next) => {
    try {
      if (!options.renders) return response.status(503).json({ type: "unavailable" });
      const ownerId = String(response.locals.ownerId);
      const jobId = request.params.jobId;
      let lastEventId = request.header("last-event-id") ?? "";
      const first = await options.renders.events(ownerId, jobId, lastEventId || undefined);
      if (!first) return response.status(404).json({ type: "not_found", message: "not found" });

      // ponytail: DB poll every 500ms while SSE open; ceiling 15m. Upgrade: LISTEN/NOTIFY.
      const terminal = new Set(["complete", "cancelled", "failed"]);
      response.setHeader("content-type", "text/event-stream");
      response.setHeader("cache-control", "no-cache");
      response.setHeader("connection", "keep-alive");

      let closed = false;
      request.on("close", () => {
        closed = true;
      });

      const writeEvents = (events: Array<{ eventId: string; phase: string; percent: number }>) => {
        for (const event of events) {
          response.write(`id: ${event.eventId}\nevent: progress\ndata: ${JSON.stringify({
            job_id: jobId,
            event_id: event.eventId,
            phase: event.phase,
            percent: event.percent
          })}\n\n`);
          lastEventId = event.eventId;
          if (terminal.has(event.phase)) return true;
        }
        return false;
      };

      if (writeEvents(first)) {
        response.end();
        return;
      }

      const deadline = Date.now() + 15 * 60_000;
      while (!closed && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        if (closed) break;
        const events = await options.renders.events(ownerId, jobId, lastEventId || undefined);
        if (!events) break;
        if (writeEvents(events)) {
          response.end();
          return;
        }
      }
      response.end();
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/render-jobs/:jobId/download", async (request, response, next) => {
    try {
      if (!options.renders || !options.media) return response.status(503).json({ type: "unavailable" });
      const result = await options.renders.result(String(response.locals.ownerId), request.params.jobId);
      if (!result) return response.status(404).json({ type: "not_found", message: "not found" });
      response.json({
        url: await options.media.store.signedGet(result.objectKey),
        expires_at: new Date(Date.now() + 300_000).toISOString(),
        kind: result.kind,
        stale: result.stale,
        metadata: Object.fromEntries(Object.entries(result.metadata).filter(([key, value]) =>
          ["width", "height", "duration_ms", "video_codec", "pixel_format", "audio_codec", "audio_channels", "audio_status", "scene_count", "revision"].includes(key)
          && (["string", "number", "boolean"].includes(typeof value) || value === null)))
      });
    } catch (error) {
      next(error);
    }
  });
  app.get("/api/download/:jobId", async (request, response, next) => {
    try {
      if (!options.renders || !options.media) return response.status(503).json({ type: "unavailable" });
      const result = await options.renders.result(String(response.locals.ownerId), request.params.jobId);
      if (!result) return response.status(404).json({ type: "not_found", message: "not found" });
      response.redirect(303, await options.media.store.signedGet(result.objectKey));
    } catch (error) { next(error); }
  });
  return app;
}

function acceptedFrames(job: RenderJobRecord): Array<{ frame: "reel" | "desktop"; job_id: string }> {
  const outputs = job.outputs?.length ? job.outputs : [job];
  return outputs.flatMap((output) => {
    if (!output?.jobId) return [];
    const width = output.renderProfile?.width;
    const height = output.renderProfile?.height;
    const frame = typeof width === "number" && typeof height === "number" && width > height ? "desktop" : "reel";
    return [{ frame, job_id: output.jobId }];
  });
}

export function createApp(options: AppOptions) {
  return buildApp(options, (authorization) =>
    authenticateBearer(
      authorization,
      options.authConfig,
      options.accountState,
      options.ensureUser,
      options.accessPolicy,
      options.apiKeyLookup ?? (options.apiKeys
        ? (token) => options.apiKeys!.ownerIdForToken(token)
        : undefined)
    ));
}

export function createTestApp(options: TestAppOptions = {}) {
  const ownerId = options.ownerId ?? "authenticated-user";
  const accountState = options.accountState ?? "active";
  return buildApp({ ...options, projects: options.projects ?? new ProjectService() }, async (authorization) => {
    if (options.ownerAuth) return options.ownerAuth.ownerIdForAuthorization(authorization);
    assertAccountActive(accountState);
    return ownerId;
  });
}
