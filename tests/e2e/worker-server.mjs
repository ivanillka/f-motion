import { createServer } from "node:http";
import { mkdtemp, realpath } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isProjectSnapshot } from "../../packages/contracts/dist/index.js";
import { renderPreview } from "../../apps/worker/dist/index.js";
import { validateRenderProfile } from "../../packages/reel-engine/dist/index.js";

const directory = await mkdtemp(join(tmpdir(), "fengine-e2e-worker-"));
// Two committed fixture roots: the worker's own media, and the reel-path
// fixtures the parity gate renders in both runtimes. A path outside both is
// still rejected, so a test cannot point the worker at arbitrary files.
const fixtureDirectories = await Promise.all([
  "../../apps/worker/test/fixtures/",
  "../../tests/reel-path/fixtures/"
].map((path) => realpath(fileURLToPath(new URL(path, import.meta.url)))));
const results = new Map();

async function validatedJob(body) {
  const job = JSON.parse(body);
  if (!job || typeof job !== "object" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(job.jobId)) {
    throw new Error("invalid job identity");
  }
  if (!isProjectSnapshot(job.snapshot) || job.snapshot.scenes.length === 0) {
    throw new Error("invalid project snapshot");
  }
  if (!job.mediaInputs || typeof job.mediaInputs !== "object" || Array.isArray(job.mediaInputs)) {
    throw new Error("invalid media inputs");
  }
  if (!(["preview", "final"].includes(job.kind))) throw new Error("invalid render kind");
  job.renderProfile = validateRenderProfile(job.renderProfile);
  const mediaInputs = {};
  const bindInput = async (id, descriptor) => {
    if (!descriptor || typeof descriptor.path !== "string") return undefined;
    const path = await realpath(descriptor.path);
    const insideFixture = fixtureDirectories.some((root) => {
      const fixtureRelative = relative(root, path);
      return Boolean(fixtureRelative) && !fixtureRelative.startsWith("..") && !isAbsolute(fixtureRelative);
    });
    if (!insideFixture) {
      throw new Error("media input escaped fixture directory");
    }
    return {
      path,
      type: descriptor.type,
      ...(typeof descriptor.hasAudio === "boolean" ? { hasAudio: descriptor.hasAudio } : {})
    };
  };
  for (const scene of job.snapshot.scenes) {
    if (!scene.media_id) continue;
    const descriptor = job.mediaInputs[scene.media_id];
    if (!descriptor || typeof descriptor.path !== "string"
      || !["video/mp4", "image/jpeg", "image/png", "image/webp"].includes(descriptor.type)) {
      throw new Error(`missing media input for scene ${scene.id}`);
    }
    mediaInputs[scene.media_id] = await bindInput(scene.media_id, descriptor);
  }
  for (const [id, descriptor] of Object.entries(job.mediaInputs)) {
    if (mediaInputs[id]) continue;
    if (!descriptor || descriptor.type !== "audio/wav") continue;
    const bound = await bindInput(id, descriptor);
    if (bound) mediaInputs[id] = bound;
  }
  return { ...job, mediaInputs };
}

createServer(async (request, response) => {
  if (request.method === "POST" && request.url === "/jobs") {
    let body = "";
    for await (const chunk of request) body += chunk;
    let job;
    try {
      job = await validatedJob(body);
    } catch (error) {
      response.statusCode = 400;
      return response.end(error instanceof Error ? error.message : "invalid job");
    }
    const output = join(directory, `${job.jobId}.mp4`);
    try {
      await renderPreview(
        output,
        job.snapshot,
        undefined,
        job.mediaInputs,
        job.renderProfile
      );
    } catch (error) {
      response.statusCode = 500;
      return response.end(error instanceof Error ? error.message : "render failed");
    }
    results.set(job.jobId, output);
    response.setHeader("content-type", "application/json");
    return response.end(JSON.stringify({
      jobId: job.jobId,
      revision: job.revision,
      immutable: true,
      downloadUrl: `/api/download/${job.jobId}`
    }));
  }
  const match = request.url?.match(/^\/downloads\/([^/]+)$/);
  if (match && results.has(match[1])) {
    response.setHeader("content-type", "video/mp4");
    return createReadStream(results.get(match[1])).pipe(response);
  }
  response.statusCode = 404;
  response.end();
}).listen(43141, "127.0.0.1");
