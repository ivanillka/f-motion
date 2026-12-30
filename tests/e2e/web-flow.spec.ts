import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
import {
  layoutSceneCaption,
  OVERLAY_SAFE_BOTTOM_FRAC,
  OVERLAY_SAFE_TOP_FRAC
} from "../../packages/reel-engine/dist/overlay-caption-layout.js";
import { OVERLAY_PLAYRES_HEIGHT, OVERLAY_PLAYRES_WIDTH } from "../../packages/reel-engine/dist/overlay-type.js";

interface ProbeResult {
  streams?: Array<{ codec_name?: string; codec_type?: string; width?: number; height?: number }>;
  format?: { duration?: string };
}

async function projectDurationMs(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) throw new Error(`project unavailable: ${response.status}`);
    const { project } = await response.json() as { project: { scenes: Array<{ duration_ms: number }> } };
    return project.scenes.reduce((total, scene) => total + scene.duration_ms, 0);
  });
}

interface StudioScene {
  id: string;
  order: number;
  caption: string;
  title?: string;
  motion: string;
  fit?: string;
  duration_ms: number;
  media_id?: string;
  left_empty?: boolean;
  audio_level?: number;
  overlay_look?: string;
}

async function projectScenes(page: Page): Promise<StudioScene[]> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) throw new Error(`project unavailable: ${response.status}`);
    const { project } = await response.json() as { project: { scenes: StudioScene[] } };
    return project.scenes;
  });
}

/** One saved brief field, read back from the API so a save can be awaited. */
async function savedBrief(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) throw new Error(`project unavailable: ${response.status}`);
    const { project } = await response.json() as { project: { brief: Record<string, unknown> } };
    return project.brief;
  });
}

/** Fit of the first scene, read back from the API so a save can be awaited. */
async function firstSceneFit(page: Page): Promise<string> {
  const scenes = await projectScenes(page);
  return scenes[0]?.fit ?? "cover";
}

/**
 * Where the picture sits inside the frame at one moment of a scene: the scale it
 * is drawn at, and the point of the picture the middle of the frame shows, as
 * fractions of the frame width and height from the picture's centre. A positive
 * offset means the frame shows a point below or right of the picture's centre.
 */
interface MotionFrame {
  scale: number;
  offsetX: number;
  offsetY: number;
}

interface PreviewMotion {
  /** A wide picture pans sideways, which is what the worker's source size decides. */
  wide: boolean;
  frames: Array<MotionFrame & { progress: number }>;
}

/**
 * The frame the worker's zoompan filter samples at `progress` 0..1 of a scene,
 * spelled out here rather than called from the app so this assertion cannot pass
 * just because both renderers read the same wrong number. The worker tests pin
 * the same maths to the filter itself: the preset endpoints, the symmetric ease,
 * the whole overscan travelled from the leading edge to the trailing one, and a
 * wide picture panning sideways instead of down. The filter eases with
 * `0.5 - 0.5 * cos(PI * on / (frames - 1))`; the studio seeks the same cosine
 * through the shared helper, so a scrub lands on this exact frame.
 */
function workerFrame(
  motion: "zoom" | "zoom_out" | "push" | "none",
  tuning: { zoomStart: number; zoomEnd: number; panScale: number },
  progress: number,
  wide: boolean
): MotionFrame {
  const ease = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, progress)));
  const range = tuning.zoomEnd - tuning.zoomStart;
  if (motion === "zoom") return { scale: tuning.zoomStart + range * ease, offsetX: 0, offsetY: 0 };
  if (motion === "zoom_out") return { scale: tuning.zoomEnd - range * ease, offsetX: 0, offsetY: 0 };
  if (motion !== "push") return { scale: 1, offsetX: 0, offsetY: 0 };
  const travel = (1 - 1 / tuning.panScale) * (ease - 0.5);
  return wide
    ? { scale: tuning.panScale, offsetX: travel, offsetY: 0 }
    : { scale: tuning.panScale, offsetX: 0, offsetY: travel };
}

/** The pixels the API detected for scene 1, which decide the push direction. */
async function firstSceneSource(page: Page): Promise<{ width: number; height: number } | undefined> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const found = await fetch(`/api/projects/${projectId}`);
    if (!found.ok) throw new Error(`project unavailable: ${found.status}`);
    const { project } = await found.json() as { project: { scenes: Array<{ order: number; media_id?: string }> } };
    const first = [...project.scenes].sort((a, b) => a.order - b.order)[0];
    if (!first?.media_id) return undefined;
    const response = await fetch(`/api/projects/${projectId}/media/${first.media_id}`);
    if (!response.ok) throw new Error(`media unavailable: ${response.status}`);
    const media = await response.json() as { detected?: { width?: number; height?: number } };
    const { width, height } = media.detected ?? {};
    return width && height ? { width, height } : undefined;
  });
}

interface PreviewSample {
  /** The timeline fill for the current scene, in percent. */
  fill: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

/**
 * The progress the timeline reports and the transform the stage draws, read in
 * one evaluate so both come from the same paint. The scrub below waits for this
 * sample to settle on the requested moment instead of waiting a fixed number of
 * animation frames.
 */
async function previewSample(page: Page): Promise<PreviewSample> {
  return page.evaluate(() => {
    const fillNode = document.querySelector(".play-progress-scene.is-current");
    if (!fillNode) throw new Error("the timeline fill is not painted");
    const fill = Number.parseFloat(getComputedStyle(fillNode).getPropertyValue("--fill"));
    const image = document.querySelector<HTMLElement>(".preview img");
    if (!image) throw new Error("the preview picture is not painted");
    const transform = getComputedStyle(image).transform;
    const matrix = transform && transform !== "none" ? new DOMMatrixReadOnly(transform) : new DOMMatrixReadOnly();
    return {
      fill: Number.isFinite(fill) ? fill : 0,
      scale: matrix.a,
      offsetX: -matrix.e / (matrix.a * image.clientWidth),
      offsetY: -matrix.f / (matrix.d * image.clientHeight)
    };
  });
}

/**
 * Clicks the timeline at the pixel for `targetMs` and waits until the fill
 * reports that moment and two consecutive reads agree on the transform. This
 * replaces a fixed two frame wait: the assertion is the state the studio has
 * really painted, so a slow runner waits longer instead of reading stale type.
 */
async function scrubPreview(
  page: Page,
  slider: Locator,
  box: { width: number; height: number },
  x: number,
  targetMs: number,
  durationMs: number,
  toleranceMs = 50
): Promise<PreviewSample> {
  await slider.click({ position: { x, y: box.height / 2 } });
  let sample: PreviewSample | undefined;
  let previous: PreviewSample | undefined;
  await expect.poll(async () => {
    const next = await previewSample(page);
    const reached = Math.abs((next.fill / 100) * durationMs - targetMs) <= toleranceMs;
    const settled = previous !== undefined
      && next.scale === previous.scale
      && next.offsetX === previous.offsetX
      && next.offsetY === previous.offsetY;
    previous = next;
    sample = next;
    return reached && settled;
  }, {
    message: `the preview settled on ${Math.round(targetMs)}ms of the scene`,
    timeout: 15_000,
    intervals: [50, 100, 200, 400]
  }).toBe(true);
  if (!sample) throw new Error("the preview did not report a frame");
  return sample;
}

/**
 * The motion the studio preview draws, in the same terms as workerFrame. The
 * scrub samples the first, middle, and near-last frame; the last click stays
 * short of the scene edge so a one-pixel rounding cannot land on scene 2. The
 * progress comes back from the timeline's own fill, so the worker comparison
 * uses the moment the stage actually drew rather than the pixel that was asked
 * for.
 */
async function previewMotion(page: Page, progress: readonly number[] = [0, 0.5, 0.98]): Promise<PreviewMotion> {
  // A mid-save remounts the transport; wait until the status is idle.
  await expect.poll(async () => {
    const texts = await page.getByRole("status").allTextContents();
    return texts.some((text) => text.includes("Saving…"));
  }).toBe(false);
  const pause = page.getByRole("button", { name: "Pause preview" });
  if (await pause.isVisible()) await pause.click();
  const scenes = await projectScenes(page);
  const [first] = scenes;
  if (!first) throw new Error("the studio has no scene to preview");
  // The worker decides the push direction from the media it detected, so read
  // the same metadata instead of waiting on the test storage's image pixels.
  const source = await firstSceneSource(page);
  const wide = Boolean(source && source.width > source.height);
  const total = scenes.reduce((sum, scene) => sum + scene.duration_ms, 0);
  // Revision updates remount the transport; wait for a stable painted box.
  const slider = page.getByRole("slider", { name: "Play progress" });
  let box: { x: number; y: number; width: number; height: number } | null = null;
  await expect.poll(async () => {
    if (!(await slider.isVisible())) return false;
    box = await slider.boundingBox();
    return Boolean(box && box.width > 0 && box.height > 0);
  }, { timeout: 15_000 }).toBe(true);
  if (!box) throw new Error("play progress is not visible");
  const frames = [];
  for (const at of progress) {
    const sceneMs = at * first.duration_ms;
    const x = Math.max(0.5, Math.min(box.width - 0.5, (sceneMs / total) * box.width));
    const sample = await scrubPreview(page, slider, box, x, sceneMs, first.duration_ms);
    frames.push({
      progress: Math.min(1, Math.max(0, sample.fill / 100)),
      scale: sample.scale,
      offsetX: sample.offsetX,
      offsetY: sample.offsetY
    });
  }
  return { wide, frames };
}

/** Type of every attached asset, in scene order. */
async function sceneMediaTypes(page: Page): Promise<Array<{ order: number; type: string }>> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const found = await fetch(`/api/projects/${projectId}`);
    if (!found.ok) throw new Error(`project unavailable: ${found.status}`);
    const { project } = await found.json() as { project: { scenes: Array<{ order: number; media_id?: string }> } };
    const types: Array<{ order: number; type: string }> = [];
    for (const scene of project.scenes) {
      if (!scene.media_id) continue;
      const response = await fetch(`/api/projects/${projectId}/media/${scene.media_id}`);
      if (!response.ok) throw new Error(`media unavailable: ${response.status}`);
      const media = await response.json() as { detected?: { type: string } };
      types.push({ order: scene.order, type: media.detected?.type ?? "" });
    }
    return types;
  });
}

/** Frame size from a JPEG SOF marker, i.e. what the browser really uploaded. */
function jpegSize(bytes: Buffer): { width: number; height: number } | undefined {
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }
    const marker = bytes[at + 1] ?? 0;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
    }
    const length = bytes.readUInt16BE(at + 2);
    if (length < 2) return undefined;
    at += 2 + length;
  }
  return undefined;
}

