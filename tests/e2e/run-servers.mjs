import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FalCredentialMissingError } from "../../apps/api/dist/fal-credentials.js";
import { ProjectService } from "../../apps/api/dist/domain.js";
import { createTestApp } from "../../apps/api/dist/server.js";
import { encodeWav, synthesizeSpeech } from "../../apps/api/dist/speech-wav.js";

const videoFixture = fileURLToPath(new URL("../../apps/worker/test/fixtures/scene_one.mp4", import.meta.url));
const imageFixture = fileURLToPath(new URL("../../apps/worker/test/fixtures/still.jpg", import.meta.url));
const spokenFixtureRoot = fileURLToPath(new URL("../../apps/worker/test/fixtures/", import.meta.url));
const worker = spawn(process.execPath, ["tests/e2e/worker-server.mjs"], { stdio: "inherit" });
const projects = new ProjectService();
const completed = new Map();
const events = new Map();
const mediaAssets = new Map();
const inspectionPolls = new Map();
const renders = {
  async create(ownerId, projectId, kind) {
    const project = projects.get(ownerId, projectId);
    if (!project) return undefined;
    const mediaInputs = {};
    for (const scene of project.scenes) {
      if (!scene.media_id) continue;
      const asset = mediaAssets.get(scene.media_id);
      if (!asset || asset.ownerId !== ownerId || asset.projectId !== projectId || asset.state !== "ready") {
        throw new Error(`test fixture unavailable for scene ${scene.id}`);
      }
      if (asset.declaredType === "video/mp4") {
        mediaInputs[asset.id] = { path: videoFixture, type: asset.declaredType, hasAudio: true };
      } else if (asset.declaredType === "image/jpeg") {
        mediaInputs[asset.id] = { path: imageFixture, type: asset.declaredType };
      } else {
        throw new Error(`unsupported test fixture type ${asset.declaredType}`);
      }
    }
    const voiceId = project.brief.voiceover?.media_id;
    if (voiceId && !mediaInputs[voiceId]) {
      const bytes = spokenWavBytes.get(voiceId) ?? encodeWav(synthesizeSpeech("e2e voice"));
      const voicePath = spokenWavPaths.get(voiceId)
        ?? join(spokenFixtureRoot, `e2e-spoken-${voiceId}.wav`);
      if (!spokenWavPaths.has(voiceId)) {
        await writeFile(voicePath, bytes);
        spokenWavPaths.set(voiceId, voicePath);
        spokenWavBytes.set(voiceId, bytes);
      }
      mediaInputs[voiceId] = { path: voicePath, type: "audio/wav" };
    }
    const jobId = randomUUID();
    const renderProfile = kind === "final" ? { width: 1080, height: 1920 } : { width: 540, height: 960, watermark: "Reference preview" };
    events.set(jobId, true);
    const response = await fetch("http://127.0.0.1:43141/jobs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jobId, projectId, revision: project.revision, kind, renderProfile, snapshot: project, mediaInputs })
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`test worker unavailable: ${response.status} ${detail}`);
    }
    completed.set(jobId, { jobId, objectKey: jobId, kind, metadata: { ...renderProfile, duration_ms: project.scenes.reduce((sum, scene) => sum + scene.duration_ms, 0) }, stale: false });
    return { jobId, ownerId, projectId, revision: project.revision, kind, renderProfile, state: "complete" };
  },
  async cancel(ownerId, jobId) {
    if (!events.has(jobId)) return undefined;
    return { jobId, ownerId, projectId: "test", revision: 0, state: "cancelled" };
  },
  async events(ownerId, jobId, lastEventId) {
    if (!events.has(jobId)) return undefined;
    if (!lastEventId) return [{ eventId: "1", phase: "queued", percent: 0 }];
    if (lastEventId === "1") return [{ eventId: "2", phase: "rendering", percent: 72 }];
    if (lastEventId === "2") return [{ eventId: "3", phase: "complete", percent: 100 }];
    return [];
  },
  async result(ownerId, jobId) {
    return completed.get(jobId);
  }
};
const spokenWavBytes = new Map();
const spokenWavPaths = new Map();
const spokenAudio = {
  async putWav(ownerId, projectId, bytes) {
    const id = randomUUID();
    spokenWavBytes.set(id, bytes);
    const fixturePath = join(spokenFixtureRoot, `e2e-spoken-${id}.wav`);
    await writeFile(fixturePath, bytes);
    spokenWavPaths.set(id, fixturePath);
    await mediaRepository.insert({
      id,
      ownerId,
      projectId,
      state: "ready",
      declaredType: "audio/wav",
      maxBytes: bytes.byteLength,
      sealedObjectKey: `projects/${projectId}/media-sealed/${id}`,
      detected: { type: "audio/wav", bytes: bytes.byteLength }
    });
    return id;
  },
  async readWav(_ownerId, _projectId, mediaId) {
    return spokenWavBytes.get(mediaId);
  }
};
const spokenSynthesizer = async (request) => encodeWav(synthesizeSpeech(request.text));
const mediaRepository = {
  async insert(asset) {
    mediaAssets.set(asset.id, structuredClone(asset));
  },
  async get(ownerId, projectId, id) {
    const asset = mediaAssets.get(id);
    if (!asset || asset.ownerId !== ownerId || asset.projectId !== projectId) return undefined;
    const snapshot = structuredClone(asset);
    if (asset.state === "inspecting" && !inspectionPolls.has(id)) {
      inspectionPolls.set(id, 1);
      asset.state = "ready";
      asset.detected = {
        type: asset.declaredType,
        bytes: asset.maxBytes,
        width: 720,
        height: 1280,
        // Stock clips run past the scene beat, so a scene only stretches if a bug copies the clip length.
        ...(asset.declaredType === "video/mp4" ? { duration_ms: 15_000 } : {})
      };
      if (asset.declaredType.startsWith("image/") || asset.declaredType === "video/mp4") {
        asset.sealedObjectKey = asset.sealedObjectKey
          ?? `projects/${projectId}/media-sealed/${id}`;
      }
      return structuredClone(asset);
    }
    return snapshot;
  },
  async completeAdmission(ownerId, projectId, id) {
    const asset = mediaAssets.get(id);
    if (!asset || asset.ownerId !== ownerId || asset.projectId !== projectId) return false;
    asset.state = "inspecting";
    return true;
  },
  async listReady(ownerId, projectId) {
    return [...mediaAssets.values()]
      .filter((asset) => asset.ownerId === ownerId && asset.projectId === projectId && asset.state === "ready")
      .map((asset) => structuredClone(asset));
  }
};
const pexelsResults = [101, 102, 103, 104, 105, 106, 107, 108].map((id) => ({
  id,
  creator: id === 102 ? "Fixture Two With A Long Name" : `Fixture ${id}`,
  attributionUrl: `https://www.pexels.com/video/${id}`,
  previewUrl: `https://e2e-images.invalid/${id}.jpg`,
  sourceUrl: `https://e2e-media.invalid/${id}.mp4`,
  contentType: "video/mp4"
}));
const media = {
  repository: mediaRepository,
  store: {
    async signedPut(objectKey) {
      return `https://e2e-storage.invalid/${encodeURIComponent(objectKey)}`;
    },
    async exists() {
      return true;
    },
    async put() {},
    async signedGet(jobId) {
      return `http://127.0.0.1:43141/downloads/${jobId}`;
    }
  },
  pexels: {
    async search(query) {
      const results = query.includes("mountain") ? [...pexelsResults].reverse() : pexelsResults;
      return structuredClone(results);
    },
    async copy(ownerId, projectId, selected, repository) {
      const asset = {
        id: randomUUID(),
        ownerId,
        projectId,
        objectKey: `projects/${projectId}/media/pexels-${selected.id}`,
        state: "inspecting",
        declaredType: selected.contentType,
        maxBytes: 4096,
        attribution: {
          source: "Pexels",
          creator: selected.creator,
          url: selected.attributionUrl,
          previewUrl: selected.previewUrl
        }
      };
      await repository.insert(asset);
      return asset;
    }
  }
};
const pexelsCredentials = {
  async status() { return { provider: "pexels", connected: true, hint: "1234" }; },
  async connect() { return { provider: "pexels", connected: true, hint: "1234" }; },
  async test() { return { provider: "pexels", connected: true, hint: "1234" }; },
  async disconnect() {},
  async client() { return media.pexels; }
};

