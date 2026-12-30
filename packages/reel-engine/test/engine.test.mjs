import test from "node:test";
import assert from "node:assert/strict";
import { beatGridCuts, RENDER_FPS, MAX_STORYBOARD_SCENES, conceptsFor, applyCommand, buildStoryboardDraft, planStoryboardScenes, renderPlan, cuesForScene, cueAtElapsed, spokenWordIndex, spokenWords, spokenWordsForCues, validateCues, coverCropFilter, sceneMediaIntent, stockIntentFitScore, outputFrames, frameRenderProfile, renderProfilesForBrief, mixPicture, sceneUsesStock, picturePrompt, fillEmptyScenes, MOTION_PRESETS, motionTuning, motionZoomRange, BRAND_MARK_OPACITY, brandMarkLayout, brandMarkLayouts, seekSceneVisual } from "../dist/index.js";

const EM_DASH = "\u2014";

const snapshot = {
  schema_version: 1, id: "p1", owner_id: "u1", revision: 0,
  brief: { purpose: "Launch", audience: "Teams", tone: "Warm" },
  scenes: [{ id: "s1", order: 0, caption: "Hello", duration_ms: 1000, focal_x: .5, focal_y: .5, motion: "none", audio_level: 1, ducking: Boolean(0) }]
};
const referenceProfile = { width: 720, height: 1280, watermark: "Reference preview" };
const lifecycleScene = (id, order) => ({
  ...snapshot.scenes[0],
  id,
  order,
  caption: `Caption ${id}`,
  visual_prompt: `cinematic ocean detail ${id}`
});
const command = (kind, payload, base_revision = 0) => ({
  command_id: `${kind}-${base_revision}`,
  project_id: "p1",
  base_revision,
  client_timestamp: "diagnostic",
  kind,
  payload
});

test("scene media intent tailors prompts per platform from scene context", () => {
  const intent = sceneMediaIntent({
    brief: "A lonely island appears through ocean mist",
    caption: "No maps record the lighthouse.",
    visual_prompt: "fog wide aerial establishing cinematic",
    architecture: {
      goal: "story",
      audience: "social",
      structure: "mystery",
      tone: "documentary",
      pace: "slow",
      durationSeconds: 30,
      media: "stock"
    },
    glance: { luminance: 0.2, warmth: -0.2, orientation: "portrait" }
  });
  assert.equal(intent.stock_queries.length, 2);
  assert.match(intent.stock_queries[0], /fog.*lighthouse/i);
  assert.match(intent.stock_queries[1], /fog wide aerial establishing/i);
  assert.match(intent.image_prompt, /fog wide aerial establishing cinematic/i);
  assert.match(intent.image_prompt, /documentary realism/i);
  assert.match(intent.image_prompt, /vertical 9:16 social video composition/i);
  assert.match(intent.image_prompt, /low light/i);
  assert.match(intent.video_motion_prompt, /slow subtle camera push/i);
  assert.equal(intent.speech_script, "No maps record the lighthouse.");
  assert.ok(intent.intent_tokens.includes("documentary"));
  assert.ok(stockIntentFitScore(intent.intent_tokens, "lonely island fog lighthouse", "https://www.pexels.com/video/lonely-island-lighthouse-fog-12345/") > 0);
});

test("select_concept persists architecture and media glance on the brief", () => {
  const empty = { ...snapshot, scenes: [] };
  const architecture = {
    goal: "story",
    audience: "social",
    structure: "mystery",
    tone: "documentary",
    pace: "slow",
    durationSeconds: 30,
    media: "stock"
  };
  const glance = { luminance: 0.2, warmth: -0.15, orientation: "portrait" };
  const result = applyCommand(empty, command("select_concept", {
    concept_id: "story",
    architecture,
    media_glance: glance
  }));
  assert.deepEqual(result.brief.architecture, architecture);
  assert.deepEqual(result.brief.media_glance, glance);
  assert.match(result.scenes[0].visual_prompt, /low light|night mood|documentary/i);
});