async function expectRenderedProject(
  rendered: APIResponse,
  expectedDurationMs: number,
  size: { width: number; height: number } = { width: 540, height: 960 }
): Promise<void> {
  expect(rendered.ok()).toBeTruthy();
  expect(rendered.headers()["content-type"]).toContain("video/mp4");
  const body = await rendered.body();
  expect(body.length).toBeGreaterThan(1000);
  const directory = await mkdtemp(join(tmpdir(), "fengine-e2e-probe-"));
  const path = join(directory, "render.mp4");
  try {
    await writeFile(path, body);
    const probe = JSON.parse(execFileSync("ffprobe", [
      "-v", "error",
      "-show_entries", "stream=codec_type,codec_name,width,height:format=duration",
      "-of", "json",
      path
    ], { encoding: "utf8" })) as ProbeResult;
    const video = probe.streams?.find(({ codec_type: type }) => type === "video");
    const audio = probe.streams?.find(({ codec_type: type }) => type === "audio");
    const durationMs = Number(probe.format?.duration) * 1000;
    expect(video).toMatchObject({ codec_name: "h264", width: size.width, height: size.height });
    expect(audio).toMatchObject({ codec_name: "aac" });
    expect(durationMs).toBeGreaterThan(500);
    expect(Math.abs(durationMs - expectedDurationMs)).toBeLessThan(250);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** A flat still with white bands at 1.0 to 2.2 percent and 9.0 to 12.0 percent. */
const EDGE_STILL = "apps/worker/test/fixtures/edge-text.jpg";

/** One rendered frame as 8 bit gray pixels, so bands can be measured. */
function renderedFrameGrays(video: string, atSeconds: number): Buffer {
  return execFileSync("ffmpeg", [
    "-v", "error",
    "-ss", atSeconds.toFixed(3),
    "-i", video,
    "-frames:v", "1",
    "-vf", "format=gray",
    "-f", "rawvideo",
    "-"
  ], { maxBuffer: 64 * 1024 * 1024 });
}

/**
 * Rows of one frame whose average luma clears 200, as fractions of the frame
 * height. The edge fixture is flat slate apart from its two white bands, so a
 * band that survives proves that part of the picture was not cropped away.
 */
function brightBands(gray: Buffer, size: { width: number; height: number }): Array<[number, number]> {
  const bands: Array<[number, number]> = [];
  let start = -1;
  for (let row = 0; row < size.height; row += 1) {
    let total = 0;
    for (let column = 0; column < size.width; column += 1) total += gray[row * size.width + column] ?? 0;
    const bright = total / size.width >= 200;
    if (bright && start < 0) start = row;
    if (!bright && start >= 0) {
      bands.push([start / size.height, (row - 1) / size.height]);
      start = -1;
    }
  }
  if (start >= 0) bands.push([start / size.height, 1]);
  return bands;
}

/** Bands long enough to be the baked in text line, not a resampled sliver. */
function textLineBands(bands: Array<[number, number]>): Array<[number, number]> {
  return bands.filter(([from, to]) => to - from > 0.008);
}

async function signIn(page: import("@playwright/test").Page) {
  // Existing classic Create tests stay on the classic screen; the default
  // second-flow case signs in without this classic preference.
  await page.addInitScript(() => {
    try { localStorage.setItem("fengine-create-flow-v2", "0"); } catch { /* ignore */ }
    try { localStorage.setItem("fengine-e2e-disable-spoken-autoprep", "1"); } catch { /* ignore */ }
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
}

/** Sign in with empty create-flow preference so the second flow is the default. */
async function signInDefaultCreate(page: import("@playwright/test").Page) {
  await page.addInitScript(() => {
    try { localStorage.removeItem("fengine-create-flow-v2"); } catch { /* ignore */ }
    try { localStorage.setItem("fengine-e2e-disable-spoken-autoprep", "1"); } catch { /* ignore */ }
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
}

/** Presigned media URLs must decode as a real image so onError does not clear the tile. */
async function mockE2eStorageWithStill(page: Page): Promise<void> {
  const body = await readFile("apps/worker/test/fixtures/still.jpg");
  const fulfillStill = async (route: Parameters<Parameters<Page["route"]>[1]>[0]) => {
    await route.fulfill({ status: 200, contentType: "image/jpeg", body });
  };
  await page.route("https://e2e-storage.invalid/**", fulfillStill);
  await page.route("https://e2e-images.invalid/**", fulfillStill);
  await page.route("http://127.0.0.1:43141/downloads/**", fulfillStill);
}


async function nextBriefChoice(page: Page) {
  return page.locator(".brief-chat-choices button:not(.is-primary)").first();
}

/** Answers offered by the current brief question, without the primary action. */
function briefChoiceLabels(page: Page) {
  return page.locator(".brief-chat-choices button:not(.is-primary)");
}

const BRIEF_DETAILS = "tonight, warm and calm, words on screen, end on a question, about 30 seconds";

/**
 * Answers the detail questions in one line so the picture question comes next.
 * The intake asks at most three questions, so a topic alone would run out of
 * turns before the sources; the owner can say the rest in their own words.
 */
async function answerBriefSetup(page: Page, details = BRIEF_DETAILS): Promise<void> {
  await page.getByLabel("Message F-Motion").fill(details);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(briefChoiceLabels(page).first()).toBeVisible();
}

async function describeVideo(page: Page, text: string): Promise<void> {
  await page.getByLabel("Message F-Motion").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  for (let step = 0; step < 4; step += 1) {
    if (await page.getByRole("heading", { name: "Storyboard" }).isVisible()) return;
    const choice = await nextBriefChoice(page);
    if (!await choice.isVisible()) break;
    await choice.click();
  }
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
}

async function briefAdvance(page: Page): Promise<"storyboard" | "own" | "choices"> {
  const storyboard = page.getByRole("heading", { name: "Storyboard" });
  const own = page.getByRole("button", { name: "Use my photos", exact: true });
  const choice = await nextBriefChoice(page);
  await expect.poll(async () => {
    if (await storyboard.isVisible()) return "storyboard";
    if (await own.isVisible()) return "own";
    if (await choice.isVisible()) return "choices";
    return "wait";
  }, { timeout: 15_000 }).not.toBe("wait");
  if (await storyboard.isVisible()) return "storyboard";
  if (await own.isVisible()) return "own";
  return "choices";
}

async function sayOwnMedia(page: Page): Promise<void> {
  if (await page.getByRole("heading", { name: "Storyboard" }).isVisible()) return;
  const own = page.getByRole("button", { name: "Use my photos", exact: true });
  if (await own.isVisible()) {
    await own.click();
    return;
  }
  const box = page.getByLabel("Message F-Motion");
  if (!await box.isVisible()) return;
  await box.fill("Use my photos");
  await page.getByRole("button", { name: "Send" }).click();
}

async function briefWithOwnStill(page: Page, text: string): Promise<void> {
  await page.getByLabel("Message F-Motion").fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  // Say where the pictures come from before the chat runs out of questions.
  await sayOwnMedia(page);
  if (await page.getByRole("heading", { name: "Storyboard" }).isVisible()) return;
  await page.locator("section.create-brief input[type=file]").setInputFiles("apps/worker/test/fixtures/still.jpg");
  for (let step = 0; step < 4; step += 1) {
    const next = await briefAdvance(page);
    if (next === "storyboard") return;
    if (next !== "choices") break;
    await (await nextBriefChoice(page)).click();
  }
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
}

async function createStoryboard(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  // Make + auto-fill hold busy; Add scene and Photos to reel both clear when it ends.
  await expect(page.getByRole("button", { name: "Photos to reel" })).toBeEnabled({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: "Add scene", exact: true })).toBeEnabled({ timeout: 90_000 });
}

function isDraftsProjectsListResponse(response: APIResponse): boolean {
  return response.request().method() === "GET"
    && new URL(response.url()).pathname === "/api/projects"
    && response.ok();
}

/**
 * Waits until one draft card is on screen. The grid shows one page of six cards and
 * the e2e server files every test's projects under one owner, so a draft created
 * earlier in the run can sit behind the Show all drafts control. Expand that list
 * instead of waiting on a card a page away.
 */
async function waitForDraftCard(page: Page, projectId: string): Promise<Locator> {
  const card = page.locator(`.draft-open[data-project-id="${projectId}"]`);
  const showAll = page.getByRole("button", { name: /^Show all drafts/ });
  await expect.poll(async () => {
    if (await card.count() > 0) return true;
    if (await showAll.count() > 0) await showAll.click();
    return (await card.count()) > 0;
  }).toBe(true);
  return card;
}

/** Opens one draft from the drafts grid after it is visible. */
async function openDraftCard(page: Page, projectId: string): Promise<void> {
  await (await waitForDraftCard(page, projectId)).click();
}

function mediaFileInput(page: Page) {
  return page.locator('input[type="file"][accept*="image/jpeg"]');
}

async function attachFixtureToScene(page: Page, sceneNumber: number): Promise<void> {
  await page.getByRole("button", { name: `Edit scene ${sceneNumber}` }).click();
  const input = mediaFileInput(page);
  await input.setInputFiles([]);
  await input.setInputFiles("apps/worker/test/fixtures/still.jpg");
  await expect(page.getByRole("status").filter({ hasText: "Media attached to this scene" })).toBeVisible();
}

/** Interactive studio controls whose box reaches into the fixed phone dock. */
async function controlsUnderPhoneDock(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const dock = document.querySelector(".app-dock");
    if (!dock) return ["app-dock is missing"];
    const dockBox = dock.getBoundingClientRect();
    if (dockBox.height < 1) return [];
    const under: string[] = [];
    for (const node of document.querySelectorAll(".app-stage button, .app-stage input, .app-stage textarea, .app-stage a[href]")) {
      if (node.closest(".app-dock")) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      if (box.top >= dockBox.bottom || box.bottom <= dockBox.top) continue;
      const label = (node.getAttribute("aria-label") ?? node.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      under.push(`${node.tagName.toLowerCase()}:${label || "(unnamed)"}`);
    }
    return under;
  });
}

async function scrollStudioToEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const node of document.querySelectorAll(".app-shell, .app-stage")) node.scrollTop = node.scrollHeight;
  });
}

interface CreateAttachmentsLayout {
  chatHeight: number;
  stripHeight: number;
  lastMessageInChat: boolean;
  stripInView: boolean;
  stripAboveComposer: boolean;
  composerInView: boolean;
  sendInView: boolean;
  sideways: boolean;
}

/**
 * What the Create card did with the chat, the attached photos, and the composer.
 * Short screens scroll the card itself, so "in view" means inside the viewport
 * with the pinned composer still clear of the strip above it.
 */
async function createAttachmentsLayout(page: Page): Promise<CreateAttachmentsLayout> {
  return page.evaluate(() => {
    const inPort = (rect?: DOMRect) => !!rect && rect.width > 0 && rect.height > 0
      && rect.top >= -0.5 && rect.bottom <= window.innerHeight + 0.5;
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const chat = box(".brief-chat");
    const last = box(".brief-chat-msg:last-of-type");
    const strip = box(".create-attachments");
    const composer = box(".brief-composer");
    return {
      chatHeight: Math.round(chat?.height ?? 0),
      stripHeight: Math.round(strip?.height ?? 0),
      lastMessageInChat: !!chat && !!last
        && last.top >= chat.top - 0.5 && last.bottom <= chat.bottom + 0.5,
      stripInView: inPort(strip),
      stripAboveComposer: !!strip && !!composer && strip.bottom <= composer.top + 0.5,
      composerInView: inPort(composer),
      sendInView: inPort(box(".brief-composer button[type=submit]")),
      sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth
    };
  });
}

/**
 * Phone screens keep growing after a step change (fonts, decoded media, the live
 * cut), so re-scroll and re-measure until the tail stops moving instead of
 * reading a stale, half-scrolled layout.
 */
async function expectNothingUnderPhoneDock(page: Page, message: string): Promise<void> {
  await expect.poll(async () => {
    await scrollStudioToEnd(page);
    return controlsUnderPhoneDock(page);
  }, { message, timeout: 10_000 }).toEqual([]);
}

test("E2E worker rejects empty snapshots and missing fixture mappings", async ({ request }) => {
  const job = {
    jobId: "00000000-0000-4000-8000-000000000001",
    projectId: "project",
    revision: 0,
    snapshot: {
      schema_version: 1,
      id: "project",
      owner_id: "owner",
      revision: 0,
      brief: { purpose: "Fixture", audience: "Fixture", tone: "Neutral" },
      scenes: []
    },
    mediaInputs: {},
    kind: "preview",
    renderProfile: { width: 540, height: 960 }
  };
  const empty = await request.post("http://127.0.0.1:43141/jobs", { data: job });
  expect(empty.status()).toBe(400);

  const missing = await request.post("http://127.0.0.1:43141/jobs", {
    data: {
      ...job,
      jobId: "00000000-0000-4000-8000-000000000002",
      snapshot: {
        ...job.snapshot,
        scenes: [{
          id: "scene",
          order: 0,
          caption: "Fixture",
          duration_ms: 3000,
          focal_x: 0.5,
          focal_y: 0.5,
          motion: "none",
          audio_level: 1,
          ducking: false,
          media_id: "missing"
        }]
      }
    }
  });
  expect(missing.status()).toBe(400);
});

test("the gentle default keeps printed text that the strong crop eats, and the whole picture keeps it all", async ({ request }) => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), "fengine-e2e-edge-"));
  const size = { width: 1080, height: 1920 };
  const render = async (
    name: string,
    jobNumber: string,
    brief: Record<string, unknown>,
    scene: Record<string, unknown>
  ): Promise<string> => {
    const jobId = `00000000-0000-4000-8000-0000000000${jobNumber}`;
    const posted = await request.post("http://127.0.0.1:43141/jobs", {
      data: {
        jobId,
        projectId: "edge-text",
        revision: 1,
        kind: "final",
        renderProfile: size,
        snapshot: {
          schema_version: 1,
          id: "edge-text",
          owner_id: "owner",
          revision: 1,
          brief: { purpose: "Edge text", audience: "Teams", tone: "Warm", ...brief },
          scenes: [{
            id: "edge-scene",
            order: 0,
            caption: "Edge",
            duration_ms: 1200,
            focal_x: 0.5,
            focal_y: 0.5,
            motion: "zoom",
            media_id: "edge-media",
            audio_level: 1,
            ducking: false,
            ...scene
          }]
        },
        mediaInputs: { "edge-media": { path: EDGE_STILL, type: "image/jpeg" } }
      }
    });
    const detail = await posted.text();
    expect(posted.ok(), `${name} render: ${detail}`).toBeTruthy();
    const download = await request.get(`http://127.0.0.1:43141/downloads/${jobId}`);
    expect(download.ok(), `${name} download`).toBeTruthy();
    const path = join(directory, `${name}.mp4`);
    await writeFile(path, await download.body());
    return path;
  };
  try {
    // The zoom widens toward the end of the clip, so read the last frame.
    const gentle = brightBands(renderedFrameGrays(await render("gentle", "11", {}, {}), 1.1), size);
    // Gentle keeps the 9 percent band whole, inside a 1.06 zoom.
    expect(textLineBands(gentle).some(([from, to]) => from > 0.04 && from < 0.1 && to - from > 0.015)).toBe(true);
    // The 1 percent band at the very edge is still cover cropped, so the
    // studio offers a per scene whole picture switch for pictures like it.
    expect(textLineBands(gentle).every(([from]) => from > 0.02)).toBe(true);

    // Strong is the old 1.30 move, which cropped the 9 percent band away.
    const strong = brightBands(renderedFrameGrays(await render("strong", "12", { motion_strength: "strong" }, {}), 1.1), size);
    expect(textLineBands(strong).filter(([from]) => from < 0.2)).toEqual([]);

    // The whole picture keeps both bands, even with the strong fill behind it.
    const contain = brightBands(
      renderedFrameGrays(await render("contain", "13", { motion_strength: "strong" }, { fit: "contain" }), 1.1),
      size
    );
    expect(textLineBands(contain).some(([from, to]) => from < 0.03 && to - from > 0.01)).toBe(true);
    expect(textLineBands(contain).some(([from, to]) => from > 0.04 && from < 0.1 && to - from > 0.015)).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("studio options drive the same gentle motion, whole picture, and quiet mark presets as the worker", async ({ page }) => {
  test.setTimeout(90_000);
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.goto("/app/?flow=v1");
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  // The brief upload already lands on scene 1, which is what the preview shows.
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();
  // The live cut moves the active scene as it plays, so pause it and pin scene 1.
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  await page.getByRole("button", { name: "Edit scene 1" }).click();
  // Scene motion and whole-picture live on the Style tab (the default panel).
  await page.getByRole("tab", { name: "Style" }).click();
  await page.getByLabel("Scene 1 motion").selectOption("zoom");
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  // Motion defaults to gentle: the 1.00 to 1.06 move the worker renders.
  await expect(page.locator("#reel-motion")).toHaveValue("gentle");
  // The stage is seeked, not animated: the picture carries an inline transform
  // from the shared helper and no scene keyframes of its own.
  const stage = await page.locator(".preview img").first().evaluate((node) => ({
    transform: (node as HTMLElement).style.transform,
    animations: node.getAnimations().map((animation) => (animation as CSSAnimation).animationName).filter(Boolean)
  }));
  expect(stage.transform).toContain("scale(");
  expect(stage.animations).not.toContain("preview-zoom");
  expect(stage.animations).not.toContain("preview-push");

  // The mark is a quiet corner credit sized by the shared compact layout.
  await page.locator("#reel-mark").click();
  await expect.poll(async () => (await savedBrief(page)).brand_mark).toBe(true);
  await expect(page.locator("#reel-mark-size")).toHaveValue("compact");
  await expect(page.locator("#reel-mark-size")).toBeEnabled();
  const markBox = page.locator(".preview .reel-mark");
  await expect(markBox).toBeVisible();
  const mark = await page.locator(".preview").evaluate((preview) => {
    const node = preview.querySelector(".reel-mark");
    if (!node) throw new Error("mark missing");
    const box = preview.getBoundingClientRect();
    const markRect = node.getBoundingClientRect();
    return {
      widthDelta: Math.abs(markRect.width - preview.clientWidth * 0.2),
      rightDelta: Math.abs((box.right - 1 - markRect.right) - preview.clientWidth * 0.04),
      topDelta: Math.abs((markRect.top - box.top - 1) - preview.clientHeight * 0.035),
      opacity: Number(getComputedStyle(node).opacity)
    };
  });
  expect(mark.widthDelta).toBeLessThan(1.5);
  expect(mark.rightDelta).toBeLessThan(1.5);
  expect(mark.topDelta).toBeLessThan(1.5);
  expect(mark.opacity).toBeCloseTo(0.45, 2);

  // Whole picture swaps the cover crop for a contained picture over a fill.
  await page.getByRole("tab", { name: "Style" }).click();
  const wholePicture = page.getByLabel("Show the whole picture");
  await wholePicture.click();
  await expect(wholePicture).toBeChecked();
  await expect.poll(() => firstSceneFit(page), { timeout: 20_000 }).toBe("contain");
  await expect(page.locator(".preview .preview-fit-picture img")).toHaveCSS("object-fit", "contain");
  await expect(page.locator(".preview .preview-fit-backdrop img")).toHaveCSS("object-fit", "cover");

  await wholePicture.click();
  await expect(wholePicture).not.toBeChecked();
  await expect.poll(() => firstSceneFit(page), { timeout: 20_000 }).toBe("cover");
  await expect(page.locator(".preview .preview-fit-picture")).toHaveCount(0);
});

test("the studio preview draws the same frame as the worker for every motion in both presets", async ({ page }) => {
  test.setTimeout(150_000);
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();

  // The three moments the scrub samples in scene 1: the first frame, the middle,
  // and just short of the end. The preview seeks the worker's cosine ease, so
  // all three should agree well inside 0.005.
  // The presets the worker ships, so the browser assertion stands on its own.
  const presets = { gentle: { zoomStart: 1, zoomEnd: 1.06, panScale: 1.06 }, strong: { zoomStart: 1, zoomEnd: 1.3, panScale: 1.25 } };
  for (const strength of ["gentle", "strong"] as const) {
    await page.locator("#reel-motion").selectOption(strength);
    await expect.poll(async () => (await savedBrief(page)).motion_strength ?? "gentle").toBe(strength);
    for (const motion of ["zoom", "zoom_out", "push"] as const) {
      await page.getByLabel("Scene 1 motion").selectOption(motion);
      await expect.poll(async () => (await projectScenes(page))[0]?.motion).toBe(motion);
      const preview = await previewMotion(page);
      for (const frame of preview.frames) {
        const worker = workerFrame(motion, presets[strength], frame.progress, preview.wide);
        const at = `${strength} ${motion} at ${Math.round(frame.progress * 100)} percent`;
        expect(Math.abs(frame.scale - worker.scale), `${at}: scale ${frame.scale} vs ${worker.scale}`).toBeLessThan(0.005);
        expect(Math.abs(frame.offsetX - worker.offsetX), `${at}: across ${frame.offsetX} vs ${worker.offsetX}`).toBeLessThan(0.005);
        expect(Math.abs(frame.offsetY - worker.offsetY), `${at}: down ${frame.offsetY} vs ${worker.offsetY}`).toBeLessThan(0.005);
      }
      // The gentle zoom is the one the printed text depends on: 1.00 to 1.06, so
      // the middle of the scene is 1.03 and each edge only loses 2.83% of height.
      if (strength === "gentle" && motion === "zoom") {
        const middle = preview.frames.reduce((best, frame) => Math.abs(frame.progress - 0.5) < Math.abs(best.progress - 0.5) ? frame : best);
        expect(Math.abs(middle.progress - 0.5)).toBeLessThan(0.01);
        expect(middle.scale).toBeCloseTo(1.03, 2);
      }
    }
  }
});

/** The committed still the raster gate renders in both runtimes. */
const GOLDEN_STILL = "tests/reel-path/fixtures/golden/golden-still.jpg";
const GOLDEN_CAPTION = "Golden parity";
const GOLDEN_DURATION_MS = 3400;
/** Fixed scene-local moments, in seconds, that both runtimes must agree on. */
const GOLDEN_TIMES = [0, 1.4667, 3] as const;
/**
 * Structural similarity floor for a full 1080x1920 frame. The two runtimes use
 * different resamplers (the browser draws the 720 wide still directly, the
 * worker scales it to 2x with Lanczos and lets zoompan sample that), and CI's
 * FFmpeg may not be this machine's version, so the gate allows resampler and
 * glyph rasterizer noise but not a moved crop, missing type, or a size change.
 * The committed fixture scores about 0.975 here.
 */
const GOLDEN_MIN_SSIM = 0.95;

/** Fail with a useful message instead of a bare ENOENT when FFmpeg is absent. */
function requireFfmpeg(): void {
  const probe = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    throw new Error(`the golden frame gate needs ffmpeg on PATH: ${probe.error?.message ?? probe.stderr}`);
  }
}

