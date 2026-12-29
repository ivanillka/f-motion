import test from "node:test";
import assert from "node:assert/strict";
import {
  ATTACH_NOT_PICTURE,
  isPictureMediaType,
  isReadyPictureMedia,
  pictureMediaForFill,
  reservedAudioMediaIds,
  scenePictureReady,
  sceneReadyForExport,
  storyboardCardTile
} from "../src/picture-media.ts";

test("isPictureMediaType accepts images and videos only", () => {
  assert.equal(isPictureMediaType("image/jpeg"), true);
  assert.equal(isPictureMediaType("video/mp4"), true);
  assert.equal(isPictureMediaType("audio/wav"), false);
  assert.equal(isPictureMediaType("audio/mpeg"), false);
  assert.equal(isPictureMediaType(undefined), false);
});

test("pictureMediaForFill returns only the jpeg when the library holds wav takes", () => {
  const media = [
    { id: "wav-1", state: "ready", detected: { type: "audio/wav" } },
    { id: "wav-2", state: "ready", detected: { type: "audio/wav" } },
    { id: "wav-3", state: "ready", detected: { type: "audio/wav" } },
    { id: "wav-4", state: "ready", detected: { type: "audio/wav" } },
    { id: "wav-5", state: "ready", detected: { type: "audio/wav" } },
    { id: "wav-6", state: "ready", detected: { type: "audio/wav" } },
    { id: "pic-1", state: "ready", detected: { type: "image/jpeg" }, attribution: { title: "Harbor" } }
  ];
  const picks = pictureMediaForFill(media, {
    voiceover: { media_id: "wav-1" },
    spoken_audio: [{ media_id: "wav-2" }, { media_id: "wav-3" }],
    soundtrack: { media_id: "wav-4", kind: "upload" }
  });
  // The attribution title never travels with the pick: auto-fill writes no caption.
  assert.deepEqual(picks, [{ media_id: "pic-1" }]);
});

test("reservedAudioMediaIds covers voiceover, spoken lines and soundtrack", () => {
  const ids = reservedAudioMediaIds({
    voiceover: { media_id: "v1" },
    spoken_audio: [{ media_id: "s1" }, { media_id: "s2" }],
    soundtrack: { media_id: "m1" }
  });
  assert.deepEqual([...ids].sort(), ["m1", "s1", "s2", "v1"]);
});

test("scenePictureReady treats ready audio as empty", () => {
  const byId = {
    a1: { id: "a1", state: "ready", detected: { type: "audio/wav" } },
    p1: { id: "p1", state: "ready", detected: { type: "image/png" } }
  };
  assert.equal(scenePictureReady("a1", byId), false);
  assert.equal(scenePictureReady("p1", byId), true);
  assert.equal(scenePictureReady(undefined, byId), false);
  assert.equal(isReadyPictureMedia(byId.a1), false);
});

test("attach refusal copy names the problem", () => {
  assert.match(ATTACH_NOT_PICTURE, /audio/i);
  assert.match(ATTACH_NOT_PICTURE, /picture/i);
});

test("storyboard card tile shows heading text, not a media placeholder", () => {
  const tile = storyboardCardTile({ kind: "title", card_heading: "Ship cards" });
  assert.equal(tile?.kindLabel, "Title");
  assert.equal(tile?.line, "Ship cards");
  assert.notEqual(tile?.line, "No media");
});

test("header export readiness matches cards and left_empty scenes", () => {
  const media = {
    pic: { id: "pic", state: "ready", detected: { type: "image/png" } }
  };
  const scenes = [
    { order: 0, kind: "title", card_heading: "Hi" },
    { order: 1, left_empty: true },
    { order: 2, media_id: "pic" }
  ];
  assert.equal(scenes.every((scene) => sceneReadyForExport(scene, media)), true);
});
