/**
 * Second create flow UI pieces. Rendered only when the v2 flag is on.
 * Provider names and capabilities come from the connectors registry, never hardcoded lists.
 */
import type { FormEvent, ReactNode, RefObject } from "react";
import {
  lockedPictureActionCopy,
  scenePictureActions,
  sourcesRowConnectors,
  type ConnectorView,
  type ScenePictureAction
} from "./connectors/registry";
import {
  V2_PRESETS,
  type ReelStylePreset,
  type V2MotionChoice,
  type V2PresetId
} from "./create-flow-v2-flag";
import { pickFilesFromFileInput } from "./create-flow-v2-input";

export function CreateFlowV2Brief(props: {
  busy: boolean;
  pendingFiles: File[];
  pendingFilesLabel: string;
  pendingPreviewUrl: (file: File) => string;
  composer: string;
  setComposer: (value: string) => void;
  presetId: V2PresetId;
  onPreset: (id: V2PresetId) => void;
  sources: readonly ConnectorView[];
  onAddSource: () => void;
  onDropFiles: (files: FileList | File[]) => void;
  onRemoveFile: (index: number) => void;
  onSend: () => void;
  narrationOn: boolean;
  onNarrationOn: (value: boolean) => void;
  narrationNote: string;
  fileInputRef: RefObject<HTMLInputElement | null>;
}): ReactNode {
  const connected = sourcesRowConnectors(props.sources);
  return (
    <section className="create-brief create-flow-v2" data-create-flow="v2">
      <h1 className="brief-title">Create</h1>
      <div
        className="v2-drop"
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          event.preventDefault();
          if (event.dataTransfer.files?.length) props.onDropFiles(event.dataTransfer.files);
        }}
      >
        <p>Drop photos or clips here</p>
        <button type="button" className="secondary" disabled={props.busy} onClick={() => props.fileInputRef.current?.click()}>
          Choose files
        </button>
        <input
          ref={props.fileInputRef}
          hidden
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4"
          multiple
          onChange={(event) => {
            const picked = pickFilesFromFileInput(event.target.files);
            event.target.value = "";
            if (picked.length) props.onDropFiles(picked);
          }}
        />
      </div>
      {props.pendingFiles.length > 0 && (
        <div className="create-attachments">
          <p className="create-attachments-count">{props.pendingFilesLabel}</p>
          <ul className="create-attachments-list" aria-label="Attached files">
            {props.pendingFiles.map((file, index) =>
              <li key={`${file.name}-${index}`} className="create-attachment" title={file.name}>
                {file.type.startsWith("video/")
                  ? <span className="create-attachment-frame is-clip" aria-hidden="true">Clip</span>
                  : <img className="create-attachment-frame" src={props.pendingPreviewUrl(file)} alt={file.name} loading="lazy" />}
                <button
                  type="button"
                  className="create-attachment-remove"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => props.onRemoveFile(index)}
                ><span aria-hidden="true">×</span></button>
              </li>)}
          </ul>
        </div>
      )}
      <div className="v2-presets" role="group" aria-label="Presets">
        {V2_PRESETS.map((preset) =>
          <button
            key={preset.id}
            type="button"
            className={props.presetId === preset.id ? undefined : "secondary"}
            aria-pressed={props.presetId === preset.id}
            disabled={props.busy}
            onClick={() => props.onPreset(preset.id)}
          >{preset.label}</button>)}
      </div>
      <div className="v2-sources" role="group" aria-label="Sources">
        {connected.map((connector) =>
          <span
            key={connector.id}
            className="v2-source-chip"
            title={`${connector.detail}. ${connector.licence}. Cost: ${connector.costClass}.`}
          >
            <span className={`v2-source-dot${connector.connected ? " is-on" : ""}`} aria-hidden="true" />
            {connector.label}
          </span>)}
        <button type="button" className="secondary" onClick={props.onAddSource}>+ Add source</button>
      </div>
      <form
        className="brief-composer v2-composer"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          props.onSend();
        }}
      >
        <textarea
          id="brief-message-v2"
          aria-label="One line for this reel"
          value={props.composer}
          maxLength={500}
          rows={1}
          placeholder="One line for this reel"
          onChange={(event) => props.setComposer(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              props.onSend();
            }
          }}
        />
        <label className="settings-toggle v2-narration-toggle">
          <input
            type="checkbox"
            checked={props.narrationOn}
            disabled={props.busy}
            onChange={(event) => props.onNarrationOn(event.target.checked)}
          />
          Voice
        </label>
        {props.narrationOn ? <p className="crop-hint v2-narration-note">{props.narrationNote}</p> : null}
        <button type="submit" disabled={props.busy || (!props.composer.trim() && !props.pendingFiles.length)}>Send</button>
      </form>
    </section>
  );
}

