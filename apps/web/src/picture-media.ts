import {
  isCardSceneKind,
  sceneCardContentReady,
  sceneKindOf,
  type SceneKind
} from "@f-engine/contracts";

/**
 * Picture-slot helpers: a scene picture is only an image or video.
 * Voice takes, spoken lines and music beds stay out of fill and attach.
 */

export type DetectedMedia = {
  id: string;
  state?: string;
  detected?: { type?: string };
};

export type BriefAudioRefs = {
  voiceover?: { media_id?: string } | null;
  spoken_audio?: ReadonlyArray<{ media_id?: string }> | null;
  soundtrack?: { media_id?: string; kind?: string } | null;
};

/** True when the MIME type can fill a scene picture slot. */
export function isPictureMediaType(type: string | undefined | null): boolean {
  if (!type) return false;
  return type.startsWith("image/") || type.startsWith("video/");
}

/** Ready picture asset suitable for a scene tile. */
export function isReadyPictureMedia(media: DetectedMedia | undefined): boolean {
  if (!media || media.state !== "ready") return false;
  return isPictureMediaType(media.detected?.type);
}

/** Media ids reserved for voice, spoken lines and the music bed. */
export function reservedAudioMediaIds(brief: BriefAudioRefs | undefined | null): Set<string> {
  const ids = new Set<string>();
  const voice = brief?.voiceover?.media_id?.trim();
  if (voice) ids.add(voice);
  for (const spoken of brief?.spoken_audio ?? []) {
    const id = spoken?.media_id?.trim();
    if (id) ids.add(id);
  }
  const bed = brief?.soundtrack?.media_id?.trim();
  if (bed) ids.add(bed);
  return ids;
}

export type PictureFillPick = { media_id: string };

/**
 * Own-library fill candidates: ready pictures only, never voice or music.
 * Oldest first so fill stays stable across retries. A pick carries the media
 * id only; auto-fill never turns an attribution title into a caption.
 */
export function pictureMediaForFill(
  media: ReadonlyArray<DetectedMedia>,
  brief?: BriefAudioRefs | null
): PictureFillPick[] {
  const reserved = reservedAudioMediaIds(brief);
  const picks: PictureFillPick[] = [];
  for (const item of media) {
    if (reserved.has(item.id)) continue;
    if (!isReadyPictureMedia(item)) continue;
    picks.push({ media_id: item.id });
  }
  return picks;
}

/** Count ready picture assets on the project (pending files + attached pictures). */
export function countOwnPictures(input: {
  pendingFiles: ReadonlyArray<{ type: string }>;
  mediaById: Readonly<Record<string, DetectedMedia | undefined>>;
  sceneMediaIds: ReadonlyArray<string | undefined>;
}): number {
  const pending = input.pendingFiles.filter((file) => isPictureMediaType(file.type)).length;
  const seen = new Set<string>();
  let attached = 0;
  for (const id of input.sceneMediaIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (isReadyPictureMedia(input.mediaById[id])) attached += 1;
  }
  // Also count ready pictures that are in the library but not yet on a scene.
  for (const [id, media] of Object.entries(input.mediaById)) {
    if (seen.has(id)) continue;
    if (isReadyPictureMedia(media)) attached += 1;
  }
  return pending + attached;
}

/** A scene picture slot is filled only when its media is a ready picture. */
export function scenePictureReady(
  mediaId: string | undefined,
  mediaById: Readonly<Record<string, DetectedMedia | undefined>>
): boolean {
  if (!mediaId) return false;
  return isReadyPictureMedia(mediaById[mediaId]);
}

export type SceneReadinessInput = {
  kind?: SceneKind;
  media_id?: string;
  card_heading?: string;
  card_body?: string;
  code_text?: string;
  terminal_command?: string;
  bullet_items?: string[];
  cta_line?: string;
};

/** True when the scene can preview and export (picture media or card text). */
export function sceneVisualReady(
  scene: SceneReadinessInput,
  mediaById: Readonly<Record<string, DetectedMedia | undefined>>
): boolean {
  if (isCardSceneKind(sceneKindOf(scene))) {
    return sceneCardContentReady(scene as Parameters<typeof sceneCardContentReady>[0]);
  }
  return scenePictureReady(scene.media_id, mediaById);
}

export const ATTACH_NOT_PICTURE = "That file is audio, not a picture. Pick an image or video for this scene.";
export const ATTACH_NOT_PICTURE_SHORT = "Not a picture";