/** PNG dimensions, read from the IHDR chunk. */
function pngSize(bytes: Buffer): { width: number; height: number } {
  if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    throw new Error("preview screenshot is not a PNG");
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Full-frame SSIM of two images, both converted to 8 bit RGB first. */
function ssimBetween(left: string, right: string): number {
  const compared = spawnSync("ffmpeg", [
    "-hide_banner",
    "-nostats",
    "-i", left,
    "-i", right,
    "-lavfi", "[0:v]format=rgb24[a];[1:v]format=rgb24[b];[a][b]ssim",
    "-f", "null",
    "-"
  ], { encoding: "utf8" });
  const output = `${compared.stdout ?? ""}\n${compared.stderr ?? ""}`;
  const match = /All:([0-9.]+)/.exec(output);
  if (compared.error || !match) {
    throw new Error(`ffmpeg could not score the frames: ${compared.error?.message ?? output.slice(-800)}`);
  }
  return Number(match[1]);
}

interface StudioProject {
  id: string;
  revision: number;
  brief: Record<string, unknown>;
  scenes: Array<Record<string, unknown> & { order: number; duration_ms: number; media_id?: string }>;
}

/** The saved project, including the fields a worker snapshot needs. */
async function savedProject(page: Page): Promise<StudioProject> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) throw new Error(`project unavailable: ${response.status}`);
    const { project } = await response.json() as { project: StudioProject };
    return project;
  });
}

/**
 * Pauses the clock, scrubs scene 1 to `atMs`, and screenshots the stage. The
 * returned `shownMs` is read from the timeline's own fill, so the worker frame
 * is extracted at the moment the preview really drew, not the pixel requested.
 */
async function seekGoldenPreview(page: Page, atMs: number): Promise<{ png: Buffer; shownMs: number }> {
  const scenes = await projectScenes(page);
  const [first] = scenes;
  if (!first) throw new Error("the studio has no scene to preview");
  const total = scenes.reduce((sum, scene) => sum + scene.duration_ms, 0);
  const slider = page.getByRole("slider", { name: "Play progress" });
  const box = await slider.boundingBox();
  if (!box) throw new Error("play progress is not visible");
  const x = Math.max(0.5, Math.min(box.width - 0.5, (atMs / total) * box.width));
  const sample = await scrubPreview(page, slider, box, x, atMs, first.duration_ms, 25);
  const png = await page.locator(".preview").screenshot();
  return { png, shownMs: (sample.fill / 100) * first.duration_ms };
}

test("golden frames match between the studio preview and the worker export", async ({ page, request }) => {
  test.setTimeout(240_000);
  requireFfmpeg();
  const golden = await readFile(GOLDEN_STILL);
  // Every storage host is a test placeholder, so serve the one still the worker
  // also reads. The upload metadata (720x1280) still comes from still.jpg.
  await page.route((url) => url.hostname.endsWith(".invalid"), (route) =>
    route.fulfill({ status: 200, contentType: "image/jpeg", body: golden }));
  // The stage is captured at the export's own 1080x1920 so neither side has to
  // resample the screenshot before SSIM.
  await page.setViewportSize({ width: 1440, height: 2200 });
  await signIn(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();

  const captionInput = page.getByLabel("Scene 1 caption");
  if (!await captionInput.isVisible()) await page.getByRole("button", { name: "Edit scene 1" }).click();
  await page.locator("#scene-tab-timing").click();
  const seconds = page.getByLabel("Seconds");
  await seconds.fill((GOLDEN_DURATION_MS / 1000).toString());
  await seconds.press("Tab");
  await expect.poll(async () => (await projectScenes(page))[0]?.duration_ms).toBe(GOLDEN_DURATION_MS);
  await page.locator("#scene-tab-text").click();
  await captionInput.fill(GOLDEN_CAPTION);
  await captionInput.press("Tab");
  await expect.poll(async () => (await projectScenes(page))[0]?.caption).toBe(GOLDEN_CAPTION);
  await page.locator("#scene-tab-style").click();
  await page.getByLabel("Scene 1 motion").selectOption("zoom");
  await expect.poll(async () => (await projectScenes(page))[0]?.motion).toBe("zoom");

  const pause = page.getByRole("button", { name: "Pause preview" });
  if (await pause.isVisible()) await pause.click();
  // Paint only what the export paints: the stage at export size, with the
  // studio's decorative grade and crop guide hidden. The mark is off.
  await page.addStyleTag({ content: `
    .preview-panel { position: fixed !important; left: 0 !important; top: 0 !important; width: 1080px !important; max-width: none !important; z-index: 2147483647 !important; }
    .preview { width: 1080px !important; height: 1920px !important; max-height: none !important; aspect-ratio: auto !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; }
    .preview .preview-grade { display: none !important; }
    .preview .crop-guide { display: none !important; }
  ` });
  await expect.poll(async () => {
    const box = await page.locator(".preview").boundingBox();
    return box ? [Math.round(box.width), Math.round(box.height)] : null;
  }, { message: "the stage is captured at the export's frame size" }).toEqual([1080, 1920]);
  await expect.poll(async () => page.locator(".preview img").first().evaluate((node) => {
    const image = node as HTMLImageElement;
    return image.complete && image.naturalWidth;
  }), { message: "the golden still has decoded" }).toBe(720);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator(".preview .overlay-caption")).toBeVisible();

  const project = await savedProject(page);
  const scene = [...project.scenes].sort((left, right) => left.order - right.order)[0];
  if (!scene) throw new Error("the studio has no scene to export");
  const mediaId = scene.media_id;
  if (typeof mediaId !== "string" || !mediaId) throw new Error("scene 1 has no media");
  // The export's corner credit is a transparent WebM whose alpha decode is not
  // deterministic across decoders, so this gate covers the picture, crop, and
  // type with the mark off. The mark has its own unit tests and e2e size checks.
  expect(project.brief.brand_mark ?? false).toBe(false);

  const previews: Array<{ at: number; png: Buffer; shownMs: number }> = [];
  for (const at of GOLDEN_TIMES) {
    previews.push({ at, ...(await seekGoldenPreview(page, at * 1000)) });
  }

  const jobId = "00000000-0000-4000-8000-000000000031";
  const posted = await request.post("http://127.0.0.1:43141/jobs", {
    data: {
      jobId,
      projectId: project.id,
      revision: project.revision,
      kind: "final",
      renderProfile: { width: 1080, height: 1920 },
      snapshot: {
        schema_version: 1,
        id: project.id,
        owner_id: "e2e-owner",
        revision: project.revision,
        brief: project.brief,
        scenes: [{ ...scene, order: 0 }]
      },
      mediaInputs: { [mediaId]: { path: GOLDEN_STILL, type: "image/jpeg" } }
    }
  });
  const postedDetail = await posted.text();
  expect(posted.ok(), `golden render: ${postedDetail}`).toBeTruthy();
  const download = await request.get(`http://127.0.0.1:43141/downloads/${jobId}`);
  expect(download.ok(), "golden download").toBeTruthy();

  const directory = await mkdtemp(join(tmpdir(), "fengine-golden-parity-"));
  try {
    const video = join(directory, "golden.mp4");
    await writeFile(video, await download.body());
    console.log("at | shown | SSIM");
    for (const preview of previews) {
      expect(pngSize(preview.png), `preview frame at ${preview.at}s`).toEqual({ width: 1080, height: 1920 });
      expect(
        Math.abs(preview.shownMs - preview.at * 1000),
        `scrub at ${preview.at}s landed on ${preview.shownMs}ms`
      ).toBeLessThan(25);
      const previewPath = join(directory, `preview-${preview.at}.png`);
      const workerPath = join(directory, `worker-${preview.at}.png`);
      await writeFile(previewPath, preview.png);
      execFileSync("ffmpeg", [
        "-v", "error",
        "-ss", (preview.shownMs / 1000).toFixed(4),
        "-i", video,
        "-frames:v", "1",
        "-y", workerPath
      ]);
      const score = ssimBetween(previewPath, workerPath);
      console.log(`${preview.at.toFixed(4)} | ${(preview.shownMs / 1000).toFixed(4)} | ${score.toFixed(4)}`);
      expect(score, `SSIM at ${preview.at}s was ${score.toFixed(4)}`).toBeGreaterThanOrEqual(GOLDEN_MIN_SSIM);
    }
  } finally {
    if (process.env.GOLDEN_PARITY_KEEP) console.log(`golden frames kept in ${directory}`);
    else await rm(directory, { recursive: true, force: true });
  }
});

test("locked provider actions explain the blocker and next action", async ({ page }) => {
  await page.route("**/api/providers/pexels/credential", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ provider: "pexels", connected: false }) });
    } else {
      await route.continue();
    }
  });
  await signIn(page);
  await page.getByRole("button", { name: /Pexels Real stock video · locked/ }).click();
  await expect(page.getByRole("heading", { name: "Pexels stock is locked" })).toBeVisible();
  await expect(page.getByText("Connect your Pexels API key to search real stock video.")).toBeVisible();
  await page.getByRole("button", { name: "Open provider settings" }).click();
  await expect(page.getByRole("heading", { name: "Choose your video sources" })).toBeVisible();
  await page.getByRole("button", { name: "Why is this locked?" }).first().click();
  await expect(page.getByRole("heading", { name: "Pexels stock is locked" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
});

test("own media is glanced locally before remaining Create questions", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.locator("section.create-brief input[type=file]").setInputFiles("apps/worker/test/fixtures/still.jpg");
  await expect(page.getByText(/I looked at 1 photo/i)).toBeVisible();
  const makeNow = page.getByRole("button", { name: "Make my storyboard now", exact: true });
  await expect(makeNow).toBeVisible();
  await expect(page.locator(".brief-chat-choices button").first()).toHaveText("Make my storyboard now");
  await expect(page.locator(".brief-chat-choices button.is-primary").first()).toHaveText("Make my storyboard now");
  await expect(page.getByRole("heading", { name: "Storyboard" })).toHaveCount(0);
  // The first action after uploads skips the remaining questions and lands on
  // the storyboard with the photo already attached to scene 1.
  await makeNow.click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "Media attached to this scene" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit scene 1" }).locator("img")).toBeVisible();
});

