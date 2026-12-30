/**
 * Honest v2 storyboard copy and export gating. Pure so tests can cover an
 * empty reel, and every scene without media, without a browser.
 */
export interface V2EmptySceneLike {
  media_id?: string;
  left_empty?: boolean;
}

export interface V2VoiceStatusLike {
  ready: boolean;
  reason?: string;
}

/** Status line after a v2 storyboard opens, before any one-tap fill. */
export function v2StoryboardStatus(sceneCount: number, mediaCount: number): string {
  if (sceneCount <= 0) return "Storyboard ready.";
  if (mediaCount <= 0) {
    return "Storyboard ready with no media yet. Fill each scene with a one-tap action, or leave scenes empty on purpose.";
  }
  if (mediaCount >= sceneCount) return "Preview ready. Every scene has media.";
  const empty = sceneCount - mediaCount;
  const plural = empty !== 1;
  return `Storyboard ready. ${empty} scene${plural ? "s" : ""} still need${plural ? "" : "s"} media. Fill ${plural ? "them" : "it"} with a one-tap action, or leave ${plural ? "them" : "it"} empty.`;
}

/** Copy for a cut whose spoken lines are not mixed yet. */
export function v2VoiceStatusHint(status: V2VoiceStatusLike | undefined): string | undefined {
  if (!status || status.ready) return undefined;
  if (status.reason === "preparing") return "Voice is being prepared.";
  const detail = status.reason ?? "not ready";
  return `Narration is not ready (${detail}).`;
}

/** Storyboard status with media-first priority when scenes still lack media. */
export function v2StoryboardStatusLine(
  sceneCount: number,
  mediaCount: number,
  voiceStatus?: V2VoiceStatusLike
): string {
  const base = v2StoryboardStatus(sceneCount, mediaCount);
  const voice = v2VoiceStatusHint(voiceStatus);
  if (!voice) return base;
  if (sceneCount > 0 && mediaCount < sceneCount) return base;
  return `${base} ${voice}`;
}

/** Export drawer hint: missing media first, then voice. */
export function v2ExportHint(
  blockingSceneOrders: readonly number[],
  voiceStatus?: V2VoiceStatusLike
): string | undefined {
  const media = v2ExportDisabledHint(blockingSceneOrders);
  if (media) return media;
  return v2VoiceStatusHint(voiceStatus);
}

/** User-visible line for a voice_not_ready render response. */
export function v2VoiceNotReadyMessage(status: V2VoiceStatusLike | undefined): string {
  return v2VoiceStatusHint(status) ?? "Narration is not ready for this cut.";
}

/** Explain why Export stays off while scenes have neither media nor a choice. */
export function v2ExportDisabledHint(sceneOrders: readonly number[]): string | undefined {
  if (!sceneOrders.length) return undefined;
  if (sceneOrders.length === 1) {
    return `Scene ${sceneOrders[0]} still needs media. Add a picture or choose Leave it empty before you export.`;
  }
  return `Scenes ${sceneOrders.join(", ")} still need media. Add a picture or choose Leave it empty for each scene before you export.`;
}

/** A persisted "Leave it empty" only counts while the scene still has no media. */
export function sceneLeftEmptyForDisplay(scene: V2EmptySceneLike): boolean {
  return scene.left_empty === true && !scene.media_id;
}
