# Partner host import

F-Motion is the **reel engine**. Any CMS, gallery, or DAM can embed reel creation.
The host owns upload, identity, faces, publishing, and queue scenarios. Do not
rebuild those inside F-Motion.

F-Motion does not post to social networks. The host publishes.

A CMS plugin is a thin adapter over this import and webhook, not a fork of the
engine. WordPress is the first public plugin target. Drupal, Shopify, and a
generic HTTPS webhook use the same events. Architecture and hook names:
[`cms-plugin.md`](./cms-plugin.md).

## Easy creator path

1. The user drops media in the host.
2. The host processes in parallel (object storage, optional face labeling, a
   short chat brief). Never block upload on chat.
3. When media URLs are ready, the host enables edit. Face tooling must stay
   optional and lag-free.
4. The host calls F-Motion **trusted import** with selected `media_urls`, brief
   fields, architecture, and a stable `external_id`.
5. The host opens **Edit in F-Motion** using `projectUrl` (or auto-opens).
6. When a preview or final render completes, F-Motion POSTs a signed
   `render.complete` webhook if the host supplied `notify_url`. The host then
   publishes to its own reel, gallery post, or stories.

## Authoritative import API

`POST /v1/integrations/project-imports`

Auth: `Authorization: Bearer <FENGINE_IMPORT_TOKEN>` (not a user JWT or `fm_`
key).

### Environment

Configure these on the F-Motion API (never in browser `VITE_*` vars, never in
source):

| Variable | Required | Purpose |
|---|---|---|
| `FENGINE_IMPORT_TOKEN` | yes, to enable import | Shared Bearer token, at least 32 characters |
| `FENGINE_IMPORT_OWNER_ID` | yes, with import | UUID of the allowlisted owner who receives drafts |
| `FENGINE_IMPORT_MEDIA_ORIGINS` | recommended | Comma-separated HTTPS origins allowed in `media_urls` |
| `FENGINE_WEB_ORIGIN` | yes, with import | Public studio origin used to build `projectUrl` |
| `FENGINE_RENDER_NOTIFY_ORIGINS` | yes, to accept `notify_url` | Comma-separated callback origins |
| `FENGINE_RENDER_NOTIFY_SECRET` | recommended | HMAC secret, at least 32 characters. If unset, import token is used |

### Request

```json
{
  "external_id": "cms:gallery:slug-or-id",
  "title": "Weekend portraits",
  "caption": "Quiet frames from the session.",
  "call_to_action": "Open the full gallery.",
  "visual_hint": "editorial portrait photography",
  "beats": [
    { "text": "Quiet frames from the session.", "media_url": "https://media.example.com/galleries/weekend/1.jpg", "at_seconds": 0 },
    { "text": "Details in the light.", "media_url": "https://media.example.com/galleries/weekend/2.jpg", "at_seconds": 4 }
  ],
  "goal": "promote",
  "audience": "Social audience",
  "architecture": {
    "duration_seconds": 15,
    "goal": "promote",
    "audience": "social",
    "structure": "story_arc",
    "tone": "cinematic",
    "pace": "balanced",
    "media": "own"
  },
  "media_urls": [
    "https://media.example.com/galleries/weekend/full/1.jpg"
  ],
  "notify_url": "https://cms.example.com/api/integrations/fmotion/notify"
}
```

Snake_case is canonical. CamelCase aliases (`externalId`, `mediaUrls`,
`callToAction`, `visualHint`, `notifyUrl`, `durationSeconds`, `mediaUrl`,
`atSeconds`, `soundtrackUrl`, `soundtrackBpm`, `soundtrackOffsetMs`,
`soundtrackLevel`) are accepted.

Optional soundtrack (uploaded bed, not a `media_urls` still):

- `soundtrack_url` / `soundtrackUrl`: HTTPS URL on the same
  `FENGINE_IMPORT_MEDIA_ORIGINS` allowlist as `media_urls`.
- `soundtrack_bpm` / `soundtrackBpm`: `60` to `200`, default `120`.
- `soundtrack_offset_ms` / `soundtrackOffsetMs`: `0` to `600000`, default `0`.
- `soundtrack_level` / `soundtrackLevel`: `0` to `1`, default `0.8`.

Supported audio types after download: `audio/mpeg`, `audio/wav`, `audio/mp4`,
`audio/x-m4a`. A bad URL, disallowed origin, unsupported type, or failed download
does not fail import; the response reports `soundtrack.imported: false` with
`reason` set to `invalid_url`, `origin_not_allowed`, `unsupported_type`, or
`download_failed`, and the project is imported without music.