test("concept construction is deterministic and exactly three", () => {
  const concepts = conceptsFor(snapshot.brief);
  assert.equal(concepts.length, 3);
  assert.deepEqual(concepts.map(({ id }) => id), ["direct", "story", "rhythm"]);
  assert.deepEqual(concepts, conceptsFor(snapshot.brief));
  for (const concept of concepts) {
    assert.ok(concept.hook.length > 8);
    assert.ok(concept.beat_summary.length > 8);
    assert.ok(concept.media_direction.length > 8);
    assert.equal(concept.hook.includes("\n"), false);
    assert.ok([15, 30, 45].includes(concept.duration_seconds));
    assert.ok([4, 5, 6].includes(concept.scene_count));
  }
  const messy = conceptsFor({
    purpose: "mystery murder in san francisco\nmystery murder i\nGeneral viewers",
    audience: "general",
    tone: "cinematic"
  });
  assert.match(messy[1].hook, /mystery murder in san francisco/);
  assert.doesNotMatch(messy[1].hook, /General viewers/);
});
test("shared storyboard planning separates footage intent from copy and closes with the CTA", () => {
  let id = 0;
  const scenes = buildStoryboardDraft("Portrait campaign", () => `scene-${++id}`, {
    goal: "promote", audience: "social", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 15, media: "stock"
  }, {
    caption: "A quiet portrait story unfolds. Small details reveal the setting.",
    visualHint: "editorial portrait photography Prague",
    callToAction: "Open the full gallery."
  });
  assert.equal(scenes.length, 4);
  assert.match(scenes[0].visual_prompt, /editorial portrait photography/i);
  assert.equal(scenes[0].title, undefined);
  assert.equal(scenes[0].caption, "A quiet portrait story unfolds.");
  assert.equal(scenes[1].caption, "Small details reveal the setting.");
  assert.equal(scenes.at(-1).caption, "See Portrait campaign.");
  assert.doesNotMatch(scenes.map(({ caption }) => caption).join("\n"), /open the full gallery|the story begins/i);
  assert.ok(scenes.every((scene) => scene.motion === "zoom"));
});
test("generated captions are plain sentences without request framing", () => {
  let id = 0;
  const scenes = buildStoryboardDraft(
    "Make a short reel about a lighthouse keeper who paints the fog",
    () => `cap-${++id}`,
    { goal: "story", audience: "general", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 15, media: "stock" }
  );
  const captions = scenes.map(({ caption }) => caption).filter(Boolean);
  assert.ok(captions.length >= 1);
  assert.equal(captions[0], "A lighthouse keeper who paints the fog.");
  for (const caption of captions) {
    assert.ok(caption.length <= 120, caption);
    assert.match(caption, /[.!?]$/u, caption);
    assert.doesNotMatch(caption, /^(?:make|create|build)\b/iu, caption);
  }
});
test("fallback captions without an architecture are plain sentences, not request fragments", () => {
  let id = 0;
  const scenes = buildStoryboardDraft("make a short reel about my summer trip", () => `fallback-${++id}`);
  const captions = scenes.map(({ caption }) => caption).filter(Boolean);
  assert.ok(captions.length >= 1);
  assert.equal(scenes[0].caption, "My summer trip.");
  for (const caption of captions) {
    assert.match(caption, /\.$/u, caption);
    assert.doesNotMatch(caption, /^(?:make|create|build)\b/iu, caption);
  }
  assert.doesNotMatch(scenes.map(({ caption }) => caption).join("\n"), /^(?:make|create|build)\b/imu);
  for (const { visual_prompt: visualPrompt } of scenes) {
    assert.equal(visualPrompt.includes(EM_DASH), false, visualPrompt);
  }
});
test("fallback visual prompts join the subject and role with a period", () => {
  let id = 0;
  const scenes = buildStoryboardDraft("My summer trip", () => `role-${++id}`);
  assert.equal(scenes[0].visual_prompt, "My summer trip. wide establishing view");
  assert.equal(scenes[3].visual_prompt, "My summer trip. closing wide shot");
  for (const { visual_prompt: visualPrompt } of scenes) {
    assert.equal(visualPrompt.includes(EM_DASH), false, visualPrompt);
  }
});
test("imported galleries do not share queue-template overlay copy", () => {
  const architecture = {
    goal: "promote", audience: "social", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 15, media: "own"
  };
  let id = 0;
  const girl = buildStoryboardDraft("Anonym Girl — December 2021", () => `g-${++id}`, architecture, {
    caption: 'Still worth the two minutes: "Anonym Girl — December 2021".',
    callToAction: "Open the full gallery."
  });
  id = 0;
  const recap = buildStoryboardDraft("Anonym Girl — December 2021", () => `r-${++id}`, architecture, {
    caption: "Weekly recap: Anonym Girl — December 2021",
    callToAction: "Open the full gallery."
  });
  id = 0;
  const naples = buildStoryboardDraft("Weekend in Naples — July 2019", () => `n-${++id}`, architecture, {
    caption: "Weekly recap: Weekend in Naples — July 2019",
    callToAction: "Open the full gallery."
  });
  assert.equal(girl[0].caption, "Anonym Girl");
  assert.equal(girl[0].overlay_look, "spoken");
  assert.equal(girl[0].overlay_place, "center");
  assert.equal(girl[0].title, undefined);
  assert.equal(girl[1].caption, "December 2021");
  assert.equal(girl.at(-1).caption, "See Anonym Girl.");
  assert.deepEqual(girl.map(({ caption, title }) => ({ caption, title })), recap.map(({ caption, title }) => ({ caption, title })));
  assert.equal(naples[0].caption, "Weekend in Naples");
  assert.equal(naples.at(-1).caption, "See Weekend in Naples.");
  assert.notDeepEqual(girl.map(({ caption, title }) => [title, caption]), naples.map(({ caption, title }) => [title, caption]));
  assert.doesNotMatch(
    [...girl, ...recap, ...naples].map(({ caption, title }) => `${title ?? ""} ${caption}`).join("\n"),
    /still worth the two minutes|weekly recap|open the full gallery|the story begins/i
  );
});
test("concept planner yields a stable 4–6 beat storyboard without provider vocabulary", () => {
  let id = 0;
  const first = planStoryboardScenes(
    { purpose: "Calm studio introduction for a product launch", audience: "Customers", tone: "Warm" },
    "direct",
    () => `scene-${++id}`
  );
  id = 0;
  const second = planStoryboardScenes(
    { purpose: "Calm studio introduction for a product launch", audience: "Customers", tone: "Warm" },
    "direct",
    () => `scene-${++id}`
  );
  assert.deepEqual(first, second);
  assert.ok(first.length >= 4 && first.length <= 6);
  assert.equal(new Set(first.map(({ id: sceneId }) => sceneId)).size, first.length);
  assert.deepEqual(first.map(({ order }) => order), first.map((_, order) => order));
  const total = first.reduce((sum, scene) => sum + scene.duration_ms, 0);
  assert.ok(total >= 15_000 && total <= 60_000);
  for (const scene of first) {
    assert.ok(scene.visual_prompt);
    assert.doesNotMatch(scene.visual_prompt, /\b(pexels|fal|beatoven|openai|llm)\b/i);
    assert.doesNotMatch(scene.caption, /\b(pexels|fal|beatoven|openai|llm)\b/i);
  }
});
test("direct, story, and rhythm concepts produce observably different multi-scene plans", () => {
  const brief = { purpose: "Calm studio introduction for a product launch", audience: "Customers", tone: "Warm" };
  const plans = ["direct", "story", "rhythm"].map((conceptId) => {
    let id = 0;
    return planStoryboardScenes(brief, conceptId, () => `${conceptId}-${++id}`);
  });
  assert.deepEqual(plans.map((scenes) => scenes.length), [4, 5, 6]);
  assert.deepEqual(plans.map((scenes) => scenes.reduce((sum, scene) => sum + scene.duration_ms, 0)), [15_000, 30_000, 45_000]);
  assert.notDeepEqual(plans[0].map(({ visual_prompt }) => visual_prompt), plans[1].map(({ visual_prompt }) => visual_prompt));
  assert.notDeepEqual(plans[1].map(({ visual_prompt }) => visual_prompt), plans[2].map(({ visual_prompt }) => visual_prompt));
  for (const scenes of plans) {
    // A bare subject brief drafts no filler captions: the owner writes them in the Studio.
    assert.ok(scenes.every(({ caption }) => caption === ""));
    assert.ok(scenes.every(({ overlay_look: look }) => look === undefined));
    for (const { visual_prompt: visualPrompt } of scenes) {
      assert.ok(visualPrompt.length > 0 && visualPrompt.length <= 240, visualPrompt);
    }
  }
});
test("select_concept seeds a multi-scene plan when the project is empty", () => {
  const empty = { ...snapshot, scenes: [] };
  const result = applyCommand(empty, {
    command_id: "seed",
    project_id: "p1",
    base_revision: 0,
    client_timestamp: "diagnostic",
    kind: "select_concept",
    payload: { concept_id: "story" }
  });
  assert.equal(result.selected_concept_id, "story");
  assert.ok(result.scenes.length >= 4 && result.scenes.length <= 6);
  assert.ok(result.scenes.every((scene) => scene.visual_prompt));
});
test("select_concept uses payload architecture for mystery footage", () => {
  const empty = {
    ...snapshot,
    scenes: [],
    brief: { purpose: "mystery murder in san francisco", audience: "general", tone: "cinematic, slow" }
  };
  const result = applyCommand(empty, {
    command_id: "mystery",
    project_id: "p1",
    base_revision: 0,
    client_timestamp: "diagnostic",
    kind: "select_concept",
    payload: {
      concept_id: "story",
      architecture: {
        goal: "story", audience: "general", structure: "mystery", tone: "cinematic",
        pace: "slow", durationSeconds: 30, media: "stock"
      }
    }
  });
  assert.equal(result.scenes.length, 5);
  assert.match(result.scenes[0].visual_prompt, /fog wide aerial establishing cinematic/);
});
test("command increments revision exactly once", () => {
  const result = applyCommand(snapshot, { command_id: "c1", project_id: "p1", base_revision: 0, client_timestamp: "diagnostic", kind: "select_concept", payload: { concept_id: "direct" } });
  assert.equal(result.revision, 1);
});
test("stale revision is rejected", () => assert.throws(() => applyCommand(snapshot, { command_id: "c2", project_id: "p1", base_revision: 2, client_timestamp: "", kind: "select_concept", payload: { concept_id: "direct" } }), /stale/));
test("unknown commands are rejected", () => assert.throws(
  () => applyCommand(snapshot, { command_id: "c3", project_id: "p1", base_revision: 0, client_timestamp: "", kind: "delete_scene", payload: {} }),
  /unknown command/
));
test("reorder_scene moves a scene", () => {
  const twoScenes = { ...snapshot, scenes: [...snapshot.scenes, { ...snapshot.scenes[0], id: "s2", order: 1 }] };
  const result = applyCommand(twoScenes, { command_id: "c4", project_id: "p1", base_revision: 0, client_timestamp: "", kind: "reorder_scene", payload: { scene_id: "s2", to: 0 } });
  assert.deepEqual(result.scenes.map(({ id }) => id), ["s2", "s1"]);
});
test("update_scene rejects a non-object scene", () => assert.throws(
  () => applyCommand(snapshot, { command_id: "c5", project_id: "p1", base_revision: 0, client_timestamp: "", kind: "update_scene", payload: { scene: "s1" } }),
  /invalid scene/
));
test("update_scene rejects captions over 180 characters", () => assert.throws(
  () => applyCommand(snapshot, { command_id: "c6", project_id: "p1", base_revision: 0, client_timestamp: "", kind: "update_scene", payload: { scene: { ...snapshot.scenes[0], caption: "x".repeat(181) } } }),
  /caption exceeds/
));
test("replace_storyboard accepts one, four, and a full storyboard of scenes", () => {
  for (const count of [1, 4, 8, MAX_STORYBOARD_SCENES]) {
    const scenes = Array.from({ length: count }, (_, order) => lifecycleScene(`s${order + 1}`, order));
    const result = applyCommand(snapshot, command("replace_storyboard", { scenes }));
    assert.equal(result.scenes.length, count);
    assert.equal(result.revision, 1);
  }
});
test("replace_storyboard enforces size, unique IDs, contiguous order, and visual prompts", () => {
  for (const scenes of [
    [],
    Array.from({ length: MAX_STORYBOARD_SCENES + 1 }, (_, order) => lifecycleScene(`s${order}`, order)),
    [lifecycleScene("same", 0), lifecycleScene("same", 1)],
    [lifecycleScene("s1", 0), lifecycleScene("s2", 2)],
    [{ ...lifecycleScene("s1", 0), visual_prompt: undefined }]
  ]) {
    assert.throws(() => applyCommand(snapshot, command("replace_storyboard", { scenes })));
  }
});
test("scene visual prompts must be trimmed and no longer than 240 characters", () => {
  for (const visual_prompt of ["", " padded ", "x".repeat(241)]) {
    assert.throws(() => applyCommand(snapshot, command("replace_storyboard", {
      scenes: [{ ...lifecycleScene("s1", 0), visual_prompt }]
    })), /visual prompt/);
  }
});
test("add_scene inserts at the beginning, middle, and end and normalizes order", () => {
  let current = applyCommand(snapshot, command("replace_storyboard", {
    scenes: [lifecycleScene("s1", 0), lifecycleScene("s3", 1)]
  }));
  current = applyCommand(current, command("add_scene", { scene: lifecycleScene("s0", 9), at: 0 }, 1));
  current = applyCommand(current, command("add_scene", { scene: lifecycleScene("s2", 9), at: 2 }, 2));
  current = applyCommand(current, command("add_scene", { scene: lifecycleScene("s4", 9), at: 4 }, 3));
  assert.deepEqual(current.scenes.map(({ id, order }) => ({ id, order })), [
    { id: "s0", order: 0 },
    { id: "s1", order: 1 },
    { id: "s2", order: 2 },
    { id: "s3", order: 3 },
    { id: "s4", order: 4 }
  ]);
});
test("add_scene fills the storyboard and rejects one more scene or duplicate IDs", () => {
  const full = { ...snapshot, scenes: Array.from({ length: MAX_STORYBOARD_SCENES - 1 }, (_, order) => lifecycleScene(`s${order}`, order)) };
  const filled = applyCommand(full, command("add_scene", { scene: lifecycleScene("last", MAX_STORYBOARD_SCENES - 1), at: MAX_STORYBOARD_SCENES - 1 }));
  assert.equal(filled.scenes.length, MAX_STORYBOARD_SCENES);
  assert.throws(
    () => applyCommand(filled, command("add_scene", { scene: lifecycleScene("overflow", MAX_STORYBOARD_SCENES), at: MAX_STORYBOARD_SCENES }, filled.revision)),
    new RegExp(`${MAX_STORYBOARD_SCENES} scenes`)
  );
  assert.throws(() => applyCommand(snapshot, command("add_scene", { scene: lifecycleScene("s1", 1), at: 1 })), /duplicate/);
});
test("remove_scene normalizes order and retains at least one scene", () => {
  const multiple = { ...snapshot, scenes: [lifecycleScene("s1", 0), lifecycleScene("s2", 1), lifecycleScene("s3", 2)] };
  const result = applyCommand(multiple, command("remove_scene", { scene_id: "s2" }));
  assert.deepEqual(result.scenes.map(({ id, order }) => ({ id, order })), [
    { id: "s1", order: 0 },
    { id: "s3", order: 1 }
  ]);
  assert.throws(() => applyCommand(snapshot, command("remove_scene", { scene_id: "s1" })), /retain one/);
  assert.throws(() => applyCommand(multiple, command("remove_scene", { scene_id: "missing" })), /unknown scene/);
});
test("storyboard lifecycle commands do not mutate snapshots or command payloads", () => {
  const original = { ...snapshot, scenes: [lifecycleScene("s1", 0), lifecycleScene("s2", 1)] };
  const payload = { scene: lifecycleScene("s3", 99), at: 1 };
  const beforeSnapshot = structuredClone(original);
  const beforePayload = structuredClone(payload);
  applyCommand(original, command("add_scene", payload));
  assert.deepEqual(original, beforeSnapshot);
  assert.deepEqual(payload, beforePayload);
});
test("render presentation is required host input without changing resolved scenes", () => {
  const reference = renderPlan(snapshot, referenceProfile);
  const alternate = renderPlan(snapshot, { width: 1080, height: 1920 });
  assert.deepEqual(
    { width: reference.width, height: reference.height, watermark: reference.watermark },
    referenceProfile
  );
  assert.deepEqual(
    { width: alternate.width, height: alternate.height, watermark: alternate.watermark },
    { width: 1080, height: 1920, watermark: undefined }
  );
  assert.deepEqual(reference.scenes, alternate.scenes);
});

