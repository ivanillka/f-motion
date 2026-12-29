import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MOTION_PRESETS,
  RENDER_FPS,
  checkProject,
  cuesForScene,
  photosToReelPlan,
  photosToReelScenes,
  renderPlan
} from "@f-engine/reel-engine";
import {
  IdempotentResults,
  MediaProbeError,
  buildCaptionAss,
  buildRenderJob as buildRenderJobWithProfile,
  downscaleStillFile,
  inspectMedia,
  isAudibleMeanVolume,
  probeMediaFile,
  renderOutputAudioStatus,
  renderObjectKey,
  renderPhases,
  renderPreview as renderPreviewWithProfile,
  stockBedPath,
  stillScaleTarget,
  soundtrackMetadata,
  resolveSoundtrackMix
} from "../dist/index.js";
import { stockBeds, stockBedCredit } from "@f-engine/contracts";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const referenceProfile = { width: 720, height: 1280, watermark: "Reference preview" };
const buildRenderJob = (snapshot, output, media, directory) =>
  buildRenderJobWithProfile(snapshot, output, media, directory, referenceProfile);
const renderPreview = (output, snapshot, signal, media = {}) =>
  renderPreviewWithProfile(output, snapshot, signal, media, referenceProfile);

async function waitForText(path) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    try {
      return await readFile(path, "utf8");
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error("probe fixture did not start");
}

async function waitForProcessExit(pid) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error?.code === "ESRCH") return;
      throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("probe fixture cleanup exceeded deadline");
}

async function withControllableProbe(run, { ignoreSigterm = false } = {}) {
  const directory = await mkdtemp(join(tmpdir(), "fengine-probe-process-"));
  const executable = join(directory, "ffprobe");
  const pidPath = join(directory, "probe.pid");
  const originalPath = process.env.PATH;
  await writeFile(executable, `#!/usr/bin/env node
const { appendFileSync, writeFileSync } = require("node:fs");
const target = process.argv.at(-1);
const ignoreSigterm = ${JSON.stringify(ignoreSigterm)};
writeFileSync(target, String(process.pid));
process.on("SIGTERM", () => {
  appendFileSync(target + ".signals", "term\\n");
  if (!ignoreSigterm) process.exit(0);
});
setInterval(() => {}, 1000);
`, { mode: 0o755 });
  process.env.PATH = `${directory}:${originalPath ?? ""}`;
  try {
    await run(pidPath);
  } finally {
    process.env.PATH = originalPath;
    try {
      let pid;
      try {
        pid = Number(await readFile(pidPath, "utf8"));
      } catch (error) {
        if (error?.code !== "ENOENT") throw error;
      }
      if (pid) {
        try {
          process.kill(pid, "SIGKILL");
        } catch (error) {
          if (error?.code !== "ESRCH") throw error;
        }
        await waitForProcessExit(pid);
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

async function probeAudioStream(path) {
  const raw = await new Promise((resolve, reject) => {
    const child = spawn("ffprobe", [
      "-v", "error",
      "-show_entries", "stream=codec_type,codec_name",
      "-of", "json",
      path
    ], { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve(stdout) : reject(new Error(`ffprobe exited ${code}`)));
  });
  const parsed = JSON.parse(raw);
  return (parsed.streams ?? []).find((stream) => stream.codec_type === "audio");
}

async function frameHash(path) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-v", "error",
      "-ss", "0.25",
      "-i", path,
      "-frames:v", "1",
      "-f", "hash",
      "-hash", "sha256",
      "-"
    ], { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(`ffmpeg exited ${code}`)));
  });
}

const snapshot = {
  schema_version: 1,
  id: "project",
  owner_id: "owner",
  revision: 3,
  brief: { purpose: "Demo", audience: "Teams", tone: "Warm" },
  scenes: [{
    id: "scene-1",
    order: 0,
    caption: "Project caption",
    duration_ms: 500,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "none",
    audio_level: 1,
    ducking: false
  }]
};

test("media-inspection rejects mismatch, oversize, and incomplete facts", () => {
  assert.equal(inspectMedia("video/mp4", { type: "image/png", bytes: 10, width: 1, height: 1 }, 10).accepted, false);
  assert.equal(inspectMedia("video/mp4", { type: "video/mp4", bytes: 11, width: 1, height: 1, duration_ms: 100 }, 10).accepted, false);
  assert.equal(inspectMedia("video/mp4", { type: "video/mp4", bytes: 10, width: 1, height: 1 }, 10).accepted, false);
  assert.equal(inspectMedia("image/jpeg", { type: "image/jpeg", bytes: 10, width: 0, height: 10 }, 10).accepted, false);
  assert.equal(inspectMedia("video/mp4", {
    type: "video/mp4",
    bytes: 10,
    width: 64,
    height: 64,
    duration_ms: 100
  }, 10).accepted, true);
  assert.equal(inspectMedia("image/png", { type: "image/png", bytes: 10, width: 64, height: 64 }, 10).accepted, true);
  assert.equal(inspectMedia("image/webp", { type: "image/webp", bytes: 10, width: 64, height: 64 }, 10).accepted, true);
  assert.equal(inspectMedia("image/jpeg", { type: "image/webp", bytes: 10, width: 64, height: 64 }, 10).accepted, true);
  assert.equal(inspectMedia("image/png", { type: "image/jpeg", bytes: 10, width: 64, height: 64 }, 10).accepted, true);
  assert.equal(inspectMedia("image/jpeg", {
    type: "video/mp4",
    bytes: 10,
    width: 64,
    height: 64,
    duration_ms: 100
  }, 10).accepted, false);
});

test("media-inspection enforces each configured dimension, pixel, and duration boundary", () => {
  const limits = {
    maxWidth: 100,
    maxHeight: 200,
    maxPixels: 10_000,
    maxVideoDurationMs: 1000,
    probeTimeoutMs: 100
  };
  const image = (width, height) => ({ type: "image/png", bytes: 10, width, height });
  const video = (duration_ms) => ({ type: "video/mp4", bytes: 10, width: 10, height: 10, duration_ms });

  assert.equal(inspectMedia("image/png", image(100, 1), 10, limits).accepted, true);
  assert.equal(inspectMedia("image/png", image(101, 1), 10, limits).accepted, false);
  assert.equal(inspectMedia("image/png", image(1, 200), 10, limits).accepted, true);
  assert.equal(inspectMedia("image/png", image(1, 201), 10, limits).accepted, false);
  assert.equal(inspectMedia("image/png", image(100, 100), 10, limits).accepted, true);
  assert.equal(inspectMedia("image/png", image(100, 101), 10, limits).accepted, false);
  assert.equal(inspectMedia("video/mp4", video(1000), 10, limits).accepted, true);
  assert.equal(inspectMedia("video/mp4", video(1001), 10, limits).accepted, false);
});

test("ffprobe abort terminates once, awaits exit, and returns a typed non-sensitive error", async () => {
  await withControllableProbe(async (pidPath) => {
    const controller = new AbortController();
    const pending = probeMediaFile(pidPath, controller.signal, 5000);
    const pid = Number(await waitForText(pidPath));
    controller.abort();
    await assert.rejects(pending, (error) => {
      assert.ok(error instanceof MediaProbeError);
      assert.equal(error.code, "aborted");
      assert.doesNotMatch(error.message, new RegExp(pidPath));
      return true;
    });
    assert.equal(await readFile(`${pidPath}.signals`, "utf8"), "term\n");
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  });
});

test("ffprobe deadline terminates and awaits a controllable process", async () => {
  await withControllableProbe(async (pidPath) => {
    // Keep timeout short, but long enough for the stub process to write its pid.
    const pending = probeMediaFile(pidPath, undefined, 250);
    const rejected = assert.rejects(pending, (error) => {
      assert.ok(error instanceof MediaProbeError);
      assert.equal(error.code, "timeout");
      return true;
    });
    const pid = Number(await waitForText(pidPath));
    await rejected;
    assert.equal(await readFile(`${pidPath}.signals`, "utf8"), "term\n");
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  });
});

test("ffprobe deadline forcibly kills a process that ignores graceful termination", async () => {
  await withControllableProbe(async (pidPath) => {
    const startedAt = Date.now();
    const pending = probeMediaFile(pidPath, undefined, 100);
    const rejected = assert.rejects(pending, (error) => {
      assert.ok(error instanceof MediaProbeError);
      assert.equal(error.code, "timeout");
      return true;
    });
    const pid = Number(await waitForText(pidPath));
    let settlementTimer;
    const bounded = new Promise((resolve, reject) => {
      settlementTimer = setTimeout(() => reject(new Error("forced probe termination did not settle")), 2500);
      rejected.then(resolve, reject);
    });
    try {
      await bounded;
    } finally {
      clearTimeout(settlementTimer);
    }
    const elapsed = Date.now() - startedAt;
    assert.ok(elapsed >= 1000, `expected SIGKILL grace period, settled after ${elapsed}ms`);
    assert.ok(elapsed < 2500, `expected bounded SIGKILL cleanup, settled after ${elapsed}ms`);
    assert.equal(await readFile(`${pidPath}.signals`, "utf8"), "term\n");
    assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }, { ignoreSigterm: true });
});