#### Story copy: beats, lines, and caption

- `beats` is an array of up to eight objects. Each object must include `text`
  (trimmed). Optional `media_url` / `mediaUrl` and optional `at_seconds` /
  `atSeconds` (seconds from the start of the cut).
- `lines` is an alternative: an array of strings, or one string split on
  newlines. Lines become beats without media or timing.
- When `beats` (or `lines`) is present it wins over `caption` for scene copy and
  scene count.
- When there are no beats, F-Motion derives scenes from `caption`:
  - Split on sentence boundaries (`[.!?]+`) and comma or semicolon boundaries
    (`[,;]` followed by optional space).
  - Drop fragments shorter than twelve characters.
  - Keep at most six fragments before any closing CTA scene.
  - If the brief still yields fewer body scenes than the duration plan allows,
    the remaining scenes stay without a caption (`caption: ""`). F-Motion never
    invents story-role filler copy or repeats the raw project title; the owner
    writes those lines in the Studio.
  - `call_to_action`, when present and not generic, becomes the last scene once
    it is not already the last beat or caption line.

#### Scene count and duration

- Without beats, scene count follows `architecture.duration_seconds` only:
  - `15` seconds → four scenes
  - `30` seconds → five scenes
  - `45` seconds → six scenes
- With beats, scene count equals the beat count, plus a closing CTA scene when
  `call_to_action` is not already the last beat text. That closing scene is
  marked `left_empty` (it renders without a still) when no own still is bound to
  it by index, so hosts do not need to repeat the CTA as the last beat.
- Accepted gallery stills can raise the scene count so every allowlisted still
  can bind to its own scene, up to the engine scene ceiling (32 today). Stills
  beyond that ceiling are counted in `media.dropped`.
- With beats, when every beat includes `at_seconds`, values must start at `0`,
  increase strictly, and scene durations follow the gap to the next beat. The
  last beat runs to `duration_seconds`, or three seconds when its timestamp is
  already past the end. Without `at_seconds`, total duration is split evenly
  across scenes.

Rules:

- `external_id` is stable and idempotent (retry-safe). The project id is derived
  from the import owner plus this value. Importing the same `external_id` again
  refreshes the storyboard in place. A different `external_id` creates another
  project. `external_id` is the idempotency key per owner, so a project imported
  in two locales needs two `external_id` values (one per locale).
- `media_urls` should be HTTPS on `FENGINE_IMPORT_MEDIA_ORIGINS`. When that
  allowlist is unset or empty, every URL is treated as disallowed. Other URLs are
  skipped and reported in the import response. Items may be strings or
  `{ "url": "…" }`. When beats carry `media_url`, stills are ordered by beat
  first, then any remaining `media_urls` not already named, de-duplicated.
  F-Motion attaches **one unique** imported still per scene by index and does
  **not** wrap a short list across later beats; overflow scenes stay empty for
  upload/stock.
- Import owner is always `FENGINE_IMPORT_OWNER_ID` (invite-only allowlist).
- `notify_url` is optional. When present it must be HTTPS on
  `FENGINE_RENDER_NOTIFY_ORIGINS`. It is stored on the draft so later studio
  renders can notify the same host. Invalid `notify_url` returns `422`.

### Response

```json
{
  "created": true,
  "project_id": "…",
  "project_url": "https://f-motion.com/app/?project=…",
  "projectUrl": "https://f-motion.com/app/?project=…",
  "revision": 1,
  "architecture": {
    "goal": "promote",
    "audience": "social",
    "structure": "story_arc",
    "tone": "cinematic",
    "pace": "balanced",
    "durationSeconds": 15,
    "media": "own",
    "delivery": "reel"
  },
  "media": {
    "requested": 2,
    "accepted": 1,
    "imported": 1,
    "skipped": [{ "host": "foreign.example.com", "reason": "origin_not_allowed" }],
    "dropped": 0
  },
  "voice_status": {
    "attached": false,
    "ready": false,
    "lines": 3,
    "reason": "preparing"
  },
  "soundtrack": {
    "imported": true
  }
}
```

Hosts **must** prefer `projectUrl` (camelCase) when opening a browser tab.
`project_url` remains for snake_case clients.

