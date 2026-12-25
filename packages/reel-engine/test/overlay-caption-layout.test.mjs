import test from "node:test";
import assert from "node:assert/strict";
import {
  OVERLAY_CAPTION_COMPACT_SIZE,
  OVERLAY_CAPTION_MAX_LINES,
  OVERLAY_PLAYRES_HEIGHT,
  OVERLAY_PLAYRES_WIDTH,
  OVERLAY_SAFE_BOTTOM_FRAC,
  OVERLAY_SAFE_TOP_FRAC,
  layoutSceneCaption,
  seekSceneVisual
} from "../dist/index.js";
import { buildCaptionAss } from "../../../apps/worker/dist/index.js";

const portrait = { width: OVERLAY_PLAYRES_WIDTH, height: OVERLAY_PLAYRES_HEIGHT };
const bandTop = Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_TOP_FRAC);
const bandBottom = OVERLAY_PLAYRES_HEIGHT - Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_BOTTOM_FRAC);

test("a short caption keeps the legacy size and margin", () => {
  const laid = layoutSceneCaption({ text: "Hello there", look: "caption", place: "bottom" });
  assert.ok(laid);
  assert.equal(laid.fontSize, 26);
  assert.equal(laid.lines, 1);
  assert.equal(laid.insideSafe, true);
});

test("a long caption shrinks, wraps to three lines, and stays inside the safe band", () => {
  const text = "Eight to ten words should stay fully visible inside the portrait frame";
  const laid = layoutSceneCaption({ text, look: "caption", place: "bottom" });
  assert.ok(laid);
  assert.ok(laid.lines <= OVERLAY_CAPTION_MAX_LINES, `lines ${laid.lines}`);
  assert.ok(laid.fontSize <= 26);
  assert.ok(laid.box.y >= bandTop, `top ${laid.box.y} vs ${bandTop}`);
  assert.ok(laid.box.y + laid.box.height <= bandBottom, `bottom ${laid.box.y + laid.box.height} vs ${bandBottom}`);
  assert.equal(laid.insideSafe, true);
});

test("preview seek and export ass share the same caption measurements", () => {
  const text = "Eight to ten words should stay fully visible inside the portrait frame";
  const scene = {
    id: "s1",
    order: 0,
    caption: text,
    duration_ms: 4000,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "none",
    audio_level: 1,
    ducking: false
  };
  const seek = seekSceneVisual(scene, 0, {}, { width: 1080, height: 1920 });
  assert.ok(seek.overlay.captionBox);
  const laid = layoutSceneCaption({ text, look: "caption", place: "bottom" });
  assert.deepEqual(seek.overlay.captionBox, laid.box);
  assert.ok(Math.abs(seek.overlay.captionSize - laid.fontSize / portrait.width) < 1e-12);

  const ass = buildCaptionAss([{ text, start_ms: 0, end_ms: 4000 }], { look: "caption" }, portrait);
  const dialogue = ass.split("\n").find((line) => line.startsWith("Dialogue:")) ?? "";
  assert.match(dialogue, new RegExp(`0,0,${laid.captionV},`));
  if (laid.fontSize !== 26) assert.match(dialogue, new RegExp(`\\\\fs${laid.fontSize}`));
});

test("media has its own text moves to the lower band with compact type", () => {
  const laid = layoutSceneCaption({
    text: "Follow for part two",
    look: "caption",
    mediaHasOwnText: true
  });
  assert.ok(laid);
  assert.equal(laid.place, "bottom");
  assert.equal(laid.fontSize, OVERLAY_CAPTION_COMPACT_SIZE);
  assert.ok(laid.captionV >= Math.round(OVERLAY_PLAYRES_HEIGHT * OVERLAY_SAFE_BOTTOM_FRAC));
  const plain = layoutSceneCaption({ text: "Follow for part two", look: "caption" });
  assert.ok(plain);
  assert.ok(laid.captionV > plain.captionV || laid.fontSize < plain.fontSize);
});