function falJobView(job) {
  const {
    ownerId: _ownerId,
    projectId: _projectId,
    resultMediaId: _resultMediaId,
    ...view
  } = job;
  return structuredClone(view);
}
const falJobs = new Map();
const falPolls = new Map();
const falCredentials = {
  async status() { return { provider: "fal", connected: true, hint: "abcd" }; },
  async connect() { return { provider: "fal", connected: true, hint: "abcd" }; },
  async test() { return { provider: "fal", connected: true, hint: "abcd" }; },
  async disconnect() {},
  // Narration stays off in e2e: there is no real key to decrypt and no paid
  // Kokoro call is allowed. Throwing the missing-credential error makes
  // narrationSynthesizer return undefined instead of crashing on a partial mock.
  async decryptForOwner() { throw new FalCredentialMissingError("FAL is not connected"); }
};
const falGeneration = {
  async quoteVideo(ownerId, projectId, sceneId, sourceMediaId, motionPrompt) {
    const job = {
      id: randomUUID(),
      project_id: projectId,
      scene_id: sceneId,
      kind: "image_to_video",
      endpoint_id: "fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video",
      state: "quoted",
      cancel_requested: false,
      prompt: String(motionPrompt).trim(),
      quote: {
        endpoint_id: "fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video",
        unit_price: 0.19,
        unit: "video",
        currency: "USD",
        estimated_total: 0.19
      },
      quote_expires_at: new Date(Date.now() + 600_000).toISOString(),
      source_media_id: sourceMediaId,
      ownerId,
      projectId
    };
    falJobs.set(job.id, job);
    return falJobView(job);
  },
  async quoteImage(ownerId, projectId, sceneId, prompt) {
    const job = {
      id: randomUUID(),
      project_id: projectId,
      scene_id: sceneId,
      kind: "image",
      endpoint_id: "fal-ai/flux/schnell",
      state: "quoted",
      cancel_requested: false,
      prompt: String(prompt).trim(),
      quote: {
        endpoint_id: "fal-ai/flux/schnell",
        unit_price: 0.003,
        unit: "image",
        currency: "USD",
        estimated_total: 0.003
      },
      quote_expires_at: new Date(Date.now() + 600_000).toISOString(),
      ownerId,
      projectId
    };
    falJobs.set(job.id, job);
    return falJobView(job);
  },
  async quoteSpeech(ownerId, projectId, prompt) {
    const job = {
      id: randomUUID(),
      project_id: projectId,
      scene_id: "scene-speech",
      kind: "speech",
      endpoint_id: "fal-ai/kokoro/american-english",
      state: "quoted",
      cancel_requested: false,
      prompt: String(prompt).trim(),
      quote: {
        endpoint_id: "fal-ai/kokoro/american-english",
        unit_price: 0.02,
        unit: "request",
        currency: "USD",
        estimated_total: 0.02
      },
      quote_expires_at: new Date(Date.now() + 600_000).toISOString(),
      ownerId,
      projectId
    };
    falJobs.set(job.id, job);
    return falJobView(job);
  },
  async confirm(ownerId, jobId) {
    const job = falJobs.get(jobId);
    if (!job || job.ownerId !== ownerId) throw Object.assign(new Error("not found"), { status: 404 });
    if (job.state === "quoted") job.state = "queued";
    return falJobView(job);
  },
  async get(ownerId, jobId) {
    const job = falJobs.get(jobId);
    if (!job || job.ownerId !== ownerId) return undefined;
    const polls = (falPolls.get(jobId) ?? 0) + 1;
    falPolls.set(jobId, polls);
    if (job.state === "queued" || job.state === "running" || job.state === "inspecting") {
      if (polls === 1) job.state = "running";
      else if (polls === 2) job.state = "inspecting";
      else {
        const assetId = job.resultMediaId ?? randomUUID();
        job.resultMediaId = assetId;
        if (!mediaAssets.has(assetId)) {
          await mediaRepository.insert({
            id: assetId,
            ownerId,
            projectId: job.projectId,
            quarantineObjectKey: `projects/${job.projectId}/media-quarantine/${assetId}`,
            sealedObjectKey: `projects/${job.projectId}/media-sealed/fal-${assetId}`,
            state: "ready",
            declaredType: job.kind === "image_to_video" ? "video/mp4"
              : job.kind === "speech" ? "audio/wav"
                : "image/jpeg",
            maxBytes: 4096,
            detected: job.kind === "image_to_video"
              ? { type: "video/mp4", bytes: 4096, width: 720, height: 1280, duration_ms: 6000 }
              : job.kind === "speech"
                ? { type: "audio/wav", bytes: 4096 }
                : { type: "image/jpeg", bytes: 4096, width: 720, height: 1280 },
            attribution: {
              source: "FAL",
              model: job.kind === "image_to_video"
                ? "fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video"
                : job.kind === "speech"
                  ? "fal-ai/kokoro/american-english"
                  : "fal-ai/flux/schnell",
              ...(job.kind === "image_to_video" && job.source_media_id
                ? { derivedFromMediaId: job.source_media_id }
                : {}),
              generatedAt: new Date().toISOString()
            }
          });
        }
        job.state = "ready";
        const isVideo = job.kind === "image_to_video";
        const isSpeech = job.kind === "speech";
        job.result_media = {
          id: assetId,
          state: "ready",
          detected: isVideo
            ? { type: "video/mp4", bytes: 4096, width: 720, height: 1280, duration_ms: 6000 }
            : isSpeech
              ? { type: "audio/wav", bytes: 4096 }
              : { type: "image/jpeg", bytes: 4096, width: 720, height: 1280 },
          generation: {
            source: "FAL",
            model: isVideo
              ? "fal-ai/minimax/hailuo-2.3-fast/standard/image-to-video"
              : isSpeech
                ? "fal-ai/kokoro/american-english"
                : "fal-ai/flux/schnell",
            ...(isVideo ? { derivedFromImage: true } : {}),
            generatedAt: new Date().toISOString()
          },
          previewUrl: isVideo
            ? "http://127.0.0.1:43141/downloads/fal-video"
            : isSpeech
              ? "http://127.0.0.1:43141/downloads/fal-speech"
              : "https://e2e-images.invalid/fal.jpg"
        };
      }
    }
    return falJobView(job);
  },
  async cancel(ownerId, jobId) {
    const job = falJobs.get(jobId);
    if (!job || job.ownerId !== ownerId) throw Object.assign(new Error("not found"), { status: 404 });
    job.cancel_requested = true;
    if (job.state === "quoted" || job.state === "queued") job.state = "cancelled";
    return falJobView(job);
  }
};
const mediaStore = media.store;
media.store = {
  ...mediaStore,
  async signedGet(objectKey) {
    if (String(objectKey).includes("fal-") || String(objectKey).includes("media-sealed")) {
      return "https://e2e-images.invalid/fal.jpg";
    }
    return mediaStore.signedGet(objectKey);
  }
};
const api = createTestApp({
  ownerId: "e2e-owner",
  projects,
  renders,
  media,
  spokenAudio,
  spokenSynthesizer,
  pexelsCredentials,
  falCredentials,
  falGeneration
}).listen(43140, "127.0.0.1");
const web = spawn("npm", ["run", "dev", "--workspace", "apps/web", "--", "--host", "127.0.0.1", "--port", "4173"], { stdio: "inherit" });

const stop = () => {
  web.kill("SIGTERM");
  worker.kill("SIGTERM");
  api.close(() => process.exit());
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
