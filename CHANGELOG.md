# Changelog

All notable changes to F-Motion are listed here. The same notes appear in the
studio under **Settings → What’s new**. Product version lives in root
`package.json` and `apps/web/src/release.ts`.

## [Unreleased]

### Studio

- Render refuses narrated cuts until spoken voice is ready: `POST /api/projects/{id}/render` answers `422` with `voice_not_ready` and spends no render unit when Spoken lines are not mixed yet, studio project reads expose `voice_status`, the create flow shows preparing or failed narration on the storyboard line and in Export, and partner import docs say to poll until `voice_status.ready` before rendering. Ship together with Pages, the API, and the VPS in one release.

### Integrations

- Hosted deploy can speak Spoken lines with self-hosted Kokoro 82M (`FENGINE_VOICE_PROVIDER=kokoro`, optional `docker compose --profile voice` kokoro service) so narrated projects need no owner FAL key; unset provider keeps FAL Kokoro BYOK. Ship together with Pages, the API, and the VPS in one release.
- Partner import rejects unknown `architecture` enum values with HTTP `422` and a validation message that names the field and allowed values; absent fields still use defaults. Ship together with Pages, the API, and the VPS in one release.
- Partner import accepts an optional `soundtrack_url` on the media allowlist, seals the audio to the project soundtrack, and reports `soundtrack.imported` or a skip reason without failing the import. Ship together with Pages, the API, and the VPS in one release.
- Partner imports with beats plus a distinct `call_to_action` mark the closing CTA scene `left_empty` when no own still binds to it, so `/check` stays clean and render enqueue accepts the storyboard without repeating the CTA as the last beat. Ship together with Pages, the API, and the VPS in one release.

### Access

- Hosted studio access adds `open_beta`: capped sign-up without invites (`FENGINE_OPEN_BETA_MAX_USERS`, default 50), optional `FENGINE_ALLOWED_USER_IDS` bypass, per-user free renders unchanged (`FENGINE_FREE_RENDER_UNITS`, default 25), operator weekly SQL on `fmotion_report.weekly_summary`, and studio copy **This account does not have studio access yet. The beta may be full.** on HTTP 403. Ship together with Pages, the API, and the VPS in one release.

### Studio

- Preview and final export accept explainer card scenes and picture scenes marked **Leave it empty**, `fmotion check` agrees, the header **Export video** button uses the same readiness rules as the create flow drawer, storyboard tiles show card text instead of **No media**, and the worker render queue completes those storyboards instead of failing with missing scene media. Ship together with Pages, the API, and the VPS in one release.
- Storyboard creation and auto-fill never invent a caption: a scene without a written line, whether the plan ran out of brief lines or the slot was filled from your own media or Pexels, keeps an empty caption, stays silent in narration, and shows **Add a short caption** until you write one. Ship together with Pages, the API, and the VPS in one release.
- Create opens the new flow by default; the classic screen stays reachable with ?flow=v1 for one release.
- Create flow v2 hides the old header media sources strip and motion gate; connection prompts stay in Settings, and the connectors Sources row is the only source UI while the flag is on. The API refuses to write audio into a scene picture slot with a typed validation error, partner import uses the same rule, and stock fill treats audio as unfilled so those scenes can be matched again. Existing projects that already hold audio still load. Ship together with Pages, the API, and the VPS in one release.
- Picture slots refuse audio: fill and attach only take image or video media, reserved voice and soundtrack ids stay out of scenes, a non-picture scene shows state text instead of a blank tile, and the My photos count only counts pictures. A 403 invite-only account shows **This account is not enabled for this studio** and hides Create. Ship together with Pages, the API, and the VPS in one release.
- The **new create flow** arrived first as an opt-in preview (?flow=v2 or Settings): one drop zone, preset chips, Sources from a connectors registry, one-line Send, preview-first filmstrip with one-tap scene actions, Caption/Motion/Length drawer, Reel style, and Export. It is the default create screen now, see the entry above. Ship together with Pages, the API, and the VPS in one release.
- Auto-fill now finishes every empty scene after own uploads: remaining slots take free Pexels stock (and opted-in Civitai videos), each empty card shows why it stayed empty. Ship together with Pages, the API, and the VPS in one release.
- **Find Civitai video** in the scene Media tab searches with the same creator, sort, period, and NSFW filters as images, shows muted looping previews, and attaches clips with scene audio muted by default. Ship together with Pages, the API, and the VPS in one release.
- **Fill empty scenes** in the scene strip fills every scene without media in one pass: your own library first, then licensed Pexels stock when Pexels is connected, and, only while **Use Civitai videos in auto-fill** is on in Settings, safe Civitai videos. Copying a Civitai video stays free, the pick goes through the same media inspection as a hand choice, scenes that already have media are never touched, and mix reels keep their diagram and AI footage scenes free for generation. Ship together with Pages, the API, and the VPS in one release.