test("render profile rejects unsafe dimensions and watermark values", () => {
  for (const profile of [
    { width: 15, height: 1280 },
    { width: 720.5, height: 1280 },
    { width: 720, height: 7681 }
  ]) {
    assert.throws(() => renderPlan(snapshot, profile), /dimensions/);
  }
  for (const watermark of ["", " padded ", "x".repeat(121)]) {
    assert.throws(
      () => renderPlan(snapshot, { width: 720, height: 1280, watermark }),
      /watermark/
    );
  }
});

test("spoken words keep the full phrase and highlight by clock", () => {
  const words = spokenWords("cosmic dust space travel", 2000);
  assert.equal(words.map(({ text }) => text).join(" "), "cosmic dust space travel");
  assert.equal(words[0].start_ms, 0);
  assert.equal(words[words.length - 1].end_ms, 2000);
  assert.equal(spokenWordIndex(words, 0), 0);
  assert.equal(spokenWordIndex(words, 1999), words.length - 1);
  const cues = cuesForScene({
    ...snapshot.scenes[0],
    caption: "cosmic dust space travel",
    duration_ms: 2000
  });
  const timed = spokenWordsForCues(cues);
  assert.equal(timed.length, 4);
  assert.equal(timed.map(({ text }) => text).join(" "), "cosmic dust space travel");
});
test("a short single-sentence caption derives one cue spanning the full duration", () => {
  const cues = cuesForScene(snapshot.scenes[0]);
  assert.deepEqual(cues, [{ text: "Hello", start_ms: 0, end_ms: 1000 }]);
});
test("cue derivation is deterministic for the same caption and duration", () => {
  const scene = { ...snapshot.scenes[0], caption: "First part. Second part continues here." };
  assert.deepEqual(cuesForScene(scene), cuesForScene(scene));
});
test("a multi-sentence caption derives contiguous, non-overlapping cues within the duration", () => {
  const scene = { ...snapshot.scenes[0], caption: "First part. Second part continues here.", duration_ms: 4000 };
  const cues = cuesForScene(scene);
  assert.ok(cues.length >= 2);
  assert.equal(cues[0].start_ms, 0);
  assert.equal(cues[cues.length - 1].end_ms, 4000);
  for (let i = 0; i < cues.length; i++) {
    assert.ok(cues[i].start_ms < cues[i].end_ms, "cue start precedes its end");
    assert.ok(cues[i].start_ms >= 0 && cues[i].end_ms <= 4000, "cue stays within scene duration");
    if (i > 0) assert.equal(cues[i].start_ms, cues[i - 1].end_ms, "cues are contiguous");
  }
  assert.equal(cueAtElapsed(cues, 0)?.text, cues[0].text);
  assert.equal(cueAtElapsed(cues, cues[0].end_ms)?.text, cues[1].text);
  assert.equal(cueAtElapsed(cues, 4000)?.text, cues[cues.length - 1].text);
});
test("explicit caption_cues are validated and returned unchanged", () => {
  const explicit = [{ text: "Custom one", start_ms: 0, end_ms: 400 }, { text: "Custom two", start_ms: 400, end_ms: 1000 }];
  const scene = { ...snapshot.scenes[0], caption_cues: explicit };
  assert.deepEqual(cuesForScene(scene), explicit);
});
test("written word times are the ones the highlight and the export read", () => {
  // What narration writes for a measured take: one cue per word, with a pause
  // between the sentences. The highlight must not re-spread them by character count.
  const written = [
    { text: "Read", start_ms: 0, end_ms: 240 },
    { text: "the", start_ms: 240, end_ms: 390 },
    { text: "full", start_ms: 600, end_ms: 900 },
    { text: "post.", start_ms: 900, end_ms: 1410 }
  ];
  const scene = {
    ...snapshot.scenes[0],
    caption: "Read the full post.",
    duration_ms: 1530,
    caption_cues: written
  };
  assert.deepEqual(cuesForScene(scene), written);
  assert.deepEqual(spokenWordsForCues(cuesForScene(scene)), written);
  assert.equal(spokenWordIndex(spokenWordsForCues(cuesForScene(scene)), 700), 2);
  // A pause holds the word that just finished, as the karaoke tag does.
  assert.equal(spokenWordIndex(spokenWordsForCues(cuesForScene(scene)), 500), 1);
});
test("overlapping explicit cues are rejected", () => assert.throws(
  () => validateCues([{ text: "a", start_ms: 0, end_ms: 600 }, { text: "b", start_ms: 400, end_ms: 900 }], 1000),
  /overlapping/
));
test("out-of-range explicit cues are rejected", () => assert.throws(
  () => validateCues([{ text: "a", start_ms: -1, end_ms: 600 }], 1000),
  /invalid caption cue range/
));
test("cues beyond scene duration are rejected", () => assert.throws(
  () => validateCues([{ text: "a", start_ms: 0, end_ms: 1200 }], 1000),
  /invalid caption cue range/
));
test("inverted cue ranges (start >= end) are rejected", () => assert.throws(
  () => validateCues([{ text: "a", start_ms: 500, end_ms: 500 }], 1000),
  /invalid caption cue range/
));
test("update_scene rejects overlapping caption_cues", () => assert.throws(
  () => applyCommand(snapshot, {
    command_id: "c7", project_id: "p1", base_revision: 0, client_timestamp: "", kind: "update_scene",
    payload: { scene: { ...snapshot.scenes[0], caption_cues: [{ text: "a", start_ms: 0, end_ms: 600 }, { text: "b", start_ms: 400, end_ms: 900 }] } }
  }),
  /overlapping/
));
test("render plan resolves each scene's cue list (derived or explicit)", () => {
  const plan = renderPlan(snapshot, referenceProfile);
  assert.ok(Array.isArray(plan.scenes[0].caption_cues));
  assert.ok(plan.scenes[0].caption_cues.length > 0);
});
test("render plan keeps every cut and the final end on the cumulative beat grid", () => {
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
  const cuts = beatGridCuts(beatSnapshot.scenes, bpm, RENDER_FPS);
  assert.deepEqual(cuts.map((cut) => cut.beats), beatCounts);
  const plan = renderPlan(beatSnapshot, referenceProfile);
  let beatsSoFar = 0;
  let elapsedMs = 0;
  for (const [index, scene] of plan.scenes.entries()) {
    beatsSoFar += beatCounts[index];
    elapsedMs += scene.duration_ms;
    const expectedFrame = (beatsSoFar * beat / 1000) * RENDER_FPS;
    const actualFrame = (elapsedMs / 1000) * RENDER_FPS;
    assert.ok(
      Math.abs(actualFrame - expectedFrame) <= 1,
      `cut ${index} is ${(actualFrame - expectedFrame).toFixed(2)} frames off the beat grid`
    );
  }
  // Per-shot rounding (the old clip planner) drifts several frames by the end.
  const perShotFrames = beatCounts
    .reduce((total, beats) => total + Math.round((beats * beat / 1000) * RENDER_FPS), 0);
  const gridFrames = (beatsSoFar * beat / 1000) * RENDER_FPS;
  assert.ok(Math.abs(perShotFrames - gridFrames) > 1);
});
test("render plan leaves a reel that was not beat snapped at its bounded durations", () => {
  const bpm = 115;
  const beatSnapshot = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "stock", stock_id: "pulse", bpm, offset_ms: 0, level: 0.8 }
    },
    scenes: [
      { ...snapshot.scenes[0], id: "unsnapped-0", order: 0, caption: "First shot", duration_ms: 3200 },
      { ...snapshot.scenes[0], id: "unsnapped-1", order: 1, caption: "Second shot", duration_ms: 2700 }
    ]
  };
  const plan = renderPlan(beatSnapshot, referenceProfile);
  assert.deepEqual(plan.scenes.map((scene) => scene.duration_ms), [3200, 2700]);
});
test("render plan clamps explicit cues when the beat grid shortens a snapped scene", () => {
  const bpm = 174;
  const beat = 60_000 / bpm;
  const originalDuration = 4 * beat;
  const explicit = { text: "Explicit cue", start_ms: 0, end_ms: originalDuration };
  const beatSnapshot = {
    ...snapshot,
    brief: {
      ...snapshot.brief,
      soundtrack: { kind: "stock", stock_id: "pulse", bpm, offset_ms: 0, level: 0.8 }
    },
    scenes: [{
      ...snapshot.scenes[0],
      id: "snapped-cue",
      order: 0,
      caption: "Cue",
      duration_ms: originalDuration,
      caption_cues: [explicit]
    }]
  };
  const plan = renderPlan(beatSnapshot, referenceProfile);
  const scene = plan.scenes[0];
  assert.ok(scene.duration_ms < originalDuration);
  assert.equal(scene.caption_cues.length, 1);
  assert.equal(scene.caption_cues[0].text, "Explicit cue");
  assert.equal(scene.caption_cues[0].start_ms, 0);
  assert.equal(scene.caption_cues[0].end_ms, scene.duration_ms);
  assert.equal(explicit.end_ms, originalDuration, "the input snapshot is not mutated");
});
test("coverCropFilter offsets the crop by the focal point", () => {
  const offCenter = coverCropFilter(720, 1280, 0.75, 0.25);
  assert.deepEqual(offCenter, [
    "scale=720:1280:force_original_aspect_ratio=increase",
    "crop=720:1280:(iw-ow)*0.75:(ih-oh)*0.25"
  ]);
  const centered = coverCropFilter(720, 1280, 0.5, 0.5);
  assert.deepEqual(centered, [
    "scale=720:1280:force_original_aspect_ratio=increase",
    "crop=720:1280:(iw-ow)*0.5:(ih-oh)*0.5"
  ]);
});
test("update_scene stores a title and overlay place", () => {
  const updated = applyCommand(snapshot, command("update_scene", {
    scene: { ...snapshot.scenes[0], title: "Naplavka", overlay_place: "center" }
  }));
  assert.equal(updated.scenes[0].title, "Naplavka");
  assert.equal(updated.scenes[0].overlay_place, "center");
  assert.throws(
    () => applyCommand(snapshot, command("update_scene", { scene: { ...snapshot.scenes[0], title: "" } })),
    /invalid title/
  );
});
test("update_soundtrack stores a stock bed on the brief and can clear it", () => {
  const withBed = applyCommand(snapshot, command("update_soundtrack", {
    soundtrack: { kind: "stock", stock_id: "pulse", bpm: 120, offset_ms: 0, level: 0.8 }
  }));
  assert.equal(withBed.brief.soundtrack?.stock_id, "pulse");
  assert.equal(withBed.revision, 1);
  const cleared = applyCommand(withBed, command("update_soundtrack", { soundtrack: null }, 1));
  assert.equal(cleared.brief.soundtrack, undefined);
  assert.throws(
    () => applyCommand(snapshot, command("update_soundtrack", { soundtrack: { kind: "stock", stock_id: "nope", bpm: 120, offset_ms: 0, level: 1 } })),
    /invalid soundtrack/
  );
});
test("update_voiceover stores uploaded narration on the brief and can clear it", () => {
  const withVo = applyCommand(snapshot, command("update_voiceover", {
    voiceover: { media_id: "vo-1", offset_ms: 0, level: 1 }
  }));
  assert.equal(withVo.brief.voiceover?.media_id, "vo-1");
  const cleared = applyCommand(withVo, command("update_voiceover", { voiceover: null }, 1));
  assert.equal(cleared.brief.voiceover, undefined);
  assert.throws(
    () => applyCommand(snapshot, command("update_voiceover", { voiceover: { media_id: "", offset_ms: 0, level: 1 } })),
    /invalid voiceover/
  );
});
test("a planned reel does not add a closing question until the brief has one", () => {
  let id = 0;
  const brief = { purpose: "Calm studio introduction for a product launch", audience: "Customers", tone: "Warm" };
  const scenes = planStoryboardScenes(brief, "direct", () => `cta-${++id}`);
  assert.notEqual(scenes.at(-1).caption, "What would you add?");
  // No written line means no caption and no spoken look on that scene.
  assert.equal(scenes[0].caption, "");
  assert.equal(scenes[0].overlay_look, undefined);
  assert.ok(scenes.every((scene) => scene.overlay_look !== "title"));
  assert.equal(scenes.reduce((sum, scene) => sum + scene.duration_ms, 0), 15_000);
  id = 0;
  const asked = planStoryboardScenes(
    { ...brief, cta: "What would you add?" },
    "direct",
    () => `asked-${++id}`
  );
  assert.equal(asked.at(-1).caption, "What would you add?");
  assert.equal(asked.at(-1).overlay_look, "spoken");
  assert.equal(asked.at(-1).overlay_place, "center");
  assert.equal(asked.reduce((sum, scene) => sum + scene.duration_ms, 0), 15_000);
});
test("explicit import beats drive scenes, timing, still count, and leave caption split unchanged", () => {
  let id = 0;
  const architecture = {
    goal: "promote", audience: "social", structure: "story_arc", tone: "cinematic",
    pace: "balanced", durationSeconds: 30, media: "own"
  };
  const three = buildStoryboardDraft("Beat title", () => `beat-${++id}`, architecture, {
    beats: [
      { text: "First authored beat." },
      { text: "Second authored beat." },
      { text: "Third authored beat." }
    ],
    callToAction: "Open the gallery."
  });
  assert.equal(three.length, 4);
  assert.equal(three[0].caption, "First authored beat.");
  assert.equal(three[1].caption, "Second authored beat.");
  assert.equal(three[2].caption, "Third authored beat.");
  assert.equal(three[3].caption, "See Beat title.");
  assert.equal(three[3].left_empty, true);
  assert.equal(three[3].media_id, undefined);
  assert.equal(three[0].left_empty, undefined);
  id = 0;
  const covered = buildStoryboardDraft("Beat title", () => `cover-${++id}`, architecture, {
    beats: [
      { text: "First authored beat." },
      { text: "Second authored beat." },
      { text: "Third authored beat." }
    ],
    callToAction: "Open the gallery.",
    ownMediaCount: 4
  });
  assert.equal(covered.length, 4);
  assert.equal(covered[3].left_empty, undefined);
  id = 0;
  const timed = buildStoryboardDraft("Timed beats", () => `time-${++id}`, architecture, {
    beats: [
      { text: "Start.", atSeconds: 0 },
      { text: "Middle.", atSeconds: 5 },
      { text: "End.", atSeconds: 10 }
    ]
  });
  assert.equal(timed.length, 3);
  assert.equal(timed[0].duration_ms, 5_000);
  assert.equal(timed[1].duration_ms, 5_000);
  assert.equal(timed[2].duration_ms, 15_000);
  id = 0;
  const stills = buildStoryboardDraft("Eight stills", () => `own-${++id}`, architecture, {
    beats: [{ text: "One beat only." }],
    ownMediaCount: 8
  });
  assert.equal(stills.length, 8);
  id = 0;
  const captionPath = buildStoryboardDraft("Portrait campaign", () => `cap-${++id}`, {
    goal: "promote", audience: "social", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 15, media: "stock"
  }, {
    caption: "A quiet portrait story unfolds. Small details reveal the setting.",
    callToAction: "Open the full gallery."
  });
  assert.equal(captionPath.length, 4);
  assert.equal(captionPath[0].caption, "A quiet portrait story unfolds.");
  assert.equal(captionPath.at(-1).left_empty, true);
});
test("a checklist is one shot per line, not equal slides", () => {
  let id = 0;
  const lines = "- Hi there friend\n- This is a much longer checklist line about the safe zone and the voice";
  const architecture = {
    goal: "explain", audience: "social", structure: "problem_solution", tone: "calm",
    pace: "balanced", durationSeconds: 30, media: "stock"
  };
  const scenes = buildStoryboardDraft(lines, () => `list-${++id}`, architecture);
  assert.equal(scenes.length, 2);
  assert.equal(scenes[0].caption, "Hi there friend");
  assert.match(scenes[1].caption, /safe zone/i);
  assert.notEqual(scenes.at(-1).caption, "What would you add?");
  assert.ok(scenes[1].duration_ms > scenes[0].duration_ms);
  assert.ok(scenes.every((scene) => scene.overlay_place === "center" && scene.overlay_look === "spoken"));
  assert.ok(scenes.every((scene) => scene.title === undefined));
  id = 0;
  const asked = buildStoryboardDraft(lines, () => `asked-${++id}`, architecture, {
    callToAction: "What would you add?"
  });
  assert.equal(asked.length, 3);
  assert.equal(asked.at(-1).caption, "What would you add?");
  assert.equal(asked.at(-1).overlay_place, "center");
  assert.equal(asked.at(-1).left_empty, true);
});
test("select_concept leaves the closing question off until the brief has one", () => {
  const result = applyCommand({ ...snapshot, scenes: [] }, {
    command_id: "seed-cta",
    project_id: "p1",
    base_revision: 0,
    client_timestamp: "diagnostic",
    kind: "select_concept",
    payload: { concept_id: "direct" }
  });
  assert.equal(result.brief.cta, undefined);
  assert.notEqual(result.scenes.at(-1).caption, "What would you add?");
  assert.equal(result.brief.brand_mark, undefined);
  const asked = applyCommand({
    ...snapshot,
    scenes: [],
    brief: { ...snapshot.brief, cta: "What would you add?" }
  }, {
    command_id: "seed-cta-on",
    project_id: "p1",
    base_revision: 0,
    client_timestamp: "diagnostic",
    kind: "select_concept",
    payload: { concept_id: "direct" }
  });
  assert.equal(asked.brief.cta, "What would you add?");
  assert.equal(asked.scenes.at(-1).caption, asked.brief.cta);
});
test("update_reel stores the closing question and the corner mark", () => {
  const marked = applyCommand(snapshot, command("update_reel", {
    brand_mark: true,
    cta: "what would you add?"
  }));
  assert.equal(marked.brief.brand_mark, true);
  assert.equal(marked.brief.cta, "What would you add?");
  assert.equal(marked.scenes.at(-1).caption, "What would you add?");
  assert.equal(marked.scenes.at(-1).overlay_look, "spoken");
  assert.equal(marked.scenes.at(-1).overlay_place, "center");
  assert.ok(marked.scenes.at(-1).duration_ms >= 500);
  assert.equal(marked.scenes[0].caption, "Hello");
  const cleared = applyCommand(marked, command("update_reel", { brand_mark: false, cta: null }, 1));
  assert.equal(cleared.brief.brand_mark, undefined);
  assert.equal(cleared.brief.cta, undefined);
  assert.equal(cleared.scenes.length, 1);
  assert.equal(cleared.scenes[0].caption, "Hello");
  assert.throws(
    () => applyCommand(snapshot, command("update_reel", { brand_mark: "yes" })),
    /brand mark/
  );
});
test("output frames keep each side's pixel budget and cover-crop both", () => {
  const base = { width: 1080, height: 1920, watermark: "F-Motion" };
  assert.deepEqual(outputFrames(undefined), ["reel"]);
  assert.deepEqual(outputFrames("reel"), ["reel"]);
  assert.deepEqual(outputFrames("desktop"), ["desktop"]);
  assert.deepEqual(outputFrames("both"), ["reel", "desktop"]);
  assert.deepEqual(frameRenderProfile(base, "reel"), base);
  assert.deepEqual(frameRenderProfile(base, "desktop"), { width: 1920, height: 1080, watermark: "F-Motion" });
  assert.deepEqual(renderProfilesForBrief(base, "both").map((profile) => [profile.width, profile.height]), [
    [1080, 1920],
    [1920, 1080]
  ]);
  assert.equal(renderProfilesForBrief({ width: 720, height: 720 }, "both").length, 1);
});
test("a mix reel assigns stock, AI footage, and a diagram without dropping the reel shape", () => {
  const architecture = {
    goal: "promote", audience: "customers", structure: "problem_solution",
    tone: "energetic", pace: "fast", durationSeconds: 15, media: "stock"
  };
  const scenes = planStoryboardScenes({
    purpose: "Launch the harbor product for customers",
    audience: "Customers",
    tone: "Warm",
    mix: true,
    architecture
  }, "direct", () => "scene");
  assert.deepEqual(scenes.map((scene) => scene.picture), ["stock", "footage", "document", "stock"]);
  assert.equal(scenes[0].picture, "stock");
  assert.equal(scenes[0].caption, "");
  assert.equal(scenes[0].overlay_look, undefined);
  assert.notEqual(scenes.at(-1).caption, "What would you add?");
  const asked = planStoryboardScenes({
    purpose: "Launch the harbor product for customers",
    audience: "Customers",
    tone: "Warm",
    mix: true,
    cta: "What would you add?",
    architecture
  }, "direct", () => "asked");
  assert.equal(asked.at(-1).caption, "What would you add?");
  assert.equal(asked.at(-1).overlay_look, "spoken");
  assert.deepEqual(asked.map((scene) => scene.picture), ["stock", "footage", "document", "stock"]);
  assert.match(scenes[1].visual_prompt, /^Moving shot of /);
  assert.match(scenes[2].visual_prompt, /diagram, scheme, or plan/);
  assert.equal(sceneUsesStock(scenes[0]), true);
  assert.equal(sceneUsesStock(scenes[1]), false);
  assert.equal(sceneUsesStock(scenes[2]), false);
  assert.equal(mixPicture(3), "stock");
  assert.match(picturePrompt("document", "harbor"), /diagram/);
  const plain = planStoryboardScenes({
    purpose: "Launch the harbor product for customers",
    audience: "Customers",
    tone: "Warm",
    architecture
  }, "direct", () => "scene");
  assert.equal(plain[0].picture, undefined);
});