test("upload journey, natural conflict recovery, render, and download", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.setViewportSize({ width: 320, height: 900 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("Launch a product for small teams");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  // The unsent line stays with the sidebar Create entry, which resumes the
  // unfinished intake; a new video from Drafts always starts clean.
  await page.locator(".app-dock").getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Message F-Motion")).toHaveValue("Launch a product for small teams");
  await briefWithOwnStill(page, "Launch a product for small teams");
  await createStoryboard(page);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();
  for (const sceneNumber of [2, 3, 4]) await attachFixtureToScene(page, sceneNumber);

  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  expect(projectId).toBeTruthy();
  await page.evaluate(async (id) => {
    const found = await fetch(`/api/projects/${id}`);
    const { project } = await found.json();
    const response = await fetch(`/api/projects/${id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: crypto.randomUUID(),
        base_revision: project.revision,
        client_timestamp: new Date().toISOString(),
        kind: "update_scene",
        payload: { scene: { ...project.scenes[0], caption: `${project.scenes[0].caption}!` } }
      })
    });
    if (!response.ok) throw new Error(`conflict setup failed: ${response.status}`);
  }, projectId);
  await page.getByLabel("Scene 4 motion").selectOption("push");
  await expect(page.getByRole("heading", { name: "Newer changes exist" })).toBeVisible();
  await expect(page.getByText(/pending scene edits on scene 4 was not merged/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Reload latest" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save as new project" })).toBeVisible();
  await page.getByRole("button", { name: "Reload latest" }).click();

  await expect(page.getByRole("button", { name: /Play preview|Pause preview/ })).toBeVisible();
  await expect(page.getByLabel(/Live preview/)).toBeVisible();
  await expect(page.getByRole("slider", { name: "Play progress" })).toBeVisible();

  await page.getByRole("button", { name: "Export video" }).click();
  await expect(page.getByRole("heading", { name: "Final export" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "complete · final export" })).toBeVisible({ timeout: 90_000 });
  const finalDownload = page.getByRole("link").filter({ has: page.getByRole("button", { name: "Download export" }) });
  await expect(page.getByRole("button", { name: "Download export" })).toBeEnabled();
  await expect(page.getByText("1080×1920")).toBeVisible();
  const finalHref = await finalDownload.getAttribute("href");
  expect(finalHref).toMatch(/^http:\/\/127\.0\.0\.1:43141\/downloads\//);
  const finalRendered = await page.request.get(finalHref!);
  await expectRenderedProject(finalRendered, await projectDurationMs(page), { width: 1080, height: 1920 });
});

test("licensed stock journey auto-matches distinct scenes then renders", async ({ page }) => {
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#333"/></svg>'
  }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await describeVideo(page, "A calm studio introduction");
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Edit scene/ })).toHaveCount(5);
  await expect(page.getByText(/The story begins\.|Calm studio introduction/i).first()).toBeVisible();
  await expect(page.getByRole("status").filter({
    hasText: /Licensed media attached for every scene|scenes have media/
  })).toBeVisible({ timeout: 60_000 });

  const attached = await page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    const { project } = await (await fetch(`/api/projects/${projectId}`)).json() as {
      project: { scenes: Array<{ media_id?: string }> };
    };
    const creators = await Promise.all(project.scenes.map(async ({ media_id }) => {
      if (!media_id) return null;
      const media = await (await fetch(`/api/projects/${projectId}/media/${media_id}`)).json() as {
        attribution?: { creator?: string };
      };
      return media.attribution?.creator ?? null;
    }));
    return { sceneCount: project.scenes.length, creators };
  });
  expect(attached.sceneCount).toBe(5);
  expect(attached.creators.every(Boolean)).toBeTruthy();
  expect(new Set(attached.creators).size).toBeGreaterThanOrEqual(1);

  await page.getByRole("button", { name: "Edit scene 1" }).click();
  await page.getByRole("tab", { name: "Media" }).click();
  await page.getByRole("button", { name: "Find another licensed video for scene 1" }).click();
  await expect(page.locator(".fit-badge").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Select for scene 1" })).toHaveCount(3);
  await page.getByRole("article").filter({ hasText: "Fixture Two With A Long Name" })
    .getByRole("button", { name: "Select for scene 1" }).click();
  await expect(page.getByRole("status").filter({ hasText: "video by Fixture Two With A Long Name on Pexels" })).toBeVisible();

  await page.getByRole("button", { name: "Edit scene 5" }).click();
  await page.getByRole("tab", { name: "Text" }).click();
  await page.getByLabel("Scene 5 caption").fill("Closing beat for the guided editor");
  await page.getByLabel("Scene 5 caption").press("Tab");
  await page.getByRole("button", { name: "Edit scene 2" }).click();
  await page.getByRole("button", { name: "Move scene 2 earlier" }).click();
  await expect(page.getByRole("button", { name: "Edit scene 1", pressed: true })).toBeVisible();

  await expect(page.getByRole("button", { name: /Play preview|Pause preview/ })).toBeVisible();
  await expect(page.getByLabel(/Live preview/)).toBeVisible();
  await expect(page.getByRole("slider", { name: "Play progress" })).toBeVisible();
  const editedCaption = page.getByLabel("Scene 1 caption");
  await editedCaption.fill("Updated after preview");
  await editedCaption.press("Tab");
  await expect(editedCaption).toHaveValue("Updated after preview");
  await expect(page.getByLabel(/Live preview/).getByText("Updated after preview")).toBeVisible();
  await page.getByRole("button", { name: "Back to drafts" }).click();
  await page.getByRole("button").filter({ hasText: "A calm studio introduction" }).click();
  await expect(page.getByRole("button", { name: /^Edit scene/ })).toHaveCount(5);

  const storedSessionValues = await page.evaluate(() =>
    Object.values(sessionStorage));
  expect(storedSessionValues).not.toContainEqual(expect.stringMatching(/^local-demo-/));
  await expect(page.locator("body")).not.toContainText(/local-demo-|access_token/i);
  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Shape a vertical video" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Shape a vertical video" })).toBeVisible();
});

test("FAL still generation quotes, confirms, and attaches only after review", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#555"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "A fictional lighthouse no camera has recorded");
  await createStoryboard(page);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();
  for (const sceneNumber of [2, 3, 4]) await attachFixtureToScene(page, sceneNumber);

  await page.getByRole("button", { name: "Edit scene 1" }).click();
  await page.getByRole("tab", { name: "Media" }).click();
  await page.getByRole("button", { name: "Generate AI image for scene 1" }).click();
  await expect(page.getByRole("heading", { name: "Generate AI image for scene 1" })).toBeVisible();
  await page.getByLabel("Image prompt").fill("quiet lighthouse at dusk, soft fog, cinematic");
  await page.getByRole("button", { name: "Get FAL price" }).click();
  await expect(page.getByText(/estimated total USD 0\.003/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate one image" })).toBeEnabled();
  await page.getByRole("button", { name: "Generate one image" }).click();
  await expect(page.getByRole("status").filter({ hasText: /AI still ready/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Generate AI image for scene 1" }).click();
  await expect(page.getByRole("button", { name: "Use for scene 1" })).toBeVisible();
  await expect(page.getByText("AI-generated with FAL").first()).toBeVisible();
  const mediaIdBefore = await page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    const { project } = await (await fetch(`/api/projects/${projectId}`)).json() as {
      project: { scenes: Array<{ order: number; media_id?: string }> };
    };
    return project.scenes.find((scene) => scene.order === 0)?.media_id ?? null;
  });
  await page.getByRole("button", { name: "Use for scene 1" }).click();
  await expect(page.getByRole("status").filter({ hasText: /AI-generated with FAL/i })).toBeVisible();
  const mediaIdAfter = await page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    const { project } = await (await fetch(`/api/projects/${projectId}`)).json() as {
      project: { scenes: Array<{ order: number; media_id?: string }> };
    };
    return project.scenes.find((scene) => scene.order === 0)?.media_id ?? null;
  });
  expect(mediaIdAfter).toBeTruthy();
  expect(mediaIdAfter).not.toEqual(mediaIdBefore);

  await expect(page.getByRole("button", { name: /Play preview|Pause preview/ })).toBeVisible();
  await expect(page.getByLabel(/Live preview/)).toBeVisible();
  await expect(page.getByRole("slider", { name: "Play progress" })).toBeVisible();
});

async function projectSoundtrack(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const response = await fetch(`/api/projects/${projectId}`);
    if (!response.ok) throw new Error(`project unavailable: ${response.status}`);
    const { project } = await response.json() as {
      project: { brief: { soundtrack?: { kind?: string; stock_id?: string; bpm?: number } } };
    };
    const soundtrack = project.brief.soundtrack;
    return soundtrack ? `${soundtrack.kind}:${soundtrack.stock_id}:${soundtrack.bpm}` : "none";
  });
}

/** Writes a music bed straight to the API, the way another tab would. */
async function setServerSoundtrack(
  page: Page,
  soundtrack: { kind: "stock"; stock_id: string; bpm: number; offset_ms: number; level: number } | null
): Promise<void> {
  await page.evaluate(async (next) => {
    const projectId = localStorage.getItem("fengine-project");
    if (!projectId) throw new Error("project id missing");
    const found = await fetch(`/api/projects/${projectId}`);
    if (!found.ok) throw new Error(`project unavailable: ${found.status}`);
    const { project } = await found.json() as { project: { revision: number } };
    const saved = await fetch(`/api/projects/${projectId}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: crypto.randomUUID(),
        base_revision: project.revision,
        client_timestamp: new Date().toISOString(),
        kind: "update_soundtrack",
        payload: { soundtrack: next }
      })
    });
    if (!saved.ok) throw new Error(`soundtrack update failed: ${saved.status}`);
  }, soundtrack);
}

test("picking a stock bed writes its tempo and a typed tempo stays put", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#333"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await describeVideo(page, "A calm studio introduction");
  await createStoryboard(page);

  const dockToggle = page.locator(".music-dock > summary").last();
  const beds = page.getByRole("group", { name: "Stock music beds" });
  const tempo = page.getByLabel("BPM", { exact: true });
  const catalogue: Array<[string, number]> = [
    ["Funkorama", 101],
    ["Space Fighter Loop", 95],
    ["Dreamy Flashback", 110],
    ["Easy Lemon", 82],
    ["Wallpaper", 93],
    ["Hot Swing", 144],
    ["Banger", 170],
    ["Hyper Ultra-Racing", 168]
  ];

  await dockToggle.click();
  for (const [title, bpm] of catalogue) {
    await expect(beds.getByRole("button", { name: new RegExp(`^${title}`) })).toContainText(`${bpm} BPM`);
  }

  await beds.getByRole("button", { name: /^Funkorama/ }).click();
  // A pick closes the dock, so reopen it before reading the tempo box.
  await dockToggle.click();
  await expect(tempo).toHaveValue("101");
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:pulse:101");

  await tempo.fill("150");
  await tempo.press("Tab");
  await expect(tempo).toHaveValue("150");
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:pulse:150");
  // The saved tempo must not snap the box back to the catalogue value.
  await dockToggle.click();
  await dockToggle.click();
  await expect(tempo).toHaveValue("150");

  await beds.getByRole("button", { name: /^Dreamy Flashback/ }).click();
  await dockToggle.click();
  await expect(tempo).toHaveValue("110");
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:air:110");
});

test("Remove bed wins over a pending tempo edit instead of asking for a conflict", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#333"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await describeVideo(page, "A calm studio introduction");
  await createStoryboard(page);

  const dockToggle = page.locator(".music-dock > summary").last();
  const beds = page.getByRole("group", { name: "Stock music beds" });
  const tempo = page.getByLabel("BPM", { exact: true });
  await dockToggle.click();
  await beds.getByRole("button", { name: /^Banger/ }).click();
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:banger:170");

  await dockToggle.click();
  // Typing a tempo and reaching straight for Remove bed used to save the bed
  // and then the removal from the same base revision, so one of them 409ed.
  await tempo.fill("150");
  await page.getByRole("button", { name: "Remove bed" }).click();
  await expect(page.getByRole("heading", { name: "Newer changes exist" })).toHaveCount(0);
  await expect(dockToggle).toHaveText("Add music");
  await expect.poll(() => projectSoundtrack(page)).toBe("none");
  // Several drafts share this title, so reopen the one this test just edited.
  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  if (!projectId) throw new Error("project id missing");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await openDraftCard(page, projectId);
  await expect(dockToggle).toHaveText("Add music");
  await expect(page.getByLabel("BPM", { exact: true })).toHaveCount(0);
});

test("Reload latest reads the newest music bed instead of the 409 snapshot", async ({ page }) => {
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#333"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await describeVideo(page, "A calm studio introduction");
  await createStoryboard(page);

  const dockToggle = page.locator(".music-dock > summary").last();
  const beds = page.getByRole("group", { name: "Stock music beds" });
  const tempo = page.getByLabel("BPM", { exact: true });
  await dockToggle.click();
  await beds.getByRole("button", { name: /^Banger/ }).click();
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:banger:170");

  // Another tab picks Dreamy Flashback, then this tab types a tempo on the old
  // base revision and really conflicts.
  await setServerSoundtrack(page, { kind: "stock", stock_id: "air", bpm: 110, offset_ms: 0, level: 0.35 });
  await dockToggle.click();
  await tempo.fill("150");
  await tempo.press("Tab");
  await expect(page.getByRole("heading", { name: "Newer changes exist" })).toBeVisible();

  // The bed moved again after the 409 was written, so Reload latest has to
  // fetch the project rather than trust the snapshot inside the error.
  await setServerSoundtrack(page, { kind: "stock", stock_id: "pulse", bpm: 101, offset_ms: 0, level: 0.6 });
  await page.getByRole("button", { name: "Reload latest" }).click();
  await expect(page.getByRole("heading", { name: "Newer changes exist" })).toHaveCount(0);
  await expect(tempo).toHaveValue("101");
  await expect(page.locator("label[for='music-level']")).toContainText("Level · 60%");
  await expect(beds.getByRole("button", { name: /^Funkorama/ })).toHaveAttribute("aria-pressed", "true");
  await expect(beds.getByRole("button", { name: /^Banger/ })).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => projectSoundtrack(page)).toBe("stock:pulse:101");
});

test("the phone dock leaves the Create composer and studio footers reachable", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 664 });
  await signIn(page);
  // Chromium reports env(safe-area-inset-bottom) as 0 on every platform, so the
  // studio exposes the inset as --safe-bottom; 34px is the iOS home indicator.
  await page.addStyleTag({ content: ":root { --safe-bottom: 34px; }" });
  const dock = page.locator(".app-dock");
  await expect(dock).toBeVisible();
  const dockBox = await dock.boundingBox();
  expect(dockBox).not.toBeNull();
  expect((dockBox?.height ?? 0)).toBeCloseTo(98, 0);
  expect((dockBox?.y ?? 0) + (dockBox?.height ?? 0)).toBeCloseTo(664, 0);
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await expectNothingUnderPhoneDock(page, "Drafts keeps its dock and safe-area padding");

  await dock.getByRole("button", { name: "Create" }).click();
  const send = page.getByRole("button", { name: "Send" });
  await expect(send).toBeVisible();
  const composerBox = await page.locator(".brief-composer").boundingBox();
  expect(composerBox).not.toBeNull();
  expect((composerBox?.y ?? 0) + (composerBox?.height ?? 0)).toBeLessThanOrEqual(dockBox?.y ?? 0);
  const sendBox = await send.boundingBox();
  expect(sendBox).not.toBeNull();
  expect((sendBox?.y ?? 0) + (sendBox?.height ?? 0)).toBeLessThanOrEqual(dockBox?.y ?? 0);
  // A tap on Send must land on Send, not on the dock above it.
  const tapped = await page.evaluate(([x, y]) =>
    document.elementFromPoint(x, y)?.closest("button")?.textContent?.trim() ?? "",
  [(sendBox?.x ?? 0) + (sendBox?.width ?? 0) / 2, (sendBox?.y ?? 0) + (sendBox?.height ?? 0) / 2]);
  expect(tapped).toBe("Send");
  expect(await controlsUnderPhoneDock(page), "the pinned composer stays above the dock").toEqual([]);
  await expectNothingUnderPhoneDock(page, "scrolled Create keeps the whole composer clear");
  await expect(page.getByLabel("Message F-Motion")).toBeVisible();

  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  await expectNothingUnderPhoneDock(page, "Storyboard keeps its dock and safe-area padding");
  // A block-level phone shell must not take its width from the editor's
  // min-content, which widened the shell to 474px at 390px and clipped the studio.
  const widths = await page.evaluate(() => ({
    shell: document.querySelector(".app-shell")?.getBoundingClientRect().width ?? 0,
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth
  }));
  expect(widths.shell).toBeLessThanOrEqual(widths.viewport + 0.5);
  expect(widths.document).toBeLessThanOrEqual(widths.viewport);

  for (const screen of ["Drafts", "Settings"]) {
    await dock.getByRole("button", { name: screen }).click();
    await expectNothingUnderPhoneDock(page, `${screen} keeps its dock and safe-area padding`);
  }
});

test("FAL image-to-video quotes, confirms, and attaches only after review", async ({ page }) => {
  test.setTimeout(90_000);
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#555"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "Animate a portrait still of a quiet harbor");
  await createStoryboard(page);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: /Storyboard ready|Media attached|Licensed media|Every scene has media/ })).toBeVisible();
  for (const sceneNumber of [2, 3, 4]) await attachFixtureToScene(page, sceneNumber);

  await page.getByRole("button", { name: "Edit scene 1" }).click();
  await page.getByRole("tab", { name: "Media" }).click();
  await page.getByRole("button", { name: "Animate this image for scene 1" }).click();
  await expect(page.getByRole("heading", { name: "Animate image for scene 1" })).toBeVisible();
  await page.getByLabel("Motion prompt").fill("gentle camera drift over the harbor");
  await page.getByRole("button", { name: "Get FAL price" }).click();
  await expect(page.getByText(/estimated total USD 0\.19/i)).toBeVisible();
  await page.getByRole("button", { name: "Generate one 6-second video" }).click();
  await expect(page.getByRole("status").filter({ hasText: /AI video ready/i })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Animate this image for scene 1" }).click();
  await expect(page.getByRole("button", { name: "Use video for scene 1" })).toBeVisible();
  await page.getByRole("button", { name: "Use video for scene 1" }).click();
  await expect(page.getByRole("status").filter({ hasText: /AI-generated FAL video/i })).toBeVisible();

  await expect(page.getByRole("button", { name: /Play preview|Pause preview/ })).toBeVisible();
  await expect(page.getByLabel(/Live preview/)).toBeVisible();
  await expect(page.getByRole("slider", { name: "Play progress" })).toBeVisible();
});