test("ffprobe accepts fixture media and rejects corrupt bytes", async () => {
  const video = await probeMediaFile(join(fixtures, "scene_one.mp4"));
  assert.equal(video.type, "video/mp4");
  assert.ok(video.width && video.width > 0);
  assert.ok(video.height && video.height > 0);
  assert.ok(video.duration_ms && video.duration_ms > 0);
  assert.equal(video.has_audio, true);
  assert.equal(inspectMedia("video/mp4", { ...video, bytes: 1000 }, 1000).accepted, true);

  const jpeg = await probeMediaFile(join(fixtures, "still.jpg"));
  assert.equal(jpeg.type, "image/jpeg");
  assert.equal(jpeg.has_audio, false);
  assert.equal(inspectMedia("image/jpeg", { ...jpeg, bytes: 100 }, 100).accepted, true);

  const png = await probeMediaFile(join(fixtures, "still.png"));
  assert.equal(png.type, "image/png");

  await assert.rejects(probeMediaFile(join(fixtures, "corrupt.bin")));
});

test("still scaling only touches oversized stills, never video or complete fits", () => {
  assert.equal(stillScaleTarget({ type: "image/jpeg", width: 1080, height: 1920 }), undefined);
  assert.equal(stillScaleTarget({ type: "image/png", width: 4000, height: 4000 }), undefined);
  assert.deepEqual(stillScaleTarget({ type: "image/png", width: 4096, height: 4096 }), { width: 4000, height: 4000 });
  assert.deepEqual(stillScaleTarget({ type: "image/webp", width: 7360, height: 4912 }), { width: 4096, height: 2733 });
  // Video keeps the plain rejection so a re-encode never hides a bad upload.
  assert.equal(stillScaleTarget({ type: "video/mp4", width: 7360, height: 4912 }), undefined);
  assert.equal(stillScaleTarget({ type: "image/jpeg" }), undefined);
  assert.equal(stillScaleTarget({ type: "application/octet-stream", width: 7360, height: 4912 }), undefined);
});