test("gentle motion is the default move and strong is opt-in", () => {
  assert.deepEqual(MOTION_PRESETS.gentle, { zoomStart: 1, zoomEnd: 1.06, panScale: 1.06 });
  assert.deepEqual(MOTION_PRESETS.strong, { zoomStart: 1, zoomEnd: 1.3, panScale: 1.25 });
  // Absent strength calms a reel down instead of cropping its own headlines.
  assert.deepEqual(motionTuning(undefined), MOTION_PRESETS.gentle);
  assert.deepEqual(motionTuning("gentle"), MOTION_PRESETS.gentle);
  assert.deepEqual(motionTuning("strong"), MOTION_PRESETS.strong);
  assert.equal(motionZoomRange(MOTION_PRESETS.gentle).toFixed(2), "0.06");
  assert.equal(motionZoomRange(MOTION_PRESETS.strong).toFixed(2), "0.30");
  // The safe text band is 6% a side, and the gentle move never reaches it.
  const safeInset = 0.06;
  assert.ok((1 - 1 / MOTION_PRESETS.gentle.zoomEnd) / 2 < safeInset, "gentle zoom keeps the text band");
  assert.ok(1 - 1 / MOTION_PRESETS.gentle.panScale < safeInset, "gentle pan keeps the text band");
  assert.ok((1 - 1 / MOTION_PRESETS.strong.zoomEnd) / 2 > safeInset, "strong is the opt-in crop");
});

