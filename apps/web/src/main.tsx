import { useEffect, useMemo, useRef, useState } from "react";
import { registerMediaIntentAdapter } from "./media-intent-adapter";
import { livePreviewFrame, overlayStyle, cardRunStyle, cardStageStyle } from "./live-preview";
import {
  ApiClient,
  ApiResponseError,
  briefPurposeFromChat,
  brandMarkLayout,
  newCommandId,
  buildStoryboardDraft,
  conceptIdForArchitecture,
  fillEmptyScenes,
  mixPicture,
  picturePrompt,
  conceptsFor,
  clampFocus,
  clampBpm,
  clampOffsetMs,
  isWideMedia,
  defaultVideoArchitecture,
  previewMediaShouldLoop,
  previewClipTimeSec,
  nextBriefQuestion,
  parseBriefChat,
  createEntryState,
  DROP_OWN_MEDIA,
  LOOKING_AT_MEDIA,
  MAKE_STORYBOARD_NOW,
  briefNeedsMediaLook,
  briefReadyMessage,
  briefShouldGlance,
  isBriefReadyMessage,
  mediaNotesFromGlances,
  photoCaptionConfirmText,
  photoNotesFromCaptions,
  withPhotoCaptions,
  type BriefChatMessage,
  type BriefQuestionId,
  type BriefVisualSources,
  focusFromPoint,
  formatPlayTime,
  livePlayhead,
  intendedRenderAudioKinds,
  renderAudioStatusLabel,
  spokenMixKey,
  spokenNarrationReady,
  voiceoverPlayback,
  liveTimeline,
  loadSceneMediaViews,
  musicLaneBeats,
  nextLiveSceneId,
  panFocus,
  previousLiveSceneId,
  aggregateMediaGlance,
  recommendVideoArchitecture,
  sceneMediaIntentForScene,
  scenePreviewUrl,
  sceneUsesStock,
  sceneWithAttachedMedia,
  seekLivePlayhead,
  snapScenesToBeat as snapDurationsToBeat,
  stockBedUrl,
  stockBeds,
  suggestedStockBed,
  showsPartnerBrands,
  VOICEOVER_DUCK,
  COMMENT_CTA,
  MAX_STORYBOARD_SCENES,
  PHOTOS_TO_REEL_MOTIONS,
  PHOTOS_TO_REEL_PATTERN,
  PHOTOS_TO_REEL_TITLE,
  PhotoReelTooLongError,
  parseBeatPattern,
  photosToReelPlan,
  photosToReelScenes,
  newerSnapshot,
  type ProjectSnapshot,
  type ProjectSummary,
  type Scene,
  type SceneMediaView,
  type FillSceneMedia,
  type Soundtrack,
  type MediaGlanceHints,
  type VideoArchitecture,
  type SpokenVoiceStatus,
  type Voiceover
} from "./api";
import { captionPhotoLocally, CAPTION_MAX_PHOTOS, glanceLocalMedia, type CaptionedPhoto } from "./local-media";
import { fitPhotoForUpload, photoCaptionFromName } from "./photos-to-reel";
import { APP_VERSION, RELEASE_NOTES } from "./release";
import { AuthConfigurationError, authCallbackError, createAuthGateway, studioOrigin } from "./auth";
import { clearImportedProject, isImportedProjectId, rememberImportedProject, storyboardProjectAction } from "./imported-project";
import { githubBlobUrl } from "./repo";
import {
  deleteStoryboardTemplate,
  readStoryboardTemplates,
  scenesFromTemplate,
  snapshotToTemplate,
  upsertStoryboardTemplate,
  type StoryboardTemplate
} from "./storyboard-templates";
import {
  generateReelSession,
  mediaPrefFromPlan,
  projectBriefFromReelCraft,
  scenesFromReelCraft,
  type ReelCraftPayload
} from "./create-flow-client";
import {
  animateStillsToggleState,
  civitaiMatchIsVideo,
  civitaiPickerParams,
  countStillFiles,
  isReadyStillMedia,
  mediaSourceChips,
  readRememberedVisualSource,
  rememberVisualSource,
  sourceChipTone,
  visualSourceOptions,
  type SourceId,
  type VisualSourceId
} from "./media-sources";
import {
  ATTACH_NOT_PICTURE,
  ATTACH_NOT_PICTURE_SHORT,
  isPictureMediaType,
  isReadyPictureMedia,
  pictureMediaForFill,
  reservedAudioMediaIds,
  exportBlockingSceneOrders,
  scenePictureReady,
  sceneReadyForExport,
  sceneVisualReady,
  storyboardCardTile
} from "./picture-media";
import {
  isCardSceneKind,
  sceneKindOf,
  type SceneKind
} from "@f-engine/contracts";
import { DEFAULT_CONNECTORS } from "./connectors/defaults";
import {
  createConnectorRegistry,
  pictureConnectors,
  type ConnectorRuntimeState,
  type ScenePictureAction
} from "./connectors/registry";
import {
  V2_PRESETS,
  applyCaptionSet,
  applyReelStylePreset,
  generateCaptionSets,
  isCreateFlowV2Enabled,
  mapV2Motion,
  presetArchitectureDuration,
  purposeWithPreset,
  v2MotionFromBrief,
  v2NarrationCostNote,
  writeCreateFlowV2Preference,
  type ReelStylePreset,
  type V2MotionChoice,
  type V2PresetId
} from "./create-flow-v2-flag";
import {
  CreateFlowV2Brief,
  CreateFlowV2CaptionSets,
  CreateFlowV2Export,
  CreateFlowV2ReelStyle,
  CreateFlowV2SceneActions,
  CreateFlowV2SceneDrawer,
  v2SceneActionsFromRegistry
} from "./create-flow-v2-ui";
import {
  sceneLeftEmptyForDisplay,
  v2ExportHint,
  v2StoryboardStatusLine,
  v2VoiceNotReadyMessage
} from "./create-flow-v2-status";
import {
  VOICE_RECORD_UNSUPPORTED_MESSAGE,
  voiceRecordErrorMessage,
  voiceRecordSupported
} from "./voice-record";
import "./style.css";

const connectorRegistry = createConnectorRegistry(DEFAULT_CONNECTORS);

type Step = "sign-in" | "drafts" | "brief" | "media" | "editor" | "render" | "settings";
/** One page of draft cards; the rest stay behind the Show all drafts control. */
const DRAFTS_PAGE_SIZE = 6;
/** Tries per caption when another studio save takes the revision first. */
const CAPTION_SET_SAVE_ATTEMPTS = 3;
/**
 * Sidebar and dock glyphs are drawn inline: the shell ships no icon request and
 * every stroke follows currentColor, so the active item stays rose on rose.
 */
function NavIcon({ name }: { name: "drafts" | "create" | "settings" }) {
  return <svg
    className="rail-item-icon"
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.75}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {name === "drafts" ? <>
      <path d="M4 7a3 3 0 0 1 3-3h2.6l2.2 2.6H17a3 3 0 0 1 3 3v6.4a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" />
      <path d="M4 11h16" />
    </> : null}
    {name === "create" ? <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </> : null}
    {name === "settings" ? <>
      <path d="M4 7h7" />
      <path d="M17 7h3" />
      <path d="M4 17h3" />
      <path d="M13 17h7" />
      <circle cx="13.5" cy="7" r="2.5" />
      <circle cx="9.5" cy="17" r="2.5" />
    </> : null}
  </svg>;
}
interface PreviewPanState {
  pointerId: number;
  startX: number;
  startY: number;
  startFocus: { x: number; y: number };
  moved: boolean;
  sceneId: string;
  wasPlaying: boolean;
}
interface PexelsMatch {
  id: number;
  creator: string;
  attributionUrl: string;
  previewUrl: string;
  fit?: number;
}
interface CivitaiMatch {
  id: number;
  creator: string;
  attributionUrl: string;
  previewUrl: string;
  fit?: number;
  width?: number;
  height?: number;
  baseModel?: string;
  postId?: number;
  postUrl?: string;
  nsfwLevel?: string;
  contentType?: string;
  media_type?: "image" | "video";
  mediaType?: "image" | "video";
}
interface CivitaiSettingsView {
  max_nsfw_level: "None" | "Soft" | "Mature" | "X";
  allowed_creators: string[];
  min_short_side: number;
  videos_in_auto_fill: boolean;
  server_max_nsfw_level: "None" | "Soft" | "Mature" | "X";
}
const civitaiRightsNotice = "Images on Civitai belong to their creators and may not be licensed for reuse or commercial use. You are responsible for permission.";
const civitaiVideoRightsNotice = "Videos on Civitai belong to their creators and may not be licensed for reuse or commercial use. You are responsible for permission.";
const civitaiLevelOrder = ["None", "Soft", "Mature", "X"] as const;
/** Why a scene stayed empty after auto-fill, shown on the card and in Media. */
type EmptySceneReason =
  | "no_pexels_match"
  | "connect_pexels"
  | "civitai_nothing"
  | "search_failed"
  | "mix_generation"
  | "not_a_picture"
  | "owner_left_empty";
const EMPTY_SCENE_REASON_TEXT: Record<EmptySceneReason, string> = {
  no_pexels_match: "No Pexels match for this scene",
  connect_pexels: "Connect Pexels in Settings to fill this scene",
  civitai_nothing: "Civitai found nothing safe for this scene",
  search_failed: "Search failed, try again",
  mix_generation: "Kept for AI diagram or footage generation",
  not_a_picture: "This scene needs a picture, not audio",
  owner_left_empty: "Left empty on purpose"
};
type CivitaiLevel = typeof civitaiLevelOrder[number];
interface MixkitMatch {
  id: number;
  title: string;
  artist: string;
  duration: string;
  tags: string[];
  page: string;
  previewUrl: string;
}
const overlayLooks = [
  ["Caption", "caption", "bottom"],
  ["Spoken", "spoken", "center"],
  ["Title", "title", "center"],
  ["Lower third", "poster", "bottom"]
] as const;
const musicMoods = [
  ["Trendy", "trendy"],
  ["Hip hop", "hip hop"],
  ["Lo-fi", "lo-fi"],
  ["Pop", "pop"],
  ["EDM", "edm"],
  ["Cinematic", "cinematic"],
  ["Chill", "chill"]
] as const;
function encodeWav(buffer: AudioBuffer): Blob {
  const length = buffer.length;
  const channels = buffer.numberOfChannels;
  const bytes = new DataView(new ArrayBuffer(44 + length * 2));
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, "RIFF");
  bytes.setUint32(4, 36 + length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  bytes.setUint32(16, 16, true);
  bytes.setUint16(20, 1, true);
  bytes.setUint16(22, 1, true);
  bytes.setUint32(24, buffer.sampleRate, true);
  bytes.setUint32(28, buffer.sampleRate * 2, true);
  bytes.setUint16(32, 2, true);
  bytes.setUint16(34, 16, true);
  write(36, "data");
  bytes.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    let sample = 0;
    for (let channel = 0; channel < channels; channel++) sample += buffer.getChannelData(channel)[i] ?? 0;
    sample = Math.max(-1, Math.min(1, channels ? sample / channels : 0));
    bytes.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([bytes], { type: "audio/wav" });
}
interface FalCredentialView {
  provider: "fal";
  connected: boolean;
  hint?: string;
  validated_at?: string;
}
interface FalImageQuote {
  endpoint_id: string;
  unit_price: number;
  unit: string;
  currency: string;
  estimated_total: number | null;
  estimated_total_explanation?: string;
}
interface GenerationJobView {
  id: string;
  project_id: string;
  scene_id: string;
  kind: "image" | "image_to_video" | "speech";
  endpoint_id: string;
  state: string;
  cancel_requested: boolean;
  prompt: string;
  quote: FalImageQuote;
  quote_expires_at: string;
  failure_code?: string;
  result_media?: SceneMediaView;
}
interface PexelsCredentialView {
  provider: "pexels";
  connected: boolean;
  hint?: string;
  validated_at?: string;
}
interface CivitaiCredentialView {
  provider: "civitai";
  connected: boolean;
  hint?: string;
  validated_at?: string;
}
interface FeatureLock {
  title: string;
  message: string;
  action?: "settings";
}

export const sceneTabs = [
  { id: "style", label: "Style" },
  { id: "timing", label: "Timing" },
  { id: "text", label: "Text" },
  { id: "media", label: "Media" },
] as const;

export type SceneTabId = typeof sceneTabs[number]["id"];

/** One count line stands in for the file names the old full rows repeated. */
function pendingFilesLabel(files: ReadonlyArray<{ type: string }>): string {
  const stills = countStillFiles(files);
  if (stills === files.length) return `${files.length} photo${files.length === 1 ? "" : "s"} added`;
  return `${files.length} file${files.length === 1 ? "" : "s"} added`;
}