test("oversized still is downscaled into the limits before the accepted probe", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-still-downscale-"));
  const source = join(directory, "phone-photo.jpg");
  try {
    await new Promise((resolve, reject) => {
      const child = spawn("ffmpeg", [
        "-y",
        "-v", "error",
        "-f", "lavfi",
        "-i", "color=c=0x2f6f8f:s=7360x4912",
        "-frames:v", "1",
        "-q:v", "2",
        source
      ], { stdio: ["ignore", "pipe", "ignore"] });
      child.stdout.resume();
      child.once("error", reject);
      child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
    });

    const probed = await probeMediaFile(source);
    assert.equal(probed.type, "image/jpeg");
    assert.ok(probed.width > 4096 && probed.height > 4096, "fixture must exceed the side ceiling");
    assert.equal(inspectMedia("image/jpeg", { ...probed, bytes: 1000 }, 1000).accepted, false);

    const target = stillScaleTarget(probed);
    assert.deepEqual(target, { width: 4096, height: 2733 });
    const fitted = await probeMediaFile(await downscaleStillFile(source, target, probed.type));
    assert.equal(fitted.type, "image/jpeg");
    assert.deepEqual({ width: fitted.width, height: fitted.height }, target);
    assert.ok((fitted.width ?? 0) * (fitted.height ?? 0) <= 16_000_000);
    assert.equal(inspectMedia("image/jpeg", { ...fitted, bytes: 1000 }, 1000).accepted, true);
    // Scaling keeps the still a still, so a video declaration stays rejected.
    assert.equal(inspectMedia("video/mp4", { ...fitted, bytes: 1000 }, 1000).accepted, false);
    // The fitted photo already fits, so a second pass does no work.
    assert.equal(stillScaleTarget(fitted), undefined);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("render progress has named phases", () => assert.deepEqual(renderPhases, ["queued", "preparing", "rendering", "uploading", "complete"]));
test("render result is idempotent and immutable", () => {
  const results = new IdempotentResults();
  const first = results.complete("job", { key: renderObjectKey("p", 1) });
  assert.equal(results.complete("job", { key: "wrong" }), first);
  assert.equal(Object.isFrozen(first), true);
});
test("queue recovery contract uses idempotent result key", () => {
  const results = new IdempotentResults();
  results.complete("leased-job", { worker: "killed" });
  assert.equal(results.complete("leased-job", { worker: "replacement" }).worker, "killed");
});
test("title card render plan burns ass without scene media", () => {
  const titleSnapshot = {
    ...snapshot,
    scenes: [{
      ...snapshot.scenes[0],
      media_id: undefined,
      kind: "title",
      card_heading: "Explainer title",
      caption: ""
    }]
  };
  const report = checkProject(titleSnapshot, { media: {} });
  assert.deepEqual(report.errors, []);
  const job = buildRenderJob(titleSnapshot, "preview.mp4", {}, "/tmp/card-job");
  assert.match(job.clips[0].args.join(" "), /color=c=#202027/);
  assert.match(job.clips[0].assContents ?? "", /Explainer title/);
  assert.doesNotMatch(job.clips[0].args.join(" "), /-loop 1/);
});

test("render job builds one deterministic-plan clip per scene", () => {
  const job = buildRenderJob(snapshot, "preview.mp4", {}, "/tmp/job");
  assert.equal(job.clips.length, 1);
  const args = job.clips[0].args.join(" ");
  assert.match(args, /720x1280/);
  assert.match(args, /color=c=#202027/);
  assert.match(args, /subtitles=/);
  assert.match(args, /fontsdir=/);
  assert.match(job.clips[0].assContents ?? "", /Inter SemiBold/);
  assert.match(job.clips[0].assContents ?? "", /\\k\d+\}Project \{\\k\d+\}caption/);
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /Reference preview/);
  assert.match(concat, /project project revision 3/);
  assert.match(args, /-c:a aac/);
  assert.match(concat, /-c:a aac/);
  assert.doesNotMatch(args, /-an/);
  assert.doesNotMatch(concat, /-an/);
  assert.match(args, /-c:v h264/);
  assert.match(args, /-b:v 8M/);
  assert.match(concat, /-c:v h264/);
});

test("host profile controls dimensions, watermark, and neutral metadata", () => {
  const custom = buildRenderJobWithProfile(
    snapshot,
    "preview.mp4",
    {},
    "/tmp/job",
    { width: 1080, height: 1920 }
  );
  assert.match(custom.clips[0].args.join(" "), /1080x1920/);
  assert.doesNotMatch(custom.concatArgs.join(" "), /drawtext|drawbox/);
  assert.match(custom.concatArgs.join(" "), /comment=project project revision 3/);
  assert.match(custom.concatArgs.join(" "), /-c:v copy/);
  assert.doesNotMatch(custom.concatArgs.join(" "), /-c:v h264/);
});
test("render job applies volume filter for non-1.0 audio_level", () => {
  const half = { ...snapshot, scenes: [{ ...snapshot.scenes[0], audio_level: 0.5 }] };
  const job = buildRenderJob(half, "preview.mp4", {}, "/tmp/job");
  assert.match(job.clips[0].args.join(" "), /volume=0\.5/);
});
test("render job keeps a zero audio_level as a muted stream, not stripped", () => {
  const muted = { ...snapshot, scenes: [{ ...snapshot.scenes[0], audio_level: 0 }] };
  const job = buildRenderJob(muted, "preview.mp4", {}, "/tmp/job");
  const args = job.clips[0].args.join(" ");
  assert.match(args, /volume=0[^.\d]|volume=0$/);
  assert.match(args, /anullsrc=/);
  assert.match(args, /-c:a aac/);
});
test("a Civitai-style muted mp4 scene loops or trims and cover crops like the preview", () => {
  const withMedia = {
    ...snapshot,
    scenes: [{
      ...snapshot.scenes[0],
      media_id: "civitai-clip",
      audio_level: 0,
      duration_ms: 3000,
      focal_x: 0.4,
      focal_y: 0.6
    }]
  };
  const job = buildRenderJobWithProfile(
    withMedia,
    "preview.mp4",
    { "civitai-clip": { path: "/tmp/civitai.mp4", type: "video/mp4" } },
    "/tmp/job",
    { width: 1080, height: 1920 }
  );
  const args = job.clips[0].args.join(" ");
  assert.match(args, /-stream_loop -1/);
  assert.match(args, /-t 3\b/);
  assert.match(args, /1080x1920|1080:1920/);
  assert.match(args, /force_original_aspect_ratio=increase/);
  assert.match(args, /volume=0[^.\d]|volume=0$/);
});
test("render job omits subtitles when caption is empty", () => {
  const noCaption = { ...snapshot, scenes: [{ ...snapshot.scenes[0], caption: "" }] };
  const job = buildRenderJob(noCaption, "preview.mp4", {}, "/tmp/job");
  assert.doesNotMatch(job.clips[0].args.join(" "), /subtitles=/);
  assert.equal(job.clips[0].assPath, undefined);
  assert.match(job.concatArgs.join(" "), /Reference preview/, "watermark-only path unchanged");
});
test("caption ass builder freezes the safe-area layout", () => {
  const ass = buildCaptionAss([{ text: "Project caption", start_ms: 0, end_ms: 500 }]);
  assert.match(ass, /PlayResX: 720/);
  assert.match(ass, /PlayResY: 1280/);
  assert.match(ass, /Style: Caption,Inter SemiBold,/);
  assert.match(ass, /Style: Caption,.*,44,44,140,1$/m, "6% side inset, 140px bottom margin clears the watermark band");
  assert.match(ass, /Style: Title,.*,44,44,/m, "title copy keeps the same side inset");
  assert.match(ass, /&H61000000/, "pill BackColour alpha 0x61 is ~62% opaque, matching the editor overlay");
  assert.match(ass, /^Dialogue: 0,0:00:00\.00,0:00:00\.50,Caption,,0,0,0,,\{\\k\d+\}Project \{\\k\d+\}caption$/m);
});
test("spoken overlay is large sentence-case karaoke in the center", () => {
  const ass = buildCaptionAss(
    [{ text: "What would you add?", start_ms: 0, end_ms: 1600 }],
    { look: "spoken", caption: "What would you add?", place: "center", durationMs: 1600 }
  );
  assert.match(ass, /Style: Caption,Inter Display ExtraBold,68,/);
  assert.match(ass, /Style: Caption,.*,5,80,80,0,1$/m);
  assert.match(ass, /\\an5\\k\d+\}What \{\\k\d+\}would \{\\k\d+\}you \{\\k\d+\}add\?/);
  assert.doesNotMatch(ass, /WHAT WOULD YOU ADD/);
  assert.doesNotMatch(ass, /Style: Caption,.*&H61000000/);
});
test("brand mark overlays the tumbling cube in the top right and stays off unless asked", () => {
  const plain = buildRenderJob(snapshot, "preview.mp4", {}, "/tmp/job");
  assert.doesNotMatch(plain.concatArgs.join(" "), /f-motion-mark\.webm/);
  const marked = buildRenderJob({
    ...snapshot,
    brief: { ...snapshot.brief, brand_mark: true }
  }, "preview.mp4", {}, "/tmp/job");
  const args = marked.concatArgs.join(" ");
  assert.match(args, /f-motion-mark\.webm/);
  assert.match(args, /-c:v libvpx-vp9 -stream_loop -1 -i .*f-motion-mark\.webm/);
  // Compact is the default: a fifth of the frame at 45% alpha, corner inset 4%.
  assert.match(args, /scale=144:-1:flags=lanczos,format=yuva420p,colorchannelmixer=aa=0\.45\[mark\]/);
  assert.match(args, /overlay=main_w-overlay_w-29:45:shortest=1:format=auto/);
  assert.doesNotMatch(args, /drawtext=text='F-Motion'/);
  assert.doesNotMatch(args, /Fotium/i);
  const finalMark = buildRenderJobWithProfile({
    ...snapshot,
    brief: { ...snapshot.brief, brand_mark: true }
  }, "final.mp4", {}, "/tmp/job", { width: 1080, height: 1920 });
  const finalArgs = finalMark.concatArgs.join(" ");
  assert.match(finalArgs, /scale=216:-1:flags=lanczos,format=yuva420p,colorchannelmixer=aa=0\.45\[mark\]/);
  assert.match(finalArgs, /overlay=main_w-overlay_w-43:67:shortest=1/);
  assert.match(finalArgs, /-c:v h264/);
  assert.doesNotMatch(finalArgs, /-c:v copy/);
  const standard = buildRenderJobWithProfile({
    ...snapshot,
    brief: { ...snapshot.brief, brand_mark: true, brand_mark_size: "standard" }
  }, "final.mp4", {}, "/tmp/job", { width: 1080, height: 1920 });
  const standardArgs = standard.concatArgs.join(" ");
  assert.match(standardArgs, /scale=454:-1:flags=lanczos,format=yuva420p,colorchannelmixer=aa=0\.45\[mark\]/);
  assert.match(standardArgs, /overlay=main_w-overlay_w-65:96:shortest=1/);
});
test("brand mark asset tumbles instead of sitting still", async () => {
  const path = fileURLToPath(new URL("../assets/brand/f-motion-mark.webm", import.meta.url));
  const hashAt = (ss) => new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-v", "error", "-ss", ss, "-i", path,
      "-frames:v", "1", "-f", "hash", "-hash", "sha256", "-"
    ], { stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve(stdout.trim()) : reject(new Error(`ffmpeg exited ${code}`)));
  });
  const start = await hashAt("0");
  const later = await hashAt("9");
  assert.notEqual(start, later);
});
test("rendered brand mark reads in the top right and leaves the center clear", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-brand-mark-"));
  const output = join(directory, "marked.mp4");
  const marked = {
    ...snapshot,
    brief: { ...snapshot.brief, brand_mark: true },
    scenes: [{ ...snapshot.scenes[0], caption: "", duration_ms: 500 }]
  };
  await renderPreviewWithProfile(output, marked, undefined, {}, { width: 720, height: 1280 });
  const raw = await new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-v", "error", "-ss", "0.2", "-i", output,
      "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
    ], { stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`ffmpeg exited ${code}`)));
  });
  const px = (x, y) => {
    const i = (y * 720 + x) * 3;
    return [raw[i], raw[i + 1], raw[i + 2]];
  };
  const near = (color, expected, slack) => color.every((channel, index) => Math.abs(channel - expected[index]) < slack);
  const background = [32, 32, 39];
  const gapAt = (x, y) => {
    const [r, g, b] = px(x, y);
    return Math.abs(r - background[0]) + Math.abs(g - background[1]) + Math.abs(b - background[2]);
  };
  const brightest = (x0, y0, x1, y1) => {
    let best = 0;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) best = Math.max(best, gapAt(x, y));
    }
    return best;
  };
  // Compact lockup in a 720x1280 frame: 144 wide, right inset 29, top 45, so the
  // wordmark box is x 547..691 and y 45..75.
  assert.ok(near(px(360, 640), background, 12), `center should stay clear, got ${px(360, 640)}`);
  assert.ok(brightest(300, 45, 540, 220) < 24, "the frame left of the mark stays clear");
  assert.ok(brightest(547, 90, 700, 220) < 24, "the frame under the compact mark stays clear");
  assert.ok(
    brightest(547, 45, 691, 75) > 120,
    "wordmark reads in the top right corner, quieted by the 45% alpha"
  );
});
test("title overlay burns above the caption and honors place", () => {
  const stacked = buildCaptionAss(
    [{ text: "Open the full gallery.", start_ms: 0, end_ms: 500 }],
    { title: "Naplavka", durationMs: 500 }
  );
  const lines = stacked.split("\n").filter((line) => line.startsWith("Dialogue:"));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /Title,,0,0,228,,Naplavka$/);
  assert.match(lines[1], /Caption,,0,0,0,,\{\\k\d+\}Open \{\\k\d+\}the \{\\k\d+\}full \{\\k\d+\}gallery\.$/);
  const centered = buildCaptionAss([], { title: "Naplavka", place: "center", durationMs: 1000 });
  assert.match(centered, /\{\\an8\}Naplavka/);
  assert.doesNotMatch(centered, /^Dialogue:.*Caption,/m);
  const titleLook = buildCaptionAss(
    [{ text: "Open the full gallery.", start_ms: 0, end_ms: 500 }],
    { look: "title", caption: "Open the full gallery.", durationMs: 500 }
  );
  assert.match(titleLook, /Title,,0,0,560,,\{\\an8\}OPEN THE FULL GALLERY\./);
  assert.doesNotMatch(titleLook, /^Dialogue:.*Caption,/m);
});
test("poster overlay drops the caption pill and left-aligns", () => {
  const ass = buildCaptionAss(
    [{ text: "Lower line", start_ms: 0, end_ms: 500 }],
    { title: "Naplavka", look: "poster", durationMs: 500 }
  );
  assert.match(ass, /Style: Title,Inter Display ExtraBold,/);
  assert.match(ass, /Style: Caption,Inter SemiBold,/);
  assert.doesNotMatch(ass, /Style: Caption,.*&H61000000/);
  assert.match(
    ass,
    /Style: Caption,Inter SemiBold,26,&H00FFFFFF,&H00AAAAAA,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,1,2,44,44,140,1$/m,
    "poster caption stays outlined-free and shadowed, the face it has always printed"
  );
  assert.match(ass, /\{\\an1\\k\d+\}Lower \{\\k\d+\}line/);
});
test("title-only scene still gets a subtitle filter", () => {
  const job = buildRenderJob({
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], caption: "", title: "Naplavka" }]
  }, "preview.mp4", {}, "/tmp/job");
  assert.match(job.clips[0].args.join(" "), /subtitles=/);
  assert.match(job.clips[0].assContents ?? "", /Title,,0,0,0,,Naplavka/);
});
test("caption ass builder burns one karaoke line so the full caption stays on screen", () => {
  const ass = buildCaptionAss([
    { text: "First phrase", start_ms: 0, end_ms: 1500 },
    { text: "Second phrase", start_ms: 1500, end_ms: 4000 }
  ]);
  const dialogues = ass.split("\n").filter((line) => line.startsWith("Dialogue:"));
  assert.equal(dialogues.length, 1);
  assert.match(dialogues[0], /^Dialogue: 0,0:00:00\.00,0:00:04\.00,Caption,,0,0,0,,/);
  assert.match(dialogues[0], /\\k\d+\}First \{\\k\d+\}phrase \{\\k\d+\}Second \{\\k\d+\}phrase/);
});
test("written word times keep their own pauses in the karaoke line", () => {
  // A measured take can leave a gap between the last word of one sentence and the
  // first of the next. Karaoke `\k` time accumulates, so a word must keep the floor
  // until the next word starts or every later highlight fires early.
  const ass = buildCaptionAss([
    { text: "Read", start_ms: 0, end_ms: 240 },
    { text: "the", start_ms: 240, end_ms: 390 },
    { text: "full", start_ms: 600, end_ms: 900 },
    { text: "post.", start_ms: 900, end_ms: 1410 }
  ], { look: "spoken", caption: "Read the full post.", place: "center", durationMs: 1530 });
  const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue:"));
  assert.ok(dialogue, "dialogue line present");
  assert.match(dialogue, /^Dialogue: 0,0:00:00\.00,0:00:01\.41,Caption/);
  // Centiseconds each word holds the floor, including the 360ms pause after "the".
  assert.match(dialogue, /\\k24\}Read \{\\k36\}the \{\\k30\}full \{\\k51\}post\.$/);
});
test("the check and the burned captions share the spoken safe width", () => {
  const scene = {
    id: "s1",
    order: 0,
    caption: "extraordinary",
    duration_ms: 3000,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "gentle",
    audio_level: 1,
    ducking: false,
    media_id: "m1",
    overlay_look: "spoken"
  };
  const snapshot = {
    id: "p1",
    revision: 1,
    brief: { purpose: "launch", audience: "locals", tone: "warm" },
    scenes: [scene]
  };
  const dialogueOf = (ass) => ass.split("\n").find((line) => line.startsWith("Dialogue:")) ?? "";
  // Spoken keeps 80 PlayRes units a side, so this word shrinks instead of
  // passing 560. A checker that measured the caption inset would miss it.
  const shrunk = buildCaptionAss(cuesForScene(scene), {
    caption: scene.caption,
    look: "spoken",
    durationMs: scene.duration_ms
  }, { width: 720, height: 1280 });
  assert.match(dialogueOf(shrunk), /\\fs\d+/);
  assert.deepEqual(checkProject(snapshot).errors, []);

  // Twenty characters cannot shrink enough, so the export breaks the word and
  // the check reports the same problem.
  const tooLong = { ...scene, id: "s2", caption: "a".repeat(20) };
  const broken = buildCaptionAss(cuesForScene(tooLong), {
    caption: tooLong.caption,
    look: "spoken",
    durationMs: tooLong.duration_ms
  }, { width: 720, height: 1280 });
  assert.match(dialogueOf(broken), /\\N/);
  assert.deepEqual(
    checkProject({ ...snapshot, scenes: [tooLong] }).errors.map((entry) => entry.code),
    ["overlay_overflow"]
  );
});
test("caption ass builder neutralizes characters that would corrupt the ASS document", () => {
  const ass = buildCaptionAss([{ text: "100% {ok} [x], don't", start_ms: 0, end_ms: 500 }]);
  const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue:"));
  assert.ok(dialogue, "dialogue line present");
  assert.match(dialogue, /100% /);
  assert.match(dialogue, /\[x\]/);
  assert.match(dialogue, /,/);
  assert.match(dialogue, /don't/);
  assert.doesNotMatch(dialogue, /\{ok\}/, "literal braces would open an ASS override tag");
  assert.match(dialogue, /\(ok\)/, "braces are swapped for parens in the same font, avoiding a panel seam");
});
test("caption ass builder neutralizes backslashes and hard newlines", () => {
  const ass = buildCaptionAss([{ text: "back\\slash\nline two", start_ms: 0, end_ms: 500 }]);
  const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue:"));
  assert.doesNotMatch(dialogue, /back\\slash/, "raw backslash could start a \\N/\\n/\\h override code");
  assert.match(dialogue, /back\/slash/);
  assert.match(dialogue, /\\k\d+\}line \{\\k\d+\}two/);
});
test("caption near the 180-char limit still produces a non-empty dialogue line", () => {
  const long = "x".repeat(179);
  const ass = buildCaptionAss([{ text: long, start_ms: 0, end_ms: 500 }]);
  const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue:"));
  assert.match(dialogue, /\{\\k\d+\}x/);
  // One unbroken 179-char word cannot fit the 6% inset, so it is hard-broken
  // into chunks that each fit the 632px safe width at 26px.
  const chunks = dialogue.replace(/^Dialogue:[^,]*,[^,]*,[^,]*,[^,]*,,0,0,0,,/, "").replace(/\{\\k\d+\}/, "").split("\\N");
  assert.ok(chunks.length > 1, "a single oversized word is broken instead of running off frame");
  for (const chunk of chunks) assert.ok(chunk.length <= 32, `chunk too wide: ${chunk.length}`);
  assert.equal(chunks.join(""), long, "no characters are dropped when a word is broken");
});
test("render job clip uses attached media input when provided", () => {
  const withMedia = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1" }]
  };
  const job = buildRenderJob(withMedia, "preview.mp4", {
    "asset-1": { path: "/tmp/media.mp4", type: "video/mp4" }
  }, "/tmp/job");
  const args = job.clips[0].args.join(" ");
  assert.match(args, /\/tmp\/media\.mp4/);
  assert.match(args, /-stream_loop -1/, "short B-roll must fill the authoritative scene duration");
  assert.doesNotMatch(args, /color=c=#202027/);
  assert.match(args, /force_original_aspect_ratio=increase/);
  assert.match(args, /-map 0:a/);
  assert.doesNotMatch(args, /anullsrc=/);
});
test("render job pads silent video with anullsrc and maps 1:a", () => {
  const withMedia = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1" }]
  };
  const job = buildRenderJob(withMedia, "preview.mp4", {
    "asset-1": { path: "/tmp/silent.mp4", type: "video/mp4", hasAudio: false }
  }, "/tmp/job");
  const args = job.clips[0].args.join(" ");
  assert.match(args, /anullsrc=/);
  assert.match(args, /-map 1:a/);
  assert.doesNotMatch(args, /-map 0:a/);
});
test("render job maps video audio from 0:a when hasAudio is true", () => {
  const withMedia = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1" }]
  };
  const job = buildRenderJob(withMedia, "preview.mp4", {
    "asset-1": { path: "/tmp/media.mp4", type: "video/mp4", hasAudio: true }
  }, "/tmp/job");
  const args = job.clips[0].args.join(" ");
  assert.match(args, /-map 0:a/);
  assert.doesNotMatch(args, /anullsrc=/);
});
test("landscape frame cover-crops to 16:9 instead of stretching", () => {
  const withMedia = {
    ...snapshot,
    scenes: [{
      ...snapshot.scenes[0],
      media_id: "asset-1",
      caption: "Wide line",
      overlay_look: "spoken"
    }]
  };
  const job = buildRenderJobWithProfile(withMedia, "preview.mp4", {
    "asset-1": { path: "/tmp/media.mp4", type: "video/mp4" }
  }, "/tmp/job", { width: 1920, height: 1080 });
  const args = job.clips[0].args.join(" ");
  assert.match(args, /scale=1920:1080:force_original_aspect_ratio=increase/);
  assert.match(args, /crop=1920:1080:/);
  assert.match(job.clips[0].assContents, /PlayResX: 1920/);
  assert.match(job.clips[0].assContents, /PlayResY: 1080/);
});
test("portrait captions keep the 720x1280 play resolution", () => {
  const job = buildRenderJob({
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], overlay_look: "spoken", caption: "Hello there" }]
  }, "preview.mp4", {}, "/tmp/job");
  assert.match(job.clips[0].assContents, /PlayResX: 720/);
  assert.match(job.clips[0].assContents, /PlayResY: 1280/);
});
test("render job clip crops around the scene's focal point", () => {
  const withFocal = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", focal_x: 0.8, focal_y: 0.2 }]
  };
  const job = buildRenderJob(withFocal, "preview.mp4", {
    "asset-1": { path: "/tmp/media.mp4", type: "video/mp4" }
  }, "/tmp/job");
  assert.match(job.clips[0].args.join(" "), /crop=720:1280:\(iw-ow\)\*0\.8:\(ih-oh\)\*0\.2/);
});
test("zoom motion Ken Burns from a 2x cover with the gentle default and the strong preset", () => {
  const zoomJob = buildRenderJob({
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], motion: "zoom", media_id: "asset-1" }]
  }, "preview.mp4", {
    "asset-1": { path: "/tmp/tall.jpg", type: "image/jpeg", width: 1080, height: 1920 }
  }, "/tmp/job");
  const args = zoomJob.clips[0].args.join(" ");
  assert.match(args, /crop=1440:2560:/);
  // Absent motion_strength is gentle: 1.00 to 1.06, so the frame keeps 6% of the
  // picture and text printed near an edge is not cropped away.
  assert.match(args, /z='1\+0\.0600\*\(0\.5-0\.5\*cos\(PI\*on\/\d+\)\)'/);
  assert.match(args, /flags=lanczos/);

  const strongJob = buildRenderJob({
    ...snapshot,
    brief: { ...snapshot.brief, motion_strength: "strong" },
    scenes: [{ ...snapshot.scenes[0], motion: "zoom", media_id: "asset-1" }]
  }, "preview.mp4", {
    "asset-1": { path: "/tmp/tall.jpg", type: "image/jpeg", width: 1080, height: 1920 }
  }, "/tmp/job");
  assert.match(strongJob.clips[0].args.join(" "), /z='1\+0\.3000\*\(0\.5-0\.5\*cos\(PI\*on\/\d+\)\)'/);

  const noneJob = buildRenderJob(snapshot, "preview.mp4", {}, "/tmp/job");
  assert.doesNotMatch(noneJob.clips[0].args.join(" "), /zoompan/);
});
test("push motion pans within the frame instead of a no-op", () => {
  const pushJob = buildRenderJob({
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], motion: "push" }]
  }, "preview.mp4", {}, "/tmp/job");
  assert.match(pushJob.clips[0].args.join(" "), /zoompan/);
  assert.match(pushJob.clips[0].args.join(" "), /z=1\.06/);
  assert.match(pushJob.clips[0].args.join(" "), /\(ih-ih\/zoom\)\*\(0\.5-0\.5\*cos/);

  const strongPush = buildRenderJob({
    ...snapshot,
    brief: { ...snapshot.brief, motion_strength: "strong" },
    scenes: [{ ...snapshot.scenes[0], motion: "push" }]
  }, "preview.mp4", {}, "/tmp/job");
  assert.match(strongPush.clips[0].args.join(" "), /z=1\.25/);
});
test("push pans sideways on a wide still and vertically on a tall still", () => {
  const scene = { ...snapshot.scenes[0], motion: "push", media_id: "asset-1" };
  const wide = buildRenderJob({ ...snapshot, scenes: [scene] }, "preview.mp4", {
    "asset-1": { path: "/tmp/wide.jpg", type: "image/jpeg", width: 1920, height: 1080 }
  }, "/tmp/job");
  assert.match(wide.clips[0].args.join(" "), /x=.\(iw-iw\/zoom\)\*\(0\.5-0\.5\*cos\(PI\*on\//);
  const tall = buildRenderJob({ ...snapshot, scenes: [scene] }, "preview.mp4", {
    "asset-1": { path: "/tmp/tall.jpg", type: "image/jpeg", width: 1080, height: 1920 }
  }, "/tmp/job");
  assert.match(tall.clips[0].args.join(" "), /y=.\(ih-ih\/zoom\)\*\(0\.5-0\.5\*cos\(PI\*on\//);
});
test("a whole-picture scene layers the picture over a blurred fill instead of cropping it", () => {
  const scene = {
    ...snapshot.scenes[0],
    media_id: "asset-1",
    motion: "push",
    fit: "contain",
    caption: "Wide line"
  };
  const job = buildRenderJob({ ...snapshot, scenes: [scene] }, "preview.mp4", {
    "asset-1": { path: "/tmp/wide.jpg", type: "image/jpeg", width: 1920, height: 1080 }
  }, "/tmp/job");
  const args = job.clips[0].args.join(" ");
  assert.match(args, /-filter_complex \[0:v\]split=2\[fill\]\[whole\]/);
  // The fill is the usual 2x cover crop, moving, blurred, and dimmed.
  assert.match(args, /\[fill\]scale=1440:2560:force_original_aspect_ratio=increase:flags=lanczos/);
  assert.match(args, /\[fill\][^[]*zoompan=z=1\.06:/);
  assert.match(args, /gblur=sigma=21/, "a 1280 tall frame blurs at sigma 21");
  assert.match(args, /eq=brightness=-0\.14:saturation=0\.85\[back\]/);
  // The picture itself is scaled to fit whole inside the frame, never cropped.
  assert.match(args, /\[whole\]scale=720:1280:force_original_aspect_ratio=decrease:flags=lanczos,setsar=1\[fit\]/);
  assert.match(args, /\[back\]\[fit\]overlay=\(W-w\)\/2:\(H-h\)\/2:shortest=1,subtitles=/);
  assert.match(args, /-map \[vout\]/);
  // Text is burned in over the composite, so the fill's motion cannot scale it.
  assert.ok(args.indexOf("overlay=(W-w)/2") < args.indexOf("subtitles="));

  const cover = buildRenderJob({ ...snapshot, scenes: [{ ...scene, fit: "cover" }] }, "preview.mp4", {
    "asset-1": { path: "/tmp/wide.jpg", type: "image/jpeg", width: 1920, height: 1080 }
  }, "/tmp/job");
  const coverArgs = cover.clips[0].args.join(" ");
  assert.doesNotMatch(coverArgs, /-filter_complex/);
  assert.doesNotMatch(coverArgs, /gblur=/);
  assert.match(coverArgs, /scale=1440:2560:force_original_aspect_ratio=increase/, "cover keeps the full-bleed crop");
});

test("the gentle default keeps the text band that the old 1.30 crop ate", () => {
  const job = (strength, motion = "zoom") => buildRenderJob({
    ...snapshot,
    brief: { ...snapshot.brief, ...(strength ? { motion_strength: strength } : {}) },
    scenes: [{ ...snapshot.scenes[0], motion, media_id: "asset-1" }]
  }, "preview.mp4", {
    "asset-1": { path: "/tmp/tall.jpg", type: "image/jpeg", width: 1080, height: 1920 }
  }, "/tmp/job").clips[0].args.join(" ");

  // ASS keeps 44 of 720 units clear on each side: 6.1% of the frame width.
  const safeInset = 44 / 720;
  // zoompan samples 1/zoom of the cover frame, so each edge loses half the rest.
  const zoomEdgeLoss = (args) => {
    const match = args.match(/z='1\+([\d.]+)\*/);
    assert.ok(match, "zoompan keeps an eased zoom expression");
    return (1 - 1 / (1 + Number(match[1]))) / 2;
  };
  // A pan holds its overscale and travels the whole overscan.
  const panEdgeLoss = (args) => {
    const match = args.match(/zoompan=z=([\d.]+):/);
    assert.ok(match, "pan keeps its preset overscale");
    return 1 - 1 / Number(match[1]);
  };

  const gentleZoom = zoomEdgeLoss(job());
  const strongZoom = zoomEdgeLoss(job("strong"));
  assert.ok(gentleZoom < safeInset, `gentle zoom keeps ${(1 - safeInset - gentleZoom).toFixed(3)} of the band`);
  assert.ok(strongZoom > safeInset, "the old 1.30 move cropped into the printed text");
  assert.ok(panEdgeLoss(job(undefined, "push")) < safeInset, "gentle pan stays inside the text band");
  assert.ok(panEdgeLoss(job("strong", "push")) > safeInset, "the strong pan is the opt-in crop");
  // The words themselves are burned after the move, so motion never scales them.
  assert.ok(job().indexOf("zoompan=") < job().indexOf("subtitles="));
});

test("render job gives every clip a frame-exact cut on the cumulative beat grid", () => {
  const bpm = 174;
  const beat = 60_000 / bpm;
  const beatCounts = [4, 3, 6, 7, 4, 3, 6, 4, 7, 3, 6, 4, 3, 7, 6, 4, 3, 6, 7, 4, 3, 6, 4];
  const beatSnapshot = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "stock", stock_id: "pulse", bpm, offset_ms: 0, level: 0.8 }
    },
    scenes: beatCounts.map((beats, order) => ({
      ...snapshot.scenes[0],
      id: `beat-${order}`,
      order,
      caption: `Beat ${order}`,
      duration_ms: beats * beat
    }))
  };
  const job = buildRenderJob(beatSnapshot, "preview.mp4", {}, "/tmp/job");
  let beatsSoFar = 0;
  let elapsedMs = 0;
  for (const [index, clip] of job.clips.entries()) {
    beatsSoFar += beatCounts[index];
    elapsedMs += clip.scene.duration_ms;
    const expectedFrame = (beatsSoFar * beat / 1000) * RENDER_FPS;
    const actualFrame = (elapsedMs / 1000) * RENDER_FPS;
    assert.ok(
      Math.abs(actualFrame - expectedFrame) <= 1,
      `clip ${index} is ${(actualFrame - expectedFrame).toFixed(2)} frames off the beat grid`
    );
    assert.match(clip.args.join(" "), new RegExp(`-r ${RENDER_FPS} `));
  }
});
test("a 23 photo reel renders 24 clips, in shot order, at 1076 frames", () => {
  const plan = photosToReelPlan({ photoCount: 23, bpm: 174 });
  const scenes = photosToReelScenes(plan, { ids: plan.shots.map((_, index) => `photo-${index}`) });
  const job = buildRenderJob({ ...snapshot, scenes }, "preview.mp4", {}, "/tmp/job");
  assert.equal(scenes.length, 24);
  assert.equal(job.clips.length, 24);
  assert.deepEqual(
    job.clips.map((clip) => clip.scene.id),
    scenes.map((scene) => scene.id)
  );
  // The concat list is the render order, one line per clip.
  assert.deepEqual(
    job.listContents.trimEnd().split("\n"),
    job.clips.map((clip) => `file '${clip.path}'`)
  );
  const frames = job.clips.reduce((sum, clip) => sum + clip.scene.duration_ms, 0) / 1000 * RENDER_FPS;
  assert.equal(Math.round(frames), 1076);
  assert.equal(job.clips.at(-1).scene.id, "photo-23");
});
test("concat mixdown amixes an uploaded soundtrack under the cut", () => {
  const withBed = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "upload", media_id: "bed", bpm: 120, offset_ms: 0, level: 0.4 }
    }
  };
  const job = buildRenderJob(withBed, "preview.mp4", {
    bed: { path: "/tmp/bed.mp3", type: "audio/mpeg" }
  }, "/tmp/job");
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /amix=/);
  assert.match(concat, /volume=0\.4/);
  assert.match(concat, /\/tmp\/bed.mp3/);
  assert.match(concat, /-stream_loop -1/);
});
test("concat mixdown amixes a voice-over without looping and ducks the bed", () => {
  const withVo = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "upload", media_id: "bed", bpm: 120, offset_ms: 0, level: 0.4 },
      voiceover: { media_id: "vo", offset_ms: 250, level: 1 }
    }
  };
  const job = buildRenderJob(withVo, "preview.mp4", {
    bed: { path: "/tmp/bed.mp3", type: "audio/mpeg" },
    vo: { path: "/tmp/vo.wav", type: "audio/wav" }
  }, "/tmp/job");
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /\/tmp\/vo\.wav/);
  assert.match(concat, /volume=1\[vo\]/);
  assert.match(concat, /volume=0\.088\[bed\]/);
  assert.match(concat, /amix=inputs=3/);
  assert.match(concat, /-ss 0\.250/);
  assert.doesNotMatch(concat, /-stream_loop -1 -i \/tmp\/vo\.wav/);
});
test("muted voice-over does not duck the music bed", () => {
  const muted = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "upload", media_id: "bed", bpm: 120, offset_ms: 0, level: 0.4 },
      voiceover: { media_id: "vo", offset_ms: 0, level: 0 }
    }
  };
  const job = buildRenderJob(muted, "preview.mp4", {
    bed: { path: "/tmp/bed.mp3", type: "audio/mpeg" },
    vo: { path: "/tmp/vo.wav", type: "audio/wav" }
  }, "/tmp/job");
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /volume=0\.4\[bed\]/);
  assert.match(concat, /volume=0\[vo\]/);
});
test("concat mixdown amixes a voice-over without a music bed", () => {
  const withVo = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      voiceover: { media_id: "vo", offset_ms: 0, level: 0.9 }
    }
  };
  const job = buildRenderJob(withVo, "preview.mp4", {
    vo: { path: "/tmp/vo.wav", type: "audio/wav" }
  }, "/tmp/job");
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /volume=0\.9\[vo\]/);
  assert.match(concat, /amix=inputs=2/);
  assert.doesNotMatch(concat, /-stream_loop/);
});
test("concat mixdown uses the licensed catalog file for a stock bed", () => {
  assert.match(stockBedPath("pulse") ?? "", /pulse\.mp3$/);
  const withBed = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "stock", stock_id: "pulse", bpm: 101, offset_ms: 0, level: 0.8 }
    }
  };
  const job = buildRenderJob(withBed, "preview.mp4", {}, "/tmp/job");
  const concat = job.concatArgs.join(" ");
  assert.match(concat, /amix=/);
  assert.match(concat, /pulse\.mp3/);
  assert.match(concat, /Funkorama/);
  assert.match(concat, /Kevin MacLeod/);
  assert.match(concat, /Funkorama by Kevin MacLeod, CC BY 3\.0, excerpt/);
  assert.match(concat, /comment=https:\/\/incompetech\.com\/music\/royalty-free\/index\.html\?isrc=USUAN1100474/);
  assert.equal(concat.includes("\u2014"), false);
});