- Spoken narration keeps the scene beat: a narrated scene keeps its own length and the take plays inside it, the scene grows to the take plus a short breath only when the take is longer than the beat, and the word highlight is timed to the audio instead of a word count, so the last word is never cut off and no word is lit during silence. Ship together with Pages, the API, and the VPS in one release.
- The live preview can be scrubbed: clicking the play bar, stepping with the arrow keys, and pausing all seek motion, crop, the F-Motion mark, and the spoken-word highlight to that exact time, with the same presets, easing, and fit the export renders. Ship together with Pages, the API, and the VPS in one release.
- Reel motion is gentle by default: a scene drifts from **1.00 to 1.06** instead of the old **1.30** crop, so words printed into a photo, and the edges of the picture, stay in view. **Motion** offers **Gentle** and **Strong**, the F-Motion mark is a smaller corner credit at 45 percent opacity with a **Compact** or **Standard** size, and each scene has a **Show the whole picture** switch that fits the whole picture over a soft fill instead of cropping it. Ship together with Pages, the API, and the VPS in one release.
- **Create** shows attached photos as one compact strip: a **6 photos added** count and a row of thumbnails, each with its own remove button, instead of one full row per file. The chat keeps a readable height with five to eight photos attached, and on short screens the card scrolls so the photos and the composer stay in view together. Ship together with Pages, the API, and the VPS in one release.
- **Create new video** always opens a clean intake instead of reopening the last chat: the conversation that made a storyboard is cleared once the storyboard exists, a **Start over** button with a confirm clears the chat on demand, and a chat that reached its ready line always shows a **Make my storyboard** button, so it is never a dead end. **Start a different description** in the editor opens that same clean intake, while a chat that was only typed and never sent still comes back with the line you left. Ship together with Pages, the API, and the VPS in one release.
- Create asks at most three intake questions, each named after what you already wrote: photos you added are read in the browser first, the question asks what is happening in **your 3 photos**, and answers you type in your own words stay in the brief and in the captions instead of replacing the subject. An opt-in **Describe my photos with my FAL key** toggle reads photos with your own FAL key after you confirm the price (about 1 cent, `fal-ai/moondream2`), and every added photo keeps a scene. Ship together with Pages, the API, and the VPS in one release.
- **Record voice-over** works in the browser again: the shipped `Permissions-Policy` allows the microphone for the studio only (`microphone=(self)`) in `apps/web/public/_headers`, `deploy/hetzner/nginx.conf`, and `deploy/vps/nginx.conf`, and a blocked, missing, or unsupported microphone now says what to do. Camera, location, and payment stay off. Ship together with Pages, the API, and the VPS in one release.
- Fallback storyboards now write plain sentence captions such as **My summer trip.** instead of splitting the brief into fragments, and user-facing studio copy no longer uses em dashes. Ship together with Pages, the API, and the VPS in one release.
- Create speaks plain language end to end: no reel, stock, footage, or package jargon; captions read as short plain sentences; and **Make my storyboard now** is the first action after an upload, so nobody has to answer every question first. Scene cards show the caption, or a short **Add a short caption** hint, instead of the internal image prompt. The export button reads **Export video**, and messages point at Sources, not a strip. Ship together with Pages, the API, and the VPS in one release.
- Scene editor is split into four tabs: Style, Timing, Text, and Media, showing at most four controls at once while keeping full keyboard and screen reader access. Edits persist across tab switches. Ship together with Pages, the API, and the VPS in one release.
- Drafts list has a per-item **Delete** control with a confirm step. It calls the existing hard-purge `DELETE /projects/{id}` (project row, cascaded children, outbox rows, and best-effort object-storage blobs).
- Phone widths (≤899px) keep the Create composer's **Send** button, the Storyboard actions, and every studio footer above the bottom dock, and the dock reserves the iOS home-indicator inset.
- Create leads with its task: media sources sit in the header as slim chips (Own, Pexels, FAL, More, and the Animate stills toggle with its reason) instead of a full-width sources row, and Drafts no longer repeats that row in prose.
- Create asks where the pictures come from based on the sources the studio really has: **Pexels videos**, **Civitai images**, and **AI images with FAL (paid, asks first)** appear only while that source is connected, one **Mix my photos and Pexels** answer appears as soon as a connected source can share the storyboard, and locked or unavailable sources stay in one hint line that points at **Settings**. Picking mix before the photos are added asks for them instead of filling the storyboard from stock alone, and a studio with only its own photos is not asked at all. The answer decides what the storyboard fills with, and the last picked source leads the next Create chat. Ship together with Pages, the API, and the VPS in one release.
- Photos to reel shows how many photos are picked, such as **23 photos picked** or **No photos picked yet**, in a live region beside the file input. The input still clears after every pick, so the count is the place to confirm that a second drop of the same file took.
- The studio stage and the burned captions read one typography contract from `packages/reel-engine`: every look prints the same size, face, safe width, and square plate in the preview and in the export, **Spoken** lines sit inside 80 PlayRes units a side, and the caption plate no longer rounds its corners. Ship together with Pages, the API, and the VPS in one release.

### Agents

- The agent skill teaches the reel standard and requires `fmotion check` before a preview or final render, so heavy zoom, cropped type, or a missing take is fixed first. Ship together with Pages, the API, and the VPS in one release.