test("the corner mark is compact and quiet by default", () => {
  assert.equal(BRAND_MARK_OPACITY, 0.45);
  assert.deepEqual(brandMarkLayout(undefined), brandMarkLayouts.compact);
  assert.deepEqual(brandMarkLayout("compact"), brandMarkLayouts.compact);
  assert.deepEqual(brandMarkLayout("standard"), brandMarkLayouts.standard);
  assert.deepEqual(brandMarkLayouts.compact, { width: 0.2, right: 0.04, top: 0.035, opacity: 0.45 });
  // Compact at 1080 wide draws 216px ending 5.8% down, above the 6% text inset.
  const width = 1080;
  const height = 1920;
  assert.equal(Math.round(brandMarkLayouts.compact.width * width), 216);
  assert.equal(Math.round(brandMarkLayouts.compact.right * width), 43);
  assert.equal(Math.round(brandMarkLayouts.compact.top * height), 67);
  const markHeight = (216 * 200) / 960;
  assert.ok((67 + markHeight) / height < 0.06, "the compact mark stays inside the top safe band");
});

test("update_reel stores the motion strength and the mark size, and null restores the defaults", () => {
  const calmed = applyCommand(snapshot, command("update_reel", {
    brand_mark: true,
    brand_mark_size: "standard",
    motion_strength: "strong"
  }));
  assert.equal(calmed.brief.brand_mark_size, "standard");
  assert.equal(calmed.brief.motion_strength, "strong");
  const reset = applyCommand(calmed, command("update_reel", {
    brand_mark_size: null,
    motion_strength: null
  }, 1));
  assert.equal(reset.brief.brand_mark_size, undefined);
  assert.equal(reset.brief.motion_strength, undefined);
  assert.equal(reset.brief.brand_mark, true, "clearing the style keeps the mark itself");
  const plan = renderPlan(reset, referenceProfile);
  assert.equal(plan.motion_strength, undefined, "an unset strength reads as gentle downstream");
  assert.throws(
    () => applyCommand(snapshot, command("update_reel", { brand_mark_size: "huge" })),
    /brand mark size/
  );
  assert.throws(
    () => applyCommand(snapshot, command("update_reel", { motion_strength: "wild" })),
    /motion strength/
  );
});