- `architecture` echoes the normalised values that were applied. Unknown
  `architecture` enum values return `422` with `{ "type": "validation", "message" }`
  naming the field and allowed values. Absent fields keep defaults. Allowed
  values: `structure` (`story_arc`, `mystery`, `problem_solution`,
  `chronological`), `tone` (`cinematic`, `documentary`, `energetic`, `calm`),
  `pace` (`slow`, `balanced`, `fast`), `goal` (`story`, `explain`, `promote`,
  `educate`), `audience` (`general`, `social`, `customers`, `internal`), `media`
  (`stock`, `own`, `mixed`), `delivery` (`reel`, `story`, `youtube`).
- `media.requested` counts entries in `media_urls` (up to eight). `accepted`
  counts allowlisted HTTPS URLs. `imported` counts reserved stills. `skipped`
  lists each rejected host with `origin_not_allowed` or `invalid_url` (host
  only, never the full URL). `dropped` counts accepted stills that exceed the
  scene ceiling after the storyboard is built.
- `voice_status` reports spoken-line attachment (`attached`, `ready`, `lines`,
  optional `reason`). Import does not block on narration synthesis; poll
  `GET /v1/integrations/project-imports` until `voice_status.ready` is true when
  you need playback with voice. `POST /v1/projects/{project_id}/render` answers
  `422` with `{ "type": "voice_not_ready", "voice_status": { ... } }` while
  narration is still preparing or the last synthesis attempt failed, and does
  not enqueue a render or spend a render unit. Poll the import read until
  `voice_status.ready` before rendering. A cut with no Spoken captions is never
  held on this gate.
  you need playback with voice.
- `soundtrack` is present only when the request included `soundtrack_url`. It has
  `imported` (boolean) and, when import was skipped, `reason` (`invalid_url`,
  `origin_not_allowed`, `unsupported_type`, or `download_failed`). Soundtrack
  assets are not counted in `media`.

The same `external_id` always returns that draft. A second import does not
create a second project. `GET /v1/integrations/project-imports?external_id=`
reads the draft and does not create one. `404` means no draft is bound yet.
GET repeats `architecture`, `media`, and `voice_status` for bound imports.

When a completed 9:16 preview exists, the body includes `preview.play_url`
(use it as a video `src`) and `preview.download_url` (the same MP4 file).
Otherwise `preview` is `null` and `next_call` is the exact request that
produces the file. A preview file is a render. This API does not invent pixels
and does not charge a download token. The host bills that (one download, one
token, admins free). Partner preview renders are 540×960. Partner final
renders are 1080×1920 when the API enables them (see below). Owner render
routes are unchanged.

When a completed final exists for the current revision, GET also includes a
`final` object with the same shape as `preview` (`play_url`, `download_url`,
`width`, `height`, `job_id`, `expires_at`, `kind: "final"`). `preview` stays
the latest portrait preview.

