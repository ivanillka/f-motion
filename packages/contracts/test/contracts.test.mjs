import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  MAX_SPOKEN_AUDIO_ENTRIES,
  MAX_STORYBOARD_SCENES,
  acceptsFixture,
  isProjectSnapshot,
  isSoundtrack,
  isVoiceover,
  isStoryboardScenes,
  isStoryboardPlan,
  isSceneBrief,
  stockBeds,
  stockBedCredit,
  suggestedStockBed
} from "../dist/index.js";
import { parseNotifyUrl, renderNotifyConfigFromEnv, signRenderNotify, verifyRenderNotify, deliverRenderNotify, buildRenderCompleteNotify } from "../dist/host-notify.js";

const fixture = async (name) => JSON.parse(await readFile(new URL(`../fixtures/${name}`, import.meta.url)));
const inventory = JSON.parse(await readFile(new URL("../route-inventory.json", import.meta.url), "utf8"));
const openapi = await readFile(new URL("../openapi.yaml", import.meta.url), "utf8");
const schema = await readFile(new URL("../schema/f-engine-v1.schema.json", import.meta.url), "utf8");

const snapshotWithPrompt = (visual_prompt) => ({
  schema_version: 1,
  id: "project-1",
  owner_id: "user-1",
  revision: 0,
  brief: { purpose: "Launch", audience: "Customers", tone: "Warm" },
  scenes: [{
    id: "scene-1",
    order: 0,
    caption: "Launch",
    duration_ms: 1000,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "none",
    audio_level: 1,
    ducking: false,
    ...(visual_prompt === undefined ? {} : { visual_prompt })
  }]
});

test("additive v1 fields are tolerated", async () => assert.equal(acceptsFixture(await fixture("project-v1.json")), true));
test("breaking fixture version is rejected", async () => assert.equal(acceptsFixture(await fixture("project-v2-breaking.json")), false));
test("render snapshots reject malformed scenes", () => {
  assert.equal(isProjectSnapshot({
    schema_version: 1,
    id: "project-1",
    owner_id: "user-1",
    revision: 0,
    brief: { purpose: "Launch", audience: "Customers", tone: "Warm" },
    scenes: [{
      id: "scene-1",
      order: 0,
      caption: "Launch",
      duration_ms: 0,
      focal_x: 0.5,
      focal_y: 0.5,
      motion: "none",
      audio_level: 1,
      ducking: false
    }]
  }), false);
});

test("visual_prompt is additive and accepts a trimmed search description", () => {
  assert.equal(isProjectSnapshot(snapshotWithPrompt(undefined)), true);
  assert.equal(isProjectSnapshot(snapshotWithPrompt("remote island seen from above at dusk")), true);
});

test("visual_prompt rejects blank, padded, and oversized values", () => {
  for (const prompt of ["", " padded ", "x".repeat(241)]) {
    assert.equal(isProjectSnapshot(snapshotWithPrompt(prompt)), false);
  }
});

test("title and overlay_place are additive and bounded", () => {
  const base = snapshotWithPrompt("remote island seen from above at dusk");
  const scene = base.scenes[0];
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, title: "Naplavka" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, overlay_place: "center" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, title: "Naplavka", overlay_place: "top" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, title: "" }] }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, title: " padded " }] }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, title: "x".repeat(61) }] }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, overlay_place: "left" }] }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, overlay_look: "poster" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, overlay_look: "spoken" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, overlay_look: "neon" }] }), false);
});
test("brief cta and brand mark are optional and bounded", () => {
  const base = snapshotWithPrompt("remote island");
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, cta: "What would you add?" } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, brand_mark: true } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, cta: " padded" } }), false);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, cta: "" } }), false);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, brand_mark: false } }), false);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, frame: "reel" } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, frame: "desktop" } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, frame: "both" } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, frame: "square" } }), false);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, mix: true } }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, mix: false } }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...base.scenes[0], picture: "document" }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...base.scenes[0], picture: "clip" }] }), false);
});

test("left_empty is optional and must be a boolean", () => {
  const base = snapshotWithPrompt("remote island");
  const scene = base.scenes[0];
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, left_empty: true }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, left_empty: false }] }), true);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, left_empty: "yes" }] }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, left_empty: 1 }] }), false);
});

