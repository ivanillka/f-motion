/**
 * Honest v2 storyboard copy and export gating. Pure so tests can cover an
 * empty reel, and every scene without media, without a browser.
 */
export interface V2EmptySceneLike {
  media_id?: string;
  left_empty?: boolean;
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