test("a scene keeps the whole picture when its fit is contain", () => {
  const contained = applyCommand(snapshot, command("update_scene", {
    scene: { ...snapshot.scenes[0], fit: "contain" }
  }));
  assert.equal(contained.scenes[0].fit, "contain");
  assert.equal(contained.scenes[0].caption, "Hello", "fit is a picture setting, not a copy change");
  const back = applyCommand(contained, command("update_scene", {
    scene: { ...contained.scenes[0], fit: "cover" }
  }, 1));
  assert.equal(back.scenes[0].fit, "cover");
  assert.throws(
    () => applyCommand(snapshot, command("update_scene", {
      scene: { ...snapshot.scenes[0], fit: "stretch" }
    })),
    /invalid (scene|fit)/
  );
  assert.equal(renderPlan(contained, referenceProfile).scenes[0].fit, "contain");
  assert.equal(renderPlan(snapshot, referenceProfile).scenes[0].fit, undefined, "cover stays implicit");
});


test("update_scene stores left_empty and rejects non-boolean values", () => {
  const left = applyCommand(snapshot, command("update_scene", {
    scene: { ...snapshot.scenes[0], left_empty: true }
  }));
  assert.equal(left.scenes[0].left_empty, true);
  assert.equal(left.scenes[0].caption, "Hello");
  const cleared = applyCommand(left, command("update_scene", {
    scene: { ...left.scenes[0], left_empty: false }
  }, 1));
  assert.equal(cleared.scenes[0].left_empty, false);
  assert.throws(
    () => applyCommand(snapshot, command("update_scene", {
      scene: { ...snapshot.scenes[0], left_empty: "yes" }
    })),
    /invalid (scene|left empty)/
  );
});