test("brief soundtrack is optional and validated when present", () => {
  const base = snapshotWithPrompt("remote island");
  assert.equal(isSoundtrack({ kind: "stock", stock_id: "pulse", bpm: 120, offset_ms: 0, level: 0.8 }), true);
  assert.equal(isSoundtrack({ kind: "stock", stock_id: "glow", bpm: 110, offset_ms: 0, level: 0.8 }), true);
  assert.equal(isSoundtrack({ kind: "stock", stock_id: "banger", bpm: 170, offset_ms: 0, level: 0.8 }), true);
  assert.equal(isSoundtrack({ kind: "stock", stock_id: "rush", bpm: 168, offset_ms: 0, level: 0.8 }), true);
  assert.equal(isSoundtrack({ kind: "stock", stock_id: "nope", bpm: 120, offset_ms: 0, level: 0.8 }), false);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, soundtrack: { kind: "stock", stock_id: "pulse", bpm: 120, offset_ms: 0, level: 0.8 } }
  }), true);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, soundtrack: { kind: "stock", stock_id: "nope", bpm: 120, offset_ms: 0, level: 0.8 } }
  }), false);
});

test("stock beds carry license metadata and credit without em dashes", () => {
  for (const bed of stockBeds) {
    assert.equal(typeof bed.title, "string");
    assert.equal(typeof bed.artist, "string");
    assert.equal(typeof bed.license, "string");
    assert.match(bed.licenseUrl, /^https:\/\//);
    assert.match(bed.sourceUrl, /^https:\/\//);
    assert.equal(typeof bed.bpm, "number");
    const credit = stockBedCredit(bed);
    assert.equal(credit.includes("\u2014"), false);
    assert.match(credit, new RegExp(`${bed.title} by ${bed.artist}, ${bed.license}, excerpt`));
  }
  const banger = stockBeds.find((bed) => bed.id === "banger");
  assert.ok(banger);
  assert.equal(banger.bpm, 170);
  assert.equal(banger.artist, "e s c p");
  assert.equal(banger.creditUrl, "https://www.escp.space https://escp-music.bandcamp.com");
  assert.equal(
    stockBedCredit(banger),
    "Banger by e s c p, CC BY 4.0, excerpt (https://www.escp.space https://escp-music.bandcamp.com)"
  );
  for (const bed of stockBeds.filter((item) => item.artist === "Kevin MacLeod")) {
    assert.match(bed.sourceUrl, /incompetech\.com\/music\/royalty-free\/index\.html\?isrc=USUAN\d+/);
  }
  assert.ok(stockBeds.some((bed) => bed.id === "rush" && bed.bpm === 168));
});

test("MacLeod bed tempi follow the measured excerpt tempo", () => {
  const measured = { pulse: 101, drive: 95, air: 110, glow: 82, night: 93, rise: 144 };
  for (const [id, bpm] of Object.entries(measured)) {
    const bed = stockBeds.find((item) => item.id === id);
    assert.ok(bed, id);
    assert.equal(bed.bpm, bpm, id);
    assert.equal(suggestedStockBed(bpm)?.id, id, id);
  }
});

test("suggestedStockBed picks the closest bed within five BPM", () => {
  assert.equal(suggestedStockBed(170)?.id, "banger");
  assert.equal(suggestedStockBed(166)?.id, "rush");
  assert.equal(suggestedStockBed(174)?.id, "banger");
  assert.equal(suggestedStockBed(101)?.id, "pulse");
  assert.equal(suggestedStockBed(105)?.id, "pulse");
  assert.equal(suggestedStockBed(93)?.id, "night");
  assert.equal(suggestedStockBed(200), undefined);
});

test("brief voiceover is optional and validated when present", () => {
  const base = snapshotWithPrompt("remote island");
  assert.equal(isVoiceover({ media_id: "vo-1", offset_ms: 0, level: 1 }), true);
  assert.equal(isVoiceover({ media_id: "", offset_ms: 0, level: 1 }), false);
  assert.equal(isVoiceover({ media_id: "vo-1", offset_ms: 0, level: 1, spoken_key: "abcdef0123456789" }), true);
  assert.equal(isVoiceover({ media_id: "vo-1", offset_ms: 0, level: 1, spoken_key: "nope" }), false);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, voiceover: { media_id: "vo-1", offset_ms: 0, level: 0.9 } }
  }), true);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: {
      ...base.brief,
      voiceover: { media_id: "vo-1", offset_ms: 0, level: 1, spoken_key: "abcdef0123456789" },
      spoken_audio: [{ role: "line", key: "abcdef0123456789", media_id: "line-1" }]
    }
  }), true);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, spoken_audio: [{ role: "bed", key: "abcdef0123456789", media_id: "line-1" }] }
  }), false);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, voiceover: { media_id: "vo-1", offset_ms: -1, level: 1 } }
  }), false);
});