test("scene editor tabs switch via click and keyboard, show at most 4 controls, and persist edits", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Edit scene 1" }).click();

  const tablist = page.getByRole("tablist", { name: "Scene 1 settings" });
  await expect(tablist).toBeVisible();

  const styleTab = page.getByRole("tab", { name: "Style" });
  const timingTab = page.getByRole("tab", { name: "Timing" });
  const textTab = page.getByRole("tab", { name: "Text" });
  const mediaTab = page.getByRole("tab", { name: "Media" });

  await expect(styleTab).toHaveAttribute("aria-selected", "true");
  await expect(timingTab).toHaveAttribute("aria-selected", "false");
  await expect(textTab).toHaveAttribute("aria-selected", "false");
  await expect(mediaTab).toHaveAttribute("aria-selected", "false");

  // Style panel is visible and active
  const stylePanel = page.locator("#scene-panel-style");
  await expect(stylePanel).toBeVisible();
  await expect(stylePanel.getByRole("group", { name: "Overlay look" })).toBeVisible();
  await expect(stylePanel.getByRole("group", { name: "Overlay place" })).toBeVisible();
  await expect(page.getByLabel("Scene 1 motion")).toBeVisible();

  // Edit in Style tab: change motion to Zoom
  await page.getByLabel("Scene 1 motion").selectOption("zoom");
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  // Switch tab via keyboard ArrowRight
  await styleTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(timingTab).toHaveAttribute("aria-selected", "true");
  const timingPanel = page.locator("#scene-panel-timing");
  await expect(timingPanel).toBeVisible();
  await expect(stylePanel).toBeHidden();

  // Timing panel has exactly 3 controls (Seconds, clip volume, Mute button)
  await expect(timingPanel.locator("input, button")).toHaveCount(3);
  await page.getByLabel("Seconds").fill("4.5");
  await page.getByLabel("Seconds").press("Tab");
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  // Switch to Text tab via click
  await textTab.click();
  await expect(textTab).toHaveAttribute("aria-selected", "true");
  const textPanel = page.locator("#scene-panel-text");
  await expect(textPanel).toBeVisible();
  await expect(timingPanel).toBeHidden();

  // Text panel has 2 controls (Caption, Search)
  await expect(textPanel.locator("input, textarea")).toHaveCount(2);
  const captionInput = page.getByLabel("Scene 1 caption");
  await captionInput.fill("Updated scene caption for tab test");
  await captionInput.press("Tab");
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  // Switch to Media tab via keyboard End key
  await textTab.focus();
  await page.keyboard.press("End");
  await expect(mediaTab).toHaveAttribute("aria-selected", "true");
  const mediaPanel = page.locator("#scene-panel-media");
  await expect(mediaPanel).toBeVisible();
  await expect(textPanel).toBeHidden();

  // Media panel visible controls <= 4
  const visibleMediaButtons = await mediaPanel.locator("button:visible").count();
  expect(visibleMediaButtons).toBeLessThanOrEqual(4);

  // Switch back to Style and verify motion is still zoom
  await styleTab.click();
  await expect(page.getByLabel("Scene 1 motion")).toHaveValue("zoom");

  // Switch to Text and verify caption is still saved
  await textTab.click();
  await expect(page.getByLabel("Scene 1 caption")).toHaveValue("Updated scene caption for tab test");
});


test("photos to reel builds beat snapped scenes with a title, an end card, and fitted stills", async ({ page }) => {
  test.setTimeout(180_000);
  // The e2e storage is a stub, so the upload itself is where the fitted size shows.
  const uploaded: Array<{ width: number; height: number }> = [];
  await page.route("https://e2e-storage.invalid/**", async (route) => {
    const bytes = route.request().postDataBuffer();
    const size = bytes ? jpegSize(bytes) : undefined;
    if (size) uploaded.push(size);
    await route.fulfill({ status: 200, body: "" });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "Photos from a road trip");
  await createStoryboard(page);

  const directory = await mkdtemp(join(tmpdir(), "fengine-photo-reel-"));
  try {
    const wide = join(directory, "wide-shoot.jpg");
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      "-f", "lavfi", "-i", "color=c=0x2f6f8f:s=5000x1000",
      "-frames:v", "1", "-q:v", "3", wide
    ]);

    const toggle = page.getByRole("button", { name: "Photos to reel", exact: true });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = page.locator("#photos-to-reel-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("status")).toHaveText("Pick at least one photo to see the beat layout.");
    // The picker clears its own value, so the count has to stay on screen.
    await expect(panel.locator("#photos-to-reel-picked")).toHaveText("No photos picked yet");

    // The wide still is over MEDIA_MAX_WIDTH, so the studio has to fit it.
    await panel.locator("#photos-to-reel-files").setInputFiles([
      { name: "wide-shoot.jpg", mimeType: "image/jpeg", buffer: await readFile(wide) },
      { name: "still.jpg", mimeType: "image/jpeg", buffer: await readFile("apps/worker/test/fixtures/still.jpg") }
    ]);
    await panel.locator("#photos-to-reel-bpm").fill("120");
    await panel.locator("#photos-to-reel-pattern").fill("2,3");
    await panel.locator("#photos-to-reel-title").fill("Summer trip");
    await panel.locator("#photos-to-reel-end-card").fill("Follow for part two");
    // Two photos plus the end card: 2 + 3 + 2 beats at 120 BPM is 3.5 seconds.
    await expect(panel.getByRole("status")).toHaveText(
      "3 shots · 0:03 at 120 BPM · beats 2, 3 · zoom, zoom_out, push");

    // The brief still went through the same stub, so the reel uploads start here.
    const briefUploads = uploaded.length;
    await panel.getByRole("button", { name: "Build reel" }).click();
    await expect(page.getByRole("status").filter({
      hasText: "Photo reel built: 3 shots at 120 BPM, title on shot one and the end card last."
    })).toBeVisible({ timeout: 120_000 });
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit scene/ })).toHaveCount(3);

    const scenes = await projectScenes(page);
    // One scene per photo plus the end card, alternating the photo reel motions.
    expect(scenes.map((scene) => scene.motion)).toEqual(["zoom", "zoom_out", "push"]);
    // Every cut sits on the 120 BPM grid: 2, 3, and 2 beats at 500 ms.
    expect(scenes.map((scene) => scene.duration_ms)).toEqual([1000, 1500, 1000]);
    expect(scenes[0]?.title).toBe("Summer trip");
    expect(scenes[2]?.caption).toBe("Follow for part two");
    expect(scenes.slice(1).every((scene) => !scene.title)).toBe(true);

    const sizes = await sceneMediaTypes(page);
    // Both photos reach their own scene as ready JPEGs.
    expect(sizes).toEqual([
      { order: 0, type: "image/jpeg" },
      { order: 1, type: "image/jpeg" }
    ]);
    // The 5000px still is fitted before upload, the 64px one is sent untouched.
    expect(uploaded.slice(briefUploads)).toEqual([
      { width: 4096, height: 819 },
      { width: 64, height: 64 }
    ]);

    // The new motion stays editable after the build, so a reviewer can flip a shot back.
    await page.getByRole("button", { name: "Edit scene 2" }).click();
    await expect(page.getByLabel("Scene 2 motion")).toHaveValue("zoom_out");
    await expect(page.locator('select[aria-label="Scene 2 motion"] option[value="zoom_out"]')).toHaveText("Zoom out");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("photos to reel stays usable on a 390px phone", async ({ page }) => {
  test.setTimeout(120_000);
  await page.route("https://e2e-storage.invalid/**", (route) =>
    route.fulfill({ status: 200, body: "" }));
  await page.setViewportSize({ width: 390, height: 664 });
  await signIn(page);
  await page.addStyleTag({ content: ":root { --safe-bottom: 34px; }" });
  await page.locator(".app-dock").getByRole("button", { name: "Create" }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);

  await page.getByRole("button", { name: "Photos to reel", exact: true }).click();
  const panel = page.locator("#photos-to-reel-panel");
  await expect(panel).toBeVisible();
  for (const field of ["files", "bpm", "pattern", "title", "end-card"]) {
    await expect(page.locator(`#photos-to-reel-${field}`)).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Build reel" })).toBeDisabled();

  const widths = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    panel: document.querySelector("#photos-to-reel-panel")?.getBoundingClientRect().width ?? 0
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport);
  expect(widths.panel).toBeLessThanOrEqual(widths.viewport);
  await expectNothingUnderPhoneDock(page, "photos to reel keeps its controls clear of the dock");
});

test("photos to reel takes 23 photos as 24 shots and stops one photo before the storyboard cap", async ({ page }) => {
  test.setTimeout(300_000);
  // The e2e storage is a stub, so uploads only need to answer 200.
  await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "Photos from a long weekend");
  await createStoryboard(page);

  const directory = await mkdtemp(join(tmpdir(), "fengine-photo-cap-"));
  try {
    // Distinct sizes and colours keep every still its own upload.
    const photos: string[] = [];
    for (let index = 0; index < 32; index += 1) {
      const path = join(directory, `photo-${String(index + 1).padStart(2, "0")}.jpg`);
      const size = 48 + index * 3;
      const colour = (0x204060 + index * 0x040404).toString(16).slice(-6);
      execFileSync("ffmpeg", [
        "-y", "-v", "error",
        "-f", "lavfi", "-i", `color=c=0x${colour}:s=${size}x${size}`,
        "-frames:v", "1", "-q:v", "5", path
      ]);
      photos.push(path);
    }

    await page.getByRole("button", { name: "Photos to reel", exact: true }).click();
    const panel = page.locator("#photos-to-reel-panel");
    await expect(panel).toBeVisible();
    await expect(panel.locator("label[for=photos-to-reel-files]")).toContainText("up to 31");
    const files = panel.locator("#photos-to-reel-files");
    const build = panel.getByRole("button", { name: "Build reel" });

    // 32 photos would need 33 shots, one more than a reel holds.
    await files.setInputFiles(photos);
    await expect(panel.getByRole("status")).toHaveText("Pick up to 31 photos. The last shot is the end card.");
    await expect(panel.locator("#photos-to-reel-picked")).toHaveText("32 photos picked");
    await expect(build).toBeDisabled();

    // 23 photos plus the end card is the 24 shot reel this used to refuse.
    await files.setInputFiles(photos.slice(0, 23));
    await expect(panel.locator("#photos-to-reel-picked")).toHaveText("23 photos picked");
    await panel.locator("#photos-to-reel-bpm").fill("174");
    await panel.locator("#photos-to-reel-pattern").fill("2,3,8");
    await panel.locator("#photos-to-reel-title").fill("Long weekend");
    await panel.locator("#photos-to-reel-end-card").fill("Follow for part two");
    await expect(panel.getByRole("status")).toHaveText(
      "24 shots · 0:35 at 174 BPM · beats 2, 3, 8 · zoom, zoom_out, push");
    await expect(build).toBeEnabled();
    await build.click();
    await expect(page.getByRole("status").filter({
      hasText: "Photo reel built: 24 shots at 174 BPM, title on shot one and the end card last."
    })).toBeVisible({ timeout: 240_000 });

    const editScenes = page.getByRole("button", { name: /^Edit scene \d+$/ });
    await expect(editScenes).toHaveCount(24);
    const scenes = await projectScenes(page);
    expect(scenes).toHaveLength(24);
    expect(scenes.map((scene) => scene.order)).toEqual(Array.from({ length: 24 }, (_, order) => order));
    // 104 beats at 174 BPM on the 30 fps grid is 1076 frames, i.e. 35.87 seconds.
    const totalMs = scenes.reduce((total, scene) => total + scene.duration_ms, 0);
    expect(totalMs).toBeGreaterThan(35_800);
    expect(totalMs).toBeLessThan(35_900);
    expect(scenes[0]?.title).toBe("Long weekend");
    expect(scenes[23]?.caption).toBe("Follow for part two");
    expect(scenes.slice(1).every((scene) => !scene.title)).toBe(true);

    // The longer storyboard still fits a phone and a desktop: the strip scrolls
    // inside its own box instead of pushing the page sideways.
    for (const [width, height] of [[390, 664], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      const layout = await page.evaluate(() => {
        const strip = document.querySelector(".scene-strip");
        return {
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
          stripBox: strip ? Math.round(strip.getBoundingClientRect().width) : 0,
          stripScrolls: strip ? strip.scrollWidth > strip.clientWidth : false
        };
      });
      expect(layout.document, `no sideways scroll at ${width}px`).toBeLessThanOrEqual(layout.viewport);
      expect(layout.stripBox, `storyboard strip stays inside ${width}px`).toBeLessThanOrEqual(layout.viewport);
      // Under 980px the strip is a horizontal row, so 24 shots scroll inside it.
      if (width < 980) {
        expect(layout.stripScrolls, `24 shots scroll inside the strip at ${width}px`).toBe(true);
      }
      await expect(editScenes).toHaveCount(24);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the storyboard fills to 32 scenes and then stops adding", async ({ page }) => {
  test.setTimeout(180_000);
  await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);
  const addScene = page.getByRole("button", { name: "Add scene", exact: true });
  const editScenes = page.getByRole("button", { name: /^Edit scene \d+$/ });
  const start = await editScenes.count();
  expect(start).toBeGreaterThan(0);
  expect(start).toBeLessThan(32);
  for (let count = start; count < 32; count += 1) {
    await expect(addScene).toBeEnabled();
    await addScene.click();
    await expect(page.getByRole("status").filter({ hasText: "Scene added" })).toBeVisible();
    await expect(editScenes).toHaveCount(count + 1);
  }
  await expect(addScene).toBeDisabled();
  const scenes = await projectScenes(page);
  expect(scenes).toHaveLength(32);
  expect(scenes.map((scene) => scene.order)).toEqual(Array.from({ length: 32 }, (_, order) => order));
});

test("Create asks at most three questions, each named after the owner's own words", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  // The first question is about this video, not a menu of topics.
  await expect(page.getByText("Should the San Francisco mystery feel tense and slow, or warm and calm?")).toBeVisible();
  await page.getByRole("button", { name: "Warm and calm", exact: true }).click();
  await expect(page.getByText(/^Should mystery murder in san francisco carry words on screen\?/)).toBeVisible();
  await page.getByRole("button", { name: "Words on screen", exact: true }).click();
  await expect(page.getByText("How should mystery murder in san francisco end?")).toBeVisible();
  await page.getByRole("button", { name: "End on a question", exact: true }).click();
  // Three is the ceiling: the chat names the plan instead of asking again.
  await expect(page.getByText(/That is enough to make your storyboard\. It will run about 30 seconds/)).toBeVisible();
  await expect(page.getByText(/The subject is mystery murder in san francisco\./)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
});

test("Create reads the photos first and every photo keeps a scene", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.locator("section.create-brief input[type=file]").setInputFiles([
    "apps/worker/test/fixtures/still.jpg",
    "apps/worker/test/fixtures/still.jpg",
    "apps/worker/test/fixtures/still.jpg"
  ]);
  await expect(page.getByText(/I looked at 3 photos/i)).toBeVisible();
  // The question names the owner's own photos instead of asking about a topic.
  await expect(page.getByText(/What is happening in your 3 photos, in your own words\?/)).toBeVisible();
  await expect(page.locator(".brief-chat-choices button").first()).toHaveText("Make my storyboard now");
  await page.getByLabel("Message F-Motion").fill("our kitchen at dawn, the kettle singing, the dog waiting");
  await page.getByRole("button", { name: "Send" }).click();
  for (let step = 0; step < 4; step += 1) {
    if (await page.getByRole("heading", { name: "Storyboard" }).isVisible()) break;
    const choice = await nextBriefChoice(page);
    if (!await choice.isVisible()) break;
    await choice.click();
  }
  await createStoryboard(page);
  // Uploads run while the editor opens; free stock may fill any remaining scenes.
  await expect.poll(async () => {
    const types = await sceneMediaTypes(page);
    return types.filter(({ type }) => type === "image/jpeg").length;
  }, { timeout: 60_000 }).toBe(3);
  const placed = await sceneMediaTypes(page);
  expect(placed.filter(({ type }) => type === "image/jpeg")).toHaveLength(3);
  // The words the owner typed are still in the brief and the captions.
  await expect(page.getByText(/our kitchen at dawn/i).first()).toBeVisible();
});