export function CreateFlowV2SceneActions(props: {
  actions: readonly ScenePictureAction[];
  busy: boolean;
  onAction: (action: ScenePictureAction) => void;
}): ReactNode {
  return (
    <div className="v2-scene-actions" role="group" aria-label="Fill this scene">
      <p className="scene-empty">no picture</p>
      {props.actions.map((action) => {
        if (action.kind === "leave_empty") {
          return (
            <button
              key="leave_empty"
              type="button"
              className="secondary"
              disabled={props.busy}
              onClick={() => props.onAction(action)}
            >{action.label}</button>
          );
        }
        if (!action.connector.connected && action.connector.auth !== "none") {
          return (
            <p key={action.connector.id} className="v2-locked-hint">
              {lockedPictureActionCopy(action.connector)}
            </p>
          );
        }
        return (
          <button
            key={action.connector.id}
            type="button"
            className="secondary"
            disabled={props.busy}
            onClick={() => props.onAction(action)}
          >{action.label}</button>
        );
      })}
    </div>
  );
}

export function CreateFlowV2SceneDrawer(props: {
  caption: string;
  mediaHasOwnText: boolean;
  motion: V2MotionChoice;
  durationSec: number;
  busy: boolean;
  onCaption: (value: string) => void;
  onMediaHasOwnText: (value: boolean) => void;
  onMotion: (value: V2MotionChoice) => void;
  onDuration: (sec: number) => void;
  onReadAloud: () => void;
}): ReactNode {
  return (
    <div className="v2-scene-drawer" data-create-flow="v2-drawer">
      <label htmlFor="v2-caption">Caption
        <textarea
          id="v2-caption"
          value={props.caption}
          maxLength={180}
          rows={2}
          disabled={props.busy}
          onChange={(event) => props.onCaption(event.target.value)}
          onBlur={(event) => props.onCaption(event.target.value.trim())}
        />
      </label>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={props.mediaHasOwnText}
          disabled={props.busy}
          onChange={(event) => props.onMediaHasOwnText(event.target.checked)}
        />
        Media has its own text
      </label>
      <fieldset className="v2-motion">
        <legend>Motion</legend>
        {([
          ["auto", "Auto"],
          ["gentle", "Gentle"],
          ["bold", "Bold"]
        ] as const).map(([value, label]) =>
          <label key={value}>
            <input
              type="radio"
              name="v2-motion"
              value={value}
              checked={props.motion === value}
              disabled={props.busy}
              onChange={() => props.onMotion(value)}
            />
            {label}
          </label>)}
      </fieldset>
      <button type="button" className="secondary" disabled={props.busy} onClick={props.onReadAloud}>
        Read this scene aloud
      </button>
      <label htmlFor="v2-length">Length
        <input
          id="v2-length"
          type="number"
          min={0.5}
          max={15}
          step={0.1}
          value={props.durationSec}
          disabled={props.busy}
          onChange={(event) => props.onDuration(event.target.valueAsNumber)}
        />
        <span> seconds</span>
      </label>
    </div>
  );
}