test("gentle motion, whole picture fits, and quiet mark sizes stay in every contract copy", () => {
  const base = snapshotWithPrompt();
  const scene = base.scenes[0];
  // Absent fields mean gentle motion, a cover fit, and the compact mark.
  assert.equal(isProjectSnapshot(base), true);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, motion_strength: "gentle", brand_mark_size: "compact" },
    scenes: [{ ...scene, fit: "contain" }]
  }), true);
  assert.equal(isProjectSnapshot({
    ...base,
    brief: { ...base.brief, motion_strength: "strong", brand_mark_size: "standard" },
    scenes: [{ ...scene, fit: "cover" }]
  }), true);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, motion_strength: "bold" } }), false);
  assert.equal(isProjectSnapshot({ ...base, brief: { ...base.brief, brand_mark_size: "tiny" } }), false);
  assert.equal(isProjectSnapshot({ ...base, scenes: [{ ...scene, fit: "stretch" }] }), false);

  // The JSON schema and the OpenAPI spell the same choices the types allow.
  assert.match(schema, /"brand_mark_size": \{ "enum": \["compact", "standard", null\] \}/);
  assert.match(schema, /"motion_strength": \{ "enum": \["gentle", "strong", null\] \}/);
  assert.match(schema, /"fit": \{ "enum": \["cover", "contain"\] \}/);
  assert.match(schema, /"motion": \{ "enum": \["none", "push", "zoom", "zoom_out"\] \}/);
  assert.match(openapi, /brand_mark_size: \{ type: string, enum: \[compact, standard\] \}/);
  assert.match(openapi, /motion_strength: \{ type: string, enum: \[gentle, strong\] \}/);
  assert.match(openapi, /fit: \{ type: string, enum: \[cover, contain\] \}/);
  assert.match(openapi, /motion: \{ type: string, enum: \[none, push, zoom, zoom_out\] \}/);
});

test("explainer card fields validate and legacy picture scenes stay valid", () => {
  const scene = snapshotWithPrompt("remote island").scenes[0];
  assert.equal(isProjectSnapshot({ ...snapshotWithPrompt("remote island") }), true);
  assert.equal(isProjectSnapshot({
    ...snapshotWithPrompt("remote island"),
    scenes: [{
      ...scene,
      kind: "title",
      card_heading: "Launch day"
    }]
  }), true);
  assert.equal(isProjectSnapshot({
    ...snapshotWithPrompt("remote island"),
    scenes: [{ ...scene, kind: "title", card_body: "orphan body" }]
  }), false);
  assert.equal(isProjectSnapshot({
    ...snapshotWithPrompt("remote island"),
    scenes: [{ ...scene, kind: "picture", card_heading: "nope" }]
  }), false);
});

test("storyboard lifecycle validation enforces scene count, IDs, order, and prompts", () => {
  const scene = snapshotWithPrompt("remote island").scenes[0];
  assert.equal(isStoryboardScenes([scene], true), true);
  assert.equal(isStoryboardScenes([], true), false);
  assert.equal(isStoryboardScenes(Array.from({ length: MAX_STORYBOARD_SCENES }, (_, order) => ({ ...scene, id: `scene-${order}`, order })), true), true);
  assert.equal(isStoryboardScenes(Array.from({ length: MAX_STORYBOARD_SCENES + 1 }, (_, order) => ({ ...scene, id: `scene-${order}`, order })), true), false);
  assert.equal(isStoryboardScenes([scene, { ...scene, order: 1 }], true), false);
  assert.equal(isStoryboardScenes([scene, { ...scene, id: "scene-2", order: 2 }], true), false);
  assert.equal(isStoryboardScenes([{ ...scene, visual_prompt: undefined }], true), false);
});

test("a full storyboard still fits its spoken audio list", () => {
  const base = snapshotWithPrompt("remote island");
  const scene = base.scenes[0];
  // One line per scene plus the mixed track is the most a storyboard can ask for.
  const spoken = (count) => Array.from({ length: count }, (_, index) => ({
    role: index === count - 1 ? "mix" : "line",
    key: `${String(index).padStart(8, "0")}`,
    media_id: `spoken-${index}`
  }));
  const full = {
    ...base,
    scenes: Array.from({ length: MAX_STORYBOARD_SCENES }, (_, order) => ({ ...scene, id: `scene-${order}`, order }))
  };
  assert.equal(MAX_SPOKEN_AUDIO_ENTRIES, MAX_STORYBOARD_SCENES + 1);
  assert.equal(isProjectSnapshot({ ...full, brief: { ...base.brief, spoken_audio: spoken(MAX_SPOKEN_AUDIO_ENTRIES) } }), true);
  assert.equal(isProjectSnapshot({ ...full, brief: { ...base.brief, spoken_audio: spoken(MAX_SPOKEN_AUDIO_ENTRIES + 1) } }), false);
});

test("openapi documents a typed host import contract", () => {
  assert.match(openapi, /ExternalProjectImport:/);
  assert.match(openapi, /EnqueueRenderRequest:/);
  assert.match(openapi, /RenderCompleteNotify:/);
  assert.match(openapi, /notify_url:/);
  assert.doesNotMatch(
    openapi,
    /\/integrations\/project-imports:[\s\S]*?schema: \{ type: object, additionalProperties: true \}/
  );
});