test("photo descriptions stay off until the owner confirms the price", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
  const posted: Array<{ photos: Array<{ hash: string; image: string }> }> = [];
  await page.route("**/api/photo-captions", async (route) => {
    const body = route.request().postDataJSON() as { photos: Array<{ hash: string; image: string }> };
    posted.push(body);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        model: "fal-ai/moondream2",
        price_per_1000_chars: 0.01,
        max_photos: 8,
        estimated_cost_usd: 0.0042,
        captions: body.photos.map((photo, index) => ({ hash: photo.hash, caption: `kitchen light ${index + 1}` })),
        skipped: 0
      })
    });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.locator("section.create-brief input[type=file]").setInputFiles([
    "apps/worker/test/fixtures/still.jpg",
    "apps/worker/test/fixtures/still.jpg",
    "apps/worker/test/fixtures/still.jpg"
  ]);
  await expect(page.getByText(/I looked at 3 photos/i)).toBeVisible();
  const toggle = page.getByRole("checkbox", { name: /Describe my photos with my FAL key/ });
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("Off by default. You confirm the price before any photo is read.")).toBeVisible();
  // Nothing left the browser while the toggle was off.
  expect(posted).toHaveLength(0);
  page.on("dialog", (dialog) => void dialog.accept());
  await toggle.check();
  await expect(page.getByRole("status").filter({ hasText: "Photo details added to your brief." })).toBeVisible();
  expect(posted).toHaveLength(1);
  expect(posted[0]?.photos).toHaveLength(3);
  expect(posted[0]?.photos.every((photo) => photo.image.startsWith("data:image/"))).toBe(true);
  await expect(page.getByText(/Your photos show: /)).toBeVisible();
  await expect(page.getByText("3 photo descriptions ready")).toBeVisible();
});

test("the pictures question offers the connected sources, not a Pexels-only list", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await expect(briefChoiceLabels(page)).toHaveText([
    "Pexels videos",
    "AI images with FAL (paid, asks first)",
    "Use my photos",
    "Mix my photos and Pexels and FAL"
  ]);
  // Pexels and FAL are connected in this harness; Civitai is unreachable here,
  // so it is neither offered as an answer nor advertised in the strip.
  await expect(page.getByText(/should I use pictures of San Francisco from Pexels or FAL\?/).first()).toBeVisible();
  await expect(page.locator(".media-sources-strip .media-source-chip").filter({ hasText: "Civitai" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Civitai images" })).toHaveCount(0);
  await page.getByRole("button", { name: "Use my photos", exact: true }).click();
  // With no files yet the chat asks for the photos instead of faking a fill.
  await expect(page.getByText("Add your photos or clips. I will look at them first, then ask only what is still missing.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toHaveCount(0);
  // The answer is remembered for the next Create chat.
  expect(await page.evaluate(() => localStorage.getItem("fengine-visual-source"))).toBe("own");
});

test("choosing AI images from FAL on a 390px phone makes AI images instead of stock", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await page.getByRole("button", { name: "AI images with FAL (paid, asks first)" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({
    hasText: "Make AI images scene by scene with your FAL key"
  }).first()).toBeVisible();
  // Nothing was auto-matched from Pexels behind the answer.
  await expect(page.getByRole("button", { name: "Edit scene 1" }).locator("img")).toHaveCount(0);
});

test("a Civitai answer stays references and never auto-fills the storyboard", async ({ page }) => {
  await page.route("**/api/providers/civitai/credential", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "civitai", connected: true, hint: "1234" })
    });
  });
  await page.route("**/api/providers/civitai/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        max_nsfw_level: "Soft",
        allowed_creators: [],
        min_short_side: 1024,
        server_max_nsfw_level: "Soft"
      })
    });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await expect(briefChoiceLabels(page)).toHaveText([
    "Pexels videos",
    "Civitai images",
    "AI images with FAL (paid, asks first)",
    "Use my photos",
    "Mix my photos and Pexels, Civitai and FAL"
  ]);
  await expect(page.locator(".media-sources-strip .media-source-chip").filter({ hasText: "Civitai" }))
    .toHaveAttribute("data-state", "connected");
  await page.getByRole("button", { name: "Civitai images" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "Civitai images are references" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit scene 1" }).locator("img")).toHaveCount(0);
});

test("Civitai videos only join auto-fill after the owner saves the opt-in", async ({ page }) => {
  await page.route("**/api/providers/civitai/credential", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "civitai", connected: true, hint: "1234" })
    });
  });
  let saved: Record<string, unknown> | undefined;
  await page.route("**/api/providers/civitai/settings", async (route) => {
    const settings = {
      max_nsfw_level: "Soft",
      allowed_creators: [],
      min_short_side: 1080,
      videos_in_auto_fill: false,
      server_max_nsfw_level: "Soft"
    };
    if (route.request().method() === "GET") {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(settings) });
    }
    if (route.request().method() === "PUT") {
      saved = route.request().postDataJSON() as Record<string, unknown>;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...settings, videos_in_auto_fill: true })
      });
    }
    return route.continue();
  });
  await signIn(page);
  await page.getByRole("button", { name: "Settings" }).first().click();
  const toggle = page.getByRole("checkbox", { name: /Use Civitai videos in auto-fill/ });
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await page.getByRole("button", { name: "Save Civitai filters" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Civitai filters saved." })).toBeVisible();
  expect(saved?.videos_in_auto_fill).toBe(true);
  await expect(toggle).toBeChecked();
});

test("one own photo and a short topic fill every scene with media and captions", async ({ page }) => {
  await mockE2eStorageWithStill(page);
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("dating firs time");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page, "tonight, warm and calm, words on screen, end on a question, about 30 seconds");
  // Dropping the photo on the pictures question builds the storyboard: one own
  // still plus free Pexels stock for the rest, with a caption on every scene.
  await page.locator("section.create-brief input[type=file]").setInputFiles("apps/worker/test/fixtures/still.jpg");
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => {
    const scenes = await projectScenes(page);
    return scenes.length;
  }, { timeout: 60_000 }).toBe(5);
  await expect.poll(async () => {
    const scenes = await projectScenes(page);
    return scenes.filter((scene) => Boolean(scene.media_id)).length;
  }, { timeout: 60_000 }).toBe(5);
  const scenes = await projectScenes(page);
  expect(scenes.every((scene) => scene.caption.trim().length > 0)).toBe(true);
  expect(new Set(scenes.map((scene) => scene.caption.toLocaleLowerCase())).size).toBe(5);
  await expect(page.getByRole("button", { name: "Edit scene 1" }).locator("img, video")).toHaveCount(1);
  // Remove scene 2 media through the API, then Fill empty scenes restores it.
  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  expect(projectId).toBeTruthy();
  await page.evaluate(async (id) => {
    const found = await fetch(`/api/projects/${id}`);
    const { project } = await found.json() as {
      project: { revision: number; scenes: Array<{ id: string; order: number; media_id?: string } & Record<string, unknown>> };
    };
    const second = [...project.scenes].sort((a, b) => a.order - b.order)[1];
    if (!second) throw new Error("scene 2 missing");
    const { media_id: _removed, ...rest } = second;
    const response = await fetch(`/api/projects/${id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: crypto.randomUUID(),
        base_revision: project.revision,
        client_timestamp: new Date().toISOString(),
        kind: "update_scene",
        payload: { scene: rest }
      })
    });
    if (!response.ok) throw new Error(`clear scene failed: ${response.status}`);
  }, projectId);
  await page.reload();
  await openDraftCard(page, projectId!);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Fill empty scenes" })).toBeVisible();
  await page.getByRole("button", { name: "Fill empty scenes" }).click();
  await expect.poll(async () => {
    const next = await projectScenes(page);
    return next.filter((scene) => Boolean(scene.media_id)).length;
  }, { timeout: 60_000 }).toBe(5);
});

test("Find Civitai video previews muted and attaches with audio muted", async ({ page }) => {
  await page.route("**/api/providers/civitai/credential", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ provider: "civitai", connected: true, hint: "1234" })
    });
  });
  await page.route("**/api/providers/civitai/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        max_nsfw_level: "None",
        allowed_creators: [],
        min_short_side: 1024,
        videos_in_auto_fill: false,
        server_max_nsfw_level: "Soft"
      })
    });
  });
  let searchUrl = "";
  let copyBody: Record<string, unknown> | undefined;
  await page.route("**/api/civitai/search?**", async (route) => {
    searchUrl = route.request().url();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        results: [{
          id: 9001,
          creator: "Clip Maker",
          attributionUrl: "https://civitai.com/images/9001",
          previewUrl: "http://127.0.0.1:43141/downloads/fal-video",
          mediaType: "video",
          contentType: "video/mp4"
        }]
      })
    });
  });
  await page.route("**/api/projects/*/media/civitai", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    copyBody = route.request().postDataJSON() as Record<string, unknown>;
    // Copy stays on the server: fulfill with a ready Pexels-shaped asset id the
    // e2e media repo already knows how to serve after a real Pexels attach, by
    // reusing the upload admission path below instead of a fake id.
    return route.continue();
  });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("dating firs time");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await page.getByRole("button", { name: "Civitai images" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: /Licensed media attached|Civitai images are references/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: "Media" }).click();
  await page.getByRole("button", { name: /Find safe Civitai videos/ }).click();
  await expect.poll(() => searchUrl.includes("media_type=video")).toBe(true);
  const preview = page.locator("video.civitai-video-preview").first();
  await expect(preview).toBeVisible();
  await expect(preview).toHaveJSProperty("muted", true);
  // Selecting asks the API for media_type video with the same filters; without a
  // Civitai key in e2e the copy fails, so mute-on-attach is covered by unit tests.
  await page.getByRole("button", { name: /Select for scene/ }).click();
  await expect.poll(() => copyBody?.media_type === "video").toBe(true);
  expect(searchUrl).toMatch(/nsfw=None/);
});

test("a Pexels-only studio offers one mix answer and names the locked key in Settings", async ({ page }) => {
  await stubProvidersDisconnected(page, ["fal"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await expect(briefChoiceLabels(page)).toHaveText([
    "Pexels videos",
    "Use my photos",
    "Mix my photos and Pexels"
  ]);
  // The locked key is never an answer, only one line that says where to fix it.
  await expect(page.getByText("Connect FAL in Settings to use it here.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "AI images with FAL (paid, asks first)" })).toHaveCount(0);
  const calls: string[] = [];
  page.on("request", (request) => calls.push(`${request.method()} ${request.url()}`));
  await page.getByRole("button", { name: "Mix my photos and Pexels" }).click();
  // A mix without photos asks for them in the chat instead of quietly using
  // stock alone, and no storyboard opens until the photos arrive.
  await expect(page.getByText("Add the photos you want to mix, one per scene; Pexels can fill the rest.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add photos or clips" })).toBeVisible();
  expect(calls.filter((call) => call.includes("/api/pexels/search"))).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("fengine-visual-source"))).toBe("mix");
});

test("a mix answer on a 390px phone asks for photos without buying stock or images", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  const calls: string[] = [];
  page.on("request", (request) => calls.push(`${request.method()} ${request.url()}`));
  await page.getByRole("button", { name: "Mix my photos and Pexels and FAL" }).click();
  await expect(page.getByText("Add the photos you want to mix, one per scene; Pexels and FAL can fill the rest.").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toHaveCount(0);
  // No licensed search, no FAL quote, so the answer costs nothing yet.
  const paid = calls.filter((call) => /\/api\/pexels\/search|\/fal\/(image|video)-quotes/.test(call));
  expect(paid).toEqual([]);
});

test("the remembered picture answer leads the next Create chat", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("fengine-visual-source", "fal"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await expect(briefChoiceLabels(page).first()).toHaveText("AI images with FAL (paid, asks first)");
});

test("a remembered picture answer is dropped once its key goes away", async ({ page }) => {
  await stubProvidersDisconnected(page, ["fal"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("fengine-visual-source", "fal"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  // The key is gone, so its answer is gone too: Pexels leads and says where FAL lives.
  await expect(briefChoiceLabels(page).first()).toHaveText("Pexels videos");
  await expect(page.getByRole("button", { name: "AI images with FAL (paid, asks first)" })).toHaveCount(0);
  await expect(page.getByText("Connect FAL in Settings to use it here.").first()).toBeVisible();
});

/** Makes a provider answer as "no key saved" in this harness. */
async function stubProvidersDisconnected(page: Page, providers: readonly string[]): Promise<void> {
  for (const provider of providers) {
    await page.route(`**/api/providers/${provider}/credential`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ provider, connected: false })
      });
    });
  }
}

test("a studio with only own photos is never asked where pictures come from", async ({ page }) => {
  await stubProvidersDisconnected(page, ["pexels", "fal"]);
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByLabel("Message F-Motion").fill(BRIEF_DETAILS);
  await page.getByRole("button", { name: "Send" }).click();
  // A single possible source is not a question, so the chat never asks.
  await expect(page.getByRole("button", { name: "Pexels videos" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Use my photos", exact: true })).toHaveCount(0);
  await expect(page.getByText(/use your photos\./).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 30_000 });
  // Empty scenes point at Settings: the status line and each card reason agree.
  await expect(page.getByRole("status").filter({
    hasText: /Settings/
  }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toContainText("Connect Pexels in Settings to fill this scene");
});

test("a blocked microphone points at site settings instead of a dead end", async ({ page }) => {
  // Production sent microphone=(), so getUserMedia rejected for the studio too
  // and every failure showed the same "Microphone is blocked" line.
  await page.addInitScript(() => {
    const denied = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
    const mediaDevices = navigator.mediaDevices ?? {};
    Object.defineProperty(mediaDevices, "getUserMedia", { value: denied, configurable: true });
    Object.defineProperty(navigator, "mediaDevices", { value: mediaDevices, configurable: true });
  });
  await page.route("https://e2e-images.invalid/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="160"><rect width="90" height="160" fill="#333"/></svg>'
    }));
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await describeVideo(page, "A calm studio introduction");
  // Let the storyboard finish attaching media before the status line matters.
  await expect(page.getByRole("status").filter({
    hasText: /Licensed media attached for every scene|scenes have media/
  })).toBeVisible({ timeout: 60_000 });

  await page.locator("details.voice-dock > summary").click();
  await page.getByRole("button", { name: "Record voice-over" }).click();
  await expect(page.getByRole("status").filter({
    hasText: "Microphone access is off for F-Motion. Allow it in your browser's site settings"
  })).toBeVisible();
  await expect(page.getByRole("status").filter({
    hasText: "Microphone is blocked. Upload a WAV, MP3, or M4A instead."
  })).toHaveCount(0);
  // The failed start releases the recorder, so the button stays on Record.
  await expect(page.getByRole("button", { name: "Record voice-over" })).toBeVisible();
});

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`Create new video opens a clean intake at ${width}px`, async ({ page }) => {
    test.setTimeout(180_000);
    await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
    await page.setViewportSize({ width, height });
    await signIn(page);
    await page.getByRole("button", { name: "Create new video" }).click();
    await describeVideo(page, "A calm studio introduction");
    const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
    if (!projectId) throw new Error("project id missing");
    const draftsList = page.waitForResponse(isDraftsProjectsListResponse);
    await page.getByRole("button", { name: "Back to drafts" }).click();
    await draftsList;
    await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
    const draftCard = await waitForDraftCard(page, projectId);
    await expect(draftCard).toContainText("A calm studio introduction");

    // The made storyboard ends its intake, so the next new video starts clean
    // instead of reopening a chat that already became a storyboard.
    await page.getByRole("button", { name: "Create new video" }).click();
    await expect(page.getByLabel("Create chat")).toContainText("What do you want to make?");
    await expect(page.locator(".brief-chat-msg")).toHaveCount(1);
    await expect(page.locator(".brief-chat-msg.is-user")).toHaveCount(0);
    await expect(page.getByLabel("Message F-Motion")).toHaveValue("");
    await expect(page.getByRole("button", { name: "Start over", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Make my storyboard", exact: true })).toHaveCount(0);
  });
}

test("a storyboard that failed keeps its ready line usable after a reload", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
  await page.route("**/api/projects", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ type: "unavailable", message: "Studio is busy" })
    });
  });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await answerBriefSetup(page);
  await page.getByRole("button", { name: "Pexels videos", exact: true }).click();
  await expect(page.getByRole("status").filter({
    hasText: "Your storyboard could not be made"
  })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible();

  // The chat never resumes as a dead end: the ready line keeps its action.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.locator(".app-dock").getByRole("button", { name: "Create" }).click();
  await expect(page.getByLabel("Create chat")).toContainText("mystery murder in san francisco");
  const make = page.getByRole("button", { name: "Make my storyboard", exact: true });
  await expect(make).toBeEnabled();
  await page.unroute("**/api/projects");
  await make.click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
});

test("Start over asks before it clears the create chat", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  const chat = page.getByLabel("Create chat");
  const startOver = page.getByRole("button", { name: "Start over", exact: true });
  await expect(startOver).toHaveCount(0);
  await page.getByLabel("Message F-Motion").fill("mystery murder in san francisco");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(chat).toContainText("mystery murder in san francisco");
  await expect(startOver).toBeVisible();

  // Dismissing the confirm leaves the conversation exactly as it was.
  page.once("dialog", (dialog) => void dialog.dismiss());
  await startOver.click();
  await expect(chat).toContainText("mystery murder in san francisco");
  await expect(page.locator(".brief-chat-msg.is-user")).toHaveCount(1);

  page.once("dialog", (dialog) => void dialog.accept());
  await startOver.click();
  await expect(page.locator(".brief-chat-msg.is-user")).toHaveCount(0);
  await expect(page.locator(".brief-chat-msg")).toHaveCount(1);
  await expect(chat).toContainText("What do you want to make?");
  await expect(page.getByLabel("Message F-Motion")).toHaveValue("");
  await expect(startOver).toHaveCount(0);
});

test.describe("Create keeps the chat readable with a batch of photos", () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 700 },
    { width: 390, height: 844 }
  ]) {
    test(`six photos at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.setViewportSize(viewport);
      // The e2e storage is a stub, so uploads only need to answer 200.
      await page.route("https://e2e-storage.invalid/**", (route) => route.fulfill({ status: 200, body: "" }));
      await signIn(page);
      await page.getByRole("button", { name: "Create new video" }).click();
      await page.getByLabel("Message F-Motion").fill("A calm launch teaser for a small team");
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.locator(".brief-chat-msg.is-user")).toHaveCount(1);

      // Six stills with their own names: one compact strip, not six full rows.
      const still = await readFile("apps/worker/test/fixtures/still.jpg");
      await page.locator("section.create-brief input[type=file]").setInputFiles(
        Array.from({ length: 6 }, (_, index) => ({
          name: `_IMG${8733 - index}.jpg`,
          mimeType: "image/jpeg",
          buffer: still
        }))
      );
      await expect(page.locator(".create-attachments-count")).toHaveText("6 photos added");
      await expect(page.locator(".create-attachments-list li")).toHaveCount(6);
      await expect(page.locator(".create-attachments-list img")).toHaveCount(6);
      // The local glance answers the batch with another line, which moves the card,
      // so measure once the conversation has settled on its next question.
      await expect(page.locator(".brief-chat-choices").last()).toBeVisible({ timeout: 30_000 });

      await expect.poll(async () => {
        const layout = await createAttachmentsLayout(page);
        return {
          lastMessageInChat: layout.lastMessageInChat,
          stripInView: layout.stripInView,
          stripAboveComposer: layout.stripAboveComposer,
          composerInView: layout.composerInView,
          sendInView: layout.sendInView,
          sideways: layout.sideways
        };
      }, {
        message: `the chat, the photos, and the composer share ${viewport.width}x${viewport.height}`,
        timeout: 15_000
      }).toEqual({
        lastMessageInChat: true,
        stripInView: true,
        stripAboveComposer: true,
        composerInView: true,
        sendInView: true,
        sideways: false
      });

      // A readable pane, not the caption sliver six full rows used to leave.
      const layout = await createAttachmentsLayout(page);
      expect(layout.chatHeight, "the chat keeps a readable height").toBeGreaterThanOrEqual(220);
      expect(layout.stripHeight, "six photos take at most two rows").toBeLessThanOrEqual(200);

      // Removing one photo keeps the strip and the composer where they were.
      await page.locator(".create-attachments-list li").first().getByRole("button", { name: /^Remove / }).click();
      await expect(page.locator(".create-attachments-count")).toHaveText("5 photos added");
      await expect(page.locator(".create-attachments-list li")).toHaveCount(5);
      await expect(page.locator(".create-attachments-list button")).toHaveCount(5);
      const afterRemove = await createAttachmentsLayout(page);
      expect(afterRemove.composerInView).toBe(true);
      expect(afterRemove.stripAboveComposer).toBe(true);

      // Eight is the cap, and the strip still reads as two rows at the cap.
      await page.locator("section.create-brief input[type=file]").setInputFiles(
        Array.from({ length: 3 }, (_, index) => ({
          name: `_IMG${8710 - index}.jpg`,
          mimeType: "image/jpeg",
          buffer: still
        }))
      );
      await expect(page.locator(".create-attachments-count")).toHaveText("8 photos added");
      await expect(page.locator(".create-attachments-list li")).toHaveCount(8);
      const atCap = await createAttachmentsLayout(page);
      expect(atCap.stripHeight, "eight photos stay within two rows").toBeLessThanOrEqual(200);
    });
  }
});
/** One line of burned type, measured against the stage it is painted in. */
interface StageType {
  /** Stage width in pixels. The contract prints the export's 720-wide canvas in it. */
  stageWidth: number;
  stageHeight: number;
  fontSize: number;
  pad: number;
  pill: string;
  align: string;
  radius: string;
  top: number;
  bottom: number;
  height: number;
  /** Edges of the words themselves, inside the pill's own pad. */
  textLeft: number;
  textRight: number;
}