test("the seek helper lands on the export's frame at the start, middle, and end", () => {
  const scene = { ...snapshot.scenes[0], caption: "one two three four", duration_ms: 4000, motion: "zoom" };
  const start = seekSceneVisual(scene, 0);
  const middle = seekSceneVisual(scene, 2000);
  const end = seekSceneVisual(scene, 4000);
  assert.equal(start.progress, 0);
  assert.equal(end.progress, 1);
  assert.equal(start.eased, 0);
  assert.ok(Math.abs(middle.eased - 0.5) < 1e-12);
  // Gentle is 1.00 to 1.06 on the worker's cosine ease, so the middle is 1.03.
  assert.ok(Math.abs(start.zoom - 1) < 0.005, String(start.zoom));
  assert.ok(Math.abs(middle.zoom - 1.03) < 0.005, String(middle.zoom));
  assert.ok(Math.abs(end.zoom - 1.06) < 0.005, String(end.zoom));
  assert.equal(seekSceneVisual(scene, 9000).elapsedMs, 4000, "past the scene clamps to the last frame");
  assert.equal(seekSceneVisual(scene, -50).elapsedMs, 0, "before the scene clamps to the first frame");
  // The lit word follows the same elapsed time.
  assert.equal(start.spoken.index, 0);
  assert.ok(end.spoken.index > start.spoken.index, `${start.spoken.index} -> ${end.spoken.index}`);
  assert.deepEqual(middle.spoken.words, start.spoken.words);
});

test("a pan seek reports the worker's zoompan window and the opposite CSS translate", () => {
  const scene = { ...snapshot.scenes[0], duration_ms: 3000, motion: "push" };
  const frame = { width: 1080, height: 1920 };
  const start = seekSceneVisual(scene, 0, {}, frame, frame);
  const middle = seekSceneVisual(scene, 1500, {}, frame, frame);
  const end = seekSceneVisual(scene, 3000, {}, frame, frame);
  // zoompan walks its window from the top edge of the overscan to the bottom.
  assert.ok(start.pan.y < 0, String(start.pan.y));
  assert.ok(end.pan.y > 0, String(end.pan.y));
  assert.ok(Math.abs(start.pan.y + end.pan.y) < 1e-12);
  assert.ok(Math.abs(middle.pan.y) < 1e-12);
  // The picture moves the other way: down at the start, up at the end.
  assert.ok(Math.abs(start.translate.y - 0.03) < 1e-9, String(start.translate.y));
  assert.ok(Math.abs(end.translate.y + 0.03) < 1e-9, String(end.translate.y));
  assert.equal(start.zoom, MOTION_PRESETS.gentle.panScale);
  // The visible region starts at the top and ends flush with the bottom.
  assert.ok(start.crop);
  assert.ok(Math.abs(start.crop.y) < 1e-12);
  assert.ok(Math.abs(start.crop.y + start.crop.height - (1 - (1 - 1 / start.zoom))) < 1e-12);
  assert.ok(Math.abs(end.crop.y + end.crop.height - 1) < 1e-12);
  assert.ok(Math.abs(start.crop.width - 1 / start.zoom) < 1e-12);
});

test("the seek mirrors the worker's overlay layout, mark box, and spoken margin", () => {
  const spokenScene = { ...snapshot.scenes[0], caption: "one two three four", duration_ms: 3000, overlay_look: "spoken" };
  const portrait = seekSceneVisual(spokenScene, 1500, {}, { width: 1080, height: 1920 });
  // Spoken keeps 80 PlayRes units a side on the worker's 720 wide playres.
  assert.ok(Math.abs(portrait.overlay.safeInset - 80 / 720) < 1e-12);
  assert.ok(Math.abs(portrait.overlay.safeWidth - 560 / 720) < 1e-12);
  assert.ok(Math.abs(portrait.overlay.captionSize - 68 / 720) < 1e-12);
  assert.equal(portrait.overlay.align, 5);
  assert.equal(portrait.overlay.place, "center");
  // The mark sits in the corner the worker overlays, keeping the 960x200 ratio.
  const mark = portrait.mark;
  assert.equal(mark.width, brandMarkLayout(undefined).width);
  assert.equal(mark.box.width, Math.round(1080 * mark.width));
  assert.equal(mark.box.height, Math.round((mark.box.width * 200) / 960));
  assert.equal(mark.box.x + mark.box.width + Math.round(1080 * mark.right), 1080);
  assert.equal(mark.box.y, Math.round(1920 * mark.top));

  // A landscape frame uses its own PlayRes width, so 6% is the only margin.
  const captionScene = { ...snapshot.scenes[0], overlay_look: "caption" };
  const landscape = seekSceneVisual(captionScene, 0, {}, { width: 1920, height: 1080 });
  assert.ok(Math.abs(landscape.overlay.safeInset - Math.ceil(1920 * 0.06) / 1920) < 1e-12);
  assert.ok(Math.abs(landscape.overlay.safeWidth - (1920 - 2 * Math.ceil(1920 * 0.06)) / 1920) < 1e-12);
  assert.ok(Math.abs(landscape.overlay.titleSize - 64 / 1920) < 1e-12);

  // The brief's mark size and the strong motion change the same numbers the
  // worker reads, without a second implementation.
  const strong = seekSceneVisual({ ...spokenScene, motion: "zoom" }, 1500, { motion_strength: "strong" });
  assert.ok(Math.abs(strong.zoom - (MOTION_PRESETS.strong.zoomStart + motionZoomRange(motionTuning("strong")) / 2)) < 1e-12);
  const standard = seekSceneVisual(spokenScene, 0, { brand_mark_size: "standard" }, { width: 1080, height: 1920 });
  assert.equal(standard.mark.width, brandMarkLayout("standard").width);
  assert.ok(standard.mark.box.width > portrait.mark.box.width);
});