export function App() {
  const authSetup = useMemo(() => {
    try {
      return {
        gateway: createAuthGateway({
          url: import.meta.env.VITE_SUPABASE_URL,
          publicKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
          origin: studioOrigin(location.href),
          allowDemo: Boolean(import.meta.env.DEV) || import.meta.env.VITE_ALLOW_DEMO_AUTH === "1",
          allowSelfhost: import.meta.env.VITE_SELFHOST_AUTH === "1"
        })
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error : new AuthConfigurationError()
      };
    }
  }, []);
  const tokenRef = useRef("");
  const [token, setToken] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [step, setStep] = useState<Step>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [selfhostGate, setSelfhostGate] = useState<"checking" | "setup" | "login">("checking");
  const [awaitingEmail, setAwaitingEmail] = useState(false);
  const [draft, setDraft] = useState(() => localStorage.getItem("fengine-draft") ?? "");
  const [briefChat, setBriefChat] = useState<BriefChatMessage[]>(() => parseBriefChat(localStorage.getItem("fengine-brief-chat")).messages);
  const [briefAsked, setBriefAsked] = useState<BriefQuestionId[]>(() => parseBriefChat(localStorage.getItem("fengine-brief-chat")).asked);
  const [composer, setComposer] = useState(() => parseBriefChat(localStorage.getItem("fengine-brief-chat")).composer
    || ((localStorage.getItem("fengine-brief-chat") ? "" : localStorage.getItem("fengine-draft")) ?? ""));
  const [architecture, setArchitecture] = useState<VideoArchitecture>(defaultVideoArchitecture);
  const [mediaGlance, setMediaGlance] = useState<MediaGlanceHints | undefined>(undefined);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  // Your-key photo descriptions. Off until the owner turns it on, and cached by
  // photo hash so the same photo is never read (or charged) twice.
  const [describePhotos, setDescribePhotos] = useState(false);
  const [photoNotes, setPhotoNotes] = useState<string[]>([]);
  const [captionBusy, setCaptionBusy] = useState(false);
  const captionCache = useRef(new Map<string, string>());
  // Descriptions are index-aligned with the photos, so a changed set clears them.
  const captionKey = pendingFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join("|");
  const captionKeyRef = useRef<string | undefined>(undefined);
  const [mediaLooking, setMediaLooking] = useState(false);
  const createUpload = useRef<HTMLInputElement>(null);
  const briefChatPane = useRef<HTMLDivElement>(null);
  const createAttachments = useRef<HTMLDivElement>(null);
  const pendingPreviewUrls = useRef(new Map<File, string>());
  const briefDraftRef = useRef(draft);
  const briefAskedRef = useRef(briefAsked);
  const mediaLookLock = useRef(false);
  const mediaLookKey = useRef("");
  const storyboardLock = useRef(false);
  // A made storyboard ends its intake, so nothing is stored again until the next
  // real message. Without this a reload would reopen the finished chat.
  const intakeStored = useRef(true);
  briefDraftRef.current = draft;
  briefAskedRef.current = briefAsked;
  const [project, setProject] = useState<ProjectSnapshot>();
  const [voiceStatus, setVoiceStatus] = useState<SpokenVoiceStatus | undefined>();
  // Saves need the newest revision before React re-renders, and a late response
  // must not roll the project back.
  const projectRef = useRef<ProjectSnapshot | undefined>(undefined);
  projectRef.current = project;

  /** Applies a server snapshot unless this project already moved past it. */
  function applyProject(snapshot: ProjectSnapshot) {
    const next = newerSnapshot(projectRef.current, snapshot);
    projectRef.current = next;
    setProject(next);
    return next;
  }

  const [templates, setTemplates] = useState<StoryboardTemplate[]>(() => readStoryboardTemplates());
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [templateName, setTemplateName] = useState("");
  const [editingTemplateId, setEditingTemplateId] = useState<string>();
  const [activeSceneId, setActiveSceneId] = useState("");
  const [cropFocus, setCropFocus] = useState({ x: 0.5, y: 0.5 });
  const [livePlaying, setLivePlaying] = useState(false);
  const [previewFrozen, setPreviewFrozen] = useState(false);
  const [playSceneId, setPlaySceneId] = useState("");
  const [playTick, setPlayTick] = useState(0);
  const [bedSeek, setBedSeek] = useState(0);
  const [previewPanning, setPreviewPanning] = useState(false);
  const [previewSize, setPreviewSize] = useState<{ url: string; width: number; height: number }>();
  const previewPan = useRef<PreviewPanState | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const userPausedPreview = useRef(false);
  const sceneClock = useRef({ startedAt: 0, elapsedAtPause: 0 });
  const playheadOffsetRef = useRef(0);
  const [drafts, setDrafts] = useState<ProjectSummary[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  // The drafts grid shows one page of cards. Filtering happens client-side
  // because a summary carries no timestamp or status yet, only its revision.
  const [draftFilter, setDraftFilter] = useState<"all" | "new" | "progress">("all");
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [sceneMedia, setSceneMedia] = useState<Record<string, SceneMediaView>>({});
  const [sceneProgress, setSceneProgress] = useState<Record<string, "finding" | "inspecting" | "ready" | "needs_media">>({});
  const [sceneEmptyReasons, setSceneEmptyReasons] = useState<Record<string, EmptySceneReason>>({});
  const [brokenPictureScenes, setBrokenPictureScenes] = useState<Record<string, true>>({});
  const [accountDisabled, setAccountDisabled] = useState(false);
  const [createFlowV2, setCreateFlowV2] = useState(() => isCreateFlowV2Enabled({
    search: typeof location !== "undefined" ? location.search : "",
    storage: typeof localStorage !== "undefined" ? localStorage : null
  }));
  const [v2PresetId, setV2PresetId] = useState<V2PresetId>("warm15");
  const [v2CaptionSets, setV2CaptionSets] = useState<Array<{ id: string; label: string; captions: string[] }>>([]);
  const [v2CaptionSetId, setV2CaptionSetId] = useState<string>();
  const [v2GeneratedCaptions, setV2GeneratedCaptions] = useState<string[]>([]);
  const [v2ReelStyle, setV2ReelStyle] = useState<ReelStylePreset>("clean");
  const [v2ClosingQuestion, setV2ClosingQuestion] = useState("");
  const [v2NarrationOn, setV2NarrationOn] = useState(false);
  const [v2VoiceOn, setV2VoiceOn] = useState(true);
  const [v2MusicOn, setV2MusicOn] = useState(true);
  const [connectorPrefs, setConnectorPrefs] = useState<Record<string, Partial<ConnectorRuntimeState>>>({
    own: { enabled: true, autoFill: true, connected: true },
    pexels: { enabled: true, autoFill: true },
    civitai: { enabled: true, autoFill: false },
    fal: { enabled: false, autoFill: false }
  });
  const createUploadV2 = useRef<HTMLInputElement>(null);
  const mediaTransition = useRef(0);
  const searchTransition = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);
  const candidatesRef = useRef<HTMLDivElement | null>(null);
  const leftEmptyQueue = useRef<Promise<void>>(Promise.resolve());
  const captionSetQueue = useRef<Promise<void>>(Promise.resolve());
  const [candidates, setCandidates] = useState<PexelsMatch[]>([]);
  const [civitaiCandidates, setCivitaiCandidates] = useState<CivitaiMatch[]>([]);
  const stockSearchQueryRef = useRef("");
  const civitaiSearchQueryRef = useRef("");
  const [civitaiSearchMediaType, setCivitaiSearchMediaType] = useState<"image" | "video">("image");
  const civitaiSearchContextRef = useRef<{ sceneId: string; query: string; orientation: "portrait" | "landscape"; mediaType: "image" | "video" } | undefined>(undefined);
  const [civitaiSettings, setCivitaiSettings] = useState<CivitaiSettingsView>();
  const [civitaiUsername, setCivitaiUsername] = useState("");
  const [civitaiSort, setCivitaiSort] = useState("Most Reactions");
  const [civitaiPeriod, setCivitaiPeriod] = useState("Month");
  const [civitaiNsfwLevel, setCivitaiNsfwLevel] = useState<CivitaiLevel>("None");
  const [civitaiCursor, setCivitaiCursor] = useState<string>();
  const [civitaiModelId, setCivitaiModelId] = useState<number>();
  const [civitaiLoadingMore, setCivitaiLoadingMore] = useState(false);
  const [civitaiSettingsBusy, setCivitaiSettingsBusy] = useState(false);
  const [civitaiCreatorsDraft, setCivitaiCreatorsDraft] = useState("");
  const [civitaiMinShortSide, setCivitaiMinShortSide] = useState(1080);
  const [civitaiVideosInAutoFill, setCivitaiVideosInAutoFill] = useState(false);
  const [musicHits, setMusicHits] = useState<MixkitMatch[]>([]);
  const [musicQuery, setMusicQuery] = useState("trendy");
  const [musicOpen, setMusicOpen] = useState(false);
  const [bpmDraft, setBpmDraft] = useState("");
  const [levelDraft, setLevelDraft] = useState(0.8);
  // Music saves run one at a time and only the newest one is sent, so a tempo
  // blur and a Remove bed click never carry the same base revision.
  const soundtrackSeq = useRef(0);
  const soundtrackWanted = useRef<{ seq: number; projectId: string; soundtrack: Soundtrack | null } | undefined>(undefined);
  const soundtrackQueue = useRef<Promise<boolean>>(Promise.resolve(true));

  const [voiceOpen, setVoiceOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [previewingId, setPreviewingId] = useState<number>();
  const [overlayCaption, setOverlayCaption] = useState("");
  const [sceneTab, setSceneTab] = useState<SceneTabId>("style");

  function handleTabKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = sceneTabs.findIndex((t) => t.id === sceneTab);
    let nextIndex = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % sceneTabs.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + sceneTabs.length) % sceneTabs.length;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = sceneTabs.length - 1;
    }
    const next = nextIndex >= 0 ? sceneTabs[nextIndex] : undefined;
    if (next) {
      e.preventDefault();
      e.stopPropagation();
      setSceneTab(next.id);
      const tabEl = document.getElementById("scene-tab-" + next.id);
      tabEl?.focus();
    }
  }
  const [ctaDraft, setCtaDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [status, setStatus] = useState("");
  const [falCredential, setFalCredential] = useState<FalCredentialView>();
  const [falUnavailable, setFalUnavailable] = useState(false);
  const [falKey, setFalKey] = useState("");
  const [falBusy, setFalBusy] = useState(false);
  const [falGenOpen, setFalGenOpen] = useState(false);
  const [falGenPrompt, setFalGenPrompt] = useState("");
  const [falGenJob, setFalGenJob] = useState<GenerationJobView>();
  const [falGenBusy, setFalGenBusy] = useState(false);
  const [falVideoOpen, setFalVideoOpen] = useState(false);
  const [falVideoPrompt, setFalVideoPrompt] = useState("");
  const [falVideoJob, setFalVideoJob] = useState<GenerationJobView>();
  const [falVideoBusy, setFalVideoBusy] = useState(false);
  const falVideoPollRef = useRef<string | undefined>(undefined);
  /** Photos to reel: pick stills, set the tempo, and build the beat cut. */
  const [photosToReelOpen, setPhotosToReelOpen] = useState(false);
  const [photosToReelFiles, setPhotosToReelFiles] = useState<File[]>([]);
  const [photosToReelBpm, setPhotosToReelBpm] = useState("");
  const [photosToReelPattern, setPhotosToReelPattern] = useState(PHOTOS_TO_REEL_PATTERN.join(","));
  const [photosToReelTitle, setPhotosToReelTitle] = useState(PHOTOS_TO_REEL_TITLE);
  const [photosToReelEndCard, setPhotosToReelEndCard] = useState("");
  const [photosToReelBusy, setPhotosToReelBusy] = useState(false);
  const photosToReelUpload = useRef<HTMLInputElement>(null);
  /** Reel setting: animate pool stills via existing FAL image-to-video (default off). */
  const [animateStills, setAnimateStills] = useState(false);
  const animateStillQueueRef = useRef<string[]>([]);
  const falGenPollRef = useRef<string | undefined>(undefined);
  const [pexelsCredential, setPexelsCredential] = useState<PexelsCredentialView>();
  const [pexelsUnavailable, setPexelsUnavailable] = useState(false);
  const [pexelsKey, setPexelsKey] = useState("");
  const [pexelsBusy, setPexelsBusy] = useState(false);
  const [civitaiCredential, setCivitaiCredential] = useState<CivitaiCredentialView>();
  const [civitaiUnavailable, setCivitaiUnavailable] = useState(false);
  const [civitaiKey, setCivitaiKey] = useState("");
  const [civitaiBusy, setCivitaiBusy] = useState(false);
  const [featureLock, setFeatureLock] = useState<FeatureLock>();
  /** Picture source the owner picked in the Create chat, remembered next time. */
  const [visualSource, setVisualSource] = useState<VisualSourceId | undefined>(
    () => readRememberedVisualSource()
  );
  /**
   * One honest picture of every media source. The header chips, the Create
   * chat answers and the storyboard fill all read this, so no copy can claim a
   * source the studio cannot reach right now.
   */
  const ownPictureCount = countStillFiles(pendingFiles)
    + Object.values(sceneMedia).filter((media) =>
      isReadyPictureMedia(media) && !media.attribution?.source
    ).length;
  const mediaSources = {
    ownCount: ownPictureCount,
    pexelsConnected: Boolean(pexelsCredential?.connected),
    pexelsUnavailable,
    civitaiConnected: Boolean(civitaiCredential?.connected),
    civitaiUnavailable,
    civitaiKeyless: Boolean(civitaiCredential && !civitaiCredential.connected),
    falConnected: Boolean(falCredential?.connected),
    falUnavailable
  };
  const sourceChips = mediaSourceChips(mediaSources);
  /** Answers the Create chat offers, built from the sources that work now. */
  const visualSources = visualSourceOptions({ ...mediaSources, remembered: visualSource });
  const briefSources: BriefVisualSources = {
    choices: visualSources.choices.map((choice) => choice.label),
    connected: visualSources.connected,
    hint: visualSources.hint
  };
  /** Connected and usable, not merely configured. */
  const pexelsReady = Boolean(pexelsCredential?.connected && !pexelsUnavailable);
  const falReady = Boolean(falCredential?.connected && !falUnavailable);
  const api = useMemo(() => new ApiClient(
    () => tokenRef.current,
    () => {
      void authSetup.gateway?.signOut()
        .catch(() => undefined)
        .finally(() => setStatus("Your session expired. Please sign in again."));
    }
  ), [authSetup.gateway]);
  const [conflict, setConflict] = useState<ProjectSnapshot>();
  const [conflictNotice, setConflictNotice] = useState<{ sceneId?: string; operation: string }>();
  const [jobId, setJobId] = useState("");
  const [outputFrame, setOutputFrame] = useState<"reel" | "desktop" | "both">("reel");
  const outputFrameRef = useRef(outputFrame);
  outputFrameRef.current = outputFrame;
  const [mixReel, setMixReel] = useState(false);
  const mixReelRef = useRef(mixReel);
  mixReelRef.current = mixReel;
  const [previewFrame, setPreviewFrame] = useState<"reel" | "desktop">("reel");
  const [frameJobs, setFrameJobs] = useState<Array<{ frame: "reel" | "desktop"; job_id: string }>>([]);
  const [frameDownloads, setFrameDownloads] = useState<Record<string, string>>({});
  const [renderKind, setRenderKind] = useState<"preview" | "final">("preview");
  const [progress, setProgress] = useState({ phase: "queued", percent: 0 });
  const [downloadUrl, setDownloadUrl] = useState("");
  const [previewRevision, setPreviewRevision] = useState<number>();
  const [previewMetadata, setPreviewMetadata] = useState<Record<string, string | number | boolean | null>>({});
  const upload = useRef<HTMLInputElement>(null);
  const audioUpload = useRef<HTMLInputElement>(null);
  const voiceUpload = useRef<HTMLInputElement>(null);
  const bedAudio = useRef<HTMLAudioElement | null>(null);
  const voiceAudio = useRef<HTMLAudioElement | null>(null);
  const previewAudio = useRef<HTMLAudioElement | null>(null);
  const recordStream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const recordChunks = useRef<Blob[]>([]);
  const importedProjectRef = useRef("");
  const importEditLock = useRef(false);
  const [pendingImportId, setPendingImportId] = useState(() => {
    if (typeof sessionStorage === "undefined") return "";
    const mirror = typeof localStorage === "undefined" ? undefined : localStorage;
    return rememberImportedProject(location.href, sessionStorage, mirror);
  });
  const partnerGalleryUrl = import.meta.env.VITE_PARTNER_GALLERY_URL?.trim();
  const partnerGalleryName = import.meta.env.VITE_PARTNER_GALLERY_NAME?.trim() || "Partner gallery";
  const previewRenderLabel = import.meta.env.VITE_RENDER_LABEL?.trim() || "720p preview";
  const renderLabel = renderKind === "final" ? "final export" : previewRenderLabel;
  const renderHeading = renderKind === "final" ? "Final export" : "Accurate preview";
  const downloadLabel = renderKind === "final" ? "Download export" : "Download preview";
  const previewIsDesktop = project?.brief.frame === "desktop"
    || (project?.brief.frame === "both" && previewFrame === "desktop");
  const renderFailedLabel = renderKind === "final"
    ? "Final export failed. Try again or keep editing."
    : "Accurate preview failed. Try again or keep editing.";
  const olderRenderNotice = renderKind === "final"
    ? "Older export. Regenerate after your edits."
    : "Older preview. Regenerate after your edits.";

  function openConflict(snapshot: ProjectSnapshot, notice: { sceneId?: string; operation: string }) {
    setConflict(snapshot);
    setConflictNotice(notice);
  }

  function dismissConflict() {
    setConflict(undefined);
    setConflictNotice(undefined);
  }

  function clearSessionState() {
    tokenRef.current = "";
    setToken("");
    setProject(undefined);
    setActiveSceneId("");
    setLivePlaying(false);
    setPreviewFrozen(false);
    setPlaySceneId("");
    setPlayTick(0);
    userPausedPreview.current = false;
    sceneClock.current = { startedAt: 0, elapsedAtPause: 0 };
    setDrafts([]);
    mediaTransition.current += 1;
    setSceneMedia({});
    setSceneProgress({});
    setSceneEmptyReasons({});
    searchAbort.current?.abort();
    setCandidates([]);
    setCivitaiCandidates([]);
    dismissConflict();
    setJobId("");
    setRenderKind("preview");
    setDownloadUrl("");
    setPreviewRevision(undefined);
    setPreviewMetadata({});
    setProgress({ phase: "queued", percent: 0 });
    setStatus("");
    setFalCredential(undefined);
    setFalUnavailable(false);
    setFalKey("");
    setFalBusy(false);
    setFalGenOpen(false);
    setFalGenPrompt("");
    setFalGenJob(undefined);
    setFalGenBusy(false);
    setFalVideoOpen(false);
    setFalVideoPrompt("");
    setFalVideoJob(undefined);
    setFalVideoBusy(false);
    setPexelsCredential(undefined);
    setPexelsUnavailable(false);
    setPexelsKey("");
    setPexelsBusy(false);
    setFeatureLock(undefined);
    setAwaitingEmail(false);
    setMusicHits([]);
    setMusicQuery("trendy");
    setMusicOpen(false);
    setPreviewingId(undefined);
    setOverlayCaption("");
    setPassword("");
    setConfirmPassword("");
    setDisplayName("");
    setSelfhostGate("checking");
    setStep("sign-in");
  }

  useEffect(() => {
    if (!authSetup.gateway) {
      setAuthReady(true);
      setStatus(authSetup.error?.message ?? "Sign-in is not configured for this deployment.");
      return;
    }
    const callbackError = authCallbackError(location.href);
    const expiredMessage = callbackError === "otp_expired" || callbackError === "access_denied"
      ? "That sign-in link was already used or expired. Request a new email."
      : "";
    let pendingExpired = expiredMessage;
    if (pendingExpired) {
      const cleaned = new URL(location.href);
      cleaned.searchParams.delete("error_code");
      cleaned.searchParams.delete("error");
      history.replaceState(null, "", `${cleaned.pathname}${cleaned.search}`);
    }
    return authSetup.gateway.subscribe((session) => {
      setAuthReady(true);
      if (!session) {
        clearSessionState();
        if (pendingExpired) {
          setStatus(pendingExpired);
          pendingExpired = "";
        }
        return;
      }
      tokenRef.current = session.accessToken;
      setToken(session.accessToken);
      const callback = new URL(location.href);
      if (callback.searchParams.has("code")) {
        callback.searchParams.delete("code");
        history.replaceState(null, "", `${callback.pathname}${callback.search}${callback.hash}`);
      }
      setStep((current) => current === "sign-in" ? "drafts" : current);
    });
  }, [authSetup.error, authSetup.gateway]);

  useEffect(() => {
    if (import.meta.env.VITE_SELFHOST_AUTH !== "1") return;
    if (!authReady || token || !authSetup.gateway?.setupNeeded) return;
    let cancelled = false;
    void authSetup.gateway.setupNeeded().then((needed) => {
      if (!cancelled) setSelfhostGate(needed ? "setup" : "login");
    }).catch(() => {
      if (!cancelled) {
        setSelfhostGate("login");
        setStatus("Could not check this install.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [authReady, token, authSetup.gateway]);

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  useEffect(() => {
    if (!intakeStored.current) return;
    localStorage.setItem("fengine-draft", draft);
  }, [draft]);
  useEffect(() => {
    if (!intakeStored.current) return;
    localStorage.setItem("fengine-brief-chat", JSON.stringify({ messages: briefChat, asked: briefAsked, composer }));
  }, [briefChat, briefAsked, composer]);
  useEffect(() => {
    const conversation = briefChat.some((message) => message.role === "user") ? draft : composer;
    const next = recommendVideoArchitecture([conversation, ...pendingFiles.map((file) => file.name)].filter(Boolean).join(" "));
    if (pendingFiles.length && next.media === "stock") next.media = "own";
    setArchitecture(next);
  }, [draft, composer, briefChat, pendingFiles]);
  useEffect(() => {
    // Attaching files shrinks the pane, so the newest line has to follow it down.
    briefChatPane.current?.scrollTo({ top: briefChatPane.current.scrollHeight });
  }, [briefChat, mediaLooking, pendingFiles.length]);
  /* On screens too short for the whole card, the thumbnail strip can land behind
     the pinned composer, and every new chat line pushes it down again. Following
     it down keeps the files and the composer in view together. */
  useEffect(() => {
    const card = createAttachments.current?.closest(".app-shell");
    if (card) card.scrollTo({ top: card.scrollHeight });
  }, [briefChat, mediaLooking, pendingFiles.length]);
  /* Thumbnails outlive a render, so an attached file drops its object URL as soon
     as it leaves the pending set, and the whole set frees on unmount. */
  useEffect(() => {
    const urls = pendingPreviewUrls.current;
    for (const [file, url] of urls) {
      if (pendingFiles.includes(file)) continue;
      URL.revokeObjectURL(url);
      urls.delete(file);
    }
  }, [pendingFiles]);
  useEffect(() => () => {
    for (const url of pendingPreviewUrls.current.values()) URL.revokeObjectURL(url);
    pendingPreviewUrls.current.clear();
  }, []);
  useEffect(() => {
    if (step !== "brief" || !pendingFiles.length || mediaLookLock.current) return;
    const last = briefChat[briefChat.length - 1];
    const waitingDrop = last?.text === DROP_OWN_MEDIA || briefNeedsMediaLook(briefDraftRef.current, 0);
    const mediaFirst = !briefChat.some((message) => message.role === "user");
    const onVisuals = last?.questionId === "visuals";
    if (!waitingDrop && !mediaFirst && !onVisuals) return;
    const userLine = onVisuals
      ? "Use my photos"
      : mediaFirst
        ? `I added ${pendingFiles.length} photo${pendingFiles.length === 1 ? "" : "s"}.`
        : undefined;
    void lookAtOwnMedia(userLine);
  }, [pendingFiles, step]);

  useEffect(() => {
    if (captionKeyRef.current === captionKey) return;
    const first = captionKeyRef.current === undefined;
    captionKeyRef.current = captionKey;
    if (first || !photoNotes.some(Boolean)) return;
    // A different set of photos means the old descriptions no longer line up,
    // so they go, and a turned-on toggle reads the new set (free from cache).
    setPhotoNotes([]);
    if (describePhotos && !captionBusy) void describeMyPhotos(true);
  }, [captionKey]);
  useEffect(() => {
    if (!token) return;
    void loadFalCredential();
    void loadPexelsCredential();
    void loadCivitaiCredential();
    void loadCivitaiSettings();
  }, [token]);

  useEffect(() => {
    const syncFlowFlag = () => {
      setCreateFlowV2(isCreateFlowV2Enabled({
        search: location.search,
        storage: localStorage
      }));
    };
    syncFlowFlag();
    window.addEventListener("popstate", syncFlowFlag);
    return () => window.removeEventListener("popstate", syncFlowFlag);
  }, []);

  useEffect(() => {
    if (!civitaiCredential || civitaiCredential.connected) return;
    if (civitaiSettings && civitaiLevelOrder.indexOf(civitaiSettings.max_nsfw_level) > 1) {
      setCivitaiNsfwLevel("Soft");
    }
  }, [civitaiCredential?.connected, civitaiSettings?.max_nsfw_level]);

  useEffect(() => {
    if (step !== "settings") {
      setFalKey("");
      setPexelsKey("");
      setCivitaiKey("");
    }
  }, [step]);

  useEffect(() => {
    const pendingId = rememberImportedProject(location.href, sessionStorage, localStorage);
    setPendingImportId(pendingId);
    if (!token) {
      if (pendingId && authReady) {
        setStatus("Sign in to open the imported draft.");
      }
      return;
    }
    if (!isImportedProjectId(pendingId) || importedProjectRef.current === pendingId) return;
    importedProjectRef.current = pendingId;
    importEditLock.current = true;
    void openDraft(pendingId).then((opened) => {
      if (!opened || importedProjectRef.current !== pendingId) {
        if (importedProjectRef.current === pendingId) importEditLock.current = false;
        return;
      }
      clearImportedProject(sessionStorage, localStorage);
      setPendingImportId("");
      const url = new URL(location.href);
      url.searchParams.delete("project");
      history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    });
  }, [token, authReady]);

  useEffect(() => {
    if (step !== "drafts" || !token) return;
    let cancelled = false;
    setDraftsLoading(true);
    void api.listProjects()
      .then(({ projects }) => {
        if (!cancelled) {
          setAccountDisabled(false);
          setDrafts(projects);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          if (error instanceof ApiResponseError && error.status === 403) {
            setAccountDisabled(true);
            setStatus("This account does not have studio access yet. The beta may be full.");
            return;
          }
          setAccountDisabled(false);
          setStatus("Drafts could not be loaded.");
        }
      })
      .finally(() => {
        if (!cancelled) setDraftsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, step, token]);

  useEffect(() => {
    if (step !== "editor" || !project || !Object.values(sceneMedia).some(({ state }) =>
      state === "admitted" || state === "inspecting" || state === "quarantined")) return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const views = await loadSceneMediaViews(api, project);
        if (cancelled) return;
        setSceneMedia(views);
        if (Object.values(views).some(({ state }) =>
          state === "admitted" || state === "inspecting" || state === "quarantined")) {
          timeout = setTimeout(() => void refresh(), 1_000);
        }
      } catch {
        if (!cancelled) setStatus("Media processing status could not be refreshed.");
      }
    };
    timeout = setTimeout(() => void refresh(), 1_000);
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [api, project, sceneMedia, step]);

  async function magicLink() {
    if (!authSetup.gateway) return;
    setAuthBusy(true);
    try {
      await authSetup.gateway.sendMagicLink(email);
      if (import.meta.env.DEV || import.meta.env.VITE_ALLOW_DEMO_AUTH === "1") {
        setStatus("");
        setAwaitingEmail(false);
      } else {
        setAwaitingEmail(true);
        setStatus("Check your email and open the link. It should return to this studio.");
      }
    } catch {
      setStatus("Sign-in link could not be sent.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function googleSignIn() {
    if (!authSetup.gateway) return;
    setAuthBusy(true);
    try {
      await authSetup.gateway.signInWithGoogle();
    } catch {
      setStatus("Google sign-in could not be started.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function setupOwner() {
    if (!authSetup.gateway?.setupAccount) return;
    if (password !== confirmPassword) {
      setStatus("Passwords do not match.");
      return;
    }
    setAuthBusy(true);
    try {
      await authSetup.gateway.setupAccount(email, password, displayName);
      setStatus("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not create the owner account.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function passwordSignIn() {
    if (!authSetup.gateway?.signInWithPassword) return;
    setAuthBusy(true);
    try {
      await authSetup.gateway.signInWithPassword(email, password);
      setStatus("");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Email or password was rejected.");
    } finally {
      setAuthBusy(false);
    }
  }

  function planFromChat(): VideoArchitecture {
    const conversation = briefDraftRef.current;
    const plan = recommendVideoArchitecture([conversation, ...pendingFiles.map((file) => file.name)].filter(Boolean).join(" "));
    if (pendingFiles.length && plan.media === "stock") plan.media = "own";
    return plan;
  }

  function briefForStoryboard(): ProjectSnapshot["brief"] {
    const plan = planFromChat();
    return {
      // Every line the owner wrote, then what the photos themselves show.
      purpose: briefPurposeFromChat(briefDraftRef.current, pendingFiles.length, photoNotes),
      audience: plan.audience,
      tone: `${plan.tone}, ${plan.pace}`,
      architecture: plan,
      ...(mediaGlance ? { media_glance: mediaGlance } : {}),
      frame: outputFrameRef.current,
      ...(mixReelRef.current ? { mix: true as const } : {})
    };
  }

  /**
   * The source a chat answer picked, from the last answer line. Only labels the
   * chat actually offered count, so typing the topic can never pick a source.
   */
  function visualSourceFromLine(text: string): VisualSourceId | undefined {
    const lines = text.split("\n").map((line) => line.trim());
    for (const line of [...lines].reverse()) {
      const match = visualSources.choices.find((choice) => choice.label === line);
      if (match) return match.id;
    }
    return undefined;
  }

  /** Remember the picked source: the next Create chats lead with it. */
  function rememberPickedSource(label: string) {
    const match = visualSources.choices.find((choice) => choice.label === label);
    if (!match) return;
    setVisualSource(match.id);
    rememberVisualSource(match.id);
  }

  /** The external sources that can share a mixed storyboard, named for the chat. */
  function mixFillSources(): string {
    // Civitai is left out: it lends references, not scene-ready media.
    return visualSources.choices
      .filter((pick) => pick.id === "pexels" || pick.id === "fal")
      .map((pick) => pick.name)
      .join(" and ");
  }

  /** Ask for the photos that make a mix real instead of filling from stock alone. */
  function mixPhotoAsk(): string {
    const rest = mixFillSources();
    return rest
      ? `Add the photos you want to mix, one per scene; ${rest} can fill the rest.`
      : "Add the photos you want to mix, one per scene.";
  }

  /** Honest next step when the storyboard was not filled automatically. */
  function ownMediaStatus(choice: VisualSourceId | undefined): string {
    if (choice === "civitai") {
      return pexelsReady
        ? "Storyboard ready. Civitai images are references: pick one per scene, or search Pexels."
        : "Storyboard ready. Civitai images are references: pick one per scene, or add your own photos.";
    }
    if (choice === "fal") {
      return "Storyboard ready. Make AI images scene by scene with your FAL key; each one shows its price first.";
    }
    if (choice === "mix") {
      // The mix answer was offered before the photos were added, so ask for
      // them instead of quietly filling every scene from the external source.
      return `Storyboard ready. ${mixPhotoAsk()}`;
    }
    if (choice === "own") {
      return pexelsReady
        ? "Storyboard ready. Add your own photos for each scene, or search Pexels."
        : "Storyboard ready. Add your own photos for each scene.";
    }
    return pexelsReady
      ? "Storyboard ready. Add your own photos or search Pexels for each scene."
      : "Storyboard ready. Add your own photos; any other source needs a key in Settings first.";
  }

  async function lookAtOwnMedia(userLine?: string) {
    const files = pendingFiles;
    if (mediaLookLock.current || files.length === 0) return;
    const key = files.map((file) => `${file.name}:${file.size}:${file.lastModified}`).join("|");
    if (mediaLookKey.current === key && /\bI looked at\b/i.test(briefDraftRef.current)) return;
    mediaLookLock.current = true;
    mediaLookKey.current = key;
    setMediaLooking(true);
    if (userLine) {
      const conversation = [briefDraftRef.current, userLine].filter(Boolean).join("\n").slice(0, 2000);
      briefDraftRef.current = conversation;
      setDraft(conversation);
      // Dropping photos on the pictures question is an "use my photos" answer.
      rememberPickedSource(userLine);
    }
    setBriefChat((chat) => {
      const withUser: BriefChatMessage[] = userLine ? [...chat, { role: "user", text: userLine }] : chat;
      if (withUser[withUser.length - 1]?.text === LOOKING_AT_MEDIA) return withUser;
      return [...withUser, { role: "assistant", text: LOOKING_AT_MEDIA }];
    });
    try {
      const glances = await Promise.all(files.slice(0, 8).map((file) => glanceLocalMedia(file)));
      setMediaGlance(aggregateMediaGlance(glances));
      const notes = mediaNotesFromGlances(glances);
      const asked = briefAskedRef.current;
      const nextDraft = [briefDraftRef.current, notes].filter(Boolean).join("\n").slice(0, 2000);
      briefDraftRef.current = nextDraft;
      setDraft(nextDraft);
      const next = nextBriefQuestion(nextDraft, true, asked, briefSources);
      setBriefChat((chat) => {
        const stripped = chat.filter((message) => message.text !== LOOKING_AT_MEDIA);
        const withNotes: BriefChatMessage[] = [...stripped, { role: "assistant", text: notes }];
        if (!next) return [...withNotes, { role: "assistant", text: briefReadyMessage(nextDraft, briefSources, files.length) }];
        return [...withNotes, {
          role: "assistant",
          text: next.prompt,
          questionId: next.id,
          choices: [MAKE_STORYBOARD_NOW, ...next.choices]
        }];
      });
      if (next) setBriefAsked((current) => current.includes(next.id) ? current : [...current, next.id]);
      else void continueToStoryboard();
    } finally {
      mediaLookLock.current = false;
      setMediaLooking(false);
    }
  }

  /**
   * Reads the photos with the owner's own FAL key, one time, after the price is
   * confirmed. Nothing leaves the browser unless the toggle was turned on, and a
   * photo that was already described is served from the cache instead of read
   * again.
   */
  async function describeMyPhotos(alreadyConfirmed = false) {
    const photos = pendingFiles.filter((file) => !file.type.startsWith("video/"));
    if (captionBusy || !falCredential?.connected || falUnavailable) return;
    if (!photos.length) {
      setStatus("Drop a few photos first, then I can describe them.");
      return;
    }
    if (photos.length > CAPTION_MAX_PHOTOS) {
      setStatus(`Describe up to ${CAPTION_MAX_PHOTOS} photos at a time. Remove ${photos.length - CAPTION_MAX_PHOTOS} and try again.`);
      return;
    }
    if (!alreadyConfirmed && !window.confirm(photoCaptionConfirmText(photos.length))) return;
    setCaptionBusy(true);
    setStatus("Describing your photos with your FAL key…");
    try {
      const prepared: Array<{ index: number; photo: CaptionedPhoto }> = [];
      for (const [index, file] of pendingFiles.entries()) {
        if (file.type.startsWith("video/")) continue;
        const photo = await captionPhotoLocally(file);
        if (photo) prepared.push({ index, photo });
      }
      const missing = prepared.filter((item) => !captionCache.current.has(item.photo.hash));
      // Already described photos cost nothing, so only the new ones are sent.
      if (missing.length) {
        const read = await api.describePhotos(missing.map((item) => ({ hash: item.photo.hash, image: item.photo.image })));
        for (const item of read.captions) {
          const caption = item.caption.replace(/\s+/gu, " ").trim();
          if (caption) captionCache.current.set(item.hash, caption);
        }
      }
      const described = photoNotesFromCaptions({
        captions: prepared.map((item) => ({ caption: captionCache.current.get(item.photo.hash) ?? "" }))
      });
      // One note per file, so a photo keeps its own description even when clips
      // sit between the pictures.
      const notes = pendingFiles.map(() => "");
      prepared.forEach((item, slot) => { notes[item.index] = described[slot] ?? ""; });
      setPhotoNotes(notes);
      const read = notes.filter(Boolean);
      if (!read.length) {
        setStatus("Your photos could not be described. Nothing else changed, so you can still make the storyboard.");
        return;
      }
      setBriefChat((chat) => [...chat, {
        role: "assistant",
        text: `Your photos show: ${read.slice(0, 6).join(" ")}`
      }]);
      setStatus("Photo details added to your brief.");
    } catch (error) {
      const detail = error instanceof ApiResponseError
        ? (typeof error.body.message === "string" ? error.body.message : error.type)
        : undefined;
      setStatus(detail
        ? `Photo descriptions are unavailable right now (${detail}). You can still make the storyboard.`
        : "Photo descriptions are unavailable right now. You can still make the storyboard.");
    } finally {
      setCaptionBusy(false);
    }
  }

  /** The toggle never turns on without the price confirmation. */
  function toggleDescribePhotos() {
    if (describePhotos) {
      setDescribePhotos(false);
      return;
    }
    if (!falCredential?.connected || falUnavailable) {
      showFalLock();
      return;
    }
    const photos = pendingFiles.filter((file) => !file.type.startsWith("video/"));
    if (!photos.length) {
      setStatus("Drop a few photos first, then turn on photo descriptions.");
      return;
    }
    if (!window.confirm(photoCaptionConfirmText(photos.length))) return;
    setDescribePhotos(true);
    void describeMyPhotos(true);
  }

  /** One-line create path for the v2 flow: no follow-up questions. */
  function sendCreateFlowV2() {
    const trimmed = composer.trim();
    if (!trimmed && !pendingFiles.length) return;
    const preset = V2_PRESETS.find((item) => item.id === v2PresetId) ?? V2_PRESETS[0]!;
    const purpose = purposeWithPreset(trimmed || `I added ${pendingFiles.length} photo${pendingFiles.length === 1 ? "" : "s"}.`, preset);
    keepIntake();
    setComposer("");
    briefDraftRef.current = purpose;
    setDraft(purpose);
    setBriefChat([{ role: "user", text: trimmed || purpose }, { role: "assistant", text: briefReadyMessage(purpose, briefSources, pendingFiles.length) }]);
    setV2CaptionSets([]);
    setV2CaptionSetId(undefined);
    setV2GeneratedCaptions([]);
    void continueToStoryboard();
  }

  function sendBrief(text: string) {
    const trimmed = text.trim();
    if (!trimmed && !pendingFiles.length) return;
    keepIntake();
    // The first choice after an upload never waits for the remaining questions.
    if (trimmed === MAKE_STORYBOARD_NOW) {
      setComposer("");
      setBriefChat((current) => [...current, { role: "user", text: trimmed }]);
      void continueToStoryboard();
      return;
    }
    const said = trimmed || `I added ${pendingFiles.length} photo${pendingFiles.length === 1 ? "" : "s"}.`;
    // A source answer is also the owner's choice for the storyboard fill.
    if (trimmed) rememberPickedSource(trimmed);
    const continuing = briefChat.some((message) => message.role === "user");
    const conversation = (continuing ? [draft, said] : [said]).filter(Boolean).join("\n").slice(0, 2000);
    const user = { role: "user" as const, text: said };
    setComposer("");
    briefDraftRef.current = conversation;
    setDraft(conversation);
    if (briefNeedsMediaLook(conversation, pendingFiles.length)) {
      // A mix answer without photos asks for them instead of filling from stock.
      const ask = visualSourceFromLine(briefDraftRef.current) === "mix" ? mixPhotoAsk() : DROP_OWN_MEDIA;
      setBriefChat((current) => [...current, user, { role: "assistant", text: ask }]);
      return;
    }
    if (briefShouldGlance(conversation, pendingFiles.length)) {
      setBriefChat((current) => [...current, user]);
      void lookAtOwnMedia();
      return;
    }
    const next = nextBriefQuestion(conversation, pendingFiles.length > 0, briefAsked, briefSources);
    if (!next) {
      setBriefChat((current) => {
        const last = current[current.length - 1];
        if (last && isBriefReadyMessage(last.text)) return [...current, user];
        return [...current, user, { role: "assistant", text: briefReadyMessage(conversation, briefSources, pendingFiles.length) }];
      });
      void continueToStoryboard();
      return;
    }
    setBriefAsked((asked) => asked.includes(next.id) ? asked : [...asked, next.id]);
    setBriefChat((current) => [...current, user, { role: "assistant", text: next.prompt, questionId: next.id, choices: next.choices }]);
  }

  async function continueToStoryboard() {
    if (busy || storyboardLock.current) return;
    const brief = briefForStoryboard();
    if (!brief.purpose) return;
    const plan = planFromChat();
    // The answer the chat got decides the fill, not a guess about Pexels.
    const choice = visualSourceFromLine(briefDraftRef.current);
    storyboardLock.current = true;
    mediaTransition.current += 1;
    setSceneMedia({});
    setSceneProgress({});
    setBusy(true);
    setArchitecture(plan);
    setStatus("Making your storyboard…");
    try {
      if (storyboardProjectAction(importEditLock.current, importedProjectRef.current) === "reuse") {
        const importedId = importedProjectRef.current;
        try {
          const { project: imported } = await api.getProject(importedId);
          const opened = await maybeAttachSpokenVoice(imported);
          setProject(opened);
          localStorage.setItem("fengine-project", opened.id);
          forgetIntake();
          if (!opened.scenes.length) {
            await buildStoryboard(opened, plan, choice);
          } else {
            try {
              setSceneMedia(await loadSceneMediaViews(api, opened));
            } catch {
              setStatus("Draft media details could not be loaded.");
            }
            setActiveSceneId(opened.scenes[0]?.id ?? "");
            setStep("editor");
            if (spokenNarrationReady(opened)) setStatus("");
          }
        } catch {
          setStatus("Draft could not be opened.");
        }
        return;
      }
      // Create spine → reel module generate → existing storyboard editor/export.
      const mediaSourcePref = mediaPrefFromPlan(plan, {
        hasOwn: pendingFiles.length > 0,
        pexelsConnected: pexelsReady,
        falConnected: falReady,
        choice
      });
      const wantAnimateStills = animateStills
        && falReady
        && countStillFiles(pendingFiles) > 0;
      const v2Preset = V2_PRESETS.find((item) => item.id === v2PresetId) ?? V2_PRESETS[0]!;
      const { craft } = await generateReelSession(api, {
        purpose: brief.purpose,
        skipPool: pendingFiles.length === 0,
        poolItems: pendingFiles.map((file, index) => ({
          id: `local-${index}-${file.name}`,
          kind: file.type.startsWith("video/") ? "video" as const : "image" as const,
          score: Math.max(0, 1 - index * 0.01),
          label: file.name
        })),
        mediaSourcePref,
        durationSeconds: createFlowV2 ? presetArchitectureDuration(v2Preset) : plan.durationSeconds,
        animateStills: wantAnimateStills
      });
      const current = await materializeReelProject(craft, brief);
      await hydrateReelEditor(current, plan, {
        animateStills: craft.animateStills === true || wantAnimateStills,
        choice
      });
      // The storyboard exists now, so this intake is finished for good.
      forgetIntake();
    } catch (error) {
      const detail = error instanceof ApiResponseError
        ? (typeof error.body.message === "string" ? error.body.message : error.type)
        : error instanceof Error ? error.message : undefined;
      setStatus(detail
        ? `Your storyboard could not be made (${detail}). Please try again.`
        : "Your storyboard could not be made. Please try again.");
    } finally {
      storyboardLock.current = false;
      setBusy(false);
    }
  }

  /** Land reel craft on a real project (catalog media ids stripped). */
  async function materializeReelProject(
    craft: ReelCraftPayload,
    brief: ProjectSnapshot["brief"]
  ): Promise<ProjectSnapshot> {
    const projectBrief = projectBriefFromReelCraft(craft, brief);
    const body = await api.request<{ project: ProjectSnapshot }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(projectBrief)
    });
    let updated = body.project;
    updated = await api.command(updated.id, updated.revision, "select_concept", {
      concept_id: craft.conceptId,
      architecture: craft.architecture,
      ...(projectBrief.media_glance ? { media_glance: projectBrief.media_glance } : {})
    });
    updated = await api.command(updated.id, updated.revision, "replace_storyboard", {
      // A photo the plan left without words still gets its own description.
      scenes: withPhotoCaptions(scenesFromReelCraft(craft), photoNotes, brief.purpose)
    });
    updated = await maybeAttachSpokenVoice(updated);
    setSceneMedia({});
    applyProject(updated);
    setActiveSceneId(updated.scenes[0]?.id ?? "");
    setDraft(updated.brief.purpose);
    if (updated.brief.architecture) setArchitecture(updated.brief.architecture);
    if (updated.brief.media_glance) setMediaGlance(updated.brief.media_glance);
    localStorage.setItem("fengine-project", updated.id);
    dismissConflict();
    return updated;
  }

  /**
   * Puts every dropped file on its own scene. The plan already grew to hold one
   * scene per photo, so a file only stays out when the storyboard is full, and
   * the owner is told how many did not fit instead of losing them quietly.
   */
  async function admitPendingFiles(current: ProjectSnapshot): Promise<void> {
    if (!pendingFiles.length) return;
    setStatus("Uploading your media…");
    const files = pendingFiles;
    setPendingFiles([]);
    let unplaced = 0;
    const dropped: string[] = [];
    let sceneIndex = 0;
    for (const file of files) {
      if (!isPictureMediaType(file.type)) {
        dropped.push(file.name || "audio file");
        continue;
      }
      const scene = current.scenes[sceneIndex];
      sceneIndex += 1;
      if (!scene) {
        unplaced += 1;
        continue;
      }
      await admitFile(file, scene.id, current);
    }
    if (dropped.length && unplaced > 0) {
      setStatus(`${dropped[0]} was not a picture. ${unplaced} file${unplaced === 1 ? "" : "s"} also stayed out: a storyboard holds ${current.scenes.length} scenes.`);
    } else if (dropped.length) {
      setStatus(`${dropped[0]} was not added as a picture${dropped.length > 1 ? ` (and ${dropped.length - 1} more)` : ""}.`);
    } else if (unplaced > 0) {
      setStatus(`${unplaced} of ${files.length} files stayed out: a storyboard holds ${current.scenes.length} scenes. Delete a scene and add them again.`);
    }
  }

  /** Editor + own-media admit or stock fill, same polish path as before. */
  async function hydrateReelEditor(
    current: ProjectSnapshot,
    plan: VideoArchitecture,
    options: { animateStills?: boolean; choice?: VisualSourceId } = {}
  ) {
    setStep("editor");
    const pendingCount = pendingFiles.length;
    if (pendingCount) {
      await admitPendingFiles(current);
      current = (await api.getProject(current.id)).project;
      applyProject(current);
    }
    // V2: own files only, empty scenes get one-tap actions (no auto stock fill).
    if (createFlowV2) {
      const latest = projectRef.current ?? current;
      setStatus(v2StoryboardStatusLine(
        latest.scenes.length,
        latest.scenes.filter((scene) => Boolean(scene.media_id)).length,
        voiceStatus
      ));
      afterCreateFlowV2Storyboard(latest);
      return;
    }
    // Own, Civitai, FAL and mix answers keep their guidance line, then the same
    // fill path runs: own library, free Pexels stock, then opted-in Civitai videos.
    // Civitai images stay references; FAL stays behind per-scene price and confirm.
    const sourceLed = plan.media === "own"
      || options.choice === "own"
      || options.choice === "civitai"
      || options.choice === "fal"
      || options.choice === "mix";
    if (sourceLed) {
      setStatus(ownMediaStatus(options.choice));
      if (options.animateStills) {
        setStatus("Turn photos into motion is on. Drop photos on scenes, then use Animate this image (your FAL key).");
      }
      try {
        await fillEmptyScenesNow(current, { quiet: true });
      } catch {
        // The guidance above already says what to do next.
      }
      if (options.animateStills) await beginAnimateStillsQueue(current.id);
      return;
    }
    try {
      await fillEmptyScenesNow(current);
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.type : undefined;
      setStatus(type === "pexels_not_connected"
        ? "Storyboard ready. Connect Pexels in Settings, or add your own photos."
        : "Storyboard ready. Pexels videos could not be matched yet. Add your own photos or try Settings.");
    }
    if (options.animateStills) await beginAnimateStillsQueue(current.id);
  }

  /** Sequential FAL image-to-video for ready photos, price first, then confirm (one at a time). */
  async function beginAnimateStillsQueue(projectId: string) {
    if (!falCredential?.connected || falUnavailable) {
      setStatus("Turning photos into motion needs FAL connected in Settings (your key).");
      return;
    }
    let snapshot: ProjectSnapshot;
    try {
      const found = await api.getProject(projectId);
      snapshot = found.project;
      setProject(snapshot);
    } catch {
      setStatus("Turn photos into motion · the draft could not be reloaded.");
      return;
    }
    let views: Record<string, SceneMediaView>;
    try {
      views = await loadSceneMediaViews(api, snapshot);
    } catch {
      setStatus("Turn photos into motion · media details could not be loaded.");
      return;
    }
    setSceneMedia(views);
    const stillIds = snapshot.scenes
      .filter((scene) => isReadyStillMedia(scene.media_id ? views[scene.media_id] : undefined))
      .map((scene) => scene.id);
    if (!stillIds.length) {
      setStatus("Turn photos into motion is on, but no ready photos were added.");
      return;
    }
    animateStillQueueRef.current = stillIds;
    const first = snapshot.scenes.find((scene) => scene.id === stillIds[0]);
    if (!first) return;
    setActiveSceneId(first.id);
    setStatus(`Turn photos into motion · 1 of ${stillIds.length}. Check the FAL price first (your key).`);
    openFalAnimate(first, { autoQuote: true });
  }

  function advanceAnimateStillQueue() {
    const queue = animateStillQueueRef.current;
    if (!queue.length) return;
    const rest = queue.slice(1);
    animateStillQueueRef.current = rest;
    if (!rest.length) {
      setStatus("Finished turning photos into motion. Review the storyboard, then Export video.");
      return;
    }
    const next = project?.scenes.find((scene) => scene.id === rest[0]);
    if (!next) {
      animateStillQueueRef.current = [];
      return;
    }
    setActiveSceneId(next.id);
    setStatus(`Turn photos into motion · ${rest.length} photo(s) left. Check the FAL price first (your key).`);
    openFalAnimate(next, { autoQuote: true });
  }

  async function buildStoryboard(
    snapshot: ProjectSnapshot,
    plan: VideoArchitecture,
    choice?: VisualSourceId
  ) {
    let current = snapshot;
    if (!current.scenes.length) {
      current = await api.command(current.id, current.revision, "select_concept", {
        concept_id: conceptIdForArchitecture(plan),
        architecture: plan,
        ...(mediaGlance ? { media_glance: mediaGlance } : {})
      });
    }
    current = await maybeAttachSpokenVoice(current);
    applyProject(current);
    setActiveSceneId(current.scenes[0]?.id ?? "");
    if (current.brief.voiceover?.media_id) {
      try {
        const views = await loadSceneMediaViews(api, current);
        setSceneMedia((existing) => ({ ...existing, ...views }));
      } catch {
        if (spokenNarrationReady(current)) setStatus("Draft media details could not be loaded.");
      }
    }
    setStep("editor");
    if (pendingFiles.length) {
      await admitPendingFiles(current);
      current = (await api.getProject(current.id)).project;
      applyProject(current);
    }
    // V2 leaves empty scenes for one-tap actions; own files already attached above.
    if (createFlowV2) {
      const latest = projectRef.current ?? current;
      setStatus(v2StoryboardStatusLine(
        latest.scenes.length,
        latest.scenes.filter((scene) => Boolean(scene.media_id)).length,
        voiceStatus
      ));
      afterCreateFlowV2Storyboard(latest);
      return;
    }
    // Own, Civitai, FAL and mix keep their status line, then free stock can fill
    // whatever the uploads left empty. Civitai images stay references only.
    if (plan.media === "own" || choice === "own" || choice === "civitai" || choice === "fal" || choice === "mix") {
      setStatus(ownMediaStatus(choice));
      try {
        await fillEmptyScenesNow(current, { quiet: true });
      } catch {
        // The guidance above already says what to do next.
      }
      return;
    }
    try {
      await fillEmptyScenesNow(current);
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.type : undefined;
      setStatus(type === "pexels_not_connected"
        ? "Storyboard ready. Connect your Pexels API key in Settings, or upload your own media."
        : "Storyboard ready. Licensed media could not be matched yet. Upload your own or try Settings.");
    }
  }

  /** Preview-first: offer caption sets when needed, then play the live cut. */
  function afterCreateFlowV2Storyboard(snapshot: ProjectSnapshot) {
    const captions = snapshot.scenes.map((scene) => scene.caption);
    setV2GeneratedCaptions(captions);
    const unique = new Set(captions.map((text) => text.trim().toLocaleLowerCase()).filter(Boolean));
    if (unique.size < snapshot.scenes.length) {
      setV2CaptionSets(generateCaptionSets(snapshot.scenes.length));
    } else {
      setV2CaptionSets(generateCaptionSets(snapshot.scenes.length));
    }
    window.setTimeout(() => {
      void playLivePreview();
    }, 0);
  }

  /**
   * Applies a caption set one scene at a time. Each update reads the revision
   * the previous response returned, so every caption in the set is saved.
   */
  async function applyV2CaptionSet(setId: string) {
    const projectId = projectRef.current?.id;
    const set = v2CaptionSets.find((item) => item.id === setId);
    if (!projectId || !set) return;
    const generated = v2GeneratedCaptions;
    setV2CaptionSetId(setId);
    const run = captionSetQueue.current.then(async () => {
      const current = projectRef.current;
      if (!current || current.id !== projectId) return;
      const targets = applyCaptionSet(current.scenes, set.captions, generated).filter((target) =>
        current.scenes.some((scene) => scene.id === target.id && scene.caption !== target.caption));
      if (!targets.length) return;
      setStatus("Saving…");
      for (const target of targets) {
        if (await saveSceneCaption(projectId, target.id, target.caption, generated)) continue;
        setStatus("Scene changes could not be saved.");
        return;
      }
      if (projectRef.current?.id === projectId) setStatus("✓ All changes saved");
    });
    captionSetQueue.current = run.catch(() => undefined);
  }

  /**
   * Writes one caption at the newest revision. A 409 here is another studio save
   * landing first, so it adopts that snapshot and tries again instead of asking
   * the owner to resolve a conflict.
   */
  async function saveSceneCaption(
    projectId: string,
    sceneId: string,
    caption: string,
    generated: readonly string[]
  ): Promise<boolean> {
    for (let attempt = 0; attempt < CAPTION_SET_SAVE_ATTEMPTS; attempt += 1) {
      const current = projectRef.current;
      if (!current || current.id !== projectId) return true;
      const scene = current.scenes.find(({ id }) => id === sceneId);
      if (!scene) return true;
      // Keep owner spelling: text typed in the meantime stays as it is.
      const wanted = applyCaptionSet([scene], [caption], generated)[0]?.caption;
      if (!wanted || wanted === scene.caption) return true;
      const next = { ...scene, caption: wanted, caption_cues: undefined };
      try {
        const updated = await api.command(current.id, current.revision, "update_scene", { scene: next });
        applyProject(updated);
        return true;
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 409) return false;
        const snapshot = error.body.authoritative_snapshot;
        if (snapshot && typeof snapshot === "object") {
          applyProject(snapshot as unknown as ProjectSnapshot);
        }
      }
    }
    return false;
  }

  function connectorViews() {
    return pictureConnectors(connectorRegistry.list(), {
      ...connectorPrefs,
      own: { ...connectorPrefs.own, connected: true },
      pexels: {
        ...connectorPrefs.pexels,
        connected: Boolean(pexelsCredential?.connected) && !pexelsUnavailable
      },
      civitai: {
        ...connectorPrefs.civitai,
        connected: !civitaiUnavailable
      },
      fal: {
        ...connectorPrefs.fal,
        connected: Boolean(falCredential?.connected) && !falUnavailable,
        autoFill: connectorPrefs.fal?.autoFill === true
      }
    });
  }

  async function handleV2SceneAction(sceneId: string, action: ScenePictureAction) {
    if (!project) return;
    const target = project.scenes.find((item) => item.id === sceneId);
    if (target && isCardSceneKind(sceneKindOf(target))) return;
    if (action.kind === "leave_empty") {
      setSceneEmptyReasons((current) => ({ ...current, [sceneId]: "owner_left_empty" }));
      clearSceneSearchProgress(sceneId);
      markSceneLeftEmpty(sceneId);
      setStatus("Saving…");
      persistSceneLeftEmpty(sceneId);
      return;
    }
    const connector = action.connector;
    if (connector.id === "own") {
      upload.current?.click();
      return;
    }
    if (connector.id === "pexels") {
      if (!pexelsCredential?.connected) {
        setStatus(connector.unlockHint);
        return;
      }
      await searchStock(sceneId);
      return;
    }
    if (connector.id === "civitai") {
      if (civitaiUnavailable) {
        setStatus(connector.unlockHint);
        return;
      }
      await searchCivitai(sceneId, "image");
      return;
    }
    if (connector.id === "fal") {
      const scene = project.scenes.find((item) => item.id === sceneId);
      if (scene) openFalGenerate(scene);
    }
  }

  async function openDraft(projectId: string): Promise<boolean> {
    const transition = ++mediaTransition.current;
    setSceneMedia({});
    setStatus("Opening draft…");
    try {
      const found = await api.getProject(projectId);
      setVoiceStatus(found.voice_status);
      const opened = await maybeAttachSpokenVoice(found.project);
      if (transition !== mediaTransition.current) return false;
      setProject(opened);
      setActiveSceneId(opened.scenes[0]?.id ?? "");
      localStorage.setItem("fengine-project", opened.id);
      setDraft(opened.brief.purpose);
      if (opened.brief.architecture) setArchitecture(opened.brief.architecture);
      if (opened.brief.media_glance) setMediaGlance(opened.brief.media_glance);
      if (!opened.scenes.length) {
        const plan = opened.brief.architecture ?? recommendVideoArchitecture(opened.brief.purpose);
        setArchitecture(plan);
        setBusy(true);
        try {
          await buildStoryboard(opened, plan);
        } catch {
          setStatus("Your storyboard could not be created. Please try again.");
        } finally {
          setBusy(false);
        }
        return true;
      }
      let hydrationFailed = false;
      try {
        const views = await loadSceneMediaViews(api, opened);
        if (transition !== mediaTransition.current) return false;
        setSceneMedia(views);
      } catch {
        hydrationFailed = true;
      }
      if (transition !== mediaTransition.current) return false;
      setStep("editor");
      if (createFlowV2) {
        const mediaCount = opened.scenes.filter((scene) => Boolean(scene.media_id)).length;
        const line = v2StoryboardStatusLine(opened.scenes.length, mediaCount, found.voice_status);
        if (hydrationFailed && spokenNarrationReady(opened)) {
          setStatus("Draft media details could not be loaded.");
        } else if (line) {
          setStatus(line);
        } else if (hydrationFailed) {
          setStatus("Draft media details could not be loaded.");
        }
      } else if (spokenNarrationReady(opened)) {
        setStatus(hydrationFailed ? "Draft media details could not be loaded." : "");
      } else if (hydrationFailed) {
        setStatus("Draft media details could not be loaded.");
      }
      return true;
    } catch {
      if (transition === mediaTransition.current) setStatus("Draft could not be opened.");
      return false;
    }
  }

  async function deleteDraft(item: ProjectSummary): Promise<void> {
    const label = item.brief.purpose.trim() || "Untitled draft";
    if (!window.confirm(`Delete “${label}” permanently? This cannot be undone.`)) return;
    setBusy(true);
    setStatus("Deleting draft…");
    try {
      await api.deleteProject(item.id);
      setDrafts((current) => current.filter((draft) => draft.id !== item.id));
      if (localStorage.getItem("fengine-project") === item.id) {
        localStorage.removeItem("fengine-project");
      }
      if (project?.id === item.id) {
        mediaTransition.current += 1;
        setProject(undefined);
        setActiveSceneId("");
        setSceneMedia({});
      }
      setStatus("Draft deleted.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.type : undefined;
      setStatus(type === "conflict"
        ? "This draft has an active render or generation job. Cancel it, then delete."
        : "Draft could not be deleted. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  /** A made storyboard ends its intake: drop the chat instead of reopening it. */
  function forgetIntake() {
    intakeStored.current = false;
    localStorage.removeItem("fengine-draft");
    localStorage.removeItem("fengine-brief-chat");
  }

  /** The first real message starts keeping the intake again. */
  function keepIntake() {
    intakeStored.current = true;
  }

  function startCreate(options: { fresh?: boolean } = {}) {
    importEditLock.current = false;
    importedProjectRef.current = "";
    clearImportedProject(sessionStorage, localStorage);
    const url = new URL(location.href);
    if (url.searchParams.has("project")) {
      url.searchParams.delete("project");
      history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
    mediaTransition.current += 1;
    setProject(undefined);
    setActiveSceneId("");
    setSceneMedia({});
    setSceneProgress({});
    setSceneEmptyReasons({});
    setCandidates([]);
    setCivitaiCandidates([]);
    setArchitecture(defaultVideoArchitecture);
    setPendingFiles([]);
    const entry = createEntryState(
      parseBriefChat(localStorage.getItem("fengine-brief-chat")),
      { fresh: options.fresh === true, draft: localStorage.getItem("fengine-draft") ?? "" }
    );
    if (!entry.keepStored) {
      localStorage.removeItem("fengine-draft");
      localStorage.removeItem("fengine-brief-chat");
    }
    intakeStored.current = entry.keepStored;
    briefDraftRef.current = entry.conversation;
    setDraft(entry.conversation);
    setBriefChat(entry.messages);
    setBriefAsked(entry.asked);
    setComposer(entry.composer);
    setStatus("");
    setStep("brief");
  }

  /** Clearing the conversation is a deliberate reset, so it asks first. */
  function startOver() {
    if (!window.confirm("Start over with a new video? This clears this conversation. Your drafts stay.")) return;
    startCreate({ fresh: true });
  }

  /** One object URL per attached file, reused across renders and revoked on removal. */
  function pendingPreviewUrl(file: File) {
    const cached = pendingPreviewUrls.current.get(file);
    if (cached) return cached;
    const url = URL.createObjectURL(file);
    pendingPreviewUrls.current.set(file, url);
    return url;
  }

  function addPendingFiles(list: FileList | File[]) {
    const accepted = [...list].filter((file) => /^(image\/(jpeg|png|webp)|video\/mp4)$/.test(file.type)).slice(0, 8);
    if (!accepted.length) {
      setStatus("Choose JPEG, PNG, WebP, or MP4 files you have permission to use.");
      return;
    }
    keepIntake();
    setPendingFiles((current) => [...current, ...accepted].slice(0, 8));
    setStatus("");
  }

  function clearExplainerCardFields(scene: Scene): Scene {
    const next = { ...scene };
    delete next.card_heading;
    delete next.card_body;
    delete next.code_text;
    delete next.code_lang;
    delete next.code_highlight_line;
    delete next.terminal_command;
    delete next.terminal_output;
    delete next.bullet_items;
    delete next.cta_line;
    delete next.cta_small_print;
    return next;
  }

  async function saveV2ExplainerScene(sceneId: string, build: (scene: Scene) => Scene) {
    const scene = project?.scenes.find(({ id }) => id === sceneId);
    if (!project || !scene) return;
    const next = build(clearExplainerCardFields(scene));
    setProject({ ...project, scenes: project.scenes.map((item) => item.id === sceneId ? next : item) });
    setStatus("Saving…");
    try {
      const updated = await api.command(project.id, project.revision, "update_scene", { scene: next });
      applyProject(updated);
      setStatus("✓ All changes saved");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId,
          operation: "scene edits"
        });
        return;
      }
      setStatus("Scene changes could not be saved.");
    }
  }

  async function saveScenePatch(sceneId: string, patch: Partial<Scene>) {
    const scene = project?.scenes.find(({ id }) => id === sceneId);
    if (!project || !scene) return;
    const next = { ...scene, ...patch, ...(patch.caption !== undefined ? { caption_cues: undefined } : {}) };
    if (typeof next.title === "string") {
      const title = next.title.trim();
      if (title) next.title = title.slice(0, 60);
      else delete next.title;
    }
    setProject({
      ...project,
      scenes: project.scenes.map((item) => item.id === sceneId ? next : item)
    });
    setStatus("Saving…");
    try {
      const updated = await api.command(project.id, project.revision, "update_scene", { scene: next });
      applyProject(updated);
      setStatus("✓ All changes saved");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId,
          operation: "scene edits"
        });
        return;
      }
      setStatus("Scene changes could not be saved.");
    }
  }

  async function saveSoundtrack(soundtrack: Soundtrack | null) {
    const project = projectRef.current;
    if (!project) return false;
    const seq = ++soundtrackSeq.current;
    soundtrackWanted.current = { seq, projectId: project.id, soundtrack };
    const save = soundtrackQueue.current.then(() => drainSoundtrackSave(seq));
    soundtrackQueue.current = save;
    return save;
  }

  /** Sends the newest music change at the newest revision, dropping stale ones. */
  async function drainSoundtrackSave(seq: number): Promise<boolean> {
    const wanted = soundtrackWanted.current;
    if (!wanted || wanted.seq !== seq) return true;
    const project = projectRef.current;
    if (!project || project.id !== wanted.projectId) return true;
    setStatus("Saving…");
    try {
      const updated = await api.command(project.id, project.revision, "update_soundtrack", {
        soundtrack: wanted.soundtrack
      });
      applyProject(updated);
      setStatus("✓ All changes saved");
      return true;
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        // A newer music change is already queued, so this stale failure is not
        // the user's problem to resolve.
        if (wanted.seq !== soundtrackSeq.current) return true;
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "music bed"
        });
        return false;
      }
      if (wanted.seq !== soundtrackSeq.current) return true;
      setStatus("Music bed could not be saved.");
      return false;
    }
  }

  /** Reloading a conflict reads the project again; the 409 snapshot can be older. */
  async function reloadLatest() {
    if (!conflict) return;
    let latest = conflict;
    try {
      latest = (await api.getProject(conflict.id)).project;
    } catch {
      // The 409 snapshot is still newer than the base revision that failed.
    }
    const applied = applyProject(latest);
    setActiveSceneId(applied.scenes.some(({ id }) => id === activeSceneId) ? activeSceneId : (applied.scenes[0]?.id ?? ""));
    setBpmDraft(applied.brief.soundtrack ? String(clampBpm(applied.brief.soundtrack.bpm)) : "");
    setLevelDraft(applied.brief.soundtrack?.level ?? 0.8);
    dismissConflict();
  }

  function spokenVoiceFailure(error: unknown): string {
    return error instanceof ApiResponseError && error.type === "fal_not_connected"
      ? "Connect your FAL API key in Settings to play spoken lines."
      : "Spoken voice could not be prepared.";
  }

  async function attachSpokenVoice(snapshot: ProjectSnapshot): Promise<ProjectSnapshot> {
    if (spokenNarrationReady(snapshot)) return snapshot;
    setStatus("Preparing spoken voice…");
    try {
      const body = await api.request<{
        project: ProjectSnapshot;
        generated: number;
        voice_status?: SpokenVoiceStatus;
      }>(
        `/api/projects/${snapshot.id}/spoken-narration`,
        { method: "POST" }
      );
      if (body.voice_status) setVoiceStatus(body.voice_status);
      return body.project;
    } catch (error) {
      setStatus(spokenVoiceFailure(error));
      return snapshot;
    }
  }

  /** v2 Send keeps narration off unless the owner opted in on the brief screen. */
  async function maybeAttachSpokenVoice(snapshot: ProjectSnapshot): Promise<ProjectSnapshot> {
    if (typeof localStorage !== "undefined"
      && localStorage.getItem("fengine-e2e-disable-spoken-autoprep") === "1") {
      return snapshot;
    }
    if (createFlowV2 && !v2NarrationOn) return snapshot;
    return attachSpokenVoice(snapshot);
  }

  function sceneClipHasAudio(scene: Scene): boolean {
    if (!scene.media_id) return false;
    const media = sceneMedia[scene.media_id];
    const type = media?.detected?.type ?? "";
    if (type.startsWith("image/")) return false;
    return media?.detected?.has_audio === true;
  }

  function projectAudioStatusLabel(audible = true): string {
    if (!project) return "silent";
    return renderAudioStatusLabel(
      intendedRenderAudioKinds(project, sceneClipHasAudio),
      audible
    );
  }

  async function saveVoiceover(voiceover: Voiceover | null) {
    if (!project) return false;
    setStatus("Saving…");
    try {
      const updated = await api.command(project.id, project.revision, "update_voiceover", { voiceover });
      applyProject(updated);
      setStatus("✓ All changes saved");
      return true;
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "voice-over"
        });
        return false;
      }
      setStatus("Voice-over could not be saved.");
      return false;
    }
  }

  async function saveReel(patch: {
    cta?: string | null;
    brand_mark?: boolean;
    brand_mark_size?: "compact" | "standard" | null;
    motion_strength?: "gentle" | "strong" | null;
  }) {
    if (!project) return false;
    setStatus("Saving…");
    try {
      const updated = await api.command(project.id, project.revision, "update_reel", patch);
      applyProject(updated);
      setStatus("✓ All changes saved");
      return true;
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "reel options"
        });
        return false;
      }
      setStatus("Reel options could not be saved.");
      return false;
    }
  }

  async function snapScenesToBeat() {
    if (!project) return;
    const bpm = clampBpm(project.brief.soundtrack?.bpm);
    setStatus("Saving…");
    try {
      let current = project;
      const durations = snapDurationsToBeat(project.scenes, bpm);
      for (const [index, scene] of project.scenes.entries()) {
        const duration_ms = durations[index]!;
        if (duration_ms === scene.duration_ms) continue;
        current = await api.command(current.id, current.revision, "update_scene", {
          scene: { ...scene, duration_ms }
        });
      }
      applyProject(current);
      setStatus("✓ Scenes snapped to the beat");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "beat snap"
        });
        return;
      }
      setStatus("Scenes could not be snapped to the beat.");
    }
  }

  /** Photos a photo reel can take: one scene per photo plus the end card. */
  const photosToReelPhotoLimit = MAX_STORYBOARD_SCENES - 1;

  /** Plain studio copy for a photo plan the engine refuses to build. */
  function photoReelProblem(error: unknown) {
    return error instanceof PhotoReelTooLongError
      ? `That reel would run ${formatPlayTime(error.total_ms)}. Use fewer photos, a shorter pattern or a faster BPM.`
      : `That photo count does not fit a reel. Pick 1 to ${photosToReelPhotoLimit} photos.`;
  }

  /**
   * Beat reading for the picked photos, or the plain reason they do not fit a
   * reel yet.
   */
  function photosToReelReading(): { plan?: ReturnType<typeof photosToReelPlan>; problem?: string } {
    const photoCount = photosToReelFiles.length;
    if (!project || photoCount < 1) return {};
    try {
      return {
        plan: photosToReelPlan({
          photoCount,
          bpm: photosToReelBpm.trim() || project.brief.soundtrack?.bpm,
          pattern: photosToReelPattern,
          title: photosToReelTitle,
          endCard: photosToReelEndCard
        })
      };
    } catch (error) {
      return { problem: photoReelProblem(error) };
    }
  }

  /**
   * Build a beat snapped photo reel: the storyboard becomes one shot per photo
   * plus the end card, then each photo is uploaded onto its own shot. Large
   * stills are fitted to the media limits before they leave the browser.
   */
  async function buildPhotosToReel() {
    if (!project || photosToReelBusy) return;
    if (photosToReelFiles.length > photosToReelPhotoLimit) {
      setStatus(`A reel holds ${MAX_STORYBOARD_SCENES} shots. Pick up to ${photosToReelPhotoLimit} photos, because the last shot is the end card.`);
      return;
    }
    if (!photosToReelFiles.length) {
      setStatus("Pick the photos you want in the reel first.");
      return;
    }
    const files = photosToReelFiles;
    let plan: ReturnType<typeof photosToReelPlan>;
    let scenes: Scene[];
    try {
      plan = photosToReelPlan({
        photoCount: files.length,
        bpm: photosToReelBpm.trim() || project.brief.soundtrack?.bpm,
        pattern: photosToReelPattern,
        title: photosToReelTitle,
        endCard: photosToReelEndCard
      });
      scenes = photosToReelScenes(plan, {
        ids: plan.shots.map(() => newCommandId()),
        captions: files.map((file) => photoCaptionFromName(file.name))
      });
    } catch (error) {
      setStatus(photoReelProblem(error));
      return;
    }
    setPhotosToReelBusy(true);
    setBusy(true);
    setStatus("Building the photo reel…");
    try {
      let current = await api.command(project.id, project.revision, "replace_storyboard", { scenes });
      if (!current.brief.brand_mark) {
        current = await api.command(current.id, current.revision, "update_reel", { brand_mark: true });
      }
      applyProject(current);
      setPhotosToReelOpen(false);
      for (const [index, file] of files.entries()) {
        const fitted = await fitPhotoForUpload(file);
        await admitFile(fitted, scenes[index]!.id, current);
      }
      setStatus(`Photo reel built: ${scenes.length} shots at ${plan.bpm} BPM, title on shot one and the end card last.`);
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "photos to reel"
        });
        return;
      }
      setStatus("The photo reel could not be built. Try again.");
    } finally {
      setPhotosToReelBusy(false);
      setBusy(false);
    }
  }

  function stopMusicPreview() {
    previewAudio.current?.pause();
    setPreviewingId(undefined);
  }

  function toggleMusicPreview(hit: MixkitMatch) {
    const audio = previewAudio.current;
    if (!audio) return;
    if (previewingId === hit.id && !audio.paused) {
      stopMusicPreview();
      return;
    }
    if (livePlaying) pauseLivePreview();
    bedAudio.current?.pause();
    audio.src = hit.previewUrl;
    void audio.play().catch(() => undefined);
    setPreviewingId(hit.id);
  }

  async function searchLicensedMusic(query = musicQuery) {
    setMusicQuery(query);
    stopMusicPreview();
    setStatus("Finding licensed music…");
    try {
      const body = await api.request<{ results: MixkitMatch[] }>(
        `/api/music/search?q=${encodeURIComponent(query.trim() || "trendy")}`
      );
      setMusicHits(body.results);
      setStatus(body.results.length
        ? "Choose a licensed track, or upload your own."
        : "No licensed tracks for that search. Try another vibe.");
    } catch {
      setStatus("Licensed music search failed. Upload a track you have permission to use.");
    }
  }

  async function useMixkitTrack(hit: MixkitMatch) {
    if (!project) return;
    stopMusicPreview();
    setBusy(true);
    setStatus(`Copying ${hit.title} from Mixkit…`);
    try {
      const imported = await api.request<SceneMediaView>(`/api/projects/${project.id}/media/music`, {
        method: "POST",
        body: JSON.stringify({ mixkit_id: hit.id })
      });
      setSceneMedia((current) => ({ ...current, [imported.id]: imported }));
      if (await saveSoundtrack({
        kind: "upload",
        media_id: imported.id,
        bpm: clampBpm(project.brief.soundtrack?.bpm),
        offset_ms: 0,
        level: project.brief.soundtrack?.level ?? 0.8
      })) {
        setMusicOpen(false);
        setStatus(`Music bed: ${hit.title} · ${hit.artist} · Mixkit`);
      }
    } catch {
      setStatus("That licensed track could not be added. Try another.");
    } finally {
      setBusy(false);
    }
  }

  async function admitAudioFile(file: File, purpose: "music" | "voiceover" = "music") {
    if (!project) return;
    const declared = file.type === "audio/x-m4a" || file.type === "audio/mp4" || file.type === "audio/mpeg" || file.type === "audio/wav" || file.type === "audio/x-wav"
      ? (file.type === "audio/x-m4a" || file.type === "audio/mp4" ? "audio/mp4" : file.type === "audio/x-wav" ? "audio/wav" : file.type)
      : "";
    const fromName = file.name.toLowerCase().endsWith(".wav") ? "audio/wav"
      : file.name.toLowerCase().endsWith(".m4a") ? "audio/mp4"
        : file.name.toLowerCase().endsWith(".mp3") ? "audio/mpeg"
          : "";
    const type = declared || fromName;
    if (!type) {
      setStatus("Use an MP3, WAV, or M4A file you have permission to use.");
      return;
    }
    setBusy(true);
    setStatus(purpose === "voiceover" ? "Uploading voice-over…" : "Uploading music…");
    try {
      const admission = await api.request<{ asset_id: string; upload_url: string }>(
        `/api/projects/${project.id}/media/uploads`,
        {
          method: "POST",
          body: JSON.stringify({ content_type: type, bytes: file.size })
        }
      );
      const uploaded = await fetch(admission.upload_url, {
        method: "PUT",
        headers: { "content-type": type },
        body: file
      });
      if (!uploaded.ok) throw new Error("Upload failed");
      const ready = await api.request<SceneMediaView>(
        `/api/projects/${project.id}/media/${admission.asset_id}/complete`,
        { method: "POST" }
      );
      setSceneMedia((current) => ({ ...current, [ready.id]: ready }));
      if (purpose === "voiceover") {
        await saveVoiceover({
          media_id: ready.id,
          offset_ms: project.brief.voiceover?.offset_ms ?? 0,
          level: project.brief.voiceover?.level ?? 1
        });
        setVoiceOpen(false);
      } else {
        await saveSoundtrack({
          kind: "upload",
          media_id: ready.id,
          bpm: clampBpm(project.brief.soundtrack?.bpm),
          offset_ms: 0,
          level: project.brief.soundtrack?.level ?? 0.8
        });
        setMusicOpen(false);
      }
    } catch {
      setStatus(purpose === "voiceover"
        ? "Voice-over could not be uploaded. Check the file and try again."
        : "Music could not be uploaded. Check the file and try again.");
    } finally {
      setBusy(false);
    }
  }

  function releaseRecorder() {
    recorder.current = null;
    recordStream.current?.getTracks().forEach((track) => track.stop());
    recordStream.current = null;
  }

  async function startVoiceRecord() {
    if (!project || recording || busy) return;
    if (livePlaying) pauseLivePreview();
    // No mediaDevices (plain http) or no MediaRecorder (old browser) means no
    // prompt can ever appear, so say that instead of blaming a blocked mic.
    if (!voiceRecordSupported()) {
      releaseRecorder();
      setStatus(VOICE_RECORD_UNSUPPORTED_MESSAGE);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recordStream.current = stream;
      recordChunks.current = [];
      const media = new MediaRecorder(stream);
      media.ondataavailable = (event) => {
        if (event.data.size) recordChunks.current.push(event.data);
      };
      media.onstop = () => {
        void finishVoiceRecord(media.mimeType);
      };
      recorder.current = media;
      media.start();
      setRecording(true);
      setVoiceOpen(true);
      setStatus("Recording voice-over…");
    } catch (error) {
      // The page policy, the site setting, a missing device, and a browser
      // without MediaRecorder all land here, and each needs its own fix.
      releaseRecorder();
      setStatus(voiceRecordErrorMessage(error));
    }
  }

  function stopVoiceRecord() {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
    else releaseRecorder();
    setRecording(false);
  }

  function cancelVoiceRecord() {
    if (recorder.current) recorder.current.onstop = null;
    stopVoiceRecord();
    recordChunks.current = [];
    setStatus("Recording discarded.");
  }

  async function finishVoiceRecord(mimeType: string) {
    const blob = new Blob(recordChunks.current, { type: mimeType || "audio/webm" });
    recordChunks.current = [];
    releaseRecorder();
    if (blob.size < 800) {
      setStatus("Recording was too short.");
      return;
    }
    setBusy(true);
    setStatus("Saving voice-over…");
    try {
      const context = new AudioContext();
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      await context.close();
      await admitAudioFile(new File([encodeWav(buffer)], "voiceover.wav", { type: "audio/wav" }), "voiceover");
    } catch {
      setStatus("Recording could not be saved. Upload a WAV, MP3, or M4A instead.");
      setBusy(false);
    }
  }

  /**
   * Inspection is bound to the intended scene ID so async completion cannot drift.
   * Picture slots only accept image/* and video/*; voice and music use admitAudioFile.
   */
  async function attachMediaWhenReady(
    assetId: string,
    projectId: string,
    intendedSceneId: string,
    options: { audioLevel?: number; quiet?: boolean } = {}
  ): Promise<boolean> {
    // Quiet fills keep the source-led guidance line (own / Civitai / FAL / mix).
    if (!options.quiet) setStatus("Waiting for media inspection…");
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const media = await api.request<SceneMediaView>(`/api/projects/${projectId}/media/${assetId}`);
      if (media.state === "ready") {
        if (!isPictureMediaType(media.detected?.type)) {
          setSceneMedia((current) => ({ ...current, [media.id]: media }));
          setSceneProgress((current) => ({ ...current, [intendedSceneId]: "needs_media" }));
          noteEmptySceneReason(intendedSceneId, "not_a_picture");
          if (!options.quiet) setStatus(ATTACH_NOT_PICTURE);
          return false;
        }
        const { project: latest } = await api.getProject(projectId);
        const scene = latest.scenes.find(({ id }) => id === intendedSceneId);
        if (!scene) return false;
        try {
          const updated = await api.command(projectId, latest.revision, "update_scene", {
            scene: sceneWithAttachedMedia(scene, assetId, { audioLevel: options.audioLevel })
          });
          applyProject(updated);
          setSceneMedia((current) => ({ ...current, [media.id]: media }));
          setSceneProgress((current) => ({ ...current, [intendedSceneId]: "ready" }));
          setSceneEmptyReasons((current) => {
            if (!(intendedSceneId in current)) return current;
            const next = { ...current };
            delete next[intendedSceneId];
            return next;
          });
          return true;
        } catch (error) {
          if (error instanceof ApiResponseError && error.status === 409) {
            openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
              sceneId: intendedSceneId,
              operation: "media replacement"
            });
            return false;
          }
          throw error;
        }
      }
      if (media.state !== "admitted" && media.state !== "inspecting") return false;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (!options.quiet) setStatus("Media is still inspecting. Try again in a moment.");
    return false;
  }

  function noteEmptySceneReason(sceneId: string, reason: EmptySceneReason) {
    setSceneEmptyReasons((current) => ({ ...current, [sceneId]: reason }));
  }

  /** A saved left_empty flag wins over transient reasons after a reload. */
  function sceneEmptyReasonFor(scene: Scene): EmptySceneReason | undefined {
    if (sceneLeftEmptyForDisplay(scene)) return "owner_left_empty";
    return sceneEmptyReasons[scene.id];
  }

  /** Manual searches mark one card at a time; other search progress clears. */
  function markSceneSearchProgress(sceneId: string, progress: "finding" | "inspecting" | undefined) {
    setSceneProgress((current) => {
      const next = { ...current };
      for (const [id, value] of Object.entries(next)) {
        if (id !== sceneId && (value === "finding" || value === "inspecting")) delete next[id];
      }
      if (progress) next[sceneId] = progress;
      else if (next[sceneId] === "finding" || next[sceneId] === "inspecting") delete next[sceneId];
      return next;
    });
  }

  function clearSceneSearchProgress(sceneId: string) {
    setSceneProgress((current) => {
      const value = current[sceneId];
      if (value !== "finding" && value !== "inspecting") return current;
      const next = { ...current };
      delete next[sceneId];
      return next;
    });
  }

  function clearSearchProgress() {
    setSceneProgress((current) => {
      const next = { ...current };
      let changed = false;
      for (const [id, value] of Object.entries(next)) {
        if (value !== "finding" && value !== "inspecting") continue;
        delete next[id];
        changed = true;
      }
      return changed ? next : current;
    });
  }

  function markSceneLeftEmpty(sceneId: string) {
    const current = projectRef.current;
    if (!current) return;
    const scene = current.scenes.find(({ id }) => id === sceneId);
    if (!scene || scene.media_id || scene.left_empty === true) return;
    applyProject({
      ...current,
      scenes: current.scenes.map((item) => item.id === sceneId ? { ...item, left_empty: true } : item)
    });
  }

  /** Saves each "Leave it empty" choice at the newest revision, one at a time. */
  function persistSceneLeftEmpty(sceneId: string) {
    const projectId = projectRef.current?.id;
    if (!projectId) return;
    const run = leftEmptyQueue.current.then(async () => {
      const current = projectRef.current;
      if (!current || current.id !== projectId) return;
      const scene = current.scenes.find(({ id }) => id === sceneId);
      if (!scene || scene.media_id) return;
      try {
        const updated = await api.command(current.id, current.revision, "update_scene", {
          scene: { ...scene, left_empty: true }
        });
        applyProject(updated);
        const latest = projectRef.current?.scenes.find(({ id }) => id === sceneId);
        if (latest?.left_empty === true && !latest.media_id) setStatus("Left empty for this scene.");
      } catch (error) {
        if (error instanceof ApiResponseError && error.status === 409) {
          openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
            sceneId,
            operation: "scene edits"
          });
          return;
        }
        setStatus("Scene changes could not be saved.");
        const latestProject = projectRef.current;
        if (!latestProject || latestProject.id !== projectId) return;
        const latestScene = latestProject.scenes.find(({ id }) => id === sceneId);
        if (!latestScene || latestScene.media_id) return;
        const { left_empty: _drop, ...withoutLeftEmpty } = latestScene;
        applyProject({
          ...latestProject,
          scenes: latestProject.scenes.map((item) => item.id === sceneId ? withoutLeftEmpty : item)
        });
      }
    });
    leftEmptyQueue.current = run.catch(() => undefined);
  }

  async function fillStockStoryboard(
    snapshot: ProjectSnapshot,
    options: { quiet?: boolean } = {}
  ): Promise<void> {
    setSceneProgress(Object.fromEntries(
      snapshot.scenes.map((scene) => [scene.id, scene.media_id ? "ready" as const : "finding" as const])
    ));
    if (!options.quiet) setStatus("Finding licensed media for each scene…");
    const body = await api.request<{
      results: Array<{
        scene_id: string;
        state: "matched" | "no_result" | "skipped";
        asset?: { id: string };
      }>;
    }>(`/api/projects/${snapshot.id}/media/pexels/storyboard`, {
      method: "POST",
      body: "{}"
    });
    for (const result of body.results) {
      if (result.state === "skipped") {
        const scene = snapshot.scenes.find(({ id }) => id === result.scene_id);
        if (scene && !scene.media_id && !sceneUsesStock(scene)) {
          noteEmptySceneReason(result.scene_id, "mix_generation");
        }
        continue;
      }
      if (result.state !== "matched" || !result.asset) {
        setSceneProgress((current) => ({ ...current, [result.scene_id]: "needs_media" }));
        noteEmptySceneReason(result.scene_id, "no_pexels_match");
        continue;
      }
      setSceneProgress((current) => ({ ...current, [result.scene_id]: "inspecting" }));
      const attached = await attachMediaWhenReady(result.asset.id, snapshot.id, result.scene_id, {
        quiet: options.quiet
      });
      if (!attached) {
        setSceneProgress((current) => ({ ...current, [result.scene_id]: "needs_media" }));
        noteEmptySceneReason(result.scene_id, "search_failed");
      }
    }
    const { project: refreshed } = await api.getProject(snapshot.id);
    setProject(refreshed);
    setSceneMedia(await loadSceneMediaViews(api, refreshed));
    if (options.quiet) return;
    const readyCount = refreshed.scenes.filter((scene) => scene.media_id).length;
    const generated = refreshed.scenes.filter((scene) => scene.picture === "footage" || scene.picture === "document").length;
    setStatus(generated
      ? `${readyCount} of ${refreshed.scenes.length} scenes have media. ${generated} mix shots still need an AI diagram or footage.`
      : readyCount === refreshed.scenes.length
        ? "Licensed media attached for every scene. Review attribution, then render."
        : `${readyCount} of ${refreshed.scenes.length} scenes have media.`);
  }

  /** Ready pictures already in this project, oldest first; never voice or music. */
  async function ownMediaForFill(projectId: string): Promise<FillSceneMedia[]> {
    const found = await api.getProject(projectId);
    const body = await api.request<{ media: SceneMediaView[] }>(`/api/projects/${projectId}/media`);
    return pictureMediaForFill(body.media, found.project.brief);
  }

  /** Drop audio (or other non-picture) media out of scene picture slots. */
  async function clearNonPictureSceneSlots(snapshot: ProjectSnapshot): Promise<ProjectSnapshot> {
    let current = snapshot;
    const body = await api.request<{ media: SceneMediaView[] }>(`/api/projects/${current.id}/media`);
    const byId = Object.fromEntries(body.media.map((media) => [media.id, media]));
    setSceneMedia((existing) => ({ ...existing, ...byId }));
    const reserved = reservedAudioMediaIds(current.brief);
    for (const scene of current.scenes) {
      if (!scene.media_id) continue;
      const media = byId[scene.media_id];
      const reservedAudio = reserved.has(scene.media_id);
      const readyNonPicture = Boolean(
        media
        && media.state === "ready"
        && media.detected?.type
        && !isPictureMediaType(media.detected.type)
      );
      if (!reservedAudio && !readyNonPicture) continue;
      const { media_id: _drop, left_empty: _leftEmpty, ...withoutMedia } = scene;
      current = await api.command(current.id, current.revision, "update_scene", {
        scene: { ...withoutMedia }
      });
      applyProject(current);
      setSceneProgress((progress) => ({ ...progress, [scene.id]: "needs_media" }));
      noteEmptySceneReason(scene.id, "not_a_picture");
    }
    return current;
  }

  /**
   * Fills every scene that still has no media: the owner's own library first,
   * spread evenly so the reel does not open on three stock clips, then licensed
   * stock for the scenes that stay empty. Captions the owner wrote stay put,
   * and an empty caption stays empty so the scene card shows the hint.
   */
  async function fillEmptyScenesNow(
    snapshot: ProjectSnapshot,
    options: { stock?: boolean; quiet?: boolean } = {}
  ): Promise<ProjectSnapshot> {
    let current = await clearNonPictureSceneSlots((await api.getProject(snapshot.id)).project);
    const emptyBefore = current.scenes.filter((scene) => !scene.media_id).length;
    if (!emptyBefore) {
      if (!options.quiet) setStatus("Every scene already has media.");
      return current;
    }
    if (!options.quiet) {
      setStatus(`Filling ${emptyBefore} empty scene${emptyBefore === 1 ? "" : "s"} from your media…`);
    }
    try {
      const own = await ownMediaForFill(current.id);
      if (own.length) {
        const result = fillEmptyScenes(current, { own });
        for (const pick of result.filled) {
          const scene = result.scenes.find(({ id }) => id === pick.scene_id);
          if (!scene) continue;
          const { left_empty: _leftEmpty, ...sceneWithoutLeftEmpty } = scene;
          current = await api.command(current.id, current.revision, "update_scene", { scene: sceneWithoutLeftEmpty });
          applyProject(current);
          setSceneProgress((progress) => ({ ...progress, [scene.id]: "ready" }));
        }
      }
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "filling empty scenes"
        });
        return current;
      }
      if (!options.quiet) setStatus("Your own media could not be added just now. Licensed stock will try next.");
    }
    const { project: afterOwn } = await api.getProject(current.id);
    current = afterOwn;
    let stockRan = false;
    if (current.scenes.some((scene) => !scene.media_id) && options.stock !== false) {
      if (pexelsReady) {
        await fillStockStoryboard(current, { quiet: Boolean(options.quiet) });
        stockRan = true;
        current = (await api.getProject(current.id)).project;
      } else {
        for (const scene of current.scenes) {
          if (scene.media_id) continue;
          if (!sceneUsesStock(scene)) noteEmptySceneReason(scene.id, "mix_generation");
          else noteEmptySceneReason(scene.id, "connect_pexels");
        }
      }
      if (current.scenes.some((scene) => !scene.media_id)) {
        current = await fillEmptyScenesFromCivitaiVideos(current, Boolean(options.quiet));
      }
    }
    for (const scene of current.scenes) {
      if (scene.media_id) continue;
      if (!sceneUsesStock(scene)) noteEmptySceneReason(scene.id, "mix_generation");
    }
    const views = await loadSceneMediaViews(api, current);
    setSceneMedia((existing) => ({ ...existing, ...views }));
    const readyCount = current.scenes.filter((scene) => scene.media_id).length;
    if (!options.quiet) {
      const generated = current.scenes.filter((scene) => scene.picture === "footage" || scene.picture === "document").length;
      if (generated) {
        setStatus(`${readyCount} of ${current.scenes.length} scenes have media. ${generated} mix shots still need an AI diagram or footage.`);
      } else if (readyCount === current.scenes.length) {
        setStatus(stockRan
          ? "Licensed media attached for every scene. Review attribution, then render."
          : "Every scene has media. Review the storyboard, then export.");
      } else if (!pexelsReady && readyCount === 0) {
        setStatus("Storyboard ready. Add your own photos; any other source needs a key in Settings first.");
      } else {
        setStatus(`${readyCount} of ${current.scenes.length} scenes have media. Add the rest by hand or connect licensed stock in Settings.`);
      }
    }
    return current;
  }

  /**
   * Last step of auto-fill: safe Civitai videos for the scenes stock left empty.
   * Runs only when the owner turned videos on in Settings, and copying a video
   * costs nothing. Each pick is re-read and attached like a hand choice.
   */
  async function fillEmptyScenesFromCivitaiVideos(
    snapshot: ProjectSnapshot,
    quiet: boolean
  ): Promise<ProjectSnapshot> {
    if (civitaiUnavailable || civitaiSettings?.videos_in_auto_fill !== true) return snapshot;
    let current = snapshot;
    const orientation = architecture.delivery === "youtube" ? "landscape" : "portrait";
    const used = new Set<number>();
    if (!quiet) {
      const empty = current.scenes.filter((scene) => !scene.media_id).length;
      setStatus(`Trying safe Civitai videos for ${empty} empty scene${empty === 1 ? "" : "s"}…`);
    }
    for (const sceneId of current.scenes.flatMap((scene) => scene.media_id ? [] : [scene.id])) {
      // Re-read first so a concurrent edit is never overwritten by this pass.
      current = (await api.getProject(current.id)).project;
      const scene = current.scenes.find(({ id }) => id === sceneId);
      if (!scene || scene.media_id || !sceneUsesStock(scene)) continue;
      let query: string | undefined;
      try {
        const intent = await sceneMediaIntentForScene(current, scene, architecture);
        query = intent.stock_queries[0]?.slice(0, 100);
      } catch {
        query = scene.visual_prompt?.trim().slice(0, 100);
      }
      if (!query) continue;
      try {
        const path = `/api/civitai/search?${civitaiPickerParams({
          query,
          orientation,
          sort: civitaiSort,
          period: civitaiPeriod,
          nsfw: civitaiNsfwLevel,
          mediaType: "video",
          limit: 8
        }).toString()}`;
        const body = await api.request<{ results: CivitaiMatch[] }>(path);
        const candidate = body.results.find((result) => civitaiMatchIsVideo(result) && !used.has(result.id));
        if (!candidate) {
          setSceneProgress((progress) => ({ ...progress, [scene.id]: "needs_media" }));
          noteEmptySceneReason(scene.id, "civitai_nothing");
          continue;
        }
        used.add(candidate.id);
        setSceneProgress((progress) => ({ ...progress, [scene.id]: "inspecting" }));
        const copied = await api.request<{ asset: { id: string } }>(`/api/projects/${current.id}/media/civitai`, {
          method: "POST",
          body: JSON.stringify({ query, civitai_id: candidate.id, media_type: "video" })
        });
        // Civitai clips start muted; the owner can raise the scene level later.
        if (!await attachMediaWhenReady(copied.asset.id, current.id, scene.id, {
          audioLevel: 0,
          quiet
        })) {
          setSceneProgress((progress) => ({ ...progress, [scene.id]: "needs_media" }));
          noteEmptySceneReason(scene.id, "search_failed");
        }
        current = (await api.getProject(current.id)).project;
      } catch (error) {
        if (error instanceof ApiResponseError && error.status === 409) {
          openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
            operation: "filling empty scenes"
          });
          return current;
        }
        setSceneProgress((progress) => ({ ...progress, [scene.id]: "needs_media" }));
        noteEmptySceneReason(scene.id, "search_failed");
      }
    }
    return current;
  }

  async function fillEmptyScenesFromToolbar() {
    if (!project || busy) return;
    setBusy(true);
    try {
      await fillEmptyScenesNow(project);
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          operation: "filling empty scenes"
        });
      } else {
        setStatus("Empty scenes could not be filled yet. Try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function moveScene(sceneId: string, to: number) {
    if (!project) return;
    try {
      const updated = await api.command(project.id, project.revision, "reorder_scene", { scene_id: sceneId, to });
      applyProject(updated);
      setStatus("✓ All changes saved");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId,
          operation: "scene reorder"
        });
        return;
      }
      setStatus("Scene order could not be saved.");
    }
  }

  async function addScene() {
    if (!project || project.scenes.length >= MAX_STORYBOARD_SCENES) return;
    const activeIndex = Math.max(0, project.scenes.findIndex(({ id }) => id === activeSceneId));
    const picture = project.brief.mix ? mixPicture(activeIndex + 1) : undefined;
    const beat = `${project.brief.purpose.slice(0, 180).trim()}. Additional visual beat`;
    const scene: Scene = {
      id: newCommandId(), order: activeIndex + 1, caption: "",
      visual_prompt: picture ? picturePrompt(picture, beat) : beat,
      duration_ms: 3000, focal_x: 0.5, focal_y: 0.5, motion: "zoom", audio_level: 1, ducking: false,
      ...(picture ? { picture } : {})
    };
    try {
      const updated = await api.command(project.id, project.revision, "add_scene", { scene, at: activeIndex + 1 });
      applyProject(updated);
      setActiveSceneId(scene.id);
      setStatus("Scene added.");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, { operation: "adding a scene" });
      } else setStatus("Scene could not be added.");
    }
  }

  async function removeScene(sceneId: string) {
    if (!project || project.scenes.length <= 1) return;
    const index = project.scenes.findIndex(({ id }) => id === sceneId);
    try {
      const updated = await api.command(project.id, project.revision, "remove_scene", { scene_id: sceneId });
      applyProject(updated);
      if (activeSceneId === sceneId) setActiveSceneId(updated.scenes[Math.min(index, updated.scenes.length - 1)]?.id ?? "");
      setStatus("Scene removed.");
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId,
          operation: "removing a scene"
        });
      } else setStatus("Scene could not be removed.");
    }
  }

  async function searchStock(sceneId: string) {
    const scene = project?.scenes.find(({ id }) => id === sceneId);
    if (!scene || !project) return;
    const intent = await sceneMediaIntentForScene(project, scene, architecture);
    const query = intent.stock_queries[0]?.slice(0, 100);
    if (!query) return;
    stockSearchQueryRef.current = query;
    const orientation = architecture.delivery === "youtube" ? "landscape" : "portrait";
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const transition = ++searchTransition.current;
    setCandidates([]);
    setCivitaiCandidates([]);
    markSceneSearchProgress(sceneId, "finding");
    setStatus("Finding licensed options for this scene…");
    try {
      const body = await api.request<{ results: PexelsMatch[] }>(
        `/api/pexels/search?q=${encodeURIComponent(query)}&orientation=${orientation}`,
        { signal: controller.signal }
      );
      if (transition !== searchTransition.current || activeSceneId !== sceneId) return;
      setCandidates(body.results.slice(0, 3));
      clearSceneSearchProgress(sceneId);
      setStatus(body.results.length ? "Choose the footage that fits this scene." : "No licensed options found. Refine the footage search.");
    } catch (error) {
      if (!controller.signal.aborted) {
        clearSceneSearchProgress(sceneId);
        const type = error instanceof ApiResponseError ? error.body.type : undefined;
        setStatus(type === "pexels_not_connected"
          ? "Connect your Pexels API key in Settings, or upload your own media."
          : "Licensed media search failed. Your scene edits are safe.");
      }
    }
  }

  async function selectStock(sceneId: string, candidate: PexelsMatch) {
    if (!project) return;
    const scene = project.scenes.find(({ id }) => id === sceneId);
    const query = stockSearchQueryRef.current || scene?.visual_prompt?.trim().slice(0, 100);
    if (!scene || !query) return;
    setBusy(true);
    markSceneSearchProgress(sceneId, "inspecting");
    setStatus(`Copying video by ${candidate.creator} for inspection…`);
    try {
      void api.request(`/api/projects/${project.id}/scenes/${sceneId}/media/pexels/feedback`, {
        method: "POST",
        body: JSON.stringify({
          query,
          pexels_id: candidate.id,
          ...(candidate.fit != null ? { fit: candidate.fit } : {}),
          ...(candidates.length
            ? { candidates: candidates.map(({ id, fit }) => ({ id, ...(fit != null ? { fit } : {}) })) }
            : {})
        })
      }).catch(() => undefined);
      const body = await api.request<{ asset: { id: string } }>(`/api/projects/${project.id}/media/pexels`, {
        method: "POST",
        body: JSON.stringify({ query, pexels_id: candidate.id })
      });
      if (await attachMediaWhenReady(body.asset.id, project.id, sceneId)) {
        setStatus(`Scene media selected · video by ${candidate.creator} on Pexels`);
      }
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "pexels_not_connected"
        ? "Connect your Pexels API key in Settings, or upload your own media."
        : "That licensed visual could not be attached. Choose another or try again.");
    } finally {
      clearSceneSearchProgress(sceneId);
      setBusy(false);
    }
  }

  function civitaiSearchPath(
    context: { query: string; orientation: "portrait" | "landscape"; mediaType: "image" | "video" },
    cursor?: string,
    modelId?: number
  ) {
    return `/api/civitai/search?${civitaiPickerParams({
      query: context.query,
      orientation: context.orientation,
      username: civitaiUsername,
      sort: civitaiSort,
      period: civitaiPeriod,
      nsfw: civitaiNsfwLevel,
      ...(context.mediaType === "video" ? { mediaType: "video" as const } : {}),
      ...(cursor ? { cursor } : {}),
      ...(modelId ? { modelId } : {})
    }).toString()}`;
  }

  async function searchCivitai(sceneId: string, mediaType: "image" | "video" = "image") {
    const scene = project?.scenes.find(({ id }) => id === sceneId);
    if (!scene || !project) return;
    const intent = await sceneMediaIntentForScene(project, scene, architecture);
    const query = intent.stock_queries[0]?.slice(0, 100);
    if (!query) return;
    civitaiSearchQueryRef.current = query;
    setCivitaiSearchMediaType(mediaType);
    const orientation = architecture.delivery === "youtube" ? "landscape" : "portrait";
    const context = { sceneId, query, orientation, mediaType } as const;
    civitaiSearchContextRef.current = context;
    searchAbort.current?.abort();
    const controller = new AbortController();
    searchAbort.current = controller;
    const transition = ++searchTransition.current;
    setCivitaiCandidates([]);
    setCandidates([]);
    setCivitaiCursor(undefined);
    setCivitaiModelId(undefined);
    markSceneSearchProgress(sceneId, "finding");
    setStatus(mediaType === "video"
      ? "Finding safe Civitai videos for this scene…"
      : "Finding safe Civitai images for this scene…");
    try {
      const body = await api.request<{ results: CivitaiMatch[]; next_cursor?: string; model_id?: number }>(
        civitaiSearchPath(context),
        { signal: controller.signal }
      );
      if (transition !== searchTransition.current || activeSceneId !== sceneId) return;
      setCivitaiCandidates(body.results);
      setCivitaiCursor(body.next_cursor);
      setCivitaiModelId(body.model_id);
      clearSceneSearchProgress(sceneId);
      setStatus(body.results.length
        ? (mediaType === "video" ? "Choose the video that fits this scene." : "Choose the image that fits this scene.")
        : (mediaType === "video" ? "No safe Civitai videos found. Refine the search." : "No safe Civitai images found. Refine the search."));
    } catch (error) {
      if (!controller.signal.aborted) {
        clearSceneSearchProgress(sceneId);
        const type = error instanceof ApiResponseError ? error.body.type : undefined;
        setStatus(type === "civitai_not_connected"
          ? "Connect a Civitai API key in Settings to use this NSFW level, or choose None or Soft."
          : (mediaType === "video"
            ? "Civitai video search failed. Your scene edits are safe."
            : "Civitai image search failed. Your scene edits are safe."));
      }
    }
  }

  async function loadMoreCivitai() {
    const context = civitaiSearchContextRef.current;
    if (!context || !civitaiCursor || civitaiLoadingMore) return;
    setCivitaiLoadingMore(true);
    try {
      const body = await api.request<{ results: CivitaiMatch[]; next_cursor?: string; model_id?: number }>(
        civitaiSearchPath(context, civitaiCursor, civitaiModelId)
      );
      setCivitaiCandidates((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...body.results.filter((item) => !seen.has(item.id))];
      });
      setCivitaiCursor(body.next_cursor);
      setCivitaiModelId(body.model_id);
    } catch {
      setStatus("More Civitai images could not be loaded. Try again.");
    } finally {
      setCivitaiLoadingMore(false);
    }
  }

  function onCivitaiCandidatesScroll(event: React.UIEvent<HTMLDivElement>) {
    const target = event.currentTarget;
    if (target.scrollTop + target.clientHeight >= target.scrollHeight - 80) void loadMoreCivitai();
  }

  async function selectCivitai(sceneId: string, candidate: CivitaiMatch) {
    if (!project) return;
    const scene = project.scenes.find(({ id }) => id === sceneId);
    const query = civitaiSearchQueryRef.current || scene?.visual_prompt?.trim().slice(0, 100);
    if (!scene || !query) return;
    setBusy(true);
    const video = civitaiMatchIsVideo(candidate);
    markSceneSearchProgress(sceneId, "inspecting");
    setStatus(`Copying ${video ? "video" : "image"} by ${candidate.creator} for inspection…`);
    try {
      const body = await api.request<{ asset: { id: string } }>(`/api/projects/${project.id}/media/civitai`, {
        method: "POST",
        body: JSON.stringify({ query, civitai_id: candidate.id, ...(video ? { media_type: "video" } : {}) })
      });
      if (await attachMediaWhenReady(body.asset.id, project.id, sceneId, video ? { audioLevel: 0 } : {})) {
        setStatus(`Scene media selected · ${video ? "video" : "image"} by ${candidate.creator} on Civitai`);
      }
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "civitai_not_connected"
        ? "Connect a Civitai API key in Settings to use this NSFW level, or choose None or Soft."
        : `That Civitai ${video ? "video" : "image"} could not be attached. Choose another or try again.`);
    } finally {
      clearSceneSearchProgress(sceneId);
      setBusy(false);
    }
  }

  async function admitFile(file: File, intendedSceneId: string, snapshot = project) {
    if (!snapshot || !snapshot.scenes.some(({ id }) => id === intendedSceneId)) return;
    const manageBusy = snapshot === project;
    mediaTransition.current += 1;
    if (manageBusy) setBusy(true);
    setStatus("Uploading media…");
    try {
      const admission = await api.request<{ asset_id: string; upload_url: string }>(
        `/api/projects/${snapshot.id}/media/uploads`,
        {
          method: "POST",
          body: JSON.stringify({ content_type: file.type, bytes: file.size })
        }
      );
      const uploaded = await fetch(admission.upload_url, {
        method: "PUT",
        headers: { "content-type": file.type },
        body: file
      });
      if (!uploaded.ok) throw new Error("Upload failed");
      await api.request(`/api/projects/${snapshot.id}/media/${admission.asset_id}/complete`, { method: "POST" });
      setStatus("Media uploaded and queued for inspection.");
      if (await attachMediaWhenReady(admission.asset_id, snapshot.id, intendedSceneId)) {
        setStatus("Media attached to this scene.");
        setStep("editor");
      }
    } catch {
      setStatus("Media could not be uploaded. Check the file and try again.");
    } finally {
      if (manageBusy) setBusy(false);
    }
  }

  async function openProjectFromStripMediaSource(source: {
    brief: ProjectSnapshot["brief"];
    selected_concept_id?: string;
    scenes: Scene[];
  }, doneStatus: string): Promise<boolean> {
    setBusy(true);
    setStatus("Opening template…");
    try {
      const brief = source.brief;
      const body = await api.request<{ project: ProjectSnapshot }>("/api/projects", {
        method: "POST",
        body: JSON.stringify(brief)
      });
      let updated = body.project;
      const conceptId = source.selected_concept_id
        ?? conceptsFor(brief).find(({ id }) => id === "story")?.id
        ?? conceptsFor(brief)[0].id;
      updated = await api.command(updated.id, updated.revision, "select_concept", { concept_id: conceptId });
      const scenes = (source.scenes.length ? source.scenes : buildStoryboardDraft(brief.purpose, newCommandId)).map((scene, order) => {
        const { media_id: _mediaId, ...withoutMedia } = scene;
        return {
          ...withoutMedia,
          id: newCommandId(),
          order,
          visual_prompt: scene.visual_prompt || `${brief.purpose.slice(0, 210).trim()}. Scene ${order + 1}.`
        };
      });
      updated = await api.command(updated.id, updated.revision, "replace_storyboard", { scenes });
      setSceneMedia({});
      applyProject(updated);
      setActiveSceneId(updated.scenes[0]?.id ?? "");
      setDraft(updated.brief.purpose);
      if (updated.brief.architecture) setArchitecture(updated.brief.architecture);
      if (updated.brief.media_glance) setMediaGlance(updated.brief.media_glance);
      localStorage.setItem("fengine-project", updated.id);
      dismissConflict();
      setTemplatesOpen(false);
      setStep("editor");
      setStatus(doneStatus);
      return true;
    } catch {
      setStatus("Template could not be applied. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveAsNewProject() {
    const source = conflict ?? project;
    if (!source) return;
    await openProjectFromStripMediaSource(source, "Saved as a new project (media not copied).");
  }

  function openSaveTemplate(existing?: StoryboardTemplate) {
    if (!project?.scenes.length && !existing) {
      setStatus("Add scenes before saving a template.");
      return;
    }
    setEditingTemplateId(existing?.id);
    setTemplateName(existing?.name || project?.brief.purpose?.trim() || "Storyboard template");
    setSaveTemplateOpen(true);
  }

  function commitSaveTemplate() {
    if (!project?.scenes.length) {
      setStatus("Add scenes before saving a template.");
      return;
    }
    const name = templateName.trim();
    if (!name) {
      setStatus("Name the template before saving.");
      return;
    }
    const saved = snapshotToTemplate(project, name, editingTemplateId);
    setTemplates(upsertStoryboardTemplate(saved));
    setSaveTemplateOpen(false);
    setEditingTemplateId(undefined);
    setStatus(editingTemplateId ? `Template “${saved.name}” updated (media not stored).` : `Template “${saved.name}” saved (media not stored).`);
  }

  async function applyStoryboardTemplate(template: StoryboardTemplate) {
    const scenes = scenesFromTemplate(template, newCommandId);
    await openProjectFromStripMediaSource({
      brief: template.brief,
      selected_concept_id: template.selected_concept_id,
      scenes
    }, `Applied template “${template.name}” (add media to each scene).`);
  }

  function renameStoryboardTemplate(template: StoryboardTemplate) {
    const nextName = window.prompt("Rename template", template.name)?.trim();
    if (!nextName) return;
    setTemplates(upsertStoryboardTemplate({
      ...template,
      name: nextName,
      updatedAt: new Date().toISOString()
    }));
    setStatus(`Template renamed to “${nextName}”.`);
  }

  function removeStoryboardTemplate(template: StoryboardTemplate) {
    if (!window.confirm(`Delete template “${template.name}”? This cannot be undone.`)) return;
    setTemplates(deleteStoryboardTemplate(template.id));
    setStatus(`Template “${template.name}” deleted.`);
  }

  async function followRender(id: string, lastEventId = "", primary = true): Promise<string | undefined> {
    const deadline = Date.now() + 15 * 60_000;
    while (Date.now() < deadline) {
      const response = await fetch(`/api/render-jobs/${id}/events`, {
        headers: {
          authorization: `Bearer ${tokenRef.current}`,
          ...(lastEventId ? { "last-event-id": lastEventId } : {})
        }
      });
      if (response.status === 401) {
        await authSetup.gateway?.signOut().catch(() => undefined);
        setStatus("Your session expired. Please sign in again.");
        return;
      }
      if (!response.ok) throw new Error("Render progress unavailable");
      if (!response.body) throw new Error("Render progress stream unavailable");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let terminal = false;

      while (!terminal) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const eventId = block.match(/^id: (.+)$/m)?.[1];
          const data = block.match(/^data: (.+)$/m)?.[1];
          if (!eventId || !data) continue;
          lastEventId = eventId;
          const event = JSON.parse(data) as { phase: string; percent: number };
          setProgress(event);
          if (event.phase === "complete") {
            const result = await api.request<{ url: string; metadata?: Record<string, string | number | boolean | null> }>(`/api/render-jobs/${id}/download`);
            if (primary) {
              setDownloadUrl(result.url);
              setPreviewMetadata(result.metadata ?? {});
              setPreviewRevision(project?.revision);
            }
            return result.url;
          }
          if (event.phase === "cancelled" || event.phase === "failed") return;
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  async function requestRender(kind: "preview" | "final" = "preview") {
    if (!project) return;
    setRenderKind(kind);
    setDownloadUrl("");
    setFrameDownloads({});
    setProgress({ phase: "queued", percent: 0 });
    let snapshot = project;
    if (spokenMixKey(snapshot.scenes) && !spokenNarrationReady(snapshot)) {
      snapshot = await attachSpokenVoice(snapshot);
      applyProject(snapshot);
      try {
        const refreshed = await api.getProject(snapshot.id);
        if (refreshed.voice_status) setVoiceStatus(refreshed.voice_status);
        snapshot = refreshed.project;
        applyProject(snapshot);
      } catch {
        // attachSpokenVoice already left an honest status line.
      }
    }
    let job: { job_id: string; frames?: Array<{ frame: "reel" | "desktop"; job_id: string }> };
    try {
      job = await api.request(`/api/projects/${snapshot.id}/render`, {
        method: "POST",
        body: JSON.stringify({ kind })
      });
    } catch (error) {
      if (error instanceof ApiResponseError && error.type === "voice_not_ready") {
        const status = error.body.voice_status as SpokenVoiceStatus | undefined;
        if (status) setVoiceStatus(status);
        setStatus(v2VoiceNotReadyMessage(status));
        setProgress({ phase: "failed", percent: 0 });
        try {
          const refreshed = await api.getProject(project.id);
          applyProject(refreshed.project);
          if (refreshed.voice_status) setVoiceStatus(refreshed.voice_status);
        } catch {
          // The message above still matches the render response.
        }
        return;
      }
      setProgress({ phase: "failed", percent: 0 });
      setStatus(error instanceof ApiResponseError
        ? String(error.body.message ?? "Render could not start.")
        : "Render could not start.");
      return;
    }
    const fallback = { frame: "reel" as const, job_id: job.job_id };
    const frames = job.frames?.length ? job.frames : [fallback];
    const primaryJob = frames[0] ?? fallback;
    setJobId(primaryJob.job_id);
    setFrameJobs(frames);
    setStep("render");
    const urls: Record<string, string> = {};
    for (const [index, frame] of frames.entries()) {
      const url = await followRender(frame.job_id, "", index === 0);
      if (url) urls[frame.job_id] = url;
    }
    setFrameDownloads(urls);
    if (urls[primaryJob.job_id]) setProgress({ phase: "complete", percent: 100 });
    if (frames.some((frame) => !urls[frame.job_id]) && Object.keys(urls).length) {
      setStatus("One frame did not finish. Download the frame that did.");
    }
  }

  async function retryRender() {
    setDownloadUrl("");
    setProgress({ phase: "queued", percent: 0 });
    await requestRender(renderKind);
  }

  async function refreshPreviewUrl() {
    if (!jobId) return;
    try {
      const result = await api.request<{ url: string }>(`/api/render-jobs/${jobId}/download`);
      setDownloadUrl(result.url);
    } catch {
      setStatus(renderKind === "final"
        ? "Export link expired and could not be refreshed."
        : "Preview link expired and could not be refreshed.");
    }
  }

  async function cancelRender() {
    const ids = frameJobs.length ? frameJobs.map((item) => item.job_id) : (jobId ? [jobId] : []);
    if (!ids.length) return;
    await Promise.all(ids.map((id) => api.request(`/api/render-jobs/${id}/cancel`, { method: "POST" })));
    setProgress({ phase: "cancelled", percent: 0 });
  }

  async function signOut() {
    if (!authSetup.gateway) return;
    setAuthBusy(true);
    try {
      await authSetup.gateway.signOut();
      setStatus("");
    } catch {
      setStatus("Sign out could not be completed. Please try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function loadFalCredential() {
    setFalBusy(true);
    try {
      const view = await api.request<FalCredentialView>("/api/providers/fal/credential");
      setFalCredential(view);
      setFalUnavailable(false);
    } catch (error) {
      setFalCredential(undefined);
      setFalUnavailable(error instanceof ApiResponseError && error.status === 503);
    } finally {
      setFalBusy(false);
    }
  }

  async function loadPexelsCredential() {
    setPexelsBusy(true);
    try {
      const view = await api.request<PexelsCredentialView>("/api/providers/pexels/credential");
      setPexelsCredential(view);
      setPexelsUnavailable(false);
    } catch (error) {
      setPexelsCredential(undefined);
      setPexelsUnavailable(error instanceof ApiResponseError && error.status === 503);
    } finally {
      setPexelsBusy(false);
    }
  }

  async function connectPexels() {
    if (!pexelsKey.trim()) return;
    if (pexelsCredential?.connected && !window.confirm("Replace your saved Pexels API key?")) return;
    setPexelsBusy(true);
    try {
      const view = await api.request<PexelsCredentialView>("/api/providers/pexels/credential", {
        method: "PUT",
        body: JSON.stringify({ api_key: pexelsKey })
      });
      setPexelsCredential(view);
      setPexelsUnavailable(false);
      setStatus("Pexels connected. Licensed searches now use your encrypted key.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "Pexels rejected this API key. Check it and try again."
        : type === "provider_unavailable"
          ? "Pexels could not be reached. Your existing projects are safe."
          : "Pexels could not be connected.");
    } finally {
      setPexelsKey("");
      setPexelsBusy(false);
    }
  }

  async function testPexels() {
    setPexelsBusy(true);
    try {
      const view = await api.request<PexelsCredentialView>("/api/providers/pexels/credential/test", { method: "POST" });
      setPexelsCredential(view);
      setStatus("Pexels connection verified.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "Pexels rejected the saved key. Replace or disconnect it."
        : "Pexels could not verify the saved key. Try again later.");
    } finally {
      setPexelsBusy(false);
    }
  }

  async function disconnectPexels() {
    if (!window.confirm("Disconnect Pexels and delete your saved encrypted key? Licensed search will stop working.")) return;
    setPexelsBusy(true);
    try {
      await api.request("/api/providers/pexels/credential", { method: "DELETE" });
      setPexelsCredential({ provider: "pexels", connected: false });
      setPexelsKey("");
      setStatus("Pexels disconnected. You can still upload your own media.");
    } catch {
      setStatus("Pexels could not be disconnected. Try again.");
    } finally {
      setPexelsBusy(false);
    }
  }

  async function loadCivitaiCredential() {
    setCivitaiBusy(true);
    try {
      const view = await api.request<CivitaiCredentialView>("/api/providers/civitai/credential");
      setCivitaiCredential(view);
      setCivitaiUnavailable(false);
    } catch (error) {
      setCivitaiCredential(undefined);
      setCivitaiUnavailable(error instanceof ApiResponseError && error.status === 503);
    } finally {
      setCivitaiBusy(false);
    }
  }

  async function loadCivitaiSettings() {
    try {
      const view = await api.request<CivitaiSettingsView>("/api/providers/civitai/settings");
      setCivitaiSettings(view);
      setCivitaiNsfwLevel(view.max_nsfw_level);
      setCivitaiCreatorsDraft(view.allowed_creators.join(", "));
      setCivitaiMinShortSide(view.min_short_side);
      setCivitaiVideosInAutoFill(view.videos_in_auto_fill === true);
      setCivitaiUnavailable(false);
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 503) setCivitaiUnavailable(true);
    }
  }

  async function saveCivitaiSettings() {
    if (!civitaiSettings) return;
    setCivitaiSettingsBusy(true);
    try {
      const view = await api.request<CivitaiSettingsView>("/api/providers/civitai/settings", {
        method: "PUT",
        body: JSON.stringify({
          max_nsfw_level: civitaiNsfwLevel,
          allowed_creators: civitaiCreatorsDraft.split(",").map((name) => name.trim()).filter(Boolean),
          min_short_side: civitaiMinShortSide,
          videos_in_auto_fill: civitaiVideosInAutoFill
        })
      });
      setCivitaiSettings(view);
      setCivitaiNsfwLevel(view.max_nsfw_level);
      setCivitaiCreatorsDraft(view.allowed_creators.join(", "));
      setCivitaiMinShortSide(view.min_short_side);
      setCivitaiVideosInAutoFill(view.videos_in_auto_fill === true);
      setStatus("Civitai filters saved.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "validation"
        ? "Civitai filters were not valid. Check the level, creators, and minimum resolution."
        : "Civitai filters could not be saved. Try again.");
    } finally {
      setCivitaiSettingsBusy(false);
    }
  }

  async function connectCivitai() {
    if (!civitaiKey.trim()) return;
    if (civitaiCredential?.connected && !window.confirm("Replace your saved Civitai API key?")) return;
    setCivitaiBusy(true);
    try {
      const view = await api.request<CivitaiCredentialView>("/api/providers/civitai/credential", {
        method: "PUT",
        body: JSON.stringify({ api_key: civitaiKey })
      });
      setCivitaiCredential(view);
      setCivitaiUnavailable(false);
      setStatus("Civitai connected. Safe image search now uses your encrypted key.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "Civitai rejected this API key. Check it and try again."
        : type === "provider_unavailable"
          ? "Civitai could not be reached. Your existing projects are safe."
          : "Civitai could not be connected.");
    } finally {
      setCivitaiKey("");
      setCivitaiBusy(false);
    }
  }

  async function testCivitai() {
    setCivitaiBusy(true);
    try {
      const view = await api.request<CivitaiCredentialView>("/api/providers/civitai/credential/test", { method: "POST" });
      setCivitaiCredential(view);
      setStatus("Civitai connection verified.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "Civitai rejected the saved key. Replace or disconnect it."
        : "Civitai could not verify the saved key. Try again later.");
    } finally {
      setCivitaiBusy(false);
    }
  }

  async function disconnectCivitai() {
    if (!window.confirm("Disconnect Civitai and delete your saved encrypted key? Image search will stop working.")) return;
    setCivitaiBusy(true);
    try {
      await api.request("/api/providers/civitai/credential", { method: "DELETE" });
      setCivitaiCredential({ provider: "civitai", connected: false });
      setCivitaiKey("");
      setStatus("Civitai disconnected. You can still upload your own media.");
    } catch {
      setStatus("Civitai could not be disconnected. Try again.");
    } finally {
      setCivitaiBusy(false);
    }
  }

  async function connectFal() {
    if (!falKey.trim()) return;
    if (falCredential?.connected && !window.confirm("Replace your saved FAL API key? Active generation must finish first.")) return;
    setFalBusy(true);
    try {
      const view = await api.request<FalCredentialView>("/api/providers/fal/credential", {
        method: "PUT",
        body: JSON.stringify({ api_key: falKey })
      });
      setFalCredential(view);
      setFalUnavailable(false);
      setStatus("FAL connected. The key is encrypted and will never be shown again.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "FAL rejected this API key. Create an API-scope key and try again."
        : type === "provider_unavailable"
          ? "FAL could not be reached. Your existing projects are safe."
          : "FAL could not be connected.");
    } finally {
      setFalKey("");
      setFalBusy(false);
    }
  }

  async function testFal() {
    setFalBusy(true);
    try {
      const view = await api.request<FalCredentialView>("/api/providers/fal/credential/test", { method: "POST" });
      setFalCredential(view);
      setStatus("FAL connection verified.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "invalid_provider_credential"
        ? "FAL rejected the saved key. Replace or disconnect it."
        : "FAL could not verify the saved key. Try again later.");
    } finally {
      setFalBusy(false);
    }
  }

  async function disconnectFal() {
    if (!window.confirm("Disconnect FAL and delete your saved encrypted key?")) return;
    setFalBusy(true);
    try {
      await api.request("/api/providers/fal/credential", { method: "DELETE" });
      setFalCredential({ provider: "fal", connected: false });
      setFalKey("");
      setStatus("FAL disconnected.");
    } catch {
      setStatus("FAL could not be disconnected. Try again.");
    } finally {
      setFalBusy(false);
    }
  }

  function showPexelsLock() {
    setFeatureLock(pexelsUnavailable
      ? { title: "Pexels is unavailable", message: "This deployment cannot connect Pexels. Upload your own media instead." }
      : { title: "Pexels stock is locked", message: "Connect your Pexels API key to search real stock video.", action: "settings" });
  }

  function showCivitaiLock() {
    setFeatureLock(civitaiUnavailable
      ? { title: "Civitai is unavailable", message: "This deployment cannot connect Civitai. Upload your own media instead." }
      : { title: "Civitai images are locked", message: "Connect your Civitai API key to search safe, creator-attributed images.", action: "settings" });
  }

  function falJobStorageKey(projectId: string, sceneId: string) {
    return `fengine-fal-job:${projectId}:${sceneId}`;
  }

  function falGenerationActive(state: string) {
    return !["ready", "cancelled", "failed", "submission_uncertain", "quoted"].includes(state);
  }

  function falGenerationReviewable(job: GenerationJobView | undefined) {
    return Boolean(job?.state === "ready" && job.result_media?.state === "ready");
  }

  function falGenFailureMessage(job: GenerationJobView): string {
    switch (job.failure_code) {
      case "submission_uncertain":
        return "FAL may have started this job. Check your FAL dashboard before generating again.";
      case "inspection_rejected":
        return "The generated image did not pass media inspection.";
      case "credential":
        return "FAL rejected the saved key. Replace or disconnect it in Settings.";
      case "rate_limited":
        return "FAL rate-limited this request. Wait a moment and try again.";
      case "unsafe_output":
        return "FAL blocked this output. Try a different prompt.";
      default:
        return "FAL generation failed. Your scene media was not changed.";
    }
  }

  function openFalGenerate(scene: Scene) {
    if (!falCredential?.connected || falUnavailable) {
      showFalLock();
      return;
    }
    if (falGenJob?.scene_id === scene.id) {
      setFalGenPrompt(falGenJob.prompt);
      setFalGenOpen(true);
      if (falGenerationActive(falGenJob.state) && falGenPollRef.current !== falGenJob.id) {
        void pollFalGeneration(falGenJob.id);
      }
      return;
    }
    setFalGenJob(undefined);
    setFalGenOpen(true);
    void (async () => {
      setFalGenPrompt(
        project
          ? (await sceneMediaIntentForScene(project, scene, architecture)).image_prompt
          : scene.visual_prompt?.trim() || ""
      );
      const projectId = project?.id;
      if (!projectId) return;
      const stored = localStorage.getItem(falJobStorageKey(projectId, scene.id));
      if (!stored) return;
      try {
        const job = await api.request<GenerationJobView>(`/api/generation-jobs/${stored}`);
        setFalGenJob(job);
        setFalGenPrompt(job.prompt);
        if (falGenerationActive(job.state) && falGenPollRef.current !== job.id) {
          void pollFalGeneration(job.id);
        }
      } catch {
        localStorage.removeItem(falJobStorageKey(projectId, scene.id));
      }
    })();
  }

  async function quoteFalImage() {
    if (!project || !activeScene) return;
    const prompt = falGenPrompt.trim();
    if (!prompt || prompt.length > 500) {
      setStatus("Enter an image prompt between 1 and 500 characters.");
      return;
    }
    setFalGenBusy(true);
    setStatus("Requesting FAL price…");
    try {
      const job = await api.request<GenerationJobView>(
        `/api/projects/${project.id}/scenes/${activeScene.id}/fal/image-quotes`,
        { method: "POST", body: JSON.stringify({ prompt }) }
      );
      setFalGenJob(job);
      localStorage.setItem(falJobStorageKey(project.id, activeScene.id), job.id);
      setStatus("Review the FAL price, then confirm to generate one image.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "fal_not_connected"
        ? "Connect your FAL API key in Settings first."
        : type === "fal_generation_busy"
          ? "Only one active FAL generation is allowed. Wait or cancel it."
          : type === "invalid_provider_credential"
            ? "FAL rejected the saved key. Replace it in Settings."
            : "FAL could not price this image. Try again later.");
    } finally {
      setFalGenBusy(false);
    }
  }

  async function confirmFalImage() {
    if (!project || !activeScene || !falGenJob || falGenJob.state !== "quoted") return;
    if (falGenJob.quote.estimated_total === null) return;
    setFalGenBusy(true);
    setStatus("Confirming FAL generation…");
    try {
      const job = await api.request<GenerationJobView>(`/api/generation-jobs/${falGenJob.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ idempotency_key: newCommandId() })
      });
      setFalGenJob(job);
      localStorage.setItem(falJobStorageKey(project.id, activeScene.id), job.id);
      setFalGenOpen(false);
      setStatus(`Generating still for scene ${activeScene.order + 1} in the background. You can keep editing.`);
      void pollFalGeneration(job.id);
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "quote_expired"
        ? "This quote expired. Request a new price."
        : type === "quote_incomplete"
          ? "FAL could not calculate a total for this model."
          : "FAL generation could not be confirmed.");
    } finally {
      setFalGenBusy(false);
    }
  }

  async function pollFalGeneration(jobId: string) {
    if (falGenPollRef.current === jobId) return;
    falGenPollRef.current = jobId;
    const deadline = Date.now() + 12 * 60_000;
    try {
      while (Date.now() < deadline) {
        try {
          const job = await api.request<GenerationJobView>(`/api/generation-jobs/${jobId}`);
          setFalGenJob(job);
          if (["ready", "cancelled", "failed", "submission_uncertain"].includes(job.state)) {
            if (job.state === "ready") setStatus("AI still ready. Open Generate AI image to review it.");
            else if (job.state === "cancelled") setStatus("FAL generation cancelled.");
            else setStatus(falGenFailureMessage(job));
            return;
          }
          setStatus(`FAL generation · ${job.state.replaceAll("_", " ")}`);
        } catch {
          setStatus("Could not refresh FAL generation status.");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      setStatus("FAL generation is still running. Reopen Generate AI image to check again.");
    } finally {
      if (falGenPollRef.current === jobId) falGenPollRef.current = undefined;
    }
  }

  async function cancelFalGeneration() {
    if (!falGenJob) return;
    setFalGenBusy(true);
    try {
      const job = await api.request<GenerationJobView>(`/api/generation-jobs/${falGenJob.id}/cancel`, { method: "POST" });
      setFalGenJob(job);
      setStatus(job.state === "cancelled"
        ? "FAL generation cancelled."
        : "Cancel requested. FAL may still bill work that already started.");
    } catch {
      setStatus("FAL generation could not be cancelled.");
    } finally {
      setFalGenBusy(false);
    }
  }

  async function useFalGeneratedMedia() {
    if (!project || !falGenJob?.result_media || falGenJob.result_media.state !== "ready") return;
    const scene = project.scenes.find(({ id }) => id === falGenJob.scene_id);
    if (!scene) return;
    setFalGenBusy(true);
    setBusy(true);
    try {
      const media = falGenJob.result_media;
      const updated = await api.command(project.id, project.revision, "update_scene", {
        scene: sceneWithAttachedMedia(scene, media.id)
      });
      applyProject(updated);
      setSceneMedia((current) => ({ ...current, [media.id]: media }));
      setSceneProgress((current) => ({ ...current, [scene.id]: "ready" }));
      localStorage.removeItem(falJobStorageKey(project.id, scene.id));
      setFalGenOpen(false);
      setStatus(`Scene ${scene.order + 1} uses AI-generated with FAL still.`);
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId: scene.id,
          operation: "AI media attach"
        });
        return;
      }
      setStatus("Generated still could not be attached.");
    } finally {
      setFalGenBusy(false);
      setBusy(false);
    }
  }


  function falVideoStorageKey(projectId: string, sceneId: string) {
    return `fengine-fal-video:${projectId}:${sceneId}`;
  }

  function openFalAnimate(scene: Scene, options: { autoQuote?: boolean } = {}) {
    if (!falCredential?.connected || falUnavailable) {
      showFalLock();
      return;
    }
    const media = scene.media_id ? sceneMedia[scene.media_id] : undefined;
    // autoQuote callers already filtered ready stills; sceneMedia state may lag one render.
    if (!options.autoQuote) {
      if (!isReadyStillMedia(media)) {
        setStatus("Animate needs a ready still image on this scene.");
        return;
      }
    } else if (!scene.media_id) {
      setStatus("Animate needs a ready still image on this scene.");
      return;
    }
    if (falVideoJob?.scene_id === scene.id) {
      setFalVideoPrompt(falVideoJob.prompt);
      setFalVideoOpen(true);
      if (falGenerationActive(falVideoJob.state) && falVideoPollRef.current !== falVideoJob.id) {
        void pollFalVideo(falVideoJob.id);
      }
      return;
    }
    setFalVideoJob(undefined);
    setFalVideoOpen(true);
    void (async () => {
      const prompt = project
        ? (await sceneMediaIntentForScene(project, scene, architecture)).video_motion_prompt
        : "gentle camera drift, subtle motion";
      setFalVideoPrompt(prompt);
      const projectId = project?.id;
      if (!projectId) return;
      const stored = localStorage.getItem(falVideoStorageKey(projectId, scene.id));
      if (stored) {
        try {
          const job = await api.request<GenerationJobView>(`/api/generation-jobs/${stored}`);
          setFalVideoJob(job);
          setFalVideoPrompt(job.prompt);
          if (falGenerationActive(job.state) && falVideoPollRef.current !== job.id) {
            void pollFalVideo(job.id);
          }
          return;
        } catch {
          localStorage.removeItem(falVideoStorageKey(projectId, scene.id));
        }
      }
      if (options.autoQuote) await quoteFalVideo(scene, prompt);
    })();
  }

  async function quoteFalVideo(scene: Scene | undefined = activeScene, motionPrompt?: string) {
    if (!project || !scene?.media_id) return;
    const prompt = (motionPrompt ?? falVideoPrompt).trim();
    if (!prompt || prompt.length > 500) {
      setStatus("Enter a motion prompt between 1 and 500 characters.");
      return;
    }
    setFalVideoBusy(true);
    setStatus("Requesting FAL video price…");
    try {
      const job = await api.request<GenerationJobView>(
        `/api/projects/${project.id}/scenes/${scene.id}/fal/video-quotes`,
        {
          method: "POST",
          body: JSON.stringify({ source_media_id: scene.media_id, motion_prompt: prompt })
        }
      );
      setFalVideoJob(job);
      localStorage.setItem(falVideoStorageKey(project.id, scene.id), job.id);
      setStatus(animateStillQueueRef.current.length
        ? "Review the FAL price, then confirm. It is charged to your FAL account."
        : "Review the FAL price, then confirm to generate one 6-second video.");
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      const detail = error instanceof ApiResponseError && typeof error.body.message === "string"
        ? error.body.message.trim()
        : "";
      setStatus(type === "fal_not_connected"
        ? "Connect your FAL API key in Settings first."
        : type === "fal_generation_busy"
          ? "Only one active FAL generation is allowed. Wait or cancel it."
          : type === "invalid_provider_credential"
            ? "FAL rejected the saved key. Replace it in Settings."
            : type === "validation" && detail
              ? detail
              : "FAL could not price this video. Check that the scene still has a ready JPEG, PNG, or WebP portrait.");
    } finally {
      setFalVideoBusy(false);
    }
  }

  async function confirmFalVideo() {
    if (!project || !activeScene || !falVideoJob || falVideoJob.state !== "quoted") return;
    if (falVideoJob.quote.estimated_total === null) return;
    setFalVideoBusy(true);
    setStatus("Confirming FAL video generation…");
    try {
      const job = await api.request<GenerationJobView>(`/api/generation-jobs/${falVideoJob.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ idempotency_key: newCommandId() })
      });
      setFalVideoJob(job);
      localStorage.setItem(falVideoStorageKey(project.id, activeScene.id), job.id);
      setFalVideoOpen(false);
      setStatus(`Animating scene ${activeScene.order + 1} in the background. You can keep editing.`);
      void pollFalVideo(job.id);
    } catch (error) {
      const type = error instanceof ApiResponseError ? error.body.type : undefined;
      setStatus(type === "quote_expired"
        ? "This quote expired. Request a new price."
        : type === "source_changed"
          ? "The source image changed. Request a new price."
          : "FAL video generation could not be confirmed.");
    } finally {
      setFalVideoBusy(false);
    }
  }

  async function pollFalVideo(jobId: string) {
    if (falVideoPollRef.current === jobId) return;
    falVideoPollRef.current = jobId;
    const deadline = Date.now() + 25 * 60_000;
    try {
      while (Date.now() < deadline) {
        try {
          const job = await api.request<GenerationJobView>(`/api/generation-jobs/${jobId}`);
          setFalVideoJob(job);
          if (["ready", "cancelled", "failed", "submission_uncertain"].includes(job.state)) {
            if (job.state === "ready") setStatus("AI video ready. Open Animate this image to review it.");
            else if (job.state === "cancelled") setStatus("FAL video generation cancelled.");
            else setStatus(falGenFailureMessage(job));
            return;
          }
          setStatus(`FAL video · ${job.state.replaceAll("_", " ")}`);
        } catch {
          setStatus("Could not refresh FAL video status.");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      setStatus("FAL video is still running. Reopen Animate this image to check again.");
    } finally {
      if (falVideoPollRef.current === jobId) falVideoPollRef.current = undefined;
    }
  }

  async function cancelFalVideo() {
    if (!falVideoJob) return;
    setFalVideoBusy(true);
    try {
      const job = await api.request<GenerationJobView>(`/api/generation-jobs/${falVideoJob.id}/cancel`, { method: "POST" });
      setFalVideoJob(job);
      setStatus(job.state === "cancelled"
        ? "FAL video generation cancelled."
        : "Cancel requested. FAL may still bill work that already started.");
    } catch {
      setStatus("FAL video generation could not be cancelled.");
    } finally {
      setFalVideoBusy(false);
    }
  }

  async function useFalVideoMedia() {
    if (!project || !falVideoJob?.result_media || falVideoJob.result_media.state !== "ready") return;
    const scene = project.scenes.find(({ id }) => id === falVideoJob.scene_id);
    if (!scene) return;
    setFalVideoBusy(true);
    setBusy(true);
    try {
      const media = falVideoJob.result_media;
      const { left_empty: _leftEmpty, ...sceneWithoutLeftEmpty } = scene;
      const updated = await api.command(project.id, project.revision, "update_scene", {
        scene: { ...sceneWithoutLeftEmpty, media_id: media.id }
      });
      applyProject(updated);
      setSceneMedia((current) => ({ ...current, [media.id]: media }));
      setSceneProgress((current) => ({ ...current, [scene.id]: "ready" }));
      localStorage.removeItem(falVideoStorageKey(project.id, scene.id));
      setFalVideoOpen(false);
      setStatus(`Scene ${scene.order + 1} uses AI-generated FAL video. Preview may loop or trim to the scene duration.`);
      if (animateStillQueueRef.current[0] === scene.id) advanceAnimateStillQueue();
    } catch (error) {
      if (error instanceof ApiResponseError && error.status === 409) {
        openConflict(error.body.authoritative_snapshot as unknown as ProjectSnapshot, {
          sceneId: scene.id,
          operation: "AI video attach"
        });
        return;
      }
      setStatus("Generated video could not be attached.");
    } finally {
      setFalVideoBusy(false);
      setBusy(false);
    }
  }

  function showFalLock() {
    if (falUnavailable) {
      setFeatureLock({
        title: "FAL generation unavailable",
        message: "AI still and video generation is not available in this environment. Upload your own media or use licensed Pexels stock from Settings.",
        action: "settings"
      });
      return;
    }
    setFeatureLock(falCredential?.connected
      ? { title: "Generate AI stills from a scene", message: "Open a scene in the storyboard and choose Generate AI image. Each still is quoted and confirmed before FAL charges your account." }
      : { title: "FAL generation is locked", message: "Connect your FAL API key in Settings. AI still generation unlocks in the storyboard after you connect.", action: "settings" });
  }

  function showFutureLock() {
    setFeatureLock({ title: "More providers are coming", message: "This option is not available yet. No setup is required." });
  }

  const activeScene = project?.scenes.find(({ id }) => id === activeSceneId)
    ?? project?.scenes[0]; // read-only fallback for an old/recovered selection
  const activeSceneNumber = activeScene ? activeScene.order + 1 : 0;
  const activeEmptyReason = activeScene ? sceneEmptyReasonFor(activeScene) : undefined;
  const activeMediaId = activeScene?.media_id;
  const activeMediaRaw = activeMediaId ? sceneMedia[activeMediaId] : undefined;
  const activeMediaIsPicture = isReadyPictureMedia(activeMediaRaw);
  const activeMedia = activeMediaIsPicture ? activeMediaRaw : undefined;
  const activePreviewUrl = scenePreviewUrl(activeMedia);
  const activeVideoPreparing = Boolean(activeScene && falVideoJob?.scene_id === activeScene.id && falGenerationActive(falVideoJob.state));
  const activeImagePreparing = Boolean(activeScene && falGenJob?.scene_id === activeScene.id && falGenerationActive(falGenJob.state));
  const activePreparing = activeVideoPreparing || activeImagePreparing;
  const measuredActive = previewSize?.url === activePreviewUrl ? previewSize : undefined;
  const wideStill = isWideMedia(activeMedia?.detected?.width, activeMedia?.detected?.height)
    || isWideMedia(measuredActive?.width, measuredActive?.height);
  useEffect(() => {
    if (!project?.id) return;
    const projectId = project.id;
    let cancelled = false;
    void (async () => {
      for (const scene of project.scenes) {
        const stored = localStorage.getItem(falVideoStorageKey(projectId, scene.id));
        if (!stored) continue;
        try {
          const job = await api.request<GenerationJobView>(`/api/generation-jobs/${stored}`);
          if (cancelled || job.kind !== "image_to_video") return;
          setFalVideoJob((current) => (current?.id === job.id ? current : job));
          setFalVideoPrompt(job.prompt);
          if (falGenerationActive(job.state)) void pollFalVideo(job.id);
        } catch {
          if (!cancelled) localStorage.removeItem(falVideoStorageKey(projectId, scene.id));
        }
        return;
      }
    })();
    return () => { cancelled = true; };
  }, [project?.id]);
  useEffect(() => {
    if (!activeScene || previewPan.current) return;
    setCropFocus({ x: clampFocus(activeScene.focal_x), y: clampFocus(activeScene.focal_y) });
  }, [activeScene?.id, activeScene?.focal_x, activeScene?.focal_y]);
  useEffect(() => {
    setOverlayCaption(activeScene?.caption ?? "");
  }, [activeScene?.id, activeScene?.title, activeScene?.caption]);
  useEffect(() => {
    setCtaDraft(project?.brief.cta ?? "");
  }, [project?.id, project?.brief.cta]);
  const allScenesHaveMedia = Boolean(project?.scenes.length && project.scenes.every((scene) =>
    sceneReadyForExport(scene, sceneMedia, sceneEmptyReasonFor(scene))));
  const allScenesHavePreview = Boolean(project?.scenes.length && project.scenes.every((scene) =>
    sceneVisualReady(scene, sceneMedia)
    && (isCardSceneKind(sceneKindOf(scene)) || scenePreviewUrl(sceneMedia[scene.media_id!]))));
  const v2ExportBlockingOrders = project
    ? exportBlockingSceneOrders(project.scenes, sceneMedia, sceneEmptyReasonFor)
    : [];
  const v2ExportHintText = v2ExportHint(v2ExportBlockingOrders, voiceStatus);
  useEffect(() => {
    if (!candidates.length && !civitaiCandidates.length) return;
    candidatesRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [candidates, civitaiCandidates, activeSceneId]);
  // One clock for the whole stage: the picture, the crop, the mark and the
  // spoken word all seek from this elapsed time, so a scrub lands on the frame
  // the export renders at the same time.
  const sceneElapsedMs = livePlaying
    ? sceneClock.current.elapsedAtPause + Math.max(0, playTick - sceneClock.current.startedAt)
    : sceneClock.current.elapsedAtPause;
  const previewHeld = livePlaying || previewFrozen;
  const previewScene = previewHeld
    ? (project?.scenes.find(({ id }) => id === playSceneId) ?? activeScene)
    : activeScene;
  const liveOverlay = previewScene?.id === activeScene?.id;
  // Prefer the live draft, then the saved scene caption, so a Title look still
  // paints after a Style switch even if the draft field briefly lags.
  const shownCaption = (liveOverlay
    ? (overlayCaption.trim() || activeScene?.caption || "")
    : previewScene?.caption ?? "").trim();
  const overlayGhost = !shownCaption && !livePlaying;
  const previewMediaRaw = previewScene?.media_id ? sceneMedia[previewScene.media_id] : undefined;
  const previewMedia = isReadyPictureMedia(previewMediaRaw) ? previewMediaRaw : undefined;
  const previewUrl = scenePreviewUrl(previewMedia);
  const measuredPreview = previewSize?.url === previewUrl ? previewSize : undefined;
  const previewFocus = {
    x: clampFocus(previewHeld ? previewScene?.focal_x ?? cropFocus.x : cropFocus.x),
    y: clampFocus(previewHeld ? previewScene?.focal_y ?? cropFocus.y : cropFocus.y)
  };
  const previewContain = previewScene?.fit === "contain";
  const previewMark = brandMarkLayout(project?.brief.brand_mark_size);
  const previewSource = measuredPreview
    ? { width: measuredPreview.width, height: measuredPreview.height }
    : previewMedia?.detected?.width && previewMedia.detected.height
      ? { width: previewMedia.detected.width, height: previewMedia.detected.height }
      : undefined;
  // The frame only supplies the aspect ratio and the mark box; the DOM paints
  // the same fractions the worker prints with.
  const seekFrame = previewIsDesktop ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
  const previewSeek = previewScene
    ? livePreviewFrame(previewScene, sceneElapsedMs, project?.brief ?? {}, seekFrame, previewSource)
    : undefined;
  const previewStillPosition = {
    objectPosition: `${previewFocus.x * 100}% ${previewFocus.y * 100}%`
  };
  const previewPosition = {
    ...previewStillPosition,
    // Seeked, never animated: the transform comes from the same elapsed time as
    // the crop, the mark and the spoken word, so a scrub cannot leave it behind.
    transform: previewSeek?.transform,
    transformOrigin: "50% 50%"
  };
  const previewMarkStyle = {
    ["--mark-width" as string]: `${previewMark.width * 100}%`,
    ["--mark-right" as string]: `${previewMark.right * 100}%`,
    ["--mark-top" as string]: `${previewMark.top * 100}%`,
    ["--mark-opacity" as string]: `${previewMark.opacity}`
  };
  // No CSS keyframes: the picture is drawn at the helper's frame, so a pause or
  // a scrub shows the same crop the export would render at that moment.
  // Contain draws the blurred, moving backdrop and the whole picture above it,
  // which is what the worker composites for a scene that keeps its text whole.
  // Idle browsing may loop; live play also loops so a short clip fills the scene
  // the same way the worker's -stream_loop -1 path does.
  const previewVideoLoops = previewMediaShouldLoop(livePlaying, previewFrozen) || livePlaying;
  const previewMediaNode = (motion: boolean) => previewMedia?.detected?.type === "video/mp4"
    ? <video ref={previewVideoRef} key={previewScene?.id} src={previewUrl} muted playsInline autoPlay={livePlaying} loop={previewVideoLoops} controls={false} preload="metadata" draggable={false} style={motion ? previewPosition : previewStillPosition} onLoadedMetadata={(event) => notePreviewPixels(previewUrl, event.currentTarget.videoWidth, event.currentTarget.videoHeight)} />
    : <img key={previewScene?.id} src={previewUrl} alt={previewMedia?.attribution ? `Selected stock video by ${previewMedia.attribution.creator}` : "Selected gallery media"} draggable={false} style={motion ? previewPosition : previewStillPosition} onLoad={(event) => notePreviewPixels(previewUrl, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} />;
  const playhead = livePlayhead(project?.scenes ?? [], playSceneId || previewScene?.id || "", sceneElapsedMs);
  playheadOffsetRef.current = playhead.offsetMs;
  const timeline = liveTimeline(project?.scenes ?? []);
  const soundtrack = project?.brief.soundtrack;
  const soundtrackMedia = soundtrack?.kind === "upload" && soundtrack.media_id
    ? sceneMedia[soundtrack.media_id]
    : undefined;
  const soundtrackUrl = soundtrack?.kind === "upload" && soundtrack.media_id
    ? scenePreviewUrl(sceneMedia[soundtrack.media_id])
    : soundtrack?.kind === "stock"
      ? stockBedUrl(soundtrack.stock_id)
      : undefined;
  const beatMarks = soundtrack ? musicLaneBeats(playhead.totalMs, soundtrack.bpm) : [];
  const selectedStockBed = soundtrack?.kind === "stock"
    ? stockBeds.find((bed) => bed.id === soundtrack.stock_id)
    : undefined;
  const soundtrackHint = !soundtrack
    ? ""
    : soundtrack.kind === "stock"
      ? `${selectedStockBed?.title ?? "Catalog"} · Export video mixes this bed`
      : soundtrackMedia?.attribution?.source === "Mixkit"
        ? `${soundtrackMedia.attribution.title ?? "Mixkit"} · ${soundtrackMedia.attribution.creator} · Mixkit · Export video mixes this bed`
        : `Uploaded · Export video mixes this bed`;
  const musicLabel = !soundtrack
    ? "Add music"
    : soundtrack.kind === "stock"
      ? (selectedStockBed?.title ?? "Music bed")
      : soundtrackMedia?.attribution?.title ?? "Uploaded music";
  // The suggestion follows the tempo in the box, which is the tempo the next
  // blur saves; a cleared box falls back to the saved project tempo.
  const typedBpm = bpmDraft.trim() === "" ? undefined : clampBpm(Number(bpmDraft));
  const suggestionBpm = soundtrack ? typedBpm ?? clampBpm(soundtrack.bpm) : undefined;
  const bpmSuggestion = suggestionBpm === undefined ? undefined : suggestedStockBed(suggestionBpm);
  // The BPM box follows the project tempo, including the tempo a bed pick just
  // wrote. A hand typed value stays in the box until the next bed pick or until
  // the saved project tempo catches up with it.
  useEffect(() => {
    setBpmDraft(soundtrack ? String(clampBpm(soundtrack.bpm)) : "");
  }, [project?.id, soundtrack?.kind, soundtrack?.stock_id, soundtrack?.bpm]);
  // The level slider is controlled so a reload or a newer snapshot moves it too.
  useEffect(() => {
    setLevelDraft(soundtrack?.level ?? 0.8);
  }, [project?.id, soundtrack?.kind, soundtrack?.stock_id, soundtrack?.media_id, soundtrack?.level]);
  const voiceover = project?.brief.voiceover;
  const voiceoverUrl = voiceover?.media_id ? scenePreviewUrl(sceneMedia[voiceover.media_id]) : undefined;
  const spokenScriptKey = project ? spokenMixKey(project.scenes) : "";
  // Words and the lit word come from the same seek as the picture, so a paused
  // or scrubbed stage highlights exactly the word the export would draw.
  const spoken = previewSeek?.spoken.words ?? [];
  const spokenIndex = previewSeek?.spoken.index ?? -1;
  const overlayLook = previewSeek?.overlay.look ?? "caption";
  const overlayPlace = previewSeek?.overlay.place ?? "bottom";
  const overlayHeadline = overlayLook === "title"
    ? (shownCaption || (overlayGhost ? "Title" : ""))
    : "";
  const overlayLine = overlayLook === "title"
    ? ""
    : shownCaption || (overlayGhost ? "Your caption" : "");
  // The stage paints the export's own look, place, and type: the seek already
  // read the shared overlay contract, and this style only forwards its numbers.
  const previewTypeStyle = previewSeek
    ? overlayStyle(previewSeek.overlay, Boolean(overlayHeadline), Boolean(overlayLine))
    : undefined;

  function readSceneElapsed(now = performance.now()) {
    return livePlaying
      ? sceneClock.current.elapsedAtPause + Math.max(0, now - sceneClock.current.startedAt)
      : sceneClock.current.elapsedAtPause;
  }

  function armSceneClock(elapsedMs: number, playing: boolean, now = performance.now()) {
    sceneClock.current.elapsedAtPause = Math.max(0, elapsedMs);
    sceneClock.current.startedAt = playing ? now : 0;
  }

  function playLivePreview() {
    userPausedPreview.current = false;
    const id = playSceneId || activeSceneId;
    setPlaySceneId(id);
    setPreviewFrozen(false);
    armSceneClock(sceneClock.current.elapsedAtPause, true);
    setLivePlaying(true);
    setPlayTick(performance.now());
    void previewVideoRef.current?.play().catch(() => undefined);
  }

  function pauseLivePreview() {
    userPausedPreview.current = true;
    armSceneClock(readSceneElapsed(), false);
    setPreviewFrozen(true);
    setLivePlaying(false);
    previewVideoRef.current?.pause();
  }

  function notePreviewPixels(url: string | undefined, width: number, height: number) {
    if (!url || width <= 0 || height <= 0) return;
    setPreviewSize((current) => current?.url === url && current.width === width && current.height === height
      ? current
      : { url, width, height });
  }

  function beginPreviewPan(event: { currentTarget: HTMLElement; pointerId: number; button: number; clientX: number; clientY: number; preventDefault: () => void }) {
    if (!previewUrl || event.button !== 0) return;
    const scene = previewScene ?? activeScene;
    if (!scene) return;
    const wasPlaying = livePlaying;
    if (wasPlaying) pauseLivePreview();
    if (scene.id !== activeSceneId) {
      setActiveSceneId(scene.id);
      setPlaySceneId(scene.id);
    }
    const startFocus = {
      x: clampFocus(wasPlaying ? scene.focal_x : cropFocus.x),
      y: clampFocus(wasPlaying ? scene.focal_y : cropFocus.y)
    };
    previewPan.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startFocus,
      moved: false,
      sceneId: scene.id,
      wasPlaying
    };
    setCropFocus(startFocus);
    setPreviewPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function movePreviewPan(event: { currentTarget: HTMLElement; pointerId: number; clientX: number; clientY: number }) {
    const pan = previewPan.current;
    if (!pan || event.pointerId !== pan.pointerId) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    if (!pan.moved && Math.hypot(event.clientX - pan.startX, event.clientY - pan.startY) < 4) return;
    pan.moved = true;
    setCropFocus(panFocus(pan.startFocus, {
      x: (event.clientX - pan.startX) / box.width,
      y: (event.clientY - pan.startY) / box.height
    }));
  }

  function endPreviewPan(event: { currentTarget: HTMLElement; pointerId: number; clientX: number; clientY: number }) {
    const pan = previewPan.current;
    if (!pan || event.pointerId !== pan.pointerId) return;
    previewPan.current = null;
    setPreviewPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const box = event.currentTarget.getBoundingClientRect();
    const next = pan.moved
      ? panFocus(pan.startFocus, {
          x: box.width <= 0 ? 0 : (event.clientX - pan.startX) / box.width,
          y: box.height <= 0 ? 0 : (event.clientY - pan.startY) / box.height
        })
      : pan.wasPlaying
        ? pan.startFocus
        : focusFromPoint({ x: event.clientX - box.left, y: event.clientY - box.top }, box);
    setCropFocus(next);
    if (pan.moved || !pan.wasPlaying) {
      void saveScenePatch(pan.sceneId, { focal_x: next.x, focal_y: next.y });
    }
  }

  function seekLivePreview(sceneId: string, elapsedMs = 0, playing = livePlaying) {
    setActiveSceneId(sceneId);
    setPlaySceneId(sceneId);
    armSceneClock(elapsedMs, playing);
    setPlayTick(performance.now());
    setBedSeek((current) => current + 1);
  }

  function stepLivePreview(direction: -1 | 1) {
    if (!project?.scenes.length) return;
    const ids = project.scenes.map(({ id }) => id);
    const currentId = playSceneId || activeSceneId || ids[0]!;
    if (direction < 0 && readSceneElapsed() > 400) {
      seekLivePreview(currentId, 0);
      return;
    }
    const nextId = direction < 0 ? previousLiveSceneId(ids, currentId) : nextLiveSceneId(ids, currentId);
    seekLivePreview(nextId, 0);
  }

  function restartLivePreview() {
    const first = project?.scenes[0];
    if (!first) return;
    userPausedPreview.current = false;
    setPreviewFrozen(false);
    seekLivePreview(first.id, 0, true);
    setLivePlaying(true);
  }

  function seekFromProgress(event: { currentTarget: HTMLElement; clientX: number }) {
    if (!project?.scenes.length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.width <= 0 ? 0 : Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const seek = seekLivePlayhead(project.scenes, ratio * playhead.totalMs);
    seekLivePreview(seek.sceneId, seek.sceneElapsedMs);
  }
  useEffect(() => {
    userPausedPreview.current = false;
    sceneClock.current = { startedAt: 0, elapsedAtPause: 0 };
    setPreviewFrozen(false);
    setPlaySceneId(activeSceneId || project?.scenes[0]?.id || "");
    setPlayTick(0);
  }, [project?.id]);
  useEffect(() => {
    if (step !== "editor" || !allScenesHavePreview || userPausedPreview.current) return;
    if (livePlaying) return;
    armSceneClock(0, true);
    setLivePlaying(true);
    setPlayTick(performance.now());
  }, [step, project?.id, allScenesHavePreview]);
  useEffect(() => {
    if (!livePlaying || step !== "editor" || !project?.scenes.length) return;
    const tick = () => {
      const now = performance.now();
      const current = project.scenes.find(({ id }) => id === playSceneId) ?? project.scenes[0];
      if (!current) return;
      const elapsed = sceneClock.current.elapsedAtPause + Math.max(0, now - sceneClock.current.startedAt);
      if (elapsed >= Math.max(500, current.duration_ms)) {
        const nextId = nextLiveSceneId(project.scenes.map(({ id }) => id), current.id);
        sceneClock.current = { startedAt: now, elapsedAtPause: 0 };
        setPlaySceneId(nextId);
        setActiveSceneId(nextId);
      }
      setPlayTick(now);
    };
    const timer = window.setInterval(tick, 100);
    tick();
    return () => window.clearInterval(timer);
  }, [livePlaying, step, project, playSceneId]);
  useEffect(() => {
    if (step !== "editor") return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [role='tablist'], [contenteditable='true']")) return;
      if (event.code === "Space") {
        event.preventDefault();
        if (livePlaying) pauseLivePreview();
        else playLivePreview();
      } else if (event.code === "ArrowLeft") {
        event.preventDefault();
        stepLivePreview(-1);
      } else if (event.code === "ArrowRight") {
        event.preventDefault();
        stepLivePreview(1);
      } else if (event.code === "Home") {
        event.preventDefault();
        restartLivePreview();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step, livePlaying, playSceneId, activeSceneId, project]);
  useEffect(() => {
    const audio = bedAudio.current;
    if (!audio) return;
    audio.volume = soundtrack ? soundtrack.level * (voiceover && voiceover.level > 0 ? VOICEOVER_DUCK : 1) : 0;
    audio.loop = true;
    if (!livePlaying || !soundtrackUrl) {
      audio.pause();
      return;
    }
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    if (duration) audio.currentTime = ((playhead.offsetMs + (soundtrack?.offset_ms ?? 0)) / 1000) % duration;
    void audio.play().catch(() => undefined);
  }, [livePlaying, soundtrackUrl, soundtrack?.kind, soundtrack?.level, soundtrack?.offset_ms, voiceover, bedSeek]);
  useEffect(() => {
    const audio = voiceAudio.current;
    if (!audio) return;
    audio.volume = voiceover ? voiceover.level : 0;
    audio.loop = false;
    if (!livePlaying || !voiceoverUrl) {
      audio.pause();
      return;
    }
    const apply = () => {
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : undefined;
      const next = voiceoverPlayback(playheadOffsetRef.current, voiceover?.offset_ms ?? 0, duration);
      if (!next.play) {
        audio.pause();
        return;
      }
      if (next.currentTime != null) audio.currentTime = next.currentTime;
      void audio.play().catch(() => undefined);
    };
    apply();
    audio.addEventListener("loadedmetadata", apply);
    return () => audio.removeEventListener("loadedmetadata", apply);
  }, [livePlaying, voiceoverUrl, voiceover?.level, voiceover?.offset_ms, bedSeek]);
  useEffect(() => {
    if (step !== "editor" || !project) return;
    if (typeof localStorage !== "undefined"
      && localStorage.getItem("fengine-e2e-disable-spoken-autoprep") === "1") {
      return;
    }
    if (createFlowV2 && !v2NarrationOn) return;
    const voice = project.brief.voiceover;
    if (!spokenScriptKey || !voice?.spoken_key || voice.spoken_key === spokenScriptKey) return;
    let cancelled = false;
    const projectId = project.id;
    void (async () => {
      try {
        const body = await api.request<{ project: ProjectSnapshot; generated: number }>(
          `/api/projects/${projectId}/spoken-narration`,
          { method: "POST" }
        );
        if (cancelled) return;
        setProject(body.project);
        const views = await loadSceneMediaViews(api, body.project);
        if (!cancelled) setSceneMedia((current) => ({ ...current, ...views }));
      } catch (error) {
        if (!cancelled) setStatus(spokenVoiceFailure(error));
      }
    })();
    return () => { cancelled = true; };
  }, [api, createFlowV2, step, project, spokenScriptKey, v2NarrationOn]);
  useEffect(() => {
    if (!recording) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started >= 60_000) stopVoiceRecord();
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);
  useEffect(() => {
    if (livePlaying) stopMusicPreview();
  }, [livePlaying]);
  useEffect(() => {
    const video = previewVideoRef.current;
    if (!video || previewMedia?.detected?.type !== "video/mp4") return;
    // Seek the clip clock the worker uses: start at 0, loop when short, trim when long.
    const mediaDurationSec = previewMedia.detected.duration_ms
      ? previewMedia.detected.duration_ms / 1000
      : (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined);
    const at = previewClipTimeSec(sceneElapsedMs, mediaDurationSec);
    const drift = Number.isFinite(video.duration) && video.duration > 0
      ? Math.abs(video.currentTime - at)
      : 0;
    // Scrubs and pauses land exactly; live play only corrects a large drift or wrap.
    if (drift > (livePlaying ? 0.35 : 0.05)) {
      try { video.currentTime = at; } catch { /* metadata not ready yet */ }
    }
    // Stage preview stays silent; export applies audio_level (Civitai clips start at 0).
    video.muted = true;
    video.volume = 0;
    if (livePlaying) void video.play().catch(() => undefined);
    else video.pause();
  }, [livePlaying, previewUrl, previewScene?.id, sceneElapsedMs, previewMedia?.detected?.type, previewMedia?.detected?.duration_ms]);
  const inApp = authReady && Boolean(token) && step !== "sign-in";
  const partnerBrands = showsPartnerBrands(token ?? "", String(import.meta.env.VITE_PARTNER_BRAND_EMAIL ?? ""));
  const createFlow = step === "brief" || step === "media" || step === "editor" || step === "render";
  const projectTitle = project?.brief.purpose?.trim() || "Untitled draft";
  const saveBusy = busy || status === "Saving…";
  const saveLabel = saveBusy ? "Saving…" : (status.startsWith("✓") || !status ? "Saved" : status);
  const poolStillCount = countStillFiles(pendingFiles)
    + Object.values(sceneMedia).filter((media) => isReadyStillMedia(media)).length;
  const animateToggle = animateStillsToggleState({
    falConnected: Boolean(falCredential?.connected),
    falUnavailable,
    stillCount: poolStillCount
  });
  // After an upload the main action is always one tap away, even before the
  // next question arrives; with a question on screen that choice row owns it.
  const lastBriefMessage = briefChat[briefChat.length - 1];
  // The ready line always keeps its next action on screen, so a chat that came
  // back from storage or a storyboard that failed can never end in a dead end.
  const briefReady = Boolean(lastBriefMessage && lastBriefMessage.role === "assistant"
    && isBriefReadyMessage(lastBriefMessage.text));
  const briefStarted = briefChat.some((message) => message.role === "user");
  const offerMakeNow = step === "brief" && pendingFiles.length > 0 && !lastBriefMessage?.choices && !briefReady;
  // Photo descriptions are for stills, so a clip never sends a frame to FAL.
  const photoFileCount = pendingFiles.filter((file) => !file.type.startsWith("video/")).length;
  const photoNoteCount = photoNotes.filter(Boolean).length;
  const offerStoryboard = step === "brief" && briefReady && !status.startsWith("Your storyboard could not");

  function onSourceChip(id: SourceId) {
    if (id === "own") {
      if (step === "settings" || step === "drafts") startCreate();
      else if (step !== "brief" && step !== "editor") setStep("brief");
      setStatus(pendingFiles.length
        ? "Your photos are ready for this video."
        : "Add photos or clips in Create. Your own media comes first.");
      return;
    }
    if (id === "pexels") {
      if (pexelsCredential?.connected && !pexelsUnavailable) setStep("settings");
      else showPexelsLock();
      return;
    }
    if (id === "civitai") {
      if (!civitaiUnavailable) setStep("settings");
      else showCivitaiLock();
      return;
    }
    if (id === "fal") {
      if (falCredential?.connected && !falUnavailable) setStep("settings");
      else showFalLock();
      return;
    }
    showFutureLock();
  }

  function goCreate() {
    if (accountDisabled) return;
    if (step === "drafts" || step === "settings") startCreate();
  }

  // One slim chip row in the header: each source keeps its state word and the
  // turn-photos-into-motion toggle keeps its reason, so every screen leads with its task.
  // Create flow v2 already owns Sources in the connectors row, so the old strip
  // and motion gate stay off while that flag is on (keys live in Settings).
  const sourcesStrip = inApp && !accountDisabled && !createFlowV2 ? (
    <aside className="media-sources-strip" aria-label="Media sources">
      <div className="media-sources-chips">
        {sourceChips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className={`media-source-chip tone-${sourceChipTone(chip.state)}`}
            data-state={chip.state}
            title={`${chip.label}: ${chip.detail}`}
            onClick={() => onSourceChip(chip.id)}
          >
            <span className="media-source-dot" aria-hidden="true" />
            <strong>{chip.label}</strong>
            <span className="media-source-detail">{chip.detail}</span>
          </button>
        ))}
      </div>
      <label
        className={`animate-stills-toggle${animateToggle.enabled ? "" : " is-disabled"}`}
        title={animateToggle.reason}
      >
        <input
          type="checkbox"
          checked={animateStills && animateToggle.enabled}
          disabled={!animateToggle.enabled || busy}
          onChange={(event) => setAnimateStills(event.target.checked)}
        />
        <span>
          <strong>Turn photos into motion</strong>
          <span className="animate-stills-reason">{animateToggle.reason}</span>
        </span>
      </label>
    </aside>
  ) : null;

  const appNav = inApp ? <>
    <button type="button" aria-current={step === "drafts" ? "page" : undefined} title="Drafts" onClick={() => setStep("drafts")}>
      <NavIcon name="drafts" /><span className="rail-item-label">Drafts</span>
    </button>
    {!accountDisabled ? (
      <button type="button" aria-current={createFlow ? "page" : undefined} title="Create" onClick={goCreate}>
        <NavIcon name="create" /><span className="rail-item-label">Create</span>
      </button>
    ) : null}
    <button type="button" aria-current={step === "settings" ? "page" : undefined} title="Settings" onClick={() => setStep("settings")}>
      <NavIcon name="settings" /><span className="rail-item-label">Settings</span>
    </button>
  </> : null;

  // A draft counts as in progress once it has a saved revision; the list
  // endpoint returns no timestamps, so the card cannot show an updated time yet.
  const draftState = (item: ProjectSummary) => item.revision > 0 ? "progress" as const : "new" as const;
  const draftFilters = [
    { id: "all" as const, label: "All drafts" },
    { id: "progress" as const, label: "In progress" },
    { id: "new" as const, label: "New" }
  ];
  const filteredDrafts = drafts.filter((item) => draftFilter === "all" || draftState(item) === draftFilter);
  const visibleDrafts = showAllDrafts ? filteredDrafts : filteredDrafts.slice(0, DRAFTS_PAGE_SIZE);
  const draftTitle = (item: ProjectSummary) => item.brief.purpose || "Untitled draft";

  const workSurface = step === "brief" || step === "media" || step === "editor" || step === "render";

  return <div className={`app-space${inApp ? " is-signed" : ""}${workSurface ? " is-work" : ""}`}>
    <div className="app-space-sky" aria-hidden="true" />
    <div className="app-space-stage">
      <div className="app-space-cube" aria-hidden="true">
        <i data-side="back" />
        <i data-side="left" />
        <i data-side="right" />
        <i data-side="top" />
        <i data-side="bottom" />
        <i data-side="front" />
      </div>
      <div className={`app-shell${inApp ? " app-shell-signed" : ""}${step === "editor" ? " app-shell-editor" : ""}${step === "brief" ? " app-shell-brief" : ""}`}>
    {inApp && <nav className="app-rail" aria-label="Primary">
      <a className="rail-brand" href="/">
        <span className="rail-mark" aria-hidden="true">F</span>
        <span className="rail-wordmark">F-Motion</span>
      </a>
      <div className="rail-items">{appNav}</div>
      <div className="rail-foot">
        <span role="status" data-online={online ? "true" : "false"}>
          {online ? "Connected" : "Reconnecting. Draft kept locally"}
        </span>
        <span className="rail-versions">
          <span className="build-rev" title={`F-Motion ${APP_VERSION}`}>{APP_VERSION}</span>
          <span aria-hidden="true">·</span>
          <span className="build-rev" title="Git revision">{String(import.meta.env.VITE_GIT_SHA ?? "dev").slice(0, 7)}</span>
        </span>
      </div>
    </nav>}
    <div className="app-stage">
    <header>
      <div className="header-identity">
        <strong>F-Motion</strong>
        {step === "editor" && project && <>
          <span className="header-sep" aria-hidden="true">·</span>
          <span className="project-title">{projectTitle}</span>
          <span className="save-pill" data-busy={saveBusy || undefined}>{saveLabel}</span>
        </>}
      </div>
      {sourcesStrip}
      <div className="header-actions">
        {partnerBrands && partnerGalleryUrl ? (
          <span className="partner-brands" aria-label="Partner gallery">
            <a className="brand-mark host is-on" href={partnerGalleryUrl} target="_blank" rel="noreferrer">{partnerGalleryName}</a>
          </span>
        ) : null}
        {authReady && token && step !== "sign-in" && !inApp && <button className="secondary" onClick={() => setStep("settings")}>Settings</button>}
        <span role="status">{online ? "● Connected" : "○ Reconnecting. Draft kept locally"}</span>
        <span className="build-rev" title={`F-Motion ${APP_VERSION}`}>{APP_VERSION}</span>
        <span className="build-rev" title="Git revision">{String(import.meta.env.VITE_GIT_SHA ?? "dev").slice(0, 7)}</span>
      </div>
    </header>
    {!authReady && <section><p role="status">Checking session…</p></section>}
    {authReady && step === "sign-in" && <section>
      <h1>{import.meta.env.VITE_SELFHOST_AUTH === "1"
        ? selfhostGate === "setup" ? "Create your studio" : "Open your studio"
        : "Shape a vertical video"}</h1>
      <p>{pendingImportId
        ? "Sign in to open the imported draft."
        : import.meta.env.VITE_SELFHOST_AUTH === "1"
          ? selfhostGate === "setup"
            ? "Create the single owner for this install. No one else can join later."
            : selfhostGate === "checking"
              ? "Checking this install…"
              : "Sign in with the owner email and password you created on first open."
          : "Sign in to keep projects private."}</p>
      {import.meta.env.VITE_SELFHOST_AUTH === "1" ? (
        selfhostGate === "checking" ? null : selfhostGate === "setup" ? <>
          <label>Name<input type="text" autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
          <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <label>Confirm password<input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>
          <button disabled={authBusy || !authSetup.gateway?.setupAccount || !email.trim() || password.length < 8} onClick={() => void setupOwner()}>Create owner and continue</button>
        </> : <>
          <label>Email<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
          <button disabled={authBusy || !authSetup.gateway?.signInWithPassword || !email.trim() || password.length < 8} onClick={() => void passwordSignIn()}>Open studio</button>
        </>
      ) : <>
        <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        <button disabled={authBusy || !authSetup.gateway || (Boolean(import.meta.env.VITE_SUPABASE_URL) && !email.trim())} onClick={() => void magicLink()}>Email me a magic link</button>
        {Boolean(import.meta.env.VITE_SUPABASE_URL) && <p>{awaitingEmail
          ? "Email sent. Open the link to finish sign-in on this studio."
          : "Open the email link to finish sign-in."}</p>}
        {import.meta.env.VITE_ENABLE_GOOGLE_AUTH === "1"
          ? <button className="secondary" disabled={authBusy || !authSetup.gateway} onClick={() => void googleSignIn()}>Continue with Google</button>
          : null}
      </>}
      <p role="status">{status}</p>
    </section>}
    {authReady && step === "drafts" && <section className="drafts-page">
      <div className="drafts-hero">
        <h1>Drafts</h1>
        <p>{accountDisabled
          ? "This account does not have studio access yet. The beta may be full."
          : "Pick up where you left off or start a new video."}</p>
      </div>
      {accountDisabled ? (
        <p role="status">This account does not have studio access yet. The beta may be full.</p>
      ) : <>
      <div className="drafts-actions">
        <button onClick={() => startCreate({ fresh: true })}>Create new video</button>
        <button type="button" className="secondary" onClick={() => setTemplatesOpen(true)}>Templates</button>
      </div>
      {drafts.length > 0 && <div className="drafts-filters" role="group" aria-label="Filter drafts">
        {draftFilters.map(({ id, label }) => <button
          key={id}
          type="button"
          className="draft-filter"
          aria-pressed={draftFilter === id}
          onClick={() => setDraftFilter(id)}
        >{label}</button>)}
      </div>}
      {draftsLoading && <p role="status">Loading drafts…</p>}
      {!draftsLoading && drafts.length === 0 && <div className="empty-drafts">
        <p role="status">No drafts yet.</p>
        <p>Describe what you want to make. F-Motion will recommend a video plan and storyboard.</p>
      </div>}
      {!draftsLoading && drafts.length > 0 && filteredDrafts.length === 0 && <p>
        No drafts match this filter yet.
      </p>}
      {visibleDrafts.length > 0 && <div className="concepts drafts-grid">{visibleDrafts.map((item) => {
        const state = draftState(item);
        return <article key={item.id} className="card draft-card">
          <span className="draft-tag" data-state={state}>{state === "progress" ? "In progress" : "New"}</span>
          <button type="button" className="draft-open" data-project-id={item.id} disabled={busy} onClick={() => void openDraft(item.id)}>
            <span className="draft-thumb" aria-hidden="true"><span>{draftTitle(item).trim().charAt(0).toUpperCase() || "F"}</span></span>
            <span className="draft-body">
              <strong>{draftTitle(item)}</strong>
              <span className="draft-meta">Revision {item.revision}</span>
            </span>
          </button>
          <button
            type="button"
            className="secondary draft-delete"
            disabled={busy}
            onClick={() => void deleteDraft(item)}
          >
            Delete
          </button>
        </article>;
      })}</div>}
      {filteredDrafts.length > DRAFTS_PAGE_SIZE && !showAllDrafts && <button
        type="button"
        className="secondary drafts-older"
        onClick={() => setShowAllDrafts(true)}
      >Show all drafts ({filteredDrafts.length})</button>}
      <aside className="provider-preview drafts-sources-echo" aria-label="Creation sources">
        <button className="provider-preview-item" data-locked={!pexelsCredential?.connected} onClick={() => onSourceChip("pexels")}>
          <strong>Pexels</strong><span>Real stock video · {pexelsCredential?.connected ? "unlocked" : "locked"}</span>
        </button>
        {!civitaiUnavailable && <button className="provider-preview-item" data-locked={!civitaiCredential?.connected && !civitaiCredential} onClick={() => onSourceChip("civitai")}>
          <strong>Civitai</strong><span>Safe images · {civitaiCredential?.connected ? "unlocked" : "keyless"}</span>
        </button>}
        <button className="provider-preview-item" data-locked={!falCredential?.connected || falUnavailable} onClick={() => onSourceChip("fal")}>
          <strong>FAL</strong><span>{falCredential?.connected && !falUnavailable ? "AI stills in storyboard" : "AI stills · locked"}</span>
        </button>
        <button className="provider-preview-item" data-locked onClick={() => onSourceChip("more")}>
          <strong>More</strong><span>More providers · locked</span>
        </button>
        <button className="secondary" onClick={() => setStep("settings")}>Choose video sources</button>
      </aside>
      {templates.length > 0 && <div className="templates-panel" aria-label="Storyboard templates">
        <h2>Templates</h2>
        <p>Reuse captions, timing, and overlay looks without media footage.</p>
        <div className="concepts drafts-grid">{templates.map((item) =>
          <article key={item.id} className="card draft-card">
            <button type="button" className="draft-open" disabled={busy} onClick={() => void applyStoryboardTemplate(item)}>
              <span className="draft-thumb" aria-hidden="true"><span>{item.name.trim().charAt(0).toUpperCase() || "T"}</span></span>
              <span className="draft-body">
                <strong>{item.name}</strong>
                <span className="draft-meta">{item.scenes.length} scenes · media not stored</span>
              </span>
            </button>
            <button type="button" className="secondary" disabled={busy} onClick={() => renameStoryboardTemplate(item)}>Rename</button>
            <button type="button" className="secondary draft-delete" disabled={busy} onClick={() => removeStoryboardTemplate(item)}>Delete</button>
          </article>)}</div>
      </div>}
      </>}
      <p role="status">{status}</p>
    </section>}
    {authReady && step === "brief" && createFlowV2 && (
      <CreateFlowV2Brief
        busy={busy || mediaLooking}
        pendingFiles={pendingFiles}
        pendingFilesLabel={pendingFilesLabel(pendingFiles)}
        pendingPreviewUrl={pendingPreviewUrl}
        composer={composer}
        setComposer={(value) => {
          keepIntake();
          setComposer(value);
        }}
        presetId={v2PresetId}
        onPreset={setV2PresetId}
        sources={connectorViews()}
        onAddSource={() => setStep("settings")}
        onDropFiles={addPendingFiles}
        onRemoveFile={(index) => setPendingFiles((current) => current.filter((_, item) => item !== index))}
        onSend={sendCreateFlowV2}
        narrationOn={v2NarrationOn}
        onNarrationOn={setV2NarrationOn}
        narrationNote={v2NarrationCostNote(V2_PRESETS.find((item) => item.id === v2PresetId) ?? V2_PRESETS[0]!)}
        fileInputRef={createUploadV2}
      />
    )}
    {authReady && step === "brief" && createFlowV2 && <p role="status" aria-live="polite">{status}</p>}
    {authReady && step === "brief" && !createFlowV2 && <section className="create-brief">
      <h1 className="brief-title">Create</h1>
      <fieldset className="frame-choice">
        <legend>Frame</legend>
        {([
          ["reel", "Reel 9:16"],
          ["desktop", "Desktop 16:9"],
          ["both", "Both"]
        ] as const).map(([value, label]) =>
          <label key={value}>
            <input
              type="radio"
              name="output-frame"
              value={value}
              checked={outputFrame === value}
              onChange={() => setOutputFrame(value)}
            />
            {label}
          </label>)}
      </fieldset>
      <label className="mix-choice">
        <input
          type="checkbox"
          checked={mixReel}
          onChange={(event) => setMixReel(event.target.checked)}
        />
        Mix in Pexels videos, images made with AI, and diagrams
      </label>
      {briefStarted && <div className="brief-head">
        <button type="button" className="secondary" disabled={busy || mediaLooking} onClick={startOver}>Start over</button>
      </div>}
      <div ref={briefChatPane} className="brief-chat" aria-label="Create chat" aria-live="polite" aria-busy={mediaLooking || undefined}>
        {briefChat.map((message, index) =>
          <div key={`${message.role}:${index}:${message.text.slice(0, 24)}`} className={`brief-chat-msg is-${message.role}`}>
            <p>{message.text}</p>
            {message.choices && index === briefChat.length - 1 ? (
              <div className="brief-chat-choices" role="group" aria-label="Suggested answers">
                {message.choices.map((choice) =>
                  <button
                    key={choice}
                    type="button"
                    className={choice === MAKE_STORYBOARD_NOW ? "is-primary" : "secondary"}
                    autoFocus={choice === MAKE_STORYBOARD_NOW}
                    onClick={() => sendBrief(choice)}
                  >{choice}</button>)}
              </div>
            ) : null}
          </div>)}
      </div>
      {pendingFiles.length > 0 && <div ref={createAttachments} className="create-attachments">
        <p className="create-attachments-count">{pendingFilesLabel(pendingFiles)}</p>
        <ul className="create-attachments-list" aria-label="Attached files">{pendingFiles.map((file, index) =>
          <li key={`${file.name}-${index}`} className="create-attachment" title={file.name}>
            {file.type.startsWith("video/")
              ? <span className="create-attachment-frame is-clip" aria-hidden="true">Clip</span>
              : <img className="create-attachment-frame" src={pendingPreviewUrl(file)} alt={file.name} loading="lazy" />}
            <button
              type="button"
              className="create-attachment-remove"
              aria-label={`Remove ${file.name}`}
              onClick={() => setPendingFiles((current) => current.filter((_, item) => item !== index))}
            ><span aria-hidden="true">×</span></button>
          </li>)}</ul>
      </div>}
      {photoFileCount > 0 && <div className="brief-photo-captions">
        <label>
          <input
            type="checkbox"
            checked={describePhotos}
            disabled={captionBusy || mediaLooking}
            onChange={() => toggleDescribePhotos()}
          />
          Describe my photos with my FAL key
        </label>
        <span className="brief-photo-captions-note">
          {captionBusy
            ? "Reading your photos…"
            : photoNoteCount
              ? `${photoNoteCount} photo description${photoNoteCount === 1 ? "" : "s"} ready`
              : "Off by default. You confirm the price before any photo is read."}
        </span>
      </div>}
      <form
        className="brief-composer"
        onSubmit={(event) => {
          event.preventDefault();
          sendBrief(composer);
        }}
      >
        <button type="button" className="secondary" disabled={busy || mediaLooking} onClick={() => createUpload.current?.click()}>Add photos or clips</button>
        <textarea
          id="brief-message"
          aria-label="Message F-Motion"
          value={composer}
          maxLength={500}
          rows={1}
          placeholder="What do you want to make?"
          onChange={(event) => {
            keepIntake();
            setComposer(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              sendBrief(composer);
            }
          }}
        />
        <button type="submit" disabled={busy || mediaLooking || (!composer.trim() && !pendingFiles.length)}>Send</button>
        {offerMakeNow && (
          <button type="button" className="brief-make-now" disabled={busy || mediaLooking} onClick={() => sendBrief(MAKE_STORYBOARD_NOW)}>
            Make my storyboard now
          </button>
        )}
        {offerStoryboard && (
          <button type="button" className="brief-make-now" disabled={busy || mediaLooking} onClick={() => void continueToStoryboard()}>
            Make my storyboard
          </button>
        )}
        {status.startsWith("Your storyboard could not") && (
          <button type="button" disabled={busy} onClick={() => void continueToStoryboard()}>Try again</button>
        )}
      </form>
      <input ref={createUpload} hidden type="file" multiple accept="video/mp4,image/jpeg,image/png,image/webp" onChange={(event) => {
        if (event.target.files) addPendingFiles(event.target.files);
        event.target.value = "";
      }} />
      <p role="status" aria-live="polite">{status}</p>
    </section>}
    {authReady && step === "media" && project && <section>
      <h1>Upload your media</h1>
      <p>Choose one JPEG, PNG, or MP4 you have permission to use. It is inspected before it can be rendered.</p>
      <input ref={upload} hidden type="file" accept="video/mp4,image/jpeg,image/png,image/webp" onChange={(event) => {
        const file = event.target.files?.[0];
        if (file && activeScene) void admitFile(file, activeScene.id);
      }} />
      <button disabled={busy} onClick={() => upload.current?.click()}>Choose a file</button>
      <p role="status" aria-live="polite">{status}</p>
      <button className="secondary" disabled={busy} onClick={() => setStep("editor")}>Back to storyboard</button>
    </section>}
    {authReady && step === "editor" && project && activeScene && <section className="editor">
      <div className="editor-toolbar">
        <div>
          <h1>Storyboard</h1>
          <p>{playhead.totalMs
            ? `Live cut · ${formatPlayTime(playhead.offsetMs)} / ${formatPlayTime(playhead.totalMs)}`
            : "Review each beat and replace a still only when another visual fits better."}</p>
        </div>
        <div className="editor-toolbar-actions">
          <button
            className="secondary"
            type="button"
            aria-expanded={photosToReelOpen}
            aria-controls="photos-to-reel-panel"
            disabled={busy}
            onClick={() => setPhotosToReelOpen((open) => !open)}
          >Photos to reel</button>
          <button className="secondary" disabled={!allScenesHaveMedia} title={!allScenesHaveMedia ? "Add media to every scene before you export." : undefined} onClick={() => void requestRender("final")}>Export video</button>
        </div>
      </div>

      {photosToReelOpen && (
        <form
          id="photos-to-reel-panel"
          className="photos-to-reel"
          aria-label="Photos to reel"
          onSubmit={(event) => {
            event.preventDefault();
            void buildPhotosToReel();
          }}
        >
          <h2>Photos to reel</h2>
          <p className="crop-hint">
            Every cut lands on the beat. Shot one holds the title and the last shot is the end card.
            Large stills are scaled down for you before upload.
          </p>
          <div className="photos-to-reel-fields">
            <label htmlFor="photos-to-reel-files">Photos · up to {photosToReelPhotoLimit}
              <input
                id="photos-to-reel-files"
                ref={photosToReelUpload}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  if (picked.length) setPhotosToReelFiles(picked);
                  event.target.value = "";
                }}
              />
              <span id="photos-to-reel-picked" className="photos-to-reel-picked" aria-live="polite">
                {photosToReelFiles.length
                  ? `${photosToReelFiles.length} ${photosToReelFiles.length === 1 ? "photo" : "photos"} picked`
                  : "No photos picked yet"}
              </span>
            </label>
            <label htmlFor="photos-to-reel-bpm">BPM
              <input
                id="photos-to-reel-bpm"
                type="number"
                min="60"
                max="200"
                step="1"
                placeholder={String(clampBpm(project.brief.soundtrack?.bpm))}
                value={photosToReelBpm}
                onChange={(event) => setPhotosToReelBpm(event.target.value)}
              />
            </label>
            <label htmlFor="photos-to-reel-pattern">Beats per shot
              <input
                id="photos-to-reel-pattern"
                type="text"
                inputMode="numeric"
                maxLength={23}
                placeholder={PHOTOS_TO_REEL_PATTERN.join(",")}
                value={photosToReelPattern}
                onChange={(event) => setPhotosToReelPattern(event.target.value)}
              />
            </label>
            <label htmlFor="photos-to-reel-title">Title on shot one
              <input
                id="photos-to-reel-title"
                type="text"
                maxLength={60}
                value={photosToReelTitle}
                onChange={(event) => setPhotosToReelTitle(event.target.value)}
              />
            </label>
            <label htmlFor="photos-to-reel-end-card">End card
              <input
                id="photos-to-reel-end-card"
                type="text"
                maxLength={180}
                placeholder={COMMENT_CTA}
                value={photosToReelEndCard}
                onChange={(event) => setPhotosToReelEndCard(event.target.value)}
              />
            </label>
          </div>
          <p className="crop-hint" role="status">
            {photosToReelFiles.length > photosToReelPhotoLimit
              ? `Pick up to ${photosToReelPhotoLimit} photos. The last shot is the end card.`
              : (() => {
                const reading = photosToReelReading();
                return reading.plan
                  ? `${reading.plan.shots.length} shots · ${formatPlayTime(reading.plan.total_ms)} at ${reading.plan.bpm} BPM · beats ${reading.plan.pattern.join(", ")} · ${PHOTOS_TO_REEL_MOTIONS.join(", ")}`
                  : reading.problem ?? "Pick at least one photo to see the beat layout.";
              })()}
          </p>
          <div className="photos-to-reel-actions">
            <button type="submit" disabled={photosToReelBusy || busy || !photosToReelFiles.length || photosToReelFiles.length > photosToReelPhotoLimit}>
              {photosToReelBusy ? "Building…" : "Build reel"}
            </button>
            <button type="button" className="secondary" disabled={photosToReelBusy} onClick={() => setPhotosToReelOpen(false)}>Close</button>
          </div>
        </form>
      )}

      <div className="studio-board">
      <nav className="scene-strip" aria-label="Storyboard scenes">{project.scenes.map((scene) => {
        const media = scene.media_id ? sceneMedia[scene.media_id] : undefined;
        const pictureReady = sceneVisualReady(scene, sceneMedia);
        const notPicture = Boolean(
          media
          && media.state === "ready"
          && media.detected?.type
          && !isPictureMediaType(media.detected.type)
        );
        const previewUrl = pictureReady ? scenePreviewUrl(media) : undefined;
        const cardTile = storyboardCardTile(scene);
        const emptyReason = notPicture
          ? (sceneEmptyReasonFor(scene) ?? "not_a_picture")
          : sceneEmptyReasonFor(scene);
        const videoPreparing = falVideoJob?.scene_id === scene.id && falGenerationActive(falVideoJob.state);
        const imagePreparing = falGenJob?.scene_id === scene.id && falGenerationActive(falGenJob.state);
        const preparing = videoPreparing || imagePreparing;
        const reviewReady = (!preparing && falVideoJob?.scene_id === scene.id && falGenerationReviewable(falVideoJob))
          || (!preparing && falGenJob?.scene_id === scene.id && falGenerationReviewable(falGenJob));
        return <button
          key={scene.id}
          className={`scene-card${scene.id === playSceneId ? " is-playing" : ""}${preparing ? " is-preparing" : ""}${reviewReady ? " is-ready-review" : ""}`}
          aria-pressed={scene.id === activeScene.id}
          aria-current={scene.id === playSceneId ? "true" : undefined}
          aria-label={preparing
            ? `Scene ${scene.order + 1} · ${videoPreparing ? "animating" : "generating"}`
            : reviewReady
              ? `Scene ${scene.order + 1} · ready to review`
              : `Edit scene ${scene.order + 1}`}
          onClick={() => {
            searchAbort.current?.abort();
            searchTransition.current += 1;
            setCandidates([]);
            setCivitaiCandidates([]);
            clearSearchProgress();
            seekLivePreview(scene.id, 0);
          }}
        >
          {previewUrl && !brokenPictureScenes[scene.id]
            ? (media?.detected?.type === "video/mp4"
              ? <video src={previewUrl} muted playsInline preload="metadata" style={{ objectPosition: `${clampFocus(scene.focal_x) * 100}% ${clampFocus(scene.focal_y) * 100}%` }} />
              : <img
                  src={previewUrl}
                  alt=""
                  style={{ objectPosition: `${clampFocus(scene.focal_x) * 100}% ${clampFocus(scene.focal_y) * 100}%` }}
                  onError={() => setBrokenPictureScenes((current) => ({ ...current, [scene.id]: true }))}
                />)
            : cardTile ? (
              <span className="scene-empty scene-empty-card">
                <span className="scene-empty-card-kind">{cardTile.kindLabel}</span>
                <span className="scene-empty-card-line">{cardTile.line}</span>
              </span>
            ) : (
              <span className="scene-empty">
                {sceneProgress[scene.id] === "finding" ? "Finding…"
                  : sceneProgress[scene.id] === "inspecting" ? "Checking…"
                    : brokenPictureScenes[scene.id] || emptyReason
                      ? EMPTY_SCENE_REASON_TEXT[emptyReason ?? "not_a_picture"]
                      : sceneProgress[scene.id] === "needs_media" ? "Add media"
                        : media && media.state !== "ready" ? "Checking media" : "No media"}
              </span>
            )}
          <strong>Scene {scene.order + 1} · {(scene.duration_ms / 1000).toFixed(1)}s{scene.picture === "stock" ? " · Pexels" : scene.picture === "footage" ? " · AI video" : scene.picture === "document" ? " · Diagram" : ""}</strong>
          {scene.caption
            ? <span>{scene.caption}</span>
            : <span className="scene-caption-hint">Add a short caption</span>}
          {preparing ? (
            <span className="scene-progress scene-preparing">{videoPreparing ? "Adding motion…" : "Generating…"}</span>
          ) : reviewReady ? (
            <span className="scene-progress">Ready. Review</span>
          ) : sceneProgress[scene.id] === "finding" || sceneProgress[scene.id] === "inspecting" ? (
            <span className="scene-progress">{sceneProgress[scene.id] === "finding" ? "finding" : "inspecting"}</span>
          ) : null}
        </button>;
      })}
          <div className="scene-strip-actions">
            <button className="secondary" disabled={activeScene.order === 0} aria-label={`Move scene ${activeSceneNumber} earlier`} onClick={() => void moveScene(activeScene.id, activeScene.order - 1)}>Up</button>
            <button className="secondary" disabled={activeScene.order === project.scenes.length - 1} aria-label={`Move scene ${activeSceneNumber} later`} onClick={() => void moveScene(activeScene.id, activeScene.order + 1)}>Down</button>
            <button className="secondary" disabled={busy || project.scenes.length >= MAX_STORYBOARD_SCENES} onClick={() => void addScene()}>Add scene</button>
            {!createFlowV2 && project.scenes.some((scene) => !scenePictureReady(scene.media_id, sceneMedia)) && (
              <button className="secondary" disabled={busy} onClick={() => void fillEmptyScenesFromToolbar()}>Fill empty scenes</button>
            )}
            <button className="secondary" disabled={project.scenes.length <= 1} aria-label={`Remove scene ${activeSceneNumber}`} onClick={() => void removeScene(activeScene.id)}>Remove</button>
          </div>
      </nav>
      {createFlowV2 && v2CaptionSets.length > 0 && (
        <CreateFlowV2CaptionSets
          sets={v2CaptionSets}
          activeId={v2CaptionSetId}
          onPick={(id) => void applyV2CaptionSet(id)}
        />
      )}

      <div className="editor-grid" key={`${activeScene.id}:${project.revision}`}>
        <div className={`preview-panel${previewIsDesktop ? " is-desktop" : ""}`}>
          {project.brief.frame === "both" ? (
            <div className="frame-preview" role="group" aria-label="Preview frame">
              <button type="button" className="secondary" aria-pressed={previewFrame !== "desktop"} onClick={() => setPreviewFrame("reel")}>Reel</button>
              <button type="button" className="secondary" aria-pressed={previewFrame === "desktop"} onClick={() => setPreviewFrame("desktop")}>Desktop</button>
            </div>
          ) : null}
          <div
            className={`preview${previewIsDesktop ? " is-desktop" : ""}${previewHeld ? " is-live" : ""}${previewPanning ? " is-panning" : ""}${previewUrl ? " is-frameable" : ""}${activePreparing && !previewHeld ? " is-preparing" : ""}`}
            aria-label={previewHeld
              ? `Live preview · scene ${(previewScene?.order ?? 0) + 1}`
              : `Live preview for scene ${activeSceneNumber}`}
            onPointerDown={beginPreviewPan}
            onPointerMove={movePreviewPan}
            onPointerUp={endPreviewPan}
            onPointerCancel={endPreviewPan}
          >
        {previewSeek?.card ? (
          <span className="explainer-card-stage" style={cardStageStyle(previewSeek.card)}>
            {previewSeek.card.runs.filter((run) => run.text || run.boxed).map((run, index) =>
              <span
                key={`${run.role}:${index}`}
                className={`explainer-card-run role-${run.role}${run.highlight ? " is-highlight" : ""}`}
                style={cardRunStyle(previewSeek.card!, run)}
              >{run.text.replace(/\\N/gu, "\n")}</span>)}
            {previewSeek.card.caption ? (
              <span
                className="explainer-card-caption"
                style={cardRunStyle(previewSeek.card, {
                  text: previewSeek.card.caption.text,
                  x: previewSeek.card.caption.x,
                  y: previewSeek.card.caption.y,
                  width: previewSeek.card.caption.width,
                  height: previewSeek.card.caption.height,
                  fontSize: previewSeek.card.caption.fontSize,
                  align: previewSeek.card.caption.align,
                  role: "body"
                })}
              >{previewSeek.card.caption.text}</span>
            ) : null}
          </span>
        ) : null}
        {!previewSeek?.card && previewUrl && (previewContain ? (
          <>
            <span className="preview-fit-backdrop" aria-hidden="true">{previewMediaNode(true)}</span>
            <span className="preview-fit-picture">{previewMediaNode(false)}</span>
          </>
        ) : previewMediaNode(true))}
        {!previewSeek?.card && previewMedia && !previewUrl && <span className="media-placeholder">{previewMedia.state === "ready" ? "Preview unavailable" : "Media processing…"}</span>}
            {!previewSeek?.card && !previewMedia && !isCardSceneKind(sceneKindOf(previewScene ?? activeScene))
              ? <span className="media-placeholder">Choose stock or upload media</span> : null}
            {activePreparing && !livePlaying ? (
              <span className="preview-preparing" aria-live="polite">
                {activeVideoPreparing ? "Animating this still…" : "Generating a still…"}
              </span>
            ) : null}
            <span className="preview-grade" aria-hidden="true" />
            {project.brief.brand_mark ? (
              <iframe
                className="reel-mark"
                style={previewMarkStyle}
                title="F-Motion"
                src={`${import.meta.env.BASE_URL}brand/mark.html`}
                tabIndex={-1}
                aria-hidden="true"
              />
            ) : null}
            {!previewSeek?.card && (overlayHeadline || overlayLine) ? (
              <div className={`caption-burn look-${overlayLook} overlay-${overlayPlace}${overlayGhost ? " is-ghost" : ""}`} style={previewTypeStyle}>
                {overlayHeadline ? <strong className="overlay-title">{overlayHeadline}</strong> : null}
                {overlayLine ? (
                  previewHeld && spoken.length
                    ? <span className="overlay-caption" aria-label={overlayLine}>
                        {spoken.map((word, index) =>
                          <span
                            key={`${word.start_ms}:${word.text}`}
                            className={`spoken-word${index < spokenIndex ? " is-spoken" : index === spokenIndex ? " is-current" : " is-upcoming"}`}
                          >{index ? " " : ""}{word.text}</span>)}
                      </span>
                    : <span className="overlay-caption">{overlayLine}</span>
                ) : null}
              </div>
            ) : null}
            {!livePlaying && <span
              className="crop-guide"
              style={{ left: `${cropFocus.x * 100}%`, top: `${cropFocus.y * 100}%` }}
              aria-hidden="true"
            />}
          </div>
          <div className="play-transport">
            <div className="play-transport-row">
              <button className="secondary" type="button" disabled={!project.scenes.length} onClick={() => restartLivePreview()}>Restart</button>
              <button className="secondary" type="button" aria-label="Previous scene" disabled={!project.scenes.length} onClick={() => stepLivePreview(-1)}>Prev</button>
              <button type="button" disabled={!project.scenes.length} onClick={() => livePlaying ? pauseLivePreview() : playLivePreview()}>{livePlaying ? "Pause preview" : "Play preview"}</button>
              <button className="secondary" type="button" aria-label="Next scene" disabled={!project.scenes.length} onClick={() => stepLivePreview(1)}>Next</button>
              <span className="play-time">{formatPlayTime(playhead.offsetMs)} / {formatPlayTime(playhead.totalMs)}</span>
            </div>
            <div
              className="play-progress"
              role="slider"
              tabIndex={0}
              aria-label="Play progress"
              aria-valuemin={0}
              aria-valuemax={Math.round(playhead.totalMs / 1000)}
              aria-valuenow={Math.round(playhead.offsetMs / 1000)}
              aria-valuetext={`${formatPlayTime(playhead.offsetMs)} of ${formatPlayTime(playhead.totalMs)}`}
              onClick={(event) => seekFromProgress(event)}
              onKeyDown={(event) => {
                if (event.code === "ArrowLeft") { event.preventDefault(); stepLivePreview(-1); }
                if (event.code === "ArrowRight") { event.preventDefault(); stepLivePreview(1); }
                if (event.code === "Home") { event.preventDefault(); restartLivePreview(); }
              }}
            >
              {project.scenes.map((scene, index) => {
                const duration = timeline.durations[index] ?? 0;
                const current = scene.id === (playSceneId || previewScene?.id);
                const done = timeline.offsets[index]! + duration <= playhead.offsetMs + 1;
                const fill = current ? (duration ? (playhead.sceneElapsedMs / duration) * 100 : 0) : done ? 100 : 0;
                return <span
                  key={scene.id}
                  className={`play-progress-scene${current ? " is-current" : ""}${done && !current ? " is-done" : ""}`}
                  style={{ flexGrow: duration, ["--fill" as string]: `${fill}%` }}
                >
                  <span className="play-progress-fill" />
                </span>;
              })}
            </div>
            <div className="reel-options">
              <label htmlFor="reel-cta">Closing question
                <input
                  id="reel-cta"
                  maxLength={180}
                  value={ctaDraft}
                  placeholder={COMMENT_CTA}
                  onChange={(event) => setCtaDraft(event.target.value)}
                  onBlur={() => {
                    const next = ctaDraft.trim();
                    if (next === (project.brief.cta ?? "")) return;
                    void saveReel({ cta: next ? next : null });
                  }}
                />
              </label>
              <label htmlFor="reel-motion">Motion
                <select
                  id="reel-motion"
                  value={project.brief.motion_strength ?? "gentle"}
                  onChange={(event) => void saveReel({ motion_strength: event.target.value as "gentle" | "strong" })}
                >
                  <option value="gentle">Gentle</option>
                  <option value="strong">Strong</option>
                </select>
              </label>
              <label className="reel-mark-toggle" htmlFor="reel-mark">
                <input
                  id="reel-mark"
                  type="checkbox"
                  checked={Boolean(project.brief.brand_mark)}
                  onChange={(event) => void saveReel({ brand_mark: event.target.checked })}
                />
                F-Motion mark
              </label>
              <label htmlFor="reel-mark-size">Mark size
                <select
                  id="reel-mark-size"
                  disabled={!project.brief.brand_mark}
                  value={project.brief.brand_mark_size ?? "compact"}
                  onChange={(event) => void saveReel({ brand_mark_size: event.target.value as "compact" | "standard" })}
                >
                  <option value="compact">Compact</option>
                  <option value="standard">Standard</option>
                </select>
              </label>
            </div>
            <p className="crop-hint">Leave this blank to skip a closing question. When you add one, it is the last shot, large in the center, in time with the voice. Gentle motion keeps a 1.00 to 1.06 zoom so text printed into a photo stays whole; pick Strong for the old bolder move. The F-Motion wordmark sits in the top right at 45 percent opacity, with the cube turning beside it.</p>
            {soundtrack ? (
            <div className="music-lane" aria-label="Music bed">
              {beatMarks.map((mark, index) =>
                <span key={index} className="music-beat" style={{ left: `${mark * 100}%` }} />)}
              <span className="music-lane-fill" style={{ width: playhead.totalMs ? `${(playhead.offsetMs / playhead.totalMs) * 100}%` : "0%" }} />
            </div>
            ) : null}
            {soundtrackUrl && <audio ref={bedAudio} src={soundtrackUrl} preload="auto" hidden />}
            {voiceoverUrl && <audio ref={voiceAudio} src={voiceoverUrl} preload="auto" hidden />}
          </div>
          <details
            className={`music-dock voice-dock${voiceover ? " has-bed" : ""}`}
            open={voiceOpen}
            onToggle={(event) => setVoiceOpen(event.currentTarget.open)}
          >
            <summary>{recording ? "Recording voice-over" : voiceover ? "Voice-over" : "Add voice-over"}</summary>
            <p className="crop-hint">Music ducks under the voice. Voice-over never loops. Spoken lines use Kokoro American English and are ready when this edit opens.</p>
            <div className="scene-actions">
              <button
                type="button"
                className={recording ? undefined : "secondary"}
                disabled={busy}
                aria-pressed={recording}
                onClick={() => recording ? stopVoiceRecord() : void startVoiceRecord()}
              >{recording ? "Stop recording" : "Record voice-over"}</button>
              {recording ? <button className="secondary" type="button" onClick={() => cancelVoiceRecord()}>Discard</button> : null}
              <button className="secondary" type="button" disabled={busy || recording} onClick={() => voiceUpload.current?.click()}>Upload voice-over</button>
            </div>
            <input ref={voiceUpload} hidden type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void admitAudioFile(file, "voiceover");
            }} />
            {voiceover ? (
              <>
                <div className="inspector-pair">
                  <label htmlFor="voice-offset">Start offset
                    <input id="voice-offset" type="number" min="0" max="600" step="0.1" defaultValue={(voiceover.offset_ms / 1000).toFixed(1)}
                      onBlur={(event) => {
                        const offset_ms = clampOffsetMs(event.currentTarget.valueAsNumber * 1000);
                        event.currentTarget.value = (offset_ms / 1000).toFixed(1);
                        void saveVoiceover({ ...voiceover, offset_ms });
                      }} />
                  </label>
                  <label htmlFor="voice-level">Level · {Math.round(voiceover.level * 100)}%
                    <input id="voice-level" type="range" min="0" max="1" step="0.05" defaultValue={voiceover.level}
                      onBlur={(event) => {
                        void saveVoiceover({ ...voiceover, level: event.currentTarget.valueAsNumber });
                      }} />
                  </label>
                </div>
                <div className="scene-actions">
                  <button className="secondary" type="button" disabled={busy} onClick={() => void saveVoiceover({ ...voiceover, level: voiceover.level === 0 ? 1 : 0 })}>{voiceover.level === 0 ? "Unmute voice-over" : "Mute voice-over"}</button>
                  <button className="secondary" type="button" disabled={busy} onClick={() => void saveVoiceover(null)}>Remove voice-over</button>
                </div>
              </>
            ) : null}
          </details>
          <details
            className={`music-dock${soundtrack ? " has-bed" : ""}`}
            open={musicOpen}
            onToggle={(event) => {
              const next = event.currentTarget.open;
              setMusicOpen(next);
              if (!next) stopMusicPreview();
              else if (!musicHits.length) void searchLicensedMusic(musicQuery);
            }}
          >
            <summary>{musicLabel}</summary>
            <form
              className="music-search"
              onSubmit={(event) => {
                event.preventDefault();
                void searchLicensedMusic(musicQuery);
              }}
            >
              <input
                aria-label="Search licensed music"
                placeholder="Search music"
                value={musicQuery}
                onChange={(event) => setMusicQuery(event.target.value)}
              />
              <button className="secondary" type="submit">Search</button>
              <button className="secondary" type="button" disabled={busy} onClick={() => audioUpload.current?.click()}>Upload music</button>
            </form>
            <input ref={audioUpload} hidden type="file" accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void admitAudioFile(file);
            }} />
            <div className="music-moods" role="group" aria-label="Licensed music catalog">
              {musicMoods.map(([label, query]) =>
                <button
                  key={query}
                  type="button"
                  className={musicQuery === query ? undefined : "secondary"}
                  aria-pressed={musicQuery === query}
                  onClick={() => void searchLicensedMusic(query)}
                >{label}</button>)}
            </div>
            {musicHits.length ? (
              <ul className="music-results">
                {musicHits.map((hit) => (
                  <li key={hit.id} className="music-hit">
                    <span>{hit.title} · {hit.artist} · {hit.duration}</span>
                    <button
                      type="button"
                      className="secondary"
                      aria-pressed={previewingId === hit.id}
                      aria-label={`${previewingId === hit.id ? "Stop" : "Play"} ${hit.title}`}
                      onClick={() => toggleMusicPreview(hit)}
                    >{previewingId === hit.id ? "Stop" : "Play"}</button>
                    <button type="button" disabled={busy} onClick={() => void useMixkitTrack(hit)}>Use</button>
                  </li>
                ))}
              </ul>
            ) : null}
            <audio ref={previewAudio} preload="none" hidden onEnded={() => setPreviewingId(undefined)} />
            <details className="music-classic" open>
              <summary>Stock beds</summary>
              <ul className="music-beds" role="group" aria-label="Stock music beds">
                {stockBeds.map((bed) => {
                  const selected = soundtrack?.kind === "stock" && soundtrack.stock_id === bed.id;
                  const suggested = bpmSuggestion?.id === bed.id;
                  return (
                    <li
                      key={bed.id}
                      className={suggested ? "is-suggested" : undefined}
                    >
                      <button
                        type="button"
                        className={selected ? undefined : "secondary"}
                        aria-pressed={selected}
                        disabled={busy}
                        title={`${bed.title} · ${bed.artist} · ${bed.bpm} BPM · ${bed.license}`}
                        onClick={() => {
                          const bpm = clampBpm(bed.bpm);
                          setBpmDraft(String(bpm));
                          void saveSoundtrack({
                            kind: "stock",
                            stock_id: bed.id,
                            bpm,
                            offset_ms: 0,
                            level: soundtrack?.level ?? 0.8
                          });
                          setMusicOpen(false);
                        }}
                      >
                        <span className="music-bed-title">{bed.title}</span>
                        <span className="music-bed-meta">{bed.artist} · {bed.bpm} BPM</span>
                      </button>
                      <a
                        className="music-bed-license"
                        href={bed.licenseUrl}
                        target="_blank"
                        rel="noreferrer"
                      >{bed.license}</a>
                      {suggested ? (
                        <span className="music-bed-suggest">Suggested for {suggestionBpm} BPM</span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {selectedStockBed ? (
                <p className="crop-hint">
                  <a href={selectedStockBed.sourceUrl} target="_blank" rel="noreferrer">{selectedStockBed.title}</a>
                  {" by "}
                  {selectedStockBed.artist}
                  {", "}
                  <a href={selectedStockBed.licenseUrl} target="_blank" rel="noreferrer">{selectedStockBed.license}</a>
                  {", excerpt"}
                  {"creditUrl" in selectedStockBed && selectedStockBed.creditUrl ? (
                    <>
                      {" ("}
                      {selectedStockBed.creditUrl.split(/\s+/).map((url, index) =>
                        <span key={url}>
                          {index > 0 ? " " : null}
                          <a href={url} target="_blank" rel="noreferrer">{url}</a>
                        </span>)}
                      {")"}
                    </>
                  ) : null}
                </p>
              ) : null}
            </details>
            {soundtrack ? (
              <>
                <p className="crop-hint">{soundtrackHint}</p>
                <div className="inspector-pair">
                  <label htmlFor="music-bpm">BPM
                    <input id="music-bpm" type="number" min="60" max="200" step="1" value={bpmDraft}
                      onChange={(event) => setBpmDraft(event.currentTarget.value)}
                      onBlur={(event) => {
                        const bpm = clampBpm(event.currentTarget.valueAsNumber);
                        setBpmDraft(String(bpm));
                        if (bpm !== clampBpm(soundtrack.bpm)) void saveSoundtrack({ ...soundtrack, bpm });
                      }} />
                  </label>
                  <label htmlFor="music-level">Level · {Math.round(levelDraft * 100)}%
                    <input id="music-level" type="range" min="0" max="1" step="0.05" value={levelDraft}
                      onChange={(event) => setLevelDraft(event.currentTarget.valueAsNumber)}
                      onBlur={(event) => {
                        const level = event.currentTarget.valueAsNumber;
                        if (Math.round(level * 100) !== Math.round(soundtrack.level * 100)) {
                          void saveSoundtrack({ ...soundtrack, level });
                        }
                      }} />
                  </label>
                </div>
                <div className="scene-actions">
                  <button className="secondary" type="button" disabled={busy || !project.scenes.length} onClick={() => void snapScenesToBeat()}>Snap scenes to beat</button>
                  <button className="secondary" type="button" disabled={busy} onClick={() => void saveSoundtrack(null)}>Remove bed</button>
                </div>
              </>
            ) : null}
          </details>
          <p className="crop-hint">{livePlaying
            ? "Space plays or pauses · click the bar to scrub."
            : wideStill
            ? "Wide still. Drag to keep the subject in the 9:16 frame."
            : "Drag the still to frame it."}</p>
          {activeMedia?.attribution && <p>
            {activeMedia.attribution.source === "Civitai"
              ? <>Image by <a href={activeMedia.attribution.postUrl ?? activeMedia.attribution.attributionUrl} target="_blank" rel="noreferrer">{activeMedia.attribution.creator}</a>{" · "}<a href="https://civitai.com" target="_blank" rel="noreferrer">Civitai</a>{" "}
                <small>{civitaiRightsNotice}</small></>
              : <>Video by <a href={activeMedia.attribution.attributionUrl} target="_blank" rel="noreferrer">{activeMedia.attribution.creator}</a>{" · "}<a href="https://www.pexels.com" target="_blank" rel="noreferrer">Pexels</a></>}
          </p>}
          {activeMedia?.generation?.source === "FAL" && <p>AI-generated with FAL{activeMedia.generation.derivedFromImage ? " · from your still" : ""} · {activeMedia.generation.model}</p>}
        </div>

        <div className="scene-controls">
          <h2>Scene {activeSceneNumber}</h2>
          {createFlowV2 && !isCardSceneKind(sceneKindOf(activeScene))
            && !scenePictureReady(activeScene.media_id, sceneMedia) && !activeEmptyReason && (
            <CreateFlowV2SceneActions
              actions={v2SceneActionsFromRegistry(connectorViews())}
              busy={busy}
              onAction={(action) => void handleV2SceneAction(activeScene.id, action)}
            />
          )}
          {createFlowV2 && (
            <CreateFlowV2SceneDrawer
              kind={sceneKindOf(activeScene)}
              caption={activeScene.caption}
              mediaHasOwnText={activeScene.media_has_own_text === true}
              cardHeading={activeScene.card_heading ?? ""}
              cardBody={activeScene.card_body ?? ""}
              codeText={activeScene.code_text ?? ""}
              codeLang={activeScene.code_lang ?? ""}
              codeHighlightLine={activeScene.code_highlight_line ? String(activeScene.code_highlight_line) : ""}
              terminalCommand={activeScene.terminal_command ?? ""}
              terminalOutput={activeScene.terminal_output ?? ""}
              bulletItems={(activeScene.bullet_items ?? []).join("\n")}
              ctaLine={activeScene.cta_line ?? ""}
              ctaSmallPrint={activeScene.cta_small_print ?? ""}
              motion={v2MotionFromBrief(project.brief)}
              durationSec={activeScene.duration_ms / 1000}
              busy={busy}
              onKind={(kind) => void saveV2ExplainerScene(activeScene.id, (scene) => {
                const base = clearExplainerCardFields(scene);
                if (kind === "picture") {
                  delete base.kind;
                  return base;
                }
                delete base.media_id;
                return { ...base, kind };
              })}
              onCaption={(value) => void saveScenePatch(activeScene.id, { caption: value })}
              onMediaHasOwnText={(value) => void saveScenePatch(activeScene.id, { media_has_own_text: value })}
              onCardHeading={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "title",
                card_heading: value.trim()
              }))}
              onCardBody={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "title",
                card_body: value.trim() || undefined
              }))}
              onCodeText={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "code",
                code_text: value
              }))}
              onCodeLang={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "code",
                code_lang: value.trim() || undefined
              }))}
              onCodeHighlightLine={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => {
                const line = Number(value);
                return {
                  ...scene,
                  kind: "code",
                  code_highlight_line: Number.isInteger(line) && line > 0 ? line : undefined
                };
              })}
              onTerminalCommand={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "terminal",
                terminal_command: value.trim()
              }))}
              onTerminalOutput={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "terminal",
                terminal_output: value.trim() || undefined
              }))}
              onBulletItems={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "bullets",
                bullet_items: value.split("\n").map((line) => line.trim()).filter(Boolean)
              }))}
              onCtaLine={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "cta",
                cta_line: value.trim()
              }))}
              onCtaSmallPrint={(value) => void saveV2ExplainerScene(activeScene.id, (scene) => ({
                ...scene,
                kind: "cta",
                cta_small_print: value.trim() || undefined
              }))}
              onMotion={(choice: V2MotionChoice) => {
                const mapped = mapV2Motion(choice);
                void saveScenePatch(activeScene.id, { motion: mapped.motion });
                void saveReel({ motion_strength: mapped.motion_strength });
              }}
              onDuration={(sec) => {
                if (!Number.isFinite(sec)) return;
                void saveScenePatch(activeScene.id, { duration_ms: Math.round(sec * 1000) });
              }}
              onReadAloud={() => {
                setVoiceOpen(true);
              }}
            />
          )}
          {createFlowV2 && (
            <CreateFlowV2ReelStyle
              stylePreset={v2ReelStyle}
              onStylePreset={(preset) => {
                setV2ReelStyle(preset);
                void saveReel(applyReelStylePreset(preset));
              }}
              closingQuestion={v2ClosingQuestion}
              onClosingQuestion={(value) => {
                setV2ClosingQuestion(value);
                void saveReel({ cta: value.trim() || null });
              }}
              voiceOn={v2VoiceOn}
              onVoiceOn={setV2VoiceOn}
              musicOn={v2MusicOn}
              onMusicOn={(on) => {
                setV2MusicOn(on);
                if (!on && soundtrack) void saveSoundtrack(null);
              }}
              advanced={null}
            />
          )}
          {createFlowV2 && (
            <CreateFlowV2Export
              aspect={previewIsDesktop ? "desktop" : "reel"}
              onAspect={(value) => {
                setPreviewFrame(value);
                setOutputFrame(value === "desktop" ? "desktop" : "reel");
              }}
              durationLabel={formatPlayTime(playhead.totalMs)}
              audioStatusLabel={projectAudioStatusLabel()}
              voiceOn={Boolean(voiceover)}
              voiceToggleDisabled={!voiceover}
              onVoiceOn={(on) => {
                if (on) {
                  setVoiceOpen(true);
                  return;
                }
                if (voiceover && !busy) void saveVoiceover(null);
              }}
              enabled={v2ExportBlockingOrders.length === 0}
              disabledReason={v2ExportHintText}
              busy={busy}
              onExport={() => void requestRender("final")}
            />
          )}
          <div
            role="tablist"
            aria-label={`Scene ${activeSceneNumber} settings`}
            className="scene-tablist"
            onKeyDown={handleTabKeyDown}
          >
            {sceneTabs.map((t) => {
              const isSelected = sceneTab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  id={`scene-tab-${t.id}`}
                  aria-selected={isSelected}
                  aria-controls={`scene-panel-${t.id}`}
                  tabIndex={isSelected ? 0 : -1}
                  className={`scene-tab-btn${isSelected ? " is-active" : ""}`}
                  type="button"
                  onClick={() => setSceneTab(t.id)}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            id="scene-panel-style"
            aria-labelledby="scene-tab-style"
            hidden={sceneTab !== "style"}
            className="scene-tabpanel"
            tabIndex={0}
          >
            <p className="crop-hint">Text on the clip</p>
            <div className="overlay-looks" role="group" aria-label="Overlay look">
              {overlayLooks.map(([label, look, place]) =>
                <button
                  key={look}
                  type="button"
                  className={`overlay-look-tile look-${look}${(activeScene.overlay_look ?? "caption") === look ? " is-on" : ""}`}
                  aria-pressed={(activeScene.overlay_look ?? "caption") === look}
                  aria-label={label}
                  onClick={() => void saveScenePatch(activeScene.id, { overlay_look: look, overlay_place: place })}
                >
                  {look === "title" ? <strong>Title</strong> : null}
                  {look === "spoken" ? <strong>Spoken</strong> : null}
                  {look === "poster" ? <><strong>Title</strong><span>Lower third</span></> : null}
                  {look === "caption" ? <span>Caption</span> : null}
                </button>)}
            </div>
            <div className="overlay-places" role="group" aria-label="Overlay place">
              {([["Top", "top"], ["Middle", "center"], ["Bottom", "bottom"]] as const).map(([label, place]) =>
                <button
                  key={place}
                  type="button"
                  className={overlayPlace === place ? undefined : "secondary"}
                  aria-pressed={overlayPlace === place}
                  onClick={() => void saveScenePatch(activeScene.id, { overlay_place: place })}
                >{label}</button>)}
            </div>
            <label htmlFor={`motion-${activeScene.id}`}>{wideStill ? "Pan" : "Motion"}
              <select id={`motion-${activeScene.id}`} aria-label={`Scene ${activeSceneNumber} motion`} value={activeScene.motion} onChange={(event) => void saveScenePatch(activeScene.id, { motion: event.target.value as Scene["motion"] })}>
                <option value="none">None</option><option value="push">{wideStill ? "Pan sideways" : "Push"}</option><option value="zoom">Zoom</option><option value="zoom_out">Zoom out</option>
              </select>
            </label>
            <label className="scene-fit-toggle" htmlFor={`fit-${activeScene.id}`}>
              <input
                id={`fit-${activeScene.id}`}
                type="checkbox"
                checked={activeScene.fit === "contain"}
                onChange={(event) => void saveScenePatch(activeScene.id, { fit: event.target.checked ? "contain" : "cover" })}
              />
              Show the whole picture
            </label>
            <p className="crop-hint">On, this picture never crops: it keeps its full frame over a soft blurred fill, so any text inside it survives. Off, it fills the reel edge to edge.</p>
          </div>

          <div
            role="tabpanel"
            id="scene-panel-timing"
            aria-labelledby="scene-tab-timing"
            hidden={sceneTab !== "timing"}
            className="scene-tabpanel"
            tabIndex={0}
          >
            <label htmlFor={`duration-${activeScene.id}`}>Seconds
              <input id={`duration-${activeScene.id}`} type="number" min="0.5" max="15" step="0.1" defaultValue={activeScene.duration_ms / 1000} onBlur={(event) => void saveScenePatch(activeScene.id, { duration_ms: Math.round(event.currentTarget.valueAsNumber * 1000) })} />
            </label>
            <label htmlFor={`audio-${activeScene.id}`}>Volume for this clip · {Math.round(activeScene.audio_level * 100)}%
              <input id={`audio-${activeScene.id}`} type="range" min="0" max="1" step="0.05" defaultValue={activeScene.audio_level} onBlur={(event) => void saveScenePatch(activeScene.id, { audio_level: event.currentTarget.valueAsNumber })} />
            </label>
            <button className="secondary" type="button" onClick={() => void saveScenePatch(activeScene.id, { audio_level: activeScene.audio_level === 0 ? 1 : 0 })}>{activeScene.audio_level === 0 ? `Unmute scene ${activeSceneNumber}` : `Mute scene ${activeSceneNumber}`}</button>
          </div>

          <div
            role="tabpanel"
            id="scene-panel-text"
            aria-labelledby="scene-tab-text"
            hidden={sceneTab !== "text"}
            className="scene-tabpanel"
            tabIndex={0}
          >
            <label htmlFor={`caption-${activeScene.id}`}>Caption
              <input id={`caption-${activeScene.id}`} aria-label={`Scene ${activeSceneNumber} caption`} placeholder="Add a short caption" maxLength={180} value={overlayCaption} onChange={(event) => setOverlayCaption(event.target.value)} onBlur={(event) => void saveScenePatch(activeScene.id, { caption: event.currentTarget.value })} />
            </label>
            <p className="crop-hint">Play and Export keep this caption intact and highlight each word as it is spoken.</p>
            <label htmlFor={`prompt-${activeScene.id}`}>Search
              <textarea id={`prompt-${activeScene.id}`} key={`prompt-${activeScene.id}`} maxLength={100} defaultValue={activeScene.visual_prompt ?? ""} onBlur={(event) => void saveScenePatch(activeScene.id, { visual_prompt: event.currentTarget.value.trim() })} />
            </label>
          </div>

          <div
            role="tabpanel"
            id="scene-panel-media"
            aria-labelledby="scene-tab-media"
            hidden={sceneTab !== "media"}
            className="scene-tabpanel"
            tabIndex={0}
          >
            {activeScene.picture === "stock" ? <p>This shot is stock footage.</p> : null}
            {activeScene.picture === "footage" ? <p>This shot is AI footage. Generate a still, then animate it.</p> : null}
            {activeScene.picture === "document" ? <p>This shot is a diagram: a simple drawn scheme or plan. Generate an AI image.</p> : null}
            {(!activeMediaIsPicture && activeMediaRaw?.state === "ready") || activeEmptyReason ? (
              <p className="crop-hint" role="status">{EMPTY_SCENE_REASON_TEXT[
                (!activeMediaIsPicture && activeMediaRaw?.state === "ready")
                  ? (activeEmptyReason ?? "not_a_picture")
                  : activeEmptyReason!
              ]}</p>
            ) : null}
            <button className={!pexelsCredential?.connected ? "locked-feature" : undefined}
              disabled={busy || (Boolean(pexelsCredential?.connected) && !activeScene.visual_prompt)}
              aria-label={activeMedia
                ? `Find another licensed video for scene ${activeSceneNumber}`
                : `Find licensed media for scene ${activeSceneNumber}`}
              onClick={() => pexelsCredential?.connected ? void searchStock(activeScene.id) : showPexelsLock()}>
              {!pexelsCredential?.connected ? "🔒 " : ""}{activeMedia ? "Find another licensed video" : "Find licensed media"}
            </button>
            {!civitaiUnavailable && <>
              <div className="civitai-filters" aria-label="Civitai filters">
                <label>Creator
                  <input value={civitaiUsername} maxLength={64} onChange={(event) => setCivitaiUsername(event.target.value)} placeholder="Any creator" />
                </label>
                <label>Sort
                  <select value={civitaiSort} onChange={(event) => setCivitaiSort(event.target.value)}>
                    <option>Most Reactions</option>
                    <option>Most Comments</option>
                    <option>Most Collected</option>
                    <option>Newest</option>
                    <option>Oldest</option>
                  </select>
                </label>
                <label>Period
                  <select value={civitaiPeriod} onChange={(event) => setCivitaiPeriod(event.target.value)}>
                    <option>Month</option>
                    <option>Week</option>
                    <option>Day</option>
                    <option>Year</option>
                    <option>AllTime</option>
                  </select>
                </label>
                <label>Max NSFW
                  <select value={civitaiNsfwLevel} onChange={(event) => setCivitaiNsfwLevel(event.target.value as CivitaiLevel)}>
                    {civitaiLevelOrder.slice(0, civitaiLevelOrder.indexOf(civitaiSettings?.max_nsfw_level ?? "None") + 1).map((level) =>
                      <option key={level}>{level}</option>)}
                  </select>
                </label>
              </div>
              <button disabled={busy || !activeScene.visual_prompt}
                aria-label={`Find safe Civitai images for scene ${activeSceneNumber}`}
                onClick={() => void searchCivitai(activeScene.id, "image")}>
                Find Civitai image
              </button>
              <button disabled={busy || !activeScene.visual_prompt}
                aria-label={`Find safe Civitai videos for scene ${activeSceneNumber}`}
                onClick={() => void searchCivitai(activeScene.id, "video")}>
                Find Civitai video
              </button>
              <p className="crop-hint">{civitaiSearchMediaType === "video" || civitaiCandidates.some(civitaiMatchIsVideo)
                ? civitaiVideoRightsNotice
                : civitaiRightsNotice}</p>
            </>}
            <button className={!falCredential?.connected || falUnavailable ? "locked-feature" : undefined}
              disabled={busy || falGenBusy}
              aria-label={`Generate AI image for scene ${activeSceneNumber}`}
              onClick={() => openFalGenerate(activeScene)}>
              {!falCredential?.connected || falUnavailable ? "🔒 " : ""}Generate AI image
            </button>
            {activeMedia?.state === "ready" && activeMedia.detected?.type !== "video/mp4" && (
              <button className={!falCredential?.connected || falUnavailable ? "locked-feature" : undefined}
                disabled={busy || falVideoBusy}
                aria-label={`Animate this image for scene ${activeSceneNumber}`}
                onClick={() => openFalAnimate(activeScene)}>
                {!falCredential?.connected || falUnavailable ? "🔒 " : ""}Animate this image
              </button>
            )}
            <input ref={upload} hidden type="file" accept="video/mp4,image/jpeg,image/png,image/webp" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void admitFile(file, activeScene.id);
            }} />
            <button className="secondary" disabled={busy} aria-label={`Upload media for scene ${activeSceneNumber}`} onClick={() => upload.current?.click()}>Upload media</button>
          </div>

          <p role="status">{status || "✓ All changes saved"}</p>
          {!allScenesHavePreview && project.scenes.every(({ media_id }) => media_id) ? (
            <p>Media is processing.</p>
          ) : null}
        </div>
      </div>
    </div>

      {candidates.length > 0 && <div ref={candidatesRef} className="candidates" aria-label={`Licensed media options for scene ${activeSceneNumber}`}>{candidates.map((candidate) => <article key={candidate.id} className="candidate">
        <div className="candidate-preview">
          <img src={candidate.previewUrl} alt={`Pexels preview by ${candidate.creator}`} />
          {candidate.fit != null && <span className="fit-badge">{candidate.fit}% match</span>}
        </div>
        <a href={candidate.attributionUrl} target="_blank" rel="noreferrer">{candidate.creator} on Pexels</a>
        <button disabled={busy} onClick={() => void selectStock(activeScene.id, candidate)}>Select for scene {activeSceneNumber}</button>
      </article>)}</div>}

      {!civitaiUnavailable && civitaiCandidates.length > 0 && <div ref={candidatesRef} className="candidates" onScroll={onCivitaiCandidatesScroll} aria-label={`Safe Civitai ${civitaiSearchMediaType === "video" ? "video" : "image"} options for scene ${activeSceneNumber}`}>
        <p className="crop-hint">{civitaiSearchMediaType === "video" ? civitaiVideoRightsNotice : civitaiRightsNotice}</p>
        {civitaiCandidates.map((candidate) => {
          const video = civitaiMatchIsVideo(candidate);
          return <article key={candidate.id} className="candidate">
            <div className="candidate-preview">
              {video
                ? <video
                    className="civitai-video-preview"
                    src={candidate.previewUrl}
                    muted
                    playsInline
                    loop
                    preload="metadata"
                    onMouseEnter={(event) => { void event.currentTarget.play().catch(() => undefined); }}
                    onMouseLeave={(event) => { event.currentTarget.pause(); event.currentTarget.currentTime = 0; }}
                    onFocus={(event) => { void event.currentTarget.play().catch(() => undefined); }}
                    onBlur={(event) => { event.currentTarget.pause(); event.currentTarget.currentTime = 0; }}
                    onClick={(event) => {
                      const node = event.currentTarget;
                      if (node.paused) void node.play().catch(() => undefined);
                      else node.pause();
                    }}
                    aria-label={`Muted Civitai video preview by ${candidate.creator}`}
                  />
                : <img src={candidate.previewUrl} alt={`Civitai preview by ${candidate.creator}`} />}
              {candidate.fit != null && <span className="fit-badge">{candidate.fit}% match</span>}
            </div>
            <a href={candidate.postUrl ?? candidate.attributionUrl} target="_blank" rel="noreferrer">{candidate.creator} on Civitai</a>
            <button disabled={busy} onClick={() => void selectCivitai(activeScene.id, candidate)}>Select for scene {activeSceneNumber}</button>
          </article>;
        })}
        {civitaiCursor && <button className="secondary" disabled={civitaiLoadingMore} onClick={() => void loadMoreCivitai()}>
          {civitaiLoadingMore
            ? "Loading more…"
            : (civitaiSearchMediaType === "video" ? "Load more videos" : "Load more images")}
        </button>}
      </div>}

      <div className="editor-foot">
      {downloadUrl && <button className="secondary" onClick={() => setStep("render")}>{renderKind === "final" ? "View final export" : "View accurate preview"}{previewRevision !== project.revision ? " · older" : ""}</button>}
      <button className="secondary" disabled={busy || !project.scenes.length} onClick={() => openSaveTemplate()}>Save as template</button>
      <button className="secondary" disabled={busy} onClick={() => setTemplatesOpen(true)}>Templates</button>
      <button className="secondary" onClick={() => startCreate({ fresh: true })}>Start a different description</button>
      <button className="secondary" onClick={() => setStep("drafts")}>Back to drafts</button>
      </div>
      {saveTemplateOpen && project && <dialog open aria-labelledby="save-template-title">
        <h2 id="save-template-title">{editingTemplateId ? "Update template" : "Save as template"}</h2>
        <p>Stores captions, timing, motion, and overlay looks. Media footage is not saved.</p>
        <label htmlFor="template-name">Template name
          <input id="template-name" maxLength={80} value={templateName} onChange={(event) => setTemplateName(event.target.value)} />
        </label>
        <div className="dialog-actions">
          <button disabled={busy || !templateName.trim()} onClick={commitSaveTemplate}>{editingTemplateId ? "Update template" : "Save template"}</button>
          <button className="secondary" onClick={() => { setSaveTemplateOpen(false); setEditingTemplateId(undefined); }}>Cancel</button>
        </div>
      </dialog>}
      {templatesOpen && <dialog open aria-labelledby="templates-title">
        <h2 id="templates-title">Templates</h2>
        <p>Apply a saved text scheme to a new draft. Footage stays empty so you can attach a new gallery.</p>
        {templates.length === 0 ? <p role="status">No templates yet. Save one from the storyboard.</p> : (
          <div className="concepts drafts-grid">{templates.map((item) =>
            <article key={item.id} className="card draft-card">
              <button type="button" className="draft-open" disabled={busy} onClick={() => void applyStoryboardTemplate(item)}>
                <strong>{item.name}</strong>
                <span className="draft-meta">{item.scenes.length} scenes · media not stored</span>
              </button>
              {project ? <button type="button" className="secondary" disabled={busy || !project.scenes.length} onClick={() => { setTemplatesOpen(false); openSaveTemplate(item); }}>Overwrite from this draft</button> : null}
              <button type="button" className="secondary" disabled={busy} onClick={() => renameStoryboardTemplate(item)}>Rename</button>
              <button type="button" className="secondary draft-delete" disabled={busy} onClick={() => removeStoryboardTemplate(item)}>Delete</button>
            </article>)}</div>
        )}
        <div className="dialog-actions">
          <button className="secondary" onClick={() => setTemplatesOpen(false)}>Close</button>
        </div>
      </dialog>}
      {falGenOpen && activeScene && <dialog open aria-labelledby="fal-gen-title">
        <h2 id="fal-gen-title">Generate AI image for scene {activeSceneNumber}</h2>
        <p>Optional fallback after your own media or licensed Pexels search. One still uses Flux Schnell on FAL. Charged directly to your FAL account. F-Motion copies the result into private storage within an hour and does not keep FAL CDN copies longer than that preference.</p>
        <label htmlFor="fal-gen-prompt">Image prompt
          <textarea id="fal-gen-prompt" maxLength={500} value={falGenPrompt} disabled={falGenBusy || (falGenJob && !["quoted", "failed", "cancelled", "submission_uncertain", "ready"].includes(falGenJob.state))} onChange={(event) => setFalGenPrompt(event.target.value)} />
        </label>
        {falGenJob && <div className="notice">
          <p>Model · Flux Schnell (fast still)</p>
          <p>{falGenJob.quote.currency} {falGenJob.quote.unit_price} per {falGenJob.quote.unit}
            {falGenJob.quote.estimated_total !== null
              ? ` · estimated total ${falGenJob.quote.currency} ${falGenJob.quote.estimated_total}`
              : ` · ${falGenJob.quote.estimated_total_explanation ?? "FAL could not calculate a total"}`}</p>
          <p>Status · {falGenJob.state.replaceAll("_", " ")}</p>
        </div>}
        {falGenJob?.state === "ready" && falGenJob.result_media && (
          <div>
            {(falGenJob.result_media.previewUrl || falGenJob.result_media.attribution?.previewUrl)
              ? <img src={falGenJob.result_media.previewUrl ?? falGenJob.result_media.attribution?.previewUrl} alt="Generated AI still preview" />
              : <p>Generated still is ready for review.</p>}
            <p>AI-generated with FAL</p>
          </div>
        )}
        <div className="dialog-actions">
          {(!falGenJob || ["failed", "cancelled", "submission_uncertain", "ready"].includes(falGenJob.state)
            || (falGenJob.state === "quoted" && falGenJob.quote.estimated_total === null)) && (
            <button disabled={falGenBusy || !falGenPrompt.trim()} onClick={() => void quoteFalImage()}>Get FAL price</button>
          )}
          {falGenJob?.state === "quoted" && (
            <button disabled={falGenBusy || falGenJob.quote.estimated_total === null} onClick={() => void confirmFalImage()}>Generate one image</button>
          )}
          {falGenJob && !["ready", "cancelled", "failed", "submission_uncertain", "quoted"].includes(falGenJob.state) && (
            <button className="secondary" disabled={falGenBusy} onClick={() => void cancelFalGeneration()}>Cancel generation</button>
          )}
          {falGenJob?.state === "ready" && falGenJob.result_media?.state === "ready" && (
            <>
              <button disabled={falGenBusy || busy} onClick={() => void useFalGeneratedMedia()}>Use for scene {activeSceneNumber}</button>
              <button className="secondary" disabled={falGenBusy} onClick={() => {
                setFalGenJob(undefined);
                setStatus("Current scene media kept.");
              }}>Keep current media</button>
              <button className="secondary" disabled={falGenBusy} onClick={() => {
                setFalGenJob(undefined);
                setStatus("Request a new FAL price to generate another still.");
              }}>Generate another</button>
            </>
          )}
          <button className="secondary" disabled={falGenBusy} onClick={() => setFalGenOpen(false)}>
            {falGenJob && falGenerationActive(falGenJob.state) ? "Continue editing" : "Close"}
          </button>
        </div>
      </dialog>}
      {falVideoOpen && activeScene && <dialog open aria-labelledby="fal-video-title">
        <h2 id="fal-video-title">Animate image for scene {activeSceneNumber}</h2>
        <p>Creates one 6-second Hailuo video from the selected still. Charged directly to your FAL account. The accurate preview may loop or trim this clip to the scene duration.</p>
        {activePreviewUrl && <img src={activePreviewUrl} alt="Source still for animation" />}
        <label htmlFor="fal-video-prompt">Motion prompt
          <textarea id="fal-video-prompt" maxLength={500} value={falVideoPrompt} disabled={falVideoBusy || (falVideoJob && !["quoted", "failed", "cancelled", "submission_uncertain", "ready"].includes(falVideoJob.state))} onChange={(event) => setFalVideoPrompt(event.target.value)} />
        </label>
        {falVideoJob && <div className="notice">
          <p>Model · MiniMax Hailuo 2.3 Fast · 6 seconds</p>
          <p>{falVideoJob.quote.currency} {falVideoJob.quote.unit_price} per {falVideoJob.quote.unit}
            {falVideoJob.quote.estimated_total !== null
              ? ` · estimated total ${falVideoJob.quote.currency} ${falVideoJob.quote.estimated_total}`
              : ` · ${falVideoJob.quote.estimated_total_explanation ?? "FAL could not calculate a total"}`}</p>
          <p>Status · {falVideoJob.state.replaceAll("_", " ")}</p>
        </div>}
        {falVideoJob?.state === "ready" && falVideoJob.result_media && (
          <div>
            {(falVideoJob.result_media.previewUrl)
              ? <video src={falVideoJob.result_media.previewUrl} controls playsInline muted preload="metadata" />
              : <p>Generated video is ready for review.</p>}
            <p>AI-generated with FAL{falVideoJob.result_media.generation?.derivedFromImage ? " · from your still" : ""}</p>
          </div>
        )}
        <div className="dialog-actions">
          {(!falVideoJob || ["failed", "cancelled", "submission_uncertain", "ready"].includes(falVideoJob.state)
            || (falVideoJob.state === "quoted" && falVideoJob.quote.estimated_total === null)) && (
            <button disabled={falVideoBusy || !falVideoPrompt.trim()} onClick={() => void quoteFalVideo()}>Get FAL price</button>
          )}
          {falVideoJob?.state === "quoted" && (
            <button disabled={falVideoBusy || falVideoJob.quote.estimated_total === null} onClick={() => void confirmFalVideo()}>Generate one 6-second video</button>
          )}
          {falVideoJob && !["ready", "cancelled", "failed", "submission_uncertain", "quoted"].includes(falVideoJob.state) && (
            <button className="secondary" disabled={falVideoBusy} onClick={() => void cancelFalVideo()}>Cancel generation</button>
          )}
          {falVideoJob?.state === "ready" && falVideoJob.result_media?.state === "ready" && (
            <>
              <button disabled={falVideoBusy || busy} onClick={() => void useFalVideoMedia()}>Use video for scene {activeSceneNumber}</button>
              <button className="secondary" disabled={falVideoBusy} onClick={() => {
                const sceneId = falVideoJob.scene_id;
                setFalVideoJob(undefined);
                setStatus("Current image kept.");
                if (sceneId && animateStillQueueRef.current[0] === sceneId) advanceAnimateStillQueue();
              }}>Keep image</button>
              <button className="secondary" disabled={falVideoBusy} onClick={() => {
                setFalVideoJob(undefined);
                setStatus("Request a new FAL price to generate another video.");
              }}>Generate another</button>
            </>
          )}
          <button className="secondary" disabled={falVideoBusy} onClick={() => {
            if (animateStillQueueRef.current.length && falVideoJob?.state === "quoted") {
              // Skip this still in the create-flow queue without spending.
              advanceAnimateStillQueue();
              return;
            }
            setFalVideoOpen(false);
          }}>
            {falVideoJob && falGenerationActive(falVideoJob.state) ? "Continue editing" : "Close"}
          </button>
        </div>
      </dialog>}
      {conflict && <dialog open><h2>Newer changes exist</h2>
        <p>{(() => {
          const scene = conflictNotice?.sceneId
            ? (project?.scenes.find(({ id }) => id === conflictNotice.sceneId)
              ?? conflict.scenes.find(({ id }) => id === conflictNotice.sceneId))
            : undefined;
          const where = scene ? ` on scene ${scene.order + 1}` : "";
          const what = conflictNotice?.operation ?? "edits";
          return `Your pending ${what}${where} was not merged. Reload the latest storyboard, or save your local scene edits as a new project.`;
        })()}</p>
        <button onClick={() => void reloadLatest()}>Reload latest</button>
        <button onClick={() => void saveAsNewProject()}>Save as new project</button>
      </dialog>}
    </section>}
    {authReady && step === "render" && <section className="export-surface">
      <h1>{renderHeading}</h1>
      {progress.phase === "queued" || progress.phase === "running" || progress.phase === "uploading" || progress.phase === "encoding" ? (
        <p>Export setup · your storyboard is rendering. Keep this tab open until it finishes.</p>
      ) : null}
      <p role="status">{progress.phase === "failed" ? renderFailedLabel : `${progress.phase} · ${renderLabel}`}</p>
      <progress value={progress.percent} max="100">{progress.percent}%</progress>
      {downloadUrl && progress.phase === "complete" && <div className="export-complete">
        <strong>{renderKind === "final" ? "Export complete" : "Preview ready"}</strong>
        <p>Download the MP4 or keep editing the storyboard.</p>
      </div>}
      {downloadUrl && <video controls playsInline preload="metadata" src={downloadUrl} onError={() => void refreshPreviewUrl()}>
        Your browser cannot play this MP4. Use the download link instead.
      </video>}
      {downloadUrl && <p>{previewMetadata.width && previewMetadata.height ? `${previewMetadata.width}×${previewMetadata.height}` : "Rendered MP4"}
        {previewMetadata.duration_ms ? ` · ${(Number(previewMetadata.duration_ms) / 1000).toFixed(1)} seconds` : ""}
        {previewMetadata.audio_status ? ` · audio ${previewMetadata.audio_status}` : ""}</p>}
      {previewRevision !== undefined && project && previewRevision !== project.revision && <p className="notice">{olderRenderNotice}</p>}
      <div className="export-actions">
        <button disabled={progress.phase === "complete" || progress.phase === "cancelled" || progress.phase === "failed"} onClick={() => void cancelRender()}>Cancel render</button>
        {(progress.phase === "failed" || progress.phase === "cancelled") && <button onClick={() => void retryRender()}>Retry</button>}
        <a href={downloadUrl} download><button disabled={!downloadUrl || progress.phase === "failed"}>{downloadLabel}</button></a>
        {frameJobs.filter((frame) => frame.job_id !== jobId && frameDownloads[frame.job_id]).map((frame) =>
          <a key={frame.job_id} href={frameDownloads[frame.job_id]} download>
            <button type="button">{frame.frame === "desktop" ? "Download desktop" : "Download reel"}</button>
          </a>)}
      </div>
      <button className="secondary" onClick={() => setStep("editor")}>Keep editing</button>
    </section>}
    {authReady && step === "settings" && <section>
      <h1>Choose your video sources</h1>
      <p>Connect only the services you want to use. Each provider stays under your account and uses your own API key.</p>
      <article className="settings-card" aria-labelledby="create-flow-preview-title">
        <h2 id="create-flow-preview-title">Create flow</h2>
        <label className="settings-toggle">
          <input
            type="checkbox"
            checked={!createFlowV2}
            onChange={(event) => {
              const classic = event.target.checked;
              writeCreateFlowV2Preference(!classic);
              setCreateFlowV2(isCreateFlowV2Enabled({ search: location.search, storage: localStorage }));
            }}
          />
          Classic create screen
        </label>
        <small>Create opens the new flow by default. Turn this on, or open the studio with ?flow=v1, for the classic screen.</small>
      </article>
      <article className="settings-card" aria-labelledby="connectors-title">
        <h2 id="connectors-title">Connectors</h2>
        <p>Every source is configured here. The Sources row and scene actions read this list.</p>
        {connectorRegistry.list().map((connector) => {
          const prefs = connectorPrefs[connector.id] ?? {};
          const paidDefaultOff = connector.costClass === "paid";
          const enabled = prefs.enabled !== false && !(paidDefaultOff && prefs.enabled === undefined);
          const autoFill = paidDefaultOff ? prefs.autoFill === true : prefs.autoFill !== false;
          return (
            <div key={connector.id} className="connector-row">
              <strong>{connector.label}</strong>
              <span>{connector.detail} · {connector.costClass} · {connector.capabilities.join(", ")}</span>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setConnectorPrefs((current) => ({
                    ...current,
                    [connector.id]: { ...current[connector.id], enabled: event.target.checked }
                  }))}
                />
                Enabled
              </label>
              <label className="settings-toggle">
                <input
                  type="checkbox"
                  checked={autoFill}
                  disabled={!enabled}
                  onChange={(event) => setConnectorPrefs((current) => ({
                    ...current,
                    [connector.id]: { ...current[connector.id], autoFill: event.target.checked }
                  }))}
                />
                Auto-fill
              </label>
              <small>{connector.licence}</small>
            </div>
          );
        })}
      </article>
      <article className="settings-card" aria-labelledby="whats-new-title">
        <h2 id="whats-new-title">What’s new</h2>
        <p>F-Motion {APP_VERSION} · same notes as the GitHub changelog.</p>
        {RELEASE_NOTES.slice(0, 2).map((release) =>
          <div key={release.version} className="release-note">
            <strong>{release.version} · {release.title}</strong>
            <span>{release.date}</span>
            <ul>{release.items.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>)}
        <a href={githubBlobUrl("CHANGELOG.md")} target="_blank" rel="noreferrer">Full changelog on GitHub</a>
      </article>
      <div className="provider-onboarding" aria-label="Video source options">
        <article className={`provider-card ${pexelsCredential?.connected ? "provider-live" : "provider-locked"}`}>
          <span className={`provider-status ${pexelsCredential?.connected ? "" : "provider-soon"}`}>{pexelsCredential?.connected ? "Unlocked" : "Locked"}</span>
          <h2>Pexels</h2>
          <strong>Real stock video</strong>
          <p>Search licensed footage from real creators and select it scene by scene.</p>
          {pexelsCredential?.connected
            ? <a href="#pexels-settings-title">Manage Pexels</a>
            : <button className="lock-trigger" onClick={showPexelsLock}>Why is this locked?</button>}
        </article>
        {!civitaiUnavailable && <article className="provider-card provider-live">
          <span className="provider-status">Unlocked</span>
          <h2>Civitai</h2>
          <strong>Safe creator images</strong>
          <p>Search community images with a safe-NSFW default, per-creator filters, and full on-product attribution.</p>
          <a href="#civitai-settings-title">Manage Civitai</a>
        </article>}
        <article className={`provider-card ${falCredential?.connected && !falUnavailable ? "provider-live" : "provider-locked"}`}>
          <span className={`provider-status ${falCredential?.connected && !falUnavailable ? "" : "provider-soon"}`}>{falCredential?.connected && !falUnavailable ? "Unlocked" : "Locked"}</span>
          <h2>FAL</h2>
          <strong>AI stills</strong>
          <p>Connect your key for AI still generation. Open a storyboard scene and choose Generate AI image to quote, confirm, and review one still.</p>
          {falCredential?.connected && !falUnavailable
            ? <a href="#fal-settings-title">Manage FAL</a>
            : <button className="lock-trigger" onClick={showFalLock}>Why is this locked?</button>}
        </article>
        {partnerBrands && partnerGalleryUrl ? (
          <article className="provider-card provider-live">
            <span className="provider-status">Unlocked</span>
            <h2>{partnerGalleryName}</h2>
            <strong>Your galleries</strong>
            <p>Reels start on the host. Edit there opens the existing draft.</p>
            <a href={partnerGalleryUrl} target="_blank" rel="noreferrer">Open {partnerGalleryName}</a>
          </article>
        ) : partnerBrands ? null : (
          <article className="provider-card provider-future">
            <span className="provider-status provider-soon">Coming soon</span>
            <h2>More providers</h2>
            <strong>More ways to create</strong>
            <p>Additional stock, AI video, voice, and media services can join the same provider flow.</p>
            <button className="lock-trigger" onClick={showFutureLock}>Why is this locked?</button>
          </article>
        )}
      </div>
      <p>Pexels videos require on-product attribution. See “Use video by … · Pexels” in the editor when you add stock footage.</p>
      <article className="settings-card" aria-labelledby="pexels-settings-title">
        <h2 id="pexels-settings-title">Pexels licensed media</h2>
        <p>Connect your own Pexels API key. Licensed searches use your Pexels account; F-Motion does not supply or share a Pexels key.</p>
        {pexelsUnavailable && <p className="notice">Pexels connection is unavailable here. Uploading, editing, and rendering still work.</p>}
        {!pexelsUnavailable && pexelsCredential?.connected && <p>
          Connected · key ending …{pexelsCredential.hint}
          {pexelsCredential.validated_at ? ` · verified ${new Date(pexelsCredential.validated_at).toLocaleString()}` : ""}
        </p>}
        {!pexelsUnavailable && <label htmlFor="pexels-key">{pexelsCredential?.connected ? "Replacement Pexels API key" : "Pexels API key"}
          <input id="pexels-key" type="password" autoComplete="new-password" spellCheck={false}
            value={pexelsKey} onChange={(event) => setPexelsKey(event.target.value)} placeholder="Paste your Pexels API key" />
          <small>The key is validated, encrypted server-side, and never shown again.</small>
        </label>}
        {!pexelsUnavailable && <div className="settings-actions">
          <button disabled={pexelsBusy || !pexelsKey.trim()} onClick={() => void connectPexels()}>{pexelsCredential?.connected ? "Replace key" : "Connect Pexels"}</button>
          {pexelsCredential?.connected && <button className="secondary" disabled={pexelsBusy} onClick={() => void testPexels()}>Test Pexels</button>}
          {pexelsCredential?.connected && <button className="secondary" disabled={pexelsBusy} onClick={() => void disconnectPexels()}>Disconnect Pexels</button>}
        </div>}
        <a href="https://www.pexels.com/api/" target="_blank" rel="noreferrer">Get a Pexels API key</a>
      </article>
      {!civitaiUnavailable && <article className="settings-card" aria-labelledby="civitai-settings-title">
        <h2 id="civitai-settings-title">Civitai images</h2>
        <p>Browsing at None and Soft works without a key. A Civitai API key is only needed for Mature or X levels. Search uses the host allowlist and never downloads from other origins.</p>
        <p>Matching uses Civitai text metadata only. It does not call FAL or spend FAL credits.</p>
        <p className="crop-hint">{civitaiRightsNotice}</p>
        <label>Civitai maximum NSFW level
          <select value={civitaiNsfwLevel} onChange={(event) => setCivitaiNsfwLevel(event.target.value as CivitaiLevel)}>
            {civitaiLevelOrder.slice(0, civitaiLevelOrder.indexOf(civitaiSettings?.server_max_nsfw_level ?? "None") + 1).map((level) =>
              <option key={level}>{level}</option>)}
          </select>
          <small>The server maximum is {civitaiSettings?.server_max_nsfw_level ?? "None"}. Mature and X require a connected Civitai key.</small>
        </label>
        <label>Allowed creators
          <input value={civitaiCreatorsDraft} onChange={(event) => setCivitaiCreatorsDraft(event.target.value)} placeholder="creator-one, creator-two" />
          <small>Optional comma-separated usernames. When set, only these creators can appear in search or import.</small>
        </label>
        <label>Minimum short side
          <input type="number" min="480" max="2160" step="1" value={civitaiMinShortSide} onChange={(event) => setCivitaiMinShortSide(event.target.valueAsNumber)} />
          <small>Default 1080 pixels on the shorter side.</small>
        </label>
        <label className="settings-toggle">
          <input type="checkbox" checked={civitaiVideosInAutoFill}
            onChange={(event) => setCivitaiVideosInAutoFill(event.target.checked)} />
          Use Civitai videos in auto-fill
          <small>Off by default. When on, Studio may fill scenes that licensed stock left empty with safe Civitai videos. Images are unaffected, and filling never calls FAL.</small>
        </label>
        <div className="settings-actions">
          <button disabled={civitaiSettingsBusy || !civitaiSettings} onClick={() => void saveCivitaiSettings()}>Save Civitai filters</button>
        </div>
        {civitaiCredential?.connected && <p>
          Connected · key ending …{civitaiCredential.hint}
          {civitaiCredential.validated_at ? ` · verified ${new Date(civitaiCredential.validated_at).toLocaleString()}` : ""}
        </p>}
        <label htmlFor="civitai-key">{civitaiCredential?.connected ? "Replacement Civitai API key" : "Optional Civitai API key"}
          <input id="civitai-key" type="password" autoComplete="new-password" spellCheck={false}
            value={civitaiKey} onChange={(event) => setCivitaiKey(event.target.value)} placeholder="Paste your Civitai API key" />
          <small>The key is validated, encrypted server-side, and never shown again.</small>
        </label>
        <div className="settings-actions">
          <button disabled={civitaiBusy || !civitaiKey.trim()} onClick={() => void connectCivitai()}>{civitaiCredential?.connected ? "Replace key" : "Connect Civitai"}</button>
          {civitaiCredential?.connected && <button className="secondary" disabled={civitaiBusy} onClick={() => void testCivitai()}>Test Civitai</button>}
          {civitaiCredential?.connected && <button className="secondary" disabled={civitaiBusy} onClick={() => void disconnectCivitai()}>Disconnect Civitai</button>}
        </div>
        <a href="https://civitai.com/user/account" target="_blank" rel="noreferrer">Get a Civitai API key</a>
      </article>}
      <article className="settings-card" aria-labelledby="fal-settings-title">
        <h2 id="fal-settings-title">FAL generation</h2>
        <p>Connect your own FAL API-scope key for AI still generation in the storyboard. Each image is charged directly to your FAL account after you see the estimated cost and confirm it. F-Motion does not supply or share a FAL key.</p>
        {falUnavailable && <p className="notice">FAL connection is unavailable here. Uploads, Pexels, editing, and rendering still work.</p>}
        {!falUnavailable && falCredential?.connected && <p>
          Connected · key ending …{falCredential.hint}
          {falCredential.validated_at ? ` · verified ${new Date(falCredential.validated_at).toLocaleString()}` : ""}
        </p>}
        {!falUnavailable && <label htmlFor="fal-key">{falCredential?.connected ? "Replacement FAL API key" : "FAL API key"}
          <input
            id="fal-key"
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={falKey}
            onChange={(event) => setFalKey(event.target.value)}
            placeholder="Paste an API-scope key"
          />
          <small>Create an API-scope key in FAL. F-Motion can verify that it calls models, but FAL does not provide scope introspection.</small>
        </label>}
        {!falUnavailable && <div className="settings-actions">
          <button disabled={falBusy || !falKey.trim()} onClick={() => void connectFal()}>{falCredential?.connected ? "Replace key" : "Connect FAL"}</button>
          {falCredential?.connected && <button className="secondary" disabled={falBusy} onClick={() => void testFal()}>Test connection</button>}
          {falCredential?.connected && <button className="secondary" disabled={falBusy} onClick={() => void disconnectFal()}>Disconnect</button>}
        </div>}
        <a href="https://fal.ai/dashboard/keys" target="_blank" rel="noreferrer">Open FAL API keys</a>
      </article>
      <p>Privacy and terms will ship with Gate 0 launch policy evidence.</p>
      <p role="status" aria-live="polite">{status}</p>
      <button disabled={authBusy} onClick={() => void signOut()}>Sign out</button>
      <button className="secondary" onClick={() => { setFalKey(""); setPexelsKey(""); setCivitaiKey(""); setStep("drafts"); }}>Back to drafts</button>
    </section>}
    {featureLock && <dialog open aria-labelledby="feature-lock-title">
      <span className="lock-label">Locked</span>
      <h2 id="feature-lock-title">{featureLock.title}</h2>
      <p>{featureLock.message}</p>
      {featureLock.action === "settings" && <button onClick={() => { setFeatureLock(undefined); setStep("settings"); }}>Open provider settings</button>}
      <button className="secondary" onClick={() => setFeatureLock(undefined)}>Close</button>
    </dialog>}
    </div>
    {inApp && <nav className="app-dock" aria-label="Primary">{appNav}</nav>}
  </div>
    </div>
  </div>;
}

registerMediaIntentAdapter();