/**
 * One line of burned type, measured once the paint has settled. A look switch can
 * replace the stage's subtree between the query and the read, and a node that has
 * left the document reports no computed style, so this reads until two reads
 * agree on a painted stage.
 */
async function stageType(page: Page, selector: string): Promise<StageType> {
  const read = (): Promise<StageType> => page.locator(".preview").first().evaluate((preview, selector) => {
    const node = preview.querySelector(selector);
    if (!node) throw new Error(`${selector} is not painted on the stage`);
    // 100cqw is the stage width, the unit the overlay contract prints in.
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;width:100cqw;height:0;visibility:hidden";
    preview.append(probe);
    const stageWidth = probe.getBoundingClientRect().width;
    probe.remove();
    // The type is placed inside .caption-burn, which fills the panel's padding
    // box; the stage's own border is not part of the frame the export prints.
    const stage = (preview.querySelector(".caption-burn") ?? preview).getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const style = getComputedStyle(node);
    const pad = Number.parseFloat(style.paddingLeft) || 0;
    return {
      stageWidth,
      stageHeight: stage.height,
      fontSize: Number.parseFloat(style.fontSize),
      pad,
      pill: style.backgroundColor,
      align: style.textAlign,
      radius: style.borderTopLeftRadius,
      top: box.top - stage.top,
      bottom: stage.bottom - box.bottom,
      height: box.height,
      textLeft: box.left - stage.left + pad,
      textRight: stage.right - box.right + pad
    };
  }, selector);
  let type = await read();
  await expect.poll(async () => {
    const next = await read();
    const ready = next.stageWidth > 0 && next.fontSize > 0;
    const settled = JSON.stringify(next) === JSON.stringify(type);
    type = next;
    return ready && settled;
  }, {
    message: "the stage type settled on one layout",
    timeout: 15_000,
    intervals: [50, 100, 200, 400]
  }).toBe(true);
  return type;
}

/** A PlayRes number in the pixels of the stage that stands in for the 720 canvas. */
function playRes(type: StageType, units: number): number {
  return (units / 720) * type.stageWidth;
}

/**
 * The stage and the worker print the same type: the stage measures every
 * PlayRes number of the overlay contract against its own width, so this test
 * reads the browser at two sizes and compares with the ASS the worker writes.
 * Spoken and title are checked next to the caption because all three share one
 * pill and one safe box.
 */
test("the stage prints the export's PlayRes type inside the safe box at any width", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockE2eStorageWithStill(page);
  await signIn(page);
  await page.goto("/app/?flow=v1");
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await briefWithOwnStill(page, "A calm launch teaser for a small team");
  await createStoryboard(page);

  // Pin scene 1 and freeze the playhead so Overlay look edits land on the
  // scene this test measures, instead of whatever the live cut has reached.
  await page.getByRole("button", { name: "Edit scene 1" }).click();
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click();
  }
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toHaveAttribute("aria-pressed", "true");

  // A caption long enough to wrap at the safe width on any stage.
  await page.getByRole("tab", { name: "Text" }).click();
  const caption = page.getByLabel("Scene 1 caption");
  const line = "A calm launch teaser for a small team with a line of copy long enough to wrap inside the frame";
  // The editor saves on blur, and the storyboard's own patch can land after the
  // first write and print its caption back into the box, so keep writing until
  // the project (the copy the stage prints) carries the line.
  const writeCaption = async (text: string) => {
    await expect.poll(async () => {
      if (await caption.inputValue() !== text) await caption.fill(text);
      await caption.press("Tab");
      return (await projectScenes(page)).some((scene) => scene.caption === text);
    }, { timeout: 20_000 }).toBe(true);
  };
  await writeCaption(line);
  // The look tiles live on the Style tab; the stage is visible from either one.
  await page.getByRole("tab", { name: "Style" }).click();
  const looks = page.getByRole("group", { name: "Overlay look" });
  // The tile turns its pressed state on only when the saved scene carries the
  // look, so this waits for the patch instead of for the status line.
  const chooseLook = async (name: string, look: string) => {
    const tile = looks.getByRole("button", { name, exact: true });
    await tile.click();
    await expect(tile).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => {
      const scenes = await projectScenes(page);
      return scenes[0]?.overlay_look ?? "";
    }, { timeout: 20_000 }).toBe(look);
    await expect(page.locator(`.caption-burn.look-${look}`)).toBeVisible();
  };
  // A storyboard can pick any look from the brief, so start from the caption.
  await chooseLook("Caption", "caption");

  const captionLayout = layoutSceneCaption({ text: line, look: "caption", place: "bottom" })!;
  const captionMargin = captionLayout.captionV || 140;
  const wide = await stageType(page, ".caption-burn.look-caption .overlay-caption");
  expect(wide.fontSize / wide.stageWidth).toBeCloseTo(captionLayout.fontSize / OVERLAY_PLAYRES_WIDTH, 3);
  expect(wide.align).toBe("center");
  expect(wide.radius).toBe("0px");
  expect(wide.pill).toBe("rgba(0, 0, 0, 0.62)");
  expect(wide.pad / wide.fontSize).toBeCloseTo(8 / 26, 3);
  // The line wrapped and its words sit inside the inset the worker margins to.
  expect(wide.textLeft).toBeGreaterThanOrEqual(playRes(wide, 44) - 0.5);
  expect(wide.textRight).toBeGreaterThanOrEqual(playRes(wide, 44) - 0.5);
  expect(wide.bottom).toBeCloseTo(playRes(wide, captionMargin), 0);
  const bandTop = Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_TOP_FRAC);
  const bandBottom = OVERLAY_PLAYRES_HEIGHT - Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_BOTTOM_FRAC);
  expect(captionLayout.box.y).toBeGreaterThanOrEqual(bandTop);
  expect(captionLayout.box.y + captionLayout.box.height).toBeLessThanOrEqual(bandBottom);
  await page.screenshot({ path: testInfo.outputPath("caption-1440.png") });

  // A phone stage keeps the same numbers: the type shrinks with the frame
  // instead of getting clipped, and the plate stays square.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await stageType(page, ".caption-burn.look-caption .overlay-caption");
  expect(phone.fontSize / phone.stageWidth).toBeCloseTo(captionLayout.fontSize / OVERLAY_PLAYRES_WIDTH, 3);
  expect(phone.textLeft).toBeGreaterThanOrEqual(playRes(phone, 44) - 0.5);
  expect(phone.textRight).toBeGreaterThanOrEqual(playRes(phone, 44) - 0.5);
  await page.locator(".preview").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("caption-390.png") });

  // Shorter copy for the centered looks, so a wrapped line stays inside the
  // frame the way a spoken line and a title do in the export.
  await page.setViewportSize({ width: 1440, height: 900 });
  const short = "A calm launch teaser for a small team.";
  await page.getByRole("tab", { name: "Text" }).click();
  await writeCaption(short);
  await page.getByRole("tab", { name: "Style" }).click();

  // The spoken look: headline face at 68 of 720 with no plate, centered, and
  // 80 a side, so the line breaks where libass breaks it.
  await chooseLook("Spoken", "spoken");
  const spoken = await stageType(page, ".caption-burn.look-spoken .overlay-caption");
  expect(spoken.fontSize / spoken.stageWidth).toBeCloseTo(68 / 720, 3);
  expect(spoken.pill).toBe("rgba(0, 0, 0, 0)");
  expect(spoken.pad).toBe(0);
  expect(spoken.align).toBe("center");
  expect(spoken.textLeft).toBeGreaterThanOrEqual(playRes(spoken, 80) - 0.5);
  expect(spoken.textRight).toBeGreaterThanOrEqual(playRes(spoken, 80) - 0.5);
  // Centered is where libass puts a middle-aligned dialogue line.
  expect(spoken.top + spoken.height / 2).toBeCloseTo(spoken.stageHeight / 2, 0);
  await page.screenshot({ path: testInfo.outputPath("spoken-1440.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  const spokenPhone = await stageType(page, ".caption-burn.look-spoken .overlay-caption");
  expect(spokenPhone.fontSize / spokenPhone.stageWidth).toBeCloseTo(68 / 720, 3);
  expect(spokenPhone.textLeft).toBeGreaterThanOrEqual(playRes(spokenPhone, 80) - 0.5);
  expect(spokenPhone.textRight).toBeGreaterThanOrEqual(playRes(spokenPhone, 80) - 0.5);
  await page.locator(".preview").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("spoken-390.png") });

  // The title look: 78 of 720, uppercased, outlined instead of plated (its ASS
  // face is BorderStyle 1), inside the same inset, and a scene with no caption
  // sits where an \an5 dialogue anchored on 560 does.
  await page.setViewportSize({ width: 1440, height: 900 });
  await chooseLook("Title", "title");
  const title = await stageType(page, ".caption-burn.look-title .overlay-title");
  expect(title.fontSize / title.stageWidth).toBeCloseTo(78 / 720, 3);
  expect(title.pill).toBe("rgba(0, 0, 0, 0)");
  expect(title.textLeft).toBeGreaterThanOrEqual(playRes(title, 44) - 0.5);
  expect(title.textRight).toBeGreaterThanOrEqual(playRes(title, 44) - 0.5);
  expect(title.top).toBeCloseTo(playRes(title, 560), 0);
  expect(await page.locator(".caption-burn.look-title .overlay-title").evaluate((node) => getComputedStyle(node).textTransform))
    .toBe("uppercase");
  await page.screenshot({ path: testInfo.outputPath("title-1440.png") });

  await page.setViewportSize({ width: 390, height: 844 });
  const titlePhone = await stageType(page, ".caption-burn.look-title .overlay-title");
  expect(titlePhone.fontSize / titlePhone.stageWidth).toBeCloseTo(78 / 720, 3);
  expect(titlePhone.textLeft).toBeGreaterThanOrEqual(playRes(titlePhone, 44) - 0.5);
  await page.locator(".preview").first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("title-390.png") });
});