test("openapi documents every inventoried versioned path and typed error", () => {
  assert.match(openapi, /^openapi: 3\.1\.0/m);
  for (const route of inventory.versioned) {
    assert.match(openapi, new RegExp(`^  ${route.path.replaceAll("/", "\\/")}:`, "m"), route.path);
  }
  for (const type of inventory.error_types) {
    assert.match(openapi, new RegExp(`- ${type}\\b`));
  }
  for (const phase of inventory.sse_phases) {
    assert.match(openapi, new RegExp(`\\b${phase}\\b`));
  }
  assert.match(openapi, /url: \/api/);
  assert.match(openapi, /url: \/v1/);
});

test("shared error and media fixtures stay additive and typed", async () => {
  const incomplete = await fixture("error-render-input-incomplete.json");
  assert.equal(incomplete.type, "render_input_incomplete");
  assert.equal(typeof incomplete.message, "string");
  const capacity = await fixture("error-render-capacity.json");
  assert.equal(capacity.type, "render_capacity");
  const unauthorized = await fixture("error-unauthorized.json");
  assert.equal(unauthorized.type, "unauthorized");
  const media = await fixture("scene-media-ready.json");
  assert.equal(media.state, "ready");
  assert.equal(media.additive_client_field, true);
  const progress = await fixture("sse-progress.json");
  assert.equal(progress.phase, "preparing");
  assert.equal(progress.additive_field, "ok");
});

test("storyboard plan fixtures accept 4–6 briefs and reject invalid plans", async () => {
  const plan = await fixture("storyboard-plan-v1.json");
  assert.equal(isStoryboardPlan(plan), true);
  assert.equal(isSceneBrief(plan[0]), true);
  assert.equal(isStoryboardPlan(plan.slice(0, 3)), false);
  assert.equal(isStoryboardPlan(plan.map((brief, order) => ({
    ...brief,
    id: "dup",
    order
  }))), false);
  assert.equal(isStoryboardPlan(plan.map((brief) => ({
    ...brief,
    duration_ms: 20_000
  }))), false);
});

test("notify_url allowlists origins and signs render.complete", async () => {
  const origins = ["https://cms.example.com"];
  assert.equal(parseNotifyUrl("https://cms.example.com/hooks/fmotion", origins), "https://cms.example.com/hooks/fmotion");
  assert.equal(parseNotifyUrl("https://evil.example/hooks", origins), undefined);
  assert.equal(parseNotifyUrl("http://cms.example.com/hooks", origins), undefined);
  assert.equal(parseNotifyUrl("https://user:pass@cms.example.com/hooks", origins), undefined);
  const secret = "x".repeat(32);
  assert.deepEqual(renderNotifyConfigFromEnv({
    FENGINE_RENDER_NOTIFY_ORIGINS: "https://cms.example.com",
    FENGINE_RENDER_NOTIFY_SECRET: secret
  }), { secret, origins });
  assert.equal(renderNotifyConfigFromEnv({}), undefined);
  assert.throws(() => renderNotifyConfigFromEnv({ FENGINE_RENDER_NOTIFY_SECRET: secret }), /ORIGINS/);
  const payload = buildRenderCompleteNotify({
    jobId: "job-1",
    projectId: "project-1",
    kind: "preview",
    externalId: "cms:gallery:weekend"
  });
  assert.equal(payload.download_path, "/v1/render-jobs/job-1/download");
  const raw = JSON.stringify(payload);
  const header = signRenderNotify(raw, secret, 1_710_000_000);
  assert.equal(verifyRenderNotify(raw, header, secret, 1_710_000_000_000), true);
  assert.equal(verifyRenderNotify(raw, header, secret, 1_710_400_000_000), false);
  assert.equal(verifyRenderNotify(raw + "x", header, secret, 1_710_000_000_000), false);
  let posted;
  await deliverRenderNotify(
    { notifyUrl: "https://cms.example.com/hooks/fmotion", jobId: "job-1", projectId: "project-1", kind: "preview", externalId: "cms:gallery:weekend" },
    secret,
    origins,
    async (url, init) => {
      posted = { url: String(url), ...init };
      return new Response(null, { status: 204 });
    },
    new Date(1_710_000_000_000)
  );
  assert.equal(posted.url, "https://cms.example.com/hooks/fmotion");
  assert.equal(posted.method, "POST");
  assert.equal(posted.redirect, "error");
  assert.equal(verifyRenderNotify(posted.body, posted.headers["x-f-motion-signature"], secret, 1_710_000_000_000), true);
  assert.equal(JSON.parse(posted.body).event, "render.complete");
});

