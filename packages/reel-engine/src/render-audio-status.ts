import type { ProjectSnapshot, Scene } from "@f-engine/contracts";

export type RenderAudioKind = "voice-over" | "music" | "scene audio";

/** Audio kinds the render pipeline intends to mix from the storyboard. */
export function intendedRenderAudioKinds(
  snapshot: Pick<ProjectSnapshot, "brief" | "scenes">,
  sceneHasAudibleClip: (scene: Scene) => boolean = () => false
): RenderAudioKind[] {
  const kinds: RenderAudioKind[] = [];
  const voiceover = snapshot.brief.voiceover;
  if (voiceover && voiceover.level > 0) kinds.push("voice-over");
  const bed = snapshot.brief.soundtrack;
  if (bed && bed.level > 0) kinds.push("music");
  if (snapshot.scenes.some((scene) => scene.audio_level > 0 && sceneHasAudibleClip(scene))) {
    kinds.push("scene audio");
  }
  return kinds;
}

/** User-facing export and preview label. Silent beats a muted AAC track. */
export function renderAudioStatusLabel(
  kinds: readonly RenderAudioKind[],
  outputAudible: boolean
): string {
  if (!kinds.length || !outputAudible) return "silent";
  return kinds.join(", ");
}