GET and the preview POST also include `playback`, the center player, without
waiting for that file. See [Studio playback](#studio-playback).

## Edit in F-Motion

Button / deep link: open `projectUrl` (already includes `?project=`).

- F-Motion stashes the id across auth redirects.
- The user must sign in as an allowlisted owner that can read that project
  (today: the import owner).

Do not iframe the editor until auth/session handoff exists. Link-out first.

## Preview file

After the host confirms settings, queue a 9:16 preview for the draft that
`external_id` already opened:

```http
POST /v1/integrations/project-imports/preview
Authorization: Bearer <FENGINE_IMPORT_TOKEN>
Content-Type: application/json

{ "external_id": "cms:gallery:slug-or-id" }
```

Optional `kind`: `"preview"` (default) or `"final"`. Omit `kind` for the same
540×960 preview as today. Use `preview` for approval in the host UI; use
`final` for publishing to Reels or TikTok once settings are approved.

`kind` values other than `preview` or `final` return `422` validation.
`kind: "final"` returns `403` with
`{ "type": "forbidden", "message": "final partner renders are not enabled" }`
unless the API was started with `FENGINE_PARTNER_FINAL_RENDER` set to `1` or
`true`. When enabled, `kind: "final"` enqueues a 1080×1920 portrait MP4 and
returns the same fields as preview (`job_id`, `state`, `project_id`,
`project_url`, `playback`, and `final` when the file is ready).

This does not create a project. Unknown ids return `404`. The call does not
debit F-Motion render units.

Then poll:

```http
GET /v1/integrations/project-imports?external_id=cms:gallery:slug-or-id
Authorization: Bearer <FENGINE_IMPORT_TOKEN>
```

Until `preview.play_url` and `preview.download_url` are set. Both are the same
9:16 MP4: play the first, save the second.

If this API process has no render worker, that POST still returns the existing
`projectUrl` and sets `next_call` to the owner render:

```http
POST /v1/projects/{project_id}/render
Authorization: Bearer <owner API key>
Content-Type: application/json

{ "kind": "preview" }
```

Then `GET /v1/render-jobs/{job_id}/download`. Edit still uses `projectUrl`.

## Studio playback

`preview` stays the rendered 9:16 MP4 when one exists. The same GET and
`POST /v1/integrations/project-imports/preview` responses also include
`playback`. That is the center player: muted scene media, the caption word
timeline, and a voiceover URL when one is attached.

`playback` does not require a render job and does not debit render units.
Use it to play the cut while `preview` is still null.

```json
"playback": {
  "expires_at": "2026-10-04T21:00:00.000Z",
  "total_ms": 7000,
  "scenes": [
    {
      "id": "scene-1",
      "order": 0,
      "duration_ms": 3000,
      "start_ms": 0,
      "caption": "Quiet frames from the day.",
      "overlay_look": "caption",
      "overlay_place": "bottom",
      "focal_x": 0.5,
      "focal_y": 0.5,
      "motion": "zoom",
      "media": { "url": "https://signed.example/still.jpg", "type": "image/jpeg", "muted": true },
      "words": [{ "text": "Quiet", "start_ms": 0, "end_ms": 500 }]
    }
  ],
  "voiceover": { "url": "https://signed.example/voice.wav", "offset_ms": 0, "level": 1 }
}
```

Play each scene's `media.url` muted for `duration_ms`. Word times are local
to that scene. If `voiceover` is set, play that file from the start of the
cut, shifted by `offset_ms`, at `level`. Signed URLs expire at `expires_at`.
Call the same preview request again to refresh them.

When the draft has Spoken lines and no user-owned voice-over, the first
preview prepares one voice for those lines. Each clip says that spoken
caption and is fitted to its scene. A later request for the same line reuses
that file and does not synthesize or charge again. A voice-over the user
recorded or uploaded is left in place. `voiceover` is null when none is
attached, including when the owner has no voice provider connected.

## Return webhook (`render.complete`)

Pass `notify_url` on import (stored for later studio renders) and/or when
starting a render:

```json
POST /v1/projects/{id}/render
{
  "kind": "preview",
  "notify_url": "https://cms.example.com/api/integrations/fmotion/notify",
  "external_id": "cms:gallery:slug-or-id"
}
```

Render auth is the owner Bearer JWT or `fm_` API key, not the import token.
`notify_url` on this request overrides the value stored at import.

F-Motion POSTs signed JSON when the job reaches `complete`:

```http
POST /api/integrations/fmotion/notify
Content-Type: application/json
X-F-Motion-Signature: t=1710000000,v1=<hex>
```

```json
{
  "event": "render.complete",
  "job_id": "…",
  "project_id": "…",
  "kind": "preview",
  "download_path": "/v1/render-jobs/{job_id}/download",
  "external_id": "cms:gallery:slug-or-id"
}
```

Verify the signature before fetching the file:

1. Parse `t` and `v1` from `X-F-Motion-Signature`.
2. Reject if `|now - t|` is greater than 5 minutes.
3. Compute HMAC-SHA256 of `t + "." + raw_body` with
   `FENGINE_RENDER_NOTIFY_SECRET` (or the import token if you did not set a
   dedicated secret). Compare with `v1` using a constant-time check.

Then `GET` `download_path` with the owner API key and publish from the host.
F-Motion does not post to social.

Failed or cancelled jobs do not send this event. Poll SSE until `complete`,
`failed`, or `cancelled`:

`GET /v1/render-jobs/{job_id}/events`

## Scenario variability (host-owned)

Queue scenarios live in the host. Each import should vary at least:

- caption / CTA wording (F-Motion will not burn queue wrappers or a generic
  "open the gallery" line onto every reel; overlay copy is written from that
  gallery's title and any unique caption)
- `architecture.structure` + `tone` + `pace`
- which media subset (smart / favorites / random / order)
- publish targets: reel and/or gallery post and/or stories

F-Motion only consumes the chosen brief + media; it does not pick the scenario.

Faces, Immich, and people search stay in the host. See
[`host-faces-ux.md`](./host-faces-ux.md) for one reference host's UX notes.