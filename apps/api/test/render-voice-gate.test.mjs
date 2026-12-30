import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { ProjectService } from "../dist/domain.js";
import { createTestApp } from "../dist/server.js";
import { SPOKEN_VOICE } from "@f-engine/reel-engine";
import { FalImageError } from "@f-engine/fal-host";
import { encodeWav, synthesizeSpeech } from "../dist/speech-wav.js";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("no port"));
      resolve(`http://127.0.0.1:${address.port}`);
    });
  });
}

function scene(id, caption) {
  return {
    id,
    order: 0,
    caption,
    visual_prompt: "A painted figure",
    duration_ms: 4000,
    focal_x: 0.5,
    focal_y: 0.5,
    motion: "zoom",
    audio_level: 1,
    ducking: false,
    overlay_look: "spoken",
    overlay_place: "center"
  };
}

function memoryAudio() {
  const files = new Map();
  return {
    files,
    async putWav(_ownerId, _projectId, bytes) {
      const id = `wav-${files.size + 1}`;
      files.set(id, bytes);
      return id;
    },
    async readWav(_ownerId, _projectId, mediaId) {
      return files.get(mediaId);
    }
  };
}

function voiceWav(text) {
  return encodeWav(synthesizeSpeech(text));
}

test("render returns voice_not_ready without spending a render unit", async () => {
  const projects = new ProjectService();
  const audio = memoryAudio();
  let renderCreates = 0;
  let consumed = 0;
  const hostUsage = {
    async status() {
      return { unit: "render", balance: 10, costs: { preview: 1, final: 2 } };
    },
    async consumeRender() {
      consumed += 1;
    },
    async ensureFreeGrant() {}
  };
  const server = createServer(createTestApp({
    ownerId: "owner",
    projects,
    spokenAudio: audio,
    hostUsage,
    renders: {
      async create() {
        renderCreates += 1;
        return {
          jobId: "job-1",
          ownerId: "owner",
          projectId: "p",
          revision: 1,
          kind: "preview",
          renderProfile: { width: 540, height: 960 },
          state: "queued"
        };
      },
      async cancel() {
        return { jobId: "job-1", state: "cancelled" };
      }
    }
  }));
  const origin = await listen(server);
  try {
    const created = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Quiet night", audience: "Viewers", tone: "Calm" })
    });
    const { project } = await created.json();
    const board = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "board",
        base_revision: project.revision,
        client_timestamp: "t",
        kind: "replace_storyboard",
        payload: { scenes: [scene("s1", "Read this line aloud.")] }
      })
    });
    assert.equal(board.status, 200);

    const read = await fetch(`${origin}/api/projects/${project.id}`);
    const readBody = await read.json();
    assert.equal(readBody.voice_status.ready, false);
    assert.equal(readBody.voice_status.reason, "preparing");

    const blocked = await fetch(`${origin}/api/projects/${project.id}/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "preview" })
    });
    assert.equal(blocked.status, 422);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.type, "voice_not_ready");
    assert.equal(blockedBody.voice_status.reason, "preparing");
    assert.equal(renderCreates, 0);
    assert.equal(consumed, 0);

    const spokenSynthesizer = async (request) => voiceWav(request.text);
    const voicedServer = createServer(createTestApp({
      ownerId: "owner",
      projects,
      spokenAudio: audio,
      spokenSynthesizer,
      hostUsage,
      renders: {
        async create(_ownerId, projectId, kind) {
          renderCreates += 1;
          return {
            jobId: "job-2",
            ownerId: "owner",
            projectId,
            revision: 2,
            kind,
            renderProfile: { width: 540, height: 960 },
            state: "queued"
          };
        },
        async cancel() {
          return { jobId: "job-2", state: "cancelled" };
        }
      }
    }));
    const voicedOrigin = await listen(voicedServer);
    try {
      const narrate = await fetch(`${voicedOrigin}/api/projects/${project.id}/spoken-narration`, {
        method: "POST"
      });
      assert.equal(narrate.status, 200);
      const accepted = await fetch(`${voicedOrigin}/api/projects/${project.id}/render`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "preview" })
      });
      assert.equal(accepted.status, 202);
      assert.equal(renderCreates, 1);
    } finally {
      await new Promise((resolve, reject) => voicedServer.close((error) => (error ? reject(error) : resolve())));
    }
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test("render voice_not_ready surfaces the last narration failure reason", async () => {
  const projects = new ProjectService();
  const audio = memoryAudio();
  const spokenSynthesizer = async () => {
    throw new FalImageError("unsafe_output", "unsafe output");
  };
  const server = createServer(createTestApp({
    ownerId: "owner",
    projects,
    spokenAudio: audio,
    spokenSynthesizer,
    renders: {
      async create() {
        return {
          jobId: "job",
          ownerId: "owner",
          projectId: "p",
          revision: 1,
          kind: "preview",
          renderProfile: { width: 540, height: 960 },
          state: "queued"
        };
      },
      async cancel() {
        return { jobId: "job", state: "cancelled" };
      }
    }
  }));
  const origin = await listen(server);
  try {
    const created = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "A line", audience: "Viewers", tone: "Calm" })
    });
    const { project: createdProject } = await created.json();
    const board = await fetch(`${origin}/api/projects/${createdProject.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "board",
        base_revision: createdProject.revision,
        client_timestamp: "t",
        kind: "replace_storyboard",
        payload: { scenes: [scene("s1", "Unsafe line.")] }
      })
    });
    const { revision: boardRevision, id: projectId } = await board.json();
    const narrate = await fetch(`${origin}/api/projects/${projectId}/spoken-narration`, { method: "POST" });
    assert.equal(narrate.status, 200);
    const narrateBody = await narrate.json();
    assert.equal(narrateBody.voice_status.reason, "unsafe_output");

    const blocked = await fetch(`${origin}/api/projects/${projectId}/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "preview" })
    });
    assert.equal(blocked.status, 422);
    const body = await blocked.json();
    assert.equal(body.type, "voice_not_ready");
    assert.equal(body.voice_status.reason, "unsafe_output");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});

test("render accepts cuts without spoken lines and user-owned voice-overs", async () => {
  const projects = new ProjectService();
  const assets = new Map();
  let renderCreates = 0;
  const server = createServer(createTestApp({
    ownerId: "owner",
    projects,
    media: {
      repository: {
        async get(ownerId, projectId, id) {
          return assets.get(`${ownerId}:${projectId}:${id}`);
        }
      },
      store: {},
      pexels: {}
    },
    renders: {
      async create() {
        renderCreates += 1;
        return {
          jobId: "job",
          ownerId: "owner",
          projectId: "p",
          revision: 1,
          kind: "preview",
          renderProfile: { width: 540, height: 960 },
          state: "queued"
        };
      },
      async cancel() {
        return { jobId: "job", state: "cancelled" };
      }
    }
  }));
  const origin = await listen(server);
  try {
    const created = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Cards", audience: "Viewers", tone: "Calm" })
    });
    const { project: createdProject } = await created.json();
    const board = await fetch(`${origin}/api/projects/${createdProject.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "board",
        base_revision: createdProject.revision,
        client_timestamp: "t",
        kind: "replace_storyboard",
        payload: {
          scenes: [{
            id: "c1",
            order: 0,
            caption: "",
            visual_prompt: "Title",
            duration_ms: 3000,
            focal_x: 0.5,
            focal_y: 0.5,
            motion: "zoom",
            audio_level: 1,
            ducking: false,
            overlay_look: "title",
            overlay_place: "center",
            kind: "title",
            card_heading: "Hello"
          }]
        }
      })
    });
    const boardProject = await board.json();
    const ok = await fetch(`${origin}/api/projects/${boardProject.id}/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "preview" })
    });
    assert.equal(ok.status, 202);
    assert.equal(renderCreates, 1);

    assets.set(`owner:${boardProject.id}:user-voice`, {
      id: "user-voice",
      ownerId: "owner",
      projectId: boardProject.id,
      state: "ready"
    });

    const voice = await fetch(`${origin}/api/projects/${boardProject.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "voice",
        base_revision: boardProject.revision,
        client_timestamp: "t",
        kind: "update_voiceover",
        payload: {
          voiceover: { media_id: "user-voice", offset_ms: 0, level: 1 },
          spoken_audio: []
        }
      })
    });
    assert.equal(voice.status, 200);
    const voiced = await voice.json();
    await fetch(`${origin}/api/projects/${voiced.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "spoken",
        base_revision: voiced.revision,
        client_timestamp: "t",
        kind: "replace_storyboard",
        payload: { scenes: [scene("s2", "Spoken line without synth.")] }
      })
    });
    const userOwned = await fetch(`${origin}/api/projects/${voiced.id}/render`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind: "preview" })
    });
    assert.equal(userOwned.status, 202);
    assert.equal(renderCreates, 2);
    assert.equal(SPOKEN_VOICE.voice.length > 0, true);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
});