test("new DnB stock beds resolve to files and write title, artist, copyright metadata", () => {
  for (const id of ["banger", "rush"]) {
    const bed = stockBeds.find((item) => item.id === id);
    assert.ok(bed, `catalogue entry ${id}`);
    assert.match(stockBedPath(id) ?? "", new RegExp(`${id}\\.mp3$`));
    const mix = resolveSoundtrackMix({
      ...snapshot,
      brief: {
        ...snapshot.brief,
        soundtrack: { kind: "stock", stock_id: id, bpm: bed.bpm, offset_ms: 0, level: 0.8 }
      }
    }, {});
    assert.equal(mix?.title, bed.title);
    assert.equal(mix?.artist, bed.artist);
    assert.equal(mix?.license, bed.license);
    assert.equal(mix?.sourceUrl, bed.sourceUrl);
    const meta = soundtrackMetadata(mix).join(" ");
    assert.match(meta, new RegExp(`title=${bed.title}`));
    assert.match(meta, new RegExp(`artist=${bed.artist}`));
    assert.match(meta, new RegExp(`copyright=${stockBedCredit(bed).replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(meta, new RegExp(`comment=${bed.sourceUrl.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    assert.match(meta, /excerpt/);
    assert.equal(meta.includes("\u2014"), false);
    if (id === "banger") {
      assert.match(meta, /escp\.space/);
      assert.match(meta, /escp-music\.bandcamp\.com/);
      assert.equal(
        stockBedCredit(bed),
        "Banger by e s c p, CC BY 4.0, excerpt (https://www.escp.space https://escp-music.bandcamp.com)"
      );
    }
  }
});
test("render job sorts scenes by order and gives each its own clip", () => {
  const twoScenes = {
    ...snapshot,
    scenes: [
      { ...snapshot.scenes[0], id: "scene-b", order: 1, media_id: "asset-2", caption: "Second" },
      { ...snapshot.scenes[0], id: "scene-a", order: 0, media_id: "asset-1", caption: "First" }
    ]
  };
  const job = buildRenderJob(twoScenes, "preview.mp4", {
    "asset-1": { path: "/tmp/first.mp4", type: "video/mp4" },
    "asset-2": { path: "/tmp/second.mp4", type: "video/mp4" }
  }, "/tmp/job");
  assert.equal(job.clips.length, 2);
  assert.match(job.clips[0].args.join(" "), /\/tmp\/first\.mp4/);
  assert.match(job.clips[0].assContents ?? "", /First/);
  assert.match(job.clips[1].args.join(" "), /\/tmp\/second\.mp4/);
  assert.match(job.clips[1].assContents ?? "", /Second/);
  assert.match(job.listContents, new RegExp(job.clips[0].path.replaceAll(".", "\\.")));
  assert.match(job.listContents, new RegExp(job.clips[1].path.replaceAll(".", "\\.")));
});
test("render job duration is the honest per-scene sum, not first-scene-only", () => {
  const twoScenes = {
    ...snapshot,
    scenes: [
      { ...snapshot.scenes[0], id: "scene-a", order: 0, duration_ms: 700, media_id: "asset-1" },
      { ...snapshot.scenes[0], id: "scene-b", order: 1, duration_ms: 900 }
    ]
  };
  const job = buildRenderJob(twoScenes, "preview.mp4", {
    "asset-1": { path: "/tmp/first.mp4", type: "video/mp4" }
  }, "/tmp/job");
  assert.match(job.clips[0].args.join(" "), /-t 0\.7 -i \/tmp\/first\.mp4/);
  assert.match(job.clips[1].args.join(" "), /d=0\.9/);
});
test("cancellation removes partial output, rejects, and leaves no temp clips", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-cancel-"));
  const output = join(directory, "preview.mp4");
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(renderPreview(output, snapshot, controller.signal));
  await assert.rejects(readFile(output), { code: "ENOENT" });
  assert.deepEqual(await readdir(directory), []);
});
test("worker renders the 720p accurate preview outside the API", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-render-"));
  const output = join(directory, "preview.mp4");
  await renderPreview(output, snapshot);
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
  const audio = await probeAudioStream(output);
  assert.ok(audio, "expected an audio stream on the preview");
  assert.equal(audio.codec_name, "aac");
  assert.deepEqual(await readdir(directory), ["preview.mp4"]);
});
test("renderPreview does not throw for captions with filtergraph-hostile characters", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-caption-special-"));
  const output = join(directory, "preview.mp4");
  const special = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], caption: "100% {ok} [x], don't" }]
  };
  await renderPreview(output, special);
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
});
test("renderPlan cues burn as one karaoke caption with the full phrase visible", () => {
  const multiSentence = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], caption: "First part happens now. Second part happens later.", duration_ms: 4000 }]
  };
  const plan = renderPlan(multiSentence, referenceProfile);
  const cues = plan.scenes[0].caption_cues;
  assert.ok(cues.length >= 2, "multi-sentence caption still yields timing cues");
  const ass = buildCaptionAss(cues);
  const dialogues = ass.split("\n").filter((line) => line.startsWith("Dialogue:"));
  assert.equal(dialogues.length, 1, "karaoke keeps the whole caption on one line");
  assert.match(dialogues[0], /\\k\d+/);
  assert.match(ass, /First \{\\k\d+\}part \{\\k\d+\}happens \{\\k\d+\}now\./);
  assert.match(ass, /Second \{\\k\d+\}part \{\\k\d+\}happens \{\\k\d+\}later\./);
});
test("worker renders a preview with multiple timed caption cues burned in", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-multi-cue-"));
  const output = join(directory, "preview.mp4");
  const multiSentence = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], caption: "First part happens now. Second part happens later.", duration_ms: 1500 }]
  };
  await renderPreview(output, multiSentence);
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
});
test("worker burns caption pixels into the rendered frame", async () => {
  const withCaptionDirectory = await mkdtemp(join(tmpdir(), "fengine-caption-visible-"));
  const withoutCaptionDirectory = await mkdtemp(join(tmpdir(), "fengine-caption-empty-"));
  const withCaption = join(withCaptionDirectory, "preview.mp4");
  const withoutCaption = join(withoutCaptionDirectory, "preview.mp4");
  await renderPreview(withCaption, snapshot);
  await renderPreview(withoutCaption, {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], caption: "" }]
  });
  assert.notEqual(await frameHash(withCaption), await frameHash(withoutCaption));
});
test("worker renders attached fixture media into the preview", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-media-render-"));
  const output = join(directory, "preview.mp4");
  const withMedia = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500 }]
  };
  await renderPreview(output, withMedia, undefined, {
    "asset-1": { path: join(fixtures, "scene_one.mp4"), type: "video/mp4" }
  });
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
});
test("worker concatenates every scene's media with an honest total duration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-multi-render-"));
  const output = join(directory, "preview.mp4");
  const multiScene = {
    ...snapshot,
    scenes: [
      { ...snapshot.scenes[0], id: "scene-a", order: 0, duration_ms: 500, media_id: "asset-1", caption: "First" },
      { ...snapshot.scenes[0], id: "scene-b", order: 1, duration_ms: 700, caption: "Second" }
    ]
  };
  await renderPreview(output, multiScene, undefined, {
    "asset-1": { path: join(fixtures, "scene_one.mp4"), type: "video/mp4" }
  });
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
  const probed = await probeMediaFile(output);
  assert.ok(probed.duration_ms, "expected a probeable duration");
  assert.ok(
    Math.abs(probed.duration_ms - 1200) < 200,
    `expected ~1200ms (500+700), got ${probed.duration_ms}`
  );
  const audio = await probeAudioStream(output);
  assert.ok(audio, "expected an audio stream on the concatenated preview");
  assert.equal(audio.codec_name, "aac");
  assert.deepEqual(await readdir(directory), ["preview.mp4"]);
});
test("worker renders a 24 shot photo reel end to end", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-photo-reel-render-"));
  const output = join(directory, "preview.mp4");
  const plan = photosToReelPlan({ photoCount: 23, bpm: 174 });
  const scenes = photosToReelScenes(plan, { ids: plan.shots.map((_, index) => `photo-${index}`) })
    .map((scene) => ({ ...scene, media_id: "asset-1" }));
  // A compact frame keeps the render quick. Clip count and reel length are the point.
  await renderPreviewWithProfile(output, { ...snapshot, scenes }, undefined, {
    "asset-1": { path: join(fixtures, "still.jpg"), type: "image/jpeg" }
  }, { width: 180, height: 320 });
  const probed = await probeMediaFile(output);
  assert.ok(
    Math.abs((probed.duration_ms ?? 0) - plan.total_ms) < 500,
    `expected ~${Math.round(plan.total_ms)}ms, got ${probed.duration_ms}`
  );
  assert.ok(await probeAudioStream(output), "expected an audio stream on the photo reel preview");
  assert.deepEqual(await readdir(directory), ["preview.mp4"]);
});
test("worker renders image-only scene with a silent audio pad", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-still-render-"));
  const output = join(directory, "preview.mp4");
  const withStill = {
    ...snapshot,
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500, caption: "" }]
  };
  await renderPreview(output, withStill, undefined, {
    "asset-1": { path: join(fixtures, "still.jpg"), type: "image/jpeg" }
  });
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
  const audio = await probeAudioStream(output);
  assert.ok(audio, "expected a silent audio pad on still-only scenes");
  assert.equal(audio.codec_name, "aac");
});
test("worker mixdown burns a 24kHz mono voice-over into the concat", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-vo-mixdown-"));
  const vo = join(directory, "vo.wav");
  await new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=24000:duration=2",
      "-ac", "1", "-c:a", "pcm_s16le", vo
    ], { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
  });
  const output = join(directory, "preview.mp4");
  const withVo = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      voiceover: { media_id: "vo", offset_ms: 0, level: 1 }
    },
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500, caption: "" }]
  };
  await renderPreview(output, withVo, undefined, {
    "asset-1": { path: join(fixtures, "still.jpg"), type: "image/jpeg" },
    vo: { path: vo, type: "audio/wav" }
  });
  const meanVolume = await new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-i", output, "-af", "volumedetect", "-f", "null", "-"], {
      stdio: ["ignore", "ignore", "pipe"]
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", (code) => {
      const match = stderr.match(/mean_volume:\s*(-?[\d.]+)/);
      if (code === 0 && match) resolve(Number(match[1]));
      else reject(new Error(`volumedetect failed (${code}): ${stderr.slice(-400)}`));
    });
  });
  assert.ok(meanVolume > -60, `expected audible voice-over, mean_volume ${meanVolume} dB`);
});
test("worker mixdown burns the soundtrack into the concat", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-mixdown-"));
  const bed = join(directory, "bed.wav");
  await new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=880:sample_rate=44100:duration=2",
      "-c:a", "pcm_s16le", bed
    ], { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
  });
  const output = join(directory, "preview.mp4");
  const withBed = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "upload", media_id: "bed", bpm: 120, offset_ms: 0, level: 1 }
    },
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500, caption: "" }]
  };
  await renderPreview(output, withBed, undefined, {
    "asset-1": { path: join(fixtures, "still.jpg"), type: "image/jpeg" },
    bed: { path: bed, type: "audio/wav" }
  });
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  const audio = await probeAudioStream(output);
  assert.ok(audio, "expected mixed audio on the export");
  assert.equal(audio.codec_name, "aac");
});
test("final concat copies clip video and remuxes a soundtrack without a second video encode", async () => {
  const directory = await mkdtemp(join(tmpdir(), "fengine-final-copy-"));
  const bed = join(directory, "bed.wav");
  await new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", [
      "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=2",
      "-c:a", "pcm_s16le", bed
    ], { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)));
  });
  const output = join(directory, "final.mp4");
  const finalProfile = { width: 720, height: 1280 };
  const withBed = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "upload", media_id: "bed", bpm: 120, offset_ms: 0, level: 1 }
    },
    scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500, caption: "", motion: "zoom" }]
  };
  const media = {
    "asset-1": { path: join(fixtures, "still.jpg"), type: "image/jpeg" },
    bed: { path: bed, type: "audio/wav" }
  };
  const job = buildRenderJobWithProfile(withBed, output, media, directory, finalProfile);
  assert.match(job.concatArgs.join(" "), /-c:v copy/);
  assert.doesNotMatch(job.concatArgs.join(" "), /-c:v h264/);
  await renderPreviewWithProfile(output, withBed, undefined, media, finalProfile);
  const bytes = await readFile(output);
  assert.ok(bytes.length > 1000);
  assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
  const probed = await probeMediaFile(output);
  assert.equal(probed.width, 720);
  assert.equal(probed.height, 1280);
  const audio = await probeAudioStream(output);
  assert.ok(audio, "expected mixed audio on the final export");
  assert.equal(audio.codec_name, "aac");
});
test("worker renders zoompan motion (zoom, zoom out, and push) without ffmpeg errors", async () => {
  for (const motion of ["zoom", "zoom_out", "push"]) {
    const directory = await mkdtemp(join(tmpdir(), `fengine-motion-${motion}-`));
    const output = join(directory, "preview.mp4");
    const withMotion = {
      ...snapshot,
      scenes: [{ ...snapshot.scenes[0], media_id: "asset-1", duration_ms: 500, motion }]
    };
    await renderPreview(output, withMotion, undefined, {
      "asset-1": { path: join(fixtures, "scene_one.mp4"), type: "video/mp4" }
    });
    const bytes = await readFile(output);
    assert.ok(bytes.length > 1000, `${motion} render produced output`);
    assert.match(bytes.subarray(4, 12).toString("ascii"), /ftyp/);
  }
});
test("hosted worker can share the API database URL when QUEUE_DATABASE_URL is unset", async () => {
  const source = await readFile(new URL("../src/start.ts", import.meta.url), "utf8");
  assert.match(source, /QUEUE_DATABASE_URL\?\.trim\(\) \|\| required\("DATABASE_URL"\)/);
});

test("hosted Hetzner compose runs a worker process that can render", async () => {
  const compose = await readFile(new URL("../../../deploy/hetzner/docker-compose.yml", import.meta.url), "utf8");
  assert.match(compose, /RENDER_WIDTH: \$\{RENDER_WIDTH:-1080\}/);
  assert.match(compose, /RENDER_HEIGHT: \$\{RENDER_HEIGHT:-1920\}/);
  assert.match(compose, /command: \["node", "apps\/worker\/dist\/start\.js"\]/);
  const docker = await readFile(new URL("../../api/Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /apps\/worker\/dist/);
  assert.match(docker, /apps\/worker\/assets\/fonts/);
  assert.match(docker, /usr\/local\/bin\/ffmpeg/);
  assert.match(docker, /FFMPEG_RELEASE_TAG=autobuild-/);
  const workerDocker = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  assert.match(workerDocker, /packages\/fal-host\/dist/);
  assert.match(workerDocker, /apps\/worker\/assets\/fonts/);
  assert.match(workerDocker, /apps\/worker\/assets\/brand/);
  assert.match(docker, /apps\/worker\/assets\/brand/);
  assert.equal(
    docker.match(/ARG FFMPEG_SHA256=.*/)?.[0],
    workerDocker.match(/ARG FFMPEG_SHA256=.*/)?.[0]
  );
});

test("render download trusts etag when import stored a placeholder digest", async () => {
  const source = await readFile(new URL("../src/runtime.ts", import.meta.url), "utf8");
  const start = source.indexOf("async downloadSealed");
  const end = source.indexOf("async seal(", start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end);
  assert.match(fn, /await this\.download\(/);
  assert.doesNotMatch(fn, /sealed object identity mismatch/);
});

test("worker GetObject uses If-Match and omits VersionId for R2", async () => {
  const source = await readFile(new URL("../src/runtime.ts", import.meta.url), "utf8");
  const start = source.indexOf("private async download(");
  const end = source.indexOf("async downloadSealed", start);
  assert.ok(start >= 0 && end > start);
  const fn = source.slice(start, end);
  assert.match(fn, /IfMatch: etag/);
  assert.doesNotMatch(fn, /VersionId: versionId/);
});

// Frame-bound checks: evaluate the zoompan expressions at the first, middle
// and last output frame the way FFmpeg does (on = output frame index).
function zoompanAt(filter, on, iw, ih) {
  const part = (key) => filter.match(new RegExp(`${key}='?([^':]+)'?(?::|$)`))[1];
  const evalExpr = (expr, zoom) => Function("on", "iw", "ih", "zoom", "PI", "cos", `return ${expr};`)(on, iw, ih, zoom, Math.PI, Math.cos);
  const zoom = evalExpr(part("z"), 1);
  return { zoom, x: evalExpr(part("x"), zoom), y: evalExpr(part("y"), zoom) };
}
function motionFilterFor(motion, media, strength) {
  const job = buildRenderJob({
    ...snapshot,
    brief: strength ? { ...snapshot.brief, motion_strength: strength } : snapshot.brief,
    scenes: [{ ...snapshot.scenes[0], motion, duration_ms: 3000, media_id: "asset-1" }]
  }, "final.mp4", { "asset-1": media }, "/tmp/job", { width: 1080, height: 1920 });
  const args = job.clips[0].args;
  return args[args.indexOf("-vf") + 1].split(",").find((part) => part.startsWith("zoompan="));
}
test("zoom eases between the preset endpoints and stays centred", () => {
  const media = { path: "/tmp/w.jpg", type: "image/jpeg", width: 3000, height: 2000 };
  const iw = 2160, ih = 3840, last = 89;
  for (const strength of [undefined, "gentle", "strong"]) {
    // Absent motion_strength has to read as gentle, which is 1.00 to 1.06.
    const preset = MOTION_PRESETS[strength ?? "gentle"];
    const filter = motionFilterFor("zoom", media, strength);
    const first = zoompanAt(filter, 0, iw, ih), mid = zoompanAt(filter, 44.5, iw, ih), end = zoompanAt(filter, last, iw, ih);
    assert.ok(Math.abs(first.zoom - preset.zoomStart) < 1e-9, `${strength} starts at ${preset.zoomStart}`);
    assert.ok(Math.abs(end.zoom - preset.zoomEnd) < 1e-9, `${strength} ends at ${preset.zoomEnd}`);
    assert.ok(Math.abs(mid.zoom - (preset.zoomStart + preset.zoomEnd) / 2) < 1e-6, "ease-in-out is symmetric");
    assert.ok(zoompanAt(filter, 3, iw, ih).zoom - first.zoom < (end.zoom - first.zoom) / 89, "eases in");
    for (const on of [0, 30, 60, last]) {
      const at = zoompanAt(filter, on, iw, ih);
      assert.ok(at.x >= 0 && at.x + iw / at.zoom <= iw + 1e-6, "no edge on x");
      assert.ok(at.y >= 0 && at.y + ih / at.zoom <= ih + 1e-6, "no edge on y");
    }
  }
});
test("zoom out starts on the preset end and eases back to the plain cover", () => {
  const media = { path: "/tmp/w.jpg", type: "image/jpeg", width: 3000, height: 2000 };
  const iw = 2160, ih = 3840, last = 89;
  for (const strength of [undefined, "gentle", "strong"]) {
    const preset = MOTION_PRESETS[strength ?? "gentle"];
    const filter = motionFilterFor("zoom_out", media, strength);
    const first = zoompanAt(filter, 0, iw, ih), mid = zoompanAt(filter, 44.5, iw, ih), end = zoompanAt(filter, last, iw, ih);
    assert.ok(Math.abs(first.zoom - preset.zoomEnd) < 1e-9);
    assert.ok(Math.abs(end.zoom - preset.zoomStart) < 1e-9);
    assert.ok(Math.abs(mid.zoom - (preset.zoomStart + preset.zoomEnd) / 2) < 1e-6, "ease-in-out is symmetric");
    assert.ok(first.zoom - zoompanAt(filter, 3, iw, ih).zoom < (first.zoom - end.zoom) / 89, "eases out");
    for (const on of [0, 30, 60, last]) {
      const at = zoompanAt(filter, on, iw, ih);
      assert.ok(at.x >= 0 && at.x + iw / at.zoom <= iw + 1e-6, "no edge on x");
      assert.ok(at.y >= 0 && at.y + ih / at.zoom <= ih + 1e-6, "no edge on y");
    }
  }
});
test("pan overscales to the preset and travels its overscan on a wide still", () => {
  const media = { path: "/tmp/w.jpg", type: "image/jpeg", width: 3000, height: 2000 };
  const iw = 2160, ih = 3840;
  for (const strength of [undefined, "gentle", "strong"]) {
    const preset = MOTION_PRESETS[strength ?? "gentle"];
    const filter = motionFilterFor("push", media, strength);
    const first = zoompanAt(filter, 0, iw, ih), end = zoompanAt(filter, 89, iw, ih);
    assert.equal(first.zoom, preset.panScale);
    const travelOfFrame = (end.x - first.x) / (iw / first.zoom);
    assert.ok(Math.abs(travelOfFrame - (preset.panScale - 1)) < 1e-9, `travel ${travelOfFrame}`);
    assert.ok(first.x >= 0 && end.x + iw / end.zoom <= iw + 1e-6, "pan stays inside the overscan");
    // The window starts on the leading edge of the overscan and ends on the
    // trailing one, which is the direction the studio preview has to follow.
    assert.ok(Math.abs(first.x) < 1e-9, "pan starts on the left edge of the overscan");
    assert.ok(Math.abs(end.x + iw / end.zoom - iw) < 1e-6, "pan ends on the right edge of the overscan");
    assert.ok(Math.abs(first.y - (ih - ih / preset.panScale) / 2) < 1e-9, "wide pan keeps y centred");
  }
});
test("pan travels the same fraction of the frame height on a tall still, None stays static", () => {
  const media = { path: "/tmp/t.jpg", type: "image/jpeg", width: 2000, height: 3000 };
  const iw = 2160, ih = 3840;
  for (const strength of [undefined, "gentle", "strong"]) {
    const preset = MOTION_PRESETS[strength ?? "gentle"];
    const filter = motionFilterFor("push", media, strength);
    const first = zoompanAt(filter, 0, iw, ih), end = zoompanAt(filter, 89, iw, ih);
    assert.ok(Math.abs((end.y - first.y) / (ih / first.zoom) - (preset.panScale - 1)) < 1e-9);
    assert.ok(first.y >= 0 && end.y + ih / end.zoom <= ih + 1e-6, "pan stays inside the overscan");
    assert.ok(Math.abs(first.y) < 1e-9, "pan starts on the top edge of the overscan");
    assert.ok(Math.abs(end.y + ih / end.zoom - ih) < 1e-6, "pan ends on the bottom edge of the overscan");
    assert.ok(Math.abs(first.x - (iw - iw / preset.panScale) / 2) < 1e-9, "tall pan keeps x centred");
  }
  assert.equal(motionFilterFor("none", media), undefined);
});

test("render output audio status stays silent for a muted mix", () => {
  const silent = renderOutputAudioStatus(snapshot, {}, false);
  assert.equal(silent, "silent");
  assert.equal(isAudibleMeanVolume(-91), false);
  assert.equal(isAudibleMeanVolume(-40), true);
});