const fillScene = (id, order, overrides = {}) => ({
  ...snapshot.scenes[0],
  id,
  order,
  caption: "",
  ...overrides
});

test("fillEmptyScenes strips left_empty when it attaches media", () => {
  const project = {
    scenes: [
      fillScene("empty-cta", 0, { left_empty: true, caption: "Shop the look." }),
      fillScene("s2", 1)
    ]
  };
  const result = fillEmptyScenes(project, { own: [{ media_id: "m1" }, { media_id: "m2" }] });
  assert.equal(result.scenes[0].media_id, "m1");
  assert.equal("left_empty" in result.scenes[0], false);
  assert.equal(result.scenes[0].caption, "Shop the look.");
});

test("fillEmptyScenes only touches scenes without media and keeps owner captions", () => {
  const project = {
    scenes: [
      fillScene("s1", 0),
      fillScene("s2", 1, { media_id: "keep", caption: "Owner copy." }),
      fillScene("s3", 2),
      fillScene("s4", 3)
    ]
  };
  const result = fillEmptyScenes(project, {
    own: [{ media_id: "m1" }, { media_id: "m2" }]
  });
  assert.deepEqual(result.filled.map(({ scene_id, source }) => [scene_id, source]), [["s1", "own"], ["s4", "own"]]);
  assert.deepEqual(result.empty, ["s3"]);
  assert.equal(result.scenes[1].media_id, "keep");
  assert.equal(result.scenes[1].caption, "Owner copy.");
  // Two photos over three empty scenes land on the first and third, not the first two.
  assert.deepEqual(result.scenes.map(({ media_id }) => media_id ?? null), ["m1", "keep", null, "m2"]);
  // A fill never invents a caption: an empty line stays empty for the hint.
  assert.equal(result.scenes[0].caption, "");
});

test("fillEmptyScenes puts own media before stock and leaves mix shots for generation", () => {
  const project = {
    brief: { purpose: "Launch" },
    scenes: [
      fillScene("s1", 0, { caption: "One." }),
      fillScene("s2", 1, { picture: "footage", caption: "Two." }),
      fillScene("s3", 2, { caption: "Three." }),
      fillScene("s4", 3, { picture: "document", caption: "Four." }),
      fillScene("s5", 4, { caption: "Five." }),
      fillScene("s6", 5, { media_id: "already", caption: "Six." })
    ]
  };
  const result = fillEmptyScenes(project, {
    own: [{ media_id: "own-1" }],
    stock: [{ media_id: "stock-1" }, { media_id: "stock-2" }]
  });
  assert.deepEqual(
    result.scenes.map(({ media_id }) => media_id ?? null),
    ["stock-1", null, "own-1", null, "stock-2", "already"]
  );
  assert.deepEqual(result.filled.map(({ source }) => source), ["stock", "own", "stock"]);
  assert.deepEqual(result.empty, ["s2", "s4"]);
  assert.equal(result.scenes[0].caption, "One.");
});

test("fillEmptyScenes is idempotent and never rewrites a filled storyboard", () => {
  const project = {
    brief: { purpose: "Launch" },
    scenes: [fillScene("s1", 0), fillScene("s2", 1), fillScene("s3", 2)]
  };
  const options = { own: [{ media_id: "m1" }, { media_id: "m2" }] };
  const first = fillEmptyScenes(project, options);
  assert.equal(first.filled.length, 2);
  const second = fillEmptyScenes({ ...project, scenes: first.scenes }, options);
  assert.deepEqual(second.scenes, first.scenes);
  assert.deepEqual(second.filled, []);
  assert.deepEqual(second.empty, [first.empty[0]]);
});

test("fillEmptyScenes leaves empty captions empty instead of inventing a line", () => {
  const project = {
    brief: { purpose: "make a short reel about the night market" },
    scenes: [fillScene("s1", 0), fillScene("s2", 1), fillScene("s3", 2)]
  };
  const own = [{ media_id: "m1", title: "harbor lights" }, { media_id: "m2" }, { media_id: "m3" }];
  const result = fillEmptyScenes(project, { own });
  // Neither a media title nor the brief purpose becomes a caption. The scene
  // card shows the Add a short caption hint until the owner writes one.
  assert.deepEqual(result.scenes.map(({ caption }) => caption), ["", "", ""]);
  assert.deepEqual(result.scenes.map(({ media_id }) => media_id), ["m1", "m2", "m3"]);
});

test("a short brief leaves captions empty instead of inventing story-role lines", () => {
  let id = 0;
  const scenes = buildStoryboardDraft(
    "dating firs time",
    () => `short-${++id}`,
    { goal: "story", audience: "general", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 30, media: "stock" }
  );
  assert.equal(scenes.length, 5);
  // No written copy means no caption: the card shows the Add a short caption hint.
  assert.ok(scenes.every(({ caption }) => caption === ""));
  assert.ok(scenes.every(({ overlay_look: look }) => look === undefined));
  // Visual prompts still carry the story roles.
  assert.match(scenes[0].visual_prompt, /wide aerial establishing cinematic$/);
  assert.match(scenes[4].visual_prompt, /memorable wide closing cinematic$/);
  for (const { visual_prompt: visualPrompt } of scenes) {
    assert.ok(visualPrompt.length <= 240, visualPrompt);
    assert.doesNotMatch(visualPrompt, /:/u, visualPrompt);
    assert.equal(visualPrompt.includes("\u2014"), false, visualPrompt);
  }
});

test("photo placeholder briefs leave captions empty", () => {
  let id = 0;
  const scenes = buildStoryboardDraft(
    "Video from 5 photos",
    () => `photo-${++id}`,
    { goal: "story", audience: "general", structure: "story_arc", tone: "cinematic", pace: "balanced", durationSeconds: 15, media: "own" }
  );
  assert.ok(scenes.every(({ caption }) => caption === ""));
});

test("fillEmptyScenes leaves photo-placeholder captions empty", () => {
  const project = {
    brief: { purpose: "Video from 3 photos" },
    scenes: [fillScene("s1", 0), fillScene("s2", 1), fillScene("s3", 2)]
  };
  const result = fillEmptyScenes(project, {
    own: [{ media_id: "m1", title: "harbor" }, { media_id: "m2" }, { media_id: "m3" }]
  });
  assert.ok(result.scenes.every(({ caption }) => caption === ""));
  assert.equal(result.filled.length, 3);
});