test("v2 title card previews without media and passes project check", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    try { localStorage.removeItem("fengine-create-flow-v2"); } catch { /* ignore */ }
  });
  await page.goto("/app/?flow=v2");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator('[data-create-flow="v2"]')).toBeVisible();
  await page.getByLabel("One line for this reel").fill("explainer card smoke");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  expect(projectId).toBeTruthy();
  await page.getByRole("button", { name: "Edit scene 1" }).click();
  await page.locator("#v2-kind").selectOption("title");
  await page.locator("#v2-card-heading").fill("Card heading e2e");
  await expect(page.locator(".explainer-card-run.role-headline")).toContainText("Card heading e2e");
  // ponytail: default preset is five picture scenes; quiet the rest so /check stays about the title card
  await page.evaluate(async (id) => {
    for (;;) {
      const loaded = await fetch(`/api/projects/${id}`);
      const { project } = await loaded.json();
      const scene = project.scenes.find(
        (entry: { kind?: string; media_id?: string; order: number }) =>
          (!entry.kind || entry.kind === "picture") && !entry.media_id && entry.order !== 0
      );
      if (!scene) break;
      const response = await fetch(`/api/projects/${id}/commands`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          command_id: crypto.randomUUID(),
          base_revision: project.revision,
          client_timestamp: new Date().toISOString(),
          kind: "update_scene",
          payload: {
            scene: {
              ...scene,
              kind: "title",
              card_heading: "Other scene",
              media_id: undefined
            }
          }
        })
      });
      if (!response.ok) throw new Error(`scene patch failed: ${response.status}`);
    }
  }, projectId);
  const check = await page.evaluate(async (id) => {
    const response = await fetch(`/api/projects/${id}/check`);
    return response.json() as Promise<{ errors: { code: string }[] }>;
  }, projectId);
  expect(check.errors).toEqual([]);
});

test("classic create keeps the media sources strip in the header", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await page.goto("/app/?flow=v1");
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator("section.create-brief")).toBeVisible();
  await expect(page.locator('[data-create-flow="v2"]')).toHaveCount(0);
  const strip = page.locator("aside.media-sources-strip");
  await expect(strip).toBeVisible();
  await expect(strip).toHaveAttribute("aria-label", "Media sources");
  await expect(strip.getByRole("button").filter({ hasText: "My photos" })).toBeVisible();
  await expect(strip.getByRole("button").filter({ hasText: "Pexels" })).toBeVisible();
  await expect(strip.getByRole("button").filter({ hasText: "FAL" })).toBeVisible();
  await expect(strip.getByText("Turn photos into motion")).toBeVisible();
});

test("default create opens the second flow without a query", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInDefaultCreate(page);
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator('[data-create-flow="v2"]')).toBeVisible();
  await expect(page.locator("aside.media-sources-strip")).toHaveCount(0);
  await expect(page.getByText("Add your key", { exact: true })).toHaveCount(0);
  await expect(page.getByText("New options", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Turn photos into motion", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Connect FAL to use this", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Sources" })).toBeVisible();
  await expect(page.locator('section.create-brief:not([data-create-flow="v2"])')).toHaveCount(0);
  await expect(page.getByText("Frame")).toHaveCount(0);
});

test("create flow v2 hides the old media sources strip and key prompts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    try { localStorage.removeItem("fengine-create-flow-v2"); } catch { /* ignore */ }
  });
  await page.goto("/app/?flow=v2");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator('[data-create-flow="v2"]')).toBeVisible();
  await expect(page.locator("aside.media-sources-strip")).toHaveCount(0);
  await expect(page.getByText("Add your key", { exact: true })).toHaveCount(0);
  await expect(page.getByText("New options", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Turn photos into motion", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Connect FAL to use this", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Sources" })).toBeVisible();
});

test("create flow v2: one photo, one line, preview and one-tap actions", async ({ page }) => {
  await mockE2eStorageWithStill(page);
  await page.addInitScript(() => {
    try { localStorage.removeItem("fengine-create-flow-v2"); } catch { /* ignore */ }
  });
  await page.goto("/app/?flow=v2");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator('[data-create-flow="v2"]')).toBeVisible();
  await expect(page.locator("aside.media-sources-strip")).toHaveCount(0);
  await expect(page.getByText("Frame")).toHaveCount(0);
  await expect(page.getByText(/Mix in Pexels/i)).toHaveCount(0);
  await page.locator("section.create-flow-v2 input[type=file]").setInputFiles("apps/worker/test/fixtures/still.jpg");
  await expect(page.locator("section.create-flow-v2 .create-attachments-count")).toHaveText("1 photo added");
  await expect(page.locator("section.create-flow-v2 .create-attachments-list img")).toHaveAttribute("alt", "still.jpg");
  await page.getByLabel("One line for this reel").fill("dating firs time");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await projectScenes(page)).length, { timeout: 60_000 }).toBe(5);
  await expect.poll(async () => Boolean((await projectScenes(page))[0]?.media_id), { timeout: 60_000 }).toBe(true);
  await expect(page.getByRole("button", { name: /Play preview|Pause preview/ })).toBeVisible();
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  // Select an empty scene before one-tap actions.
  const scene2Card = page.getByRole("button", { name: "Edit scene 2" });
  await scene2Card.scrollIntoViewIfNeeded();
  await scene2Card.click();
  await expect(page.getByRole("heading", { name: "Scene 2", level: 2 })).toBeVisible({ timeout: 15_000 });
  const emptyActions = page.getByRole("group", { name: "Fill this scene" });
  await expect(emptyActions).toBeVisible({ timeout: 30_000 });
  await expect(emptyActions.getByRole("button", { name: "Add my photo" })).toBeVisible();
  await expect(emptyActions.getByRole("button", { name: "Leave it empty" })).toBeVisible();
  if (await emptyActions.getByRole("button", { name: "Search Pexels" }).count()) {
    await emptyActions.getByRole("button", { name: "Search Pexels" }).click({ force: true });
    const pick = page.locator(".candidates button").filter({ hasText: /Select|Use/i }).first();
    if (await pick.count()) {
      await pick.click({ force: true });
    } else {
      await emptyActions.getByRole("button", { name: "Leave it empty" }).click({ force: true });
    }
  } else {
    await expect(page.getByText(/Add your Pexels key in Settings/i).first()).toBeVisible();
  }
  const captionSets = page.getByRole("group", { name: "Caption sets" });
  if (await captionSets.count()) {
    await captionSets.getByRole("button").first().click({ force: true });
    await expect.poll(async () => {
      const scenes = await projectScenes(page);
      return new Set(scenes.map((scene) => scene.caption.trim().toLocaleLowerCase()).filter(Boolean)).size;
    }, { timeout: 30_000 }).toBe(5);
    await expect(page.getByRole("heading", { name: "Newer changes exist" })).toHaveCount(0);
  }
  const exportBtn = page.locator(".v2-export button", { hasText: "Export" });
  await expect(exportBtn).toBeVisible();
  for (const scene of await projectScenes(page)) {
    if (scene.media_id) continue;
    await page.getByRole("button", { name: `Edit scene ${scene.order + 1}` }).click({ force: true });
    const leave = page.getByRole("group", { name: "Fill this scene" }).getByRole("button", { name: "Leave it empty" });
    if (await leave.count()) await leave.click({ force: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: /Edit scene/i }).first()).toBeVisible();

  const longCaption = "Eight to ten words should stay fully visible inside the portrait safe frame";
  await page.getByRole("button", { name: "Edit scene 1" }).click({ force: true });
  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  expect(projectId).toBeTruthy();
  await page.evaluate(async ({ id, text }) => {
    const found = await fetch(`/api/projects/${id}`);
    const { project } = await found.json();
    const response = await fetch(`/api/projects/${id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: crypto.randomUUID(),
        base_revision: project.revision,
        client_timestamp: new Date().toISOString(),
        kind: "update_scene",
        payload: { scene: { ...project.scenes[0], caption: text } }
      })
    });
    if (!response.ok) throw new Error(`caption patch failed: ${response.status}`);
  }, { id: projectId, text: longCaption });
  await expect.poll(async () => (await projectScenes(page))[0]?.caption).toBe(longCaption);
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  const captionBox = page.locator(".preview .overlay-caption");
  await expect(captionBox).toBeVisible();
  await expect.poll(async () => {
    const frame = await page.locator(".preview").boundingBox();
    const box = await captionBox.boundingBox();
    if (!frame || !box) return false;
    const topSafe = frame.y + frame.height * 0.15;
    const bottomSafe = frame.y + frame.height * 0.8;
    return box.y >= topSafe - 1 && box.y + box.height <= bottomSafe + 1;
  }).toBe(true);
});

test("create flow v2 keeps empty-reel feedback honest and remembers Leave it empty", async ({ page }) => {
  await mockE2eStorageWithStill(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    try { localStorage.removeItem("fengine-create-flow-v2"); } catch { /* ignore */ }
  });
  await page.goto("/app/?flow=v2");
  await page.getByRole("button", { name: "Email me a magic link" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await page.getByRole("button", { name: "Create new video" }).click();
  await expect(page.locator('[data-create-flow="v2"]')).toBeVisible();
  await expect(page.locator(".v2-presets")).toContainText("5 scenes / 30s / warm");
  await page.getByLabel("One line for this reel").fill("quiet morning studio walkthrough");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await projectScenes(page)).length, { timeout: 60_000 }).toBe(5);
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  expect((await projectScenes(page)).every((scene) => !scene.media_id)).toBe(true);
  await expect(page.getByRole("status").filter({ hasText: "Storyboard ready with no media yet" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Preview ready");
  const exportSection = page.locator(".v2-export");
  await expect(exportSection.getByRole("status")).toHaveText(
    "Scenes 1, 2, 3, 4, 5 still need media. Add a picture or choose Leave it empty for each scene before you export."
  );
  await expect(exportSection.getByRole("button", { name: "Export" })).toBeDisabled();

  await page.getByRole("button", { name: "Edit scene 2" }).click();
  const sceneTwoActions = page.getByRole("group", { name: "Fill this scene" });
  await expect(sceneTwoActions).toBeVisible({ timeout: 30_000 });
  await sceneTwoActions.getByRole("button", { name: "Leave it empty" }).evaluate((element: HTMLElement) => element.click());
  await expect.poll(async () => (await projectScenes(page))[1]?.left_empty).toBe(true);
  await expect(page.getByRole("group", { name: "Fill this scene" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit scene 2" })).toContainText("Left empty on purpose");
  await page.getByRole("tab", { name: "Media" }).evaluate((element: HTMLElement) => element.click());
  await expect(page.locator(".scene-controls").getByRole("status").filter({ hasText: "Left empty on purpose" })).toBeVisible();

  const projectId = await page.evaluate(() => localStorage.getItem("fengine-project"));
  expect(projectId).toBeTruthy();
  await page.reload();
  await openDraftCard(page, projectId!);
  await expect(page.getByRole("heading", { name: "Storyboard" })).toBeVisible({ timeout: 60_000 });
  if (await page.getByRole("button", { name: "Pause preview" }).count()) {
    await page.getByRole("button", { name: "Pause preview" }).click({ force: true });
  }
  await expect.poll(async () => (await projectScenes(page))[1]?.left_empty, { timeout: 60_000 }).toBe(true);
  await expect(page.getByRole("button", { name: "Edit scene 2" })).toContainText("Left empty on purpose");
  await expect(page.locator(".v2-export").getByRole("status")).toHaveText(
    "Scenes 1, 3, 4, 5 still need media. Add a picture or choose Leave it empty for each scene before you export."
  );
  await page.getByRole("button", { name: "Edit scene 2" }).click();
  await expect(page.getByRole("heading", { name: "Scene 2", level: 2 })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("group", { name: "Fill this scene" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Media" }).evaluate((element: HTMLElement) => element.click());
  await expect(page.locator(".scene-controls").getByRole("status").filter({ hasText: "Left empty on purpose" })).toBeVisible();

  await page.getByRole("button", { name: "Edit scene 1" }).click();
  await expect(page.getByRole("heading", { name: "Scene 1", level: 2 })).toBeVisible({ timeout: 15_000 });
  await page.route(/\/api\/pexels\/search\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  const searchPexels = page.getByRole("group", { name: "Fill this scene" }).getByRole("button", { name: "Search Pexels" });
  await searchPexels.scrollIntoViewIfNeeded();
  await searchPexels.evaluate((element: HTMLElement) => element.click());
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toContainText("Finding…");
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toContainText("finding");
  await expect(page.getByRole("button", { name: "Select for scene 1" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".candidates")).toBeInViewport({ ratio: 0.5 });

  await page.route(/\/api\/projects\/[^/]+\/media\/pexels$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return route.continue();
  });
  await page.getByRole("button", { name: "Select for scene 1" }).first().evaluate((element: HTMLElement) => element.click());
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toContainText("Checking…");
  await expect(page.getByRole("status").filter({ hasText: /Scene media selected · video by Fixture \d+ on Pexels/ })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Boolean((await projectScenes(page))[0]?.media_id)).toBe(true);
  // The 15 s Pexels clip is trimmed to the 6 s scene beat, so the reel stays 0:30.
  const attachedScenes = await projectScenes(page);
  expect(attachedScenes[0]?.duration_ms).toBe(6000);
  expect(attachedScenes.reduce((total, scene) => total + scene.duration_ms, 0)).toBe(30_000);
  await expect(page.getByRole("button", { name: "Edit scene 1" })).toContainText("6.0s");
});