export function CreateFlowV2ReelStyle(props: {
  stylePreset: ReelStylePreset;
  onStylePreset: (value: ReelStylePreset) => void;
  closingQuestion: string;
  onClosingQuestion: (value: string) => void;
  voiceOn: boolean;
  onVoiceOn: (value: boolean) => void;
  musicOn: boolean;
  onMusicOn: (value: boolean) => void;
  advanced: ReactNode;
}): ReactNode {
  return (
    <details className="v2-reel-style">
      <summary>Reel style</summary>
      <fieldset className="v2-style-presets" role="group" aria-label="Reel style preset">
        <legend>Style preset</legend>
        {([
          ["clean", "Clean"],
          ["editorial", "Editorial"],
          ["bold", "Bold"]
        ] as const).map(([value, label]) =>
          <label key={value}>
            <input
              type="radio"
              name="v2-reel-style"
              value={value}
              checked={props.stylePreset === value}
              onChange={() => props.onStylePreset(value)}
            />
            {label}
          </label>)}
      </fieldset>
      <label htmlFor="v2-closing">Closing question
        <input
          id="v2-closing"
          value={props.closingQuestion}
          maxLength={180}
          onChange={(event) => props.onClosingQuestion(event.target.value)}
        />
      </label>
      <label className="settings-toggle">
        <input type="checkbox" checked={props.voiceOn} onChange={(event) => props.onVoiceOn(event.target.checked)} />
        Voice-over
      </label>
      <label className="settings-toggle">
        <input type="checkbox" checked={props.musicOn} onChange={(event) => props.onMusicOn(event.target.checked)} />
        Music
      </label>
      <details className="v2-advanced">
        <summary>Advanced</summary>
        {props.advanced}
      </details>
    </details>
  );
}

export function CreateFlowV2CaptionSets(props: {
  sets: readonly { id: string; label: string; captions: readonly string[] }[];
  activeId?: string;
  onPick: (id: string) => void;
}): ReactNode {
  if (!props.sets.length) return null;
  return (
    <div className="v2-caption-sets" role="group" aria-label="Caption sets">
      {props.sets.map((set) =>
        <button
          key={set.id}
          type="button"
          className={props.activeId === set.id ? undefined : "secondary"}
          aria-pressed={props.activeId === set.id}
          onClick={() => props.onPick(set.id)}
        >{set.label}</button>)}
    </div>
  );
}

export function CreateFlowV2Export(props: {
  aspect: "reel" | "desktop";
  onAspect: (value: "reel" | "desktop") => void;
  durationLabel: string;
  audioStatusLabel: string;
  voiceOn: boolean;
  voiceToggleDisabled: boolean;
  onVoiceOn: (value: boolean) => void;
  enabled: boolean;
  disabledReason?: string;
  busy: boolean;
  onExport: () => void;
}): ReactNode {
  return (
    <section className="v2-export" aria-label="Export">
      <fieldset>
        <legend>Aspect</legend>
        <label>
          <input type="radio" name="v2-aspect" checked={props.aspect === "reel"} onChange={() => props.onAspect("reel")} />
          9:16
        </label>
        <label>
          <input type="radio" name="v2-aspect" checked={props.aspect === "desktop"} onChange={() => props.onAspect("desktop")} />
          16:9
        </label>
      </fieldset>
      <p>Duration · {props.durationLabel}</p>
      <p>Audio · {props.audioStatusLabel}</p>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={props.voiceOn}
          disabled={props.voiceToggleDisabled || props.busy}
          onChange={(event) => props.onVoiceOn(event.target.checked)}
        />
        Voice on
      </label>
      <p className="crop-hint">what you see is what renders</p>
      {!props.enabled && props.disabledReason
        ? <p className="crop-hint" role="status">{props.disabledReason}</p>
        : null}
      <button type="button" disabled={!props.enabled || props.busy} onClick={props.onExport}>Export</button>
    </section>
  );
}

/** Build scene actions from registry views (testable without React). */
export function v2SceneActionsFromRegistry(views: readonly ConnectorView[]): ScenePictureAction[] {
  return scenePictureActions(views);
}