### Tests

- The e2e suite renders a fixed golden still into the 1080x1920 preview and worker frames, extracts the same three moments, and fails CI when full-frame SSIM drops below 0.95, so a crop, type, or framing drift cannot ship silently. Ship together with Pages, the API, and the VPS in one release.

### Site

- Landing hero line on `/` and `/cs/` states the one-long-clip vs many personal reels positioning under the wordmark.
- Public `/` is the soft-launch landing (English, Czech at `/cs/`). Studio stays labeled Soon / Brzy. GitHub is the primary link.
- Hosted Login and `/studio` are open again on f-motion.com. Uninvited accounts still get 403. How it works stays coming soon. Set `VITE_STUDIO_COMING_SOON=1` to re-gate the studio.
- Splash feature buttons are Studio, How it works, GitHub, and Self-host. GitHub opens the agent skill (`skills/fmotion`). Hosted was the same CTA as Studio and is gone; `/hosted` still opens home.
- Cursor `frontend-design` skill lives in `.cursor/skills/` and follows `DESIGN.md`. The splash is a glass cube in space holding the wordmark on every public page. Stars speed up while the site is loading or swapping pages, then ease back to slow. Fog stays faint and out at the edges. Reduced motion freezes the sky and the cube.
- `/app/manifest.webmanifest` now returns the real manifest instead of the studio HTML shell, so an installed copy reads **F-Motion**, opens at `/app/`, and keeps its icon. Ship together with Pages, the API, and the VPS in one release.

### Hosted deploy

- Hosted f-motion.com runs on a Hetzner VPS (`deploy/hetzner`, `npm run hetzner:up`). Fly.io configs are removed.
- Hosted photo and clip uploads are no longer blocked by the web app policy: `connect-src` allows `https://*.r2.cloudflarestorage.com` in `apps/web/public/_headers`, `deploy/hetzner/nginx.conf`, and `deploy/vps/nginx.conf`. Apply `deploy/r2-cors.json` to the bucket, which allows the app origins, `PUT`, `GET`, `HEAD`, `Content-Type`, and exposes `ETag` for the upload response. Details in `docs/runbooks/hosted-deploy.md` §2.

### Ephemeral bulk (agent / CLI)

- `DELETE /projects/{id}` purges a draft and its stored blobs after the file is downloaded.
- `POST /compose` is the singular `composeOne` path (create, storyboard, optional stock, optional render).
- `POST /batches` runs that same function once per item, then hard-deletes the project. Serial, result-only.
- `fmotion batch` calls `POST /v1/batches` for brief/stock items. Local files still use `composeReel` because the bytes live on the client.
- `fmotion check <projectId>` calls `GET /v1/projects/{id}/check` and reports missing or not-ready media, an empty storyboard or empty captions, cue timing that does not fit the scene, text that cannot fit the safe area, mark overlap, and spoken takes or cues that run past their scene before a render starts. Errors exit 1; warnings alone exit 0. Ship together with Pages, the API, and the VPS in one release.
- `fmotion render-local <project-dir|snapshot.json> -o <out.mp4> [--profile preview|final]` builds the worker's own FFmpeg job and renders on this machine, so a draft becomes an MP4 without the API or queue. It fails before encoding when FFmpeg, ffprobe, the caption fonts, the F-Motion mark, or referenced media are missing, then verifies the frame size and duration before publishing the file. This is CLI groundwork, not the desktop app. Ship together with Pages, the API, and the VPS in one release.
- MCP `delete_project` and result-only bulk docs. Bulk AI generation stays rejected.

## [0.3.1] — 2026-09-01

### Reliability & site

- Self-host and LAN HTTP studios create storyboards again. Command IDs no longer require a secure browser context.
- Create chat keeps your first topic line for the brief and opens the storyboard when the chat finishes.
- Brief questions use a shorter subject instead of repeating your whole opening line.
- f-motion.com marketing routes: **Login** and **How it works** show coming soon; hosted studio sign-in stays gated until reopen.
- GitHub repository is public; VPS IPs, Tailscale URLs, and partner-specific deploy defaults removed from the tree.

## [0.3.0] — 2026-09-01

### Context-aware media

- Licensed stock search ranks candidates with a fit score from your brief, scene, and optional media glance.
- Video architecture and media glance persist when the storyboard is created, not only after concept selection.
- YouTube-style delivery searches landscape Pexels; Reels and Stories stay portrait.
- FAL image and motion dialogs open prefilled from scene intent; stock picks log feedback for tuning.

## [0.2.0] — 2026-08-28

### Create is the chat

- Create asks only what is still missing, then opens the storyboard, with no concept picker and no extra Continue step.
- Dropped photos get a local glance before follow-up questions; Pexels-only chats do not wait on a drop.
- Play keeps running when a scene still needs media; Pause freezes the preview.
- Voice-over has start offset, level, and mute; spoken words highlight on the full caption.

## [0.1.0] — 2026-08-25

### Live alpha

- Vertical storyboard drafts with licensed stock (BYOK Pexels) and optional FAL stills (BYOK).
- Preview and final export through host metering.
