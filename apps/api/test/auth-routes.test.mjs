import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { ProjectService } from "../dist/domain.js";
import { renderProfilesFromEnv } from "../dist/render-repository.js";
import { provisionUser } from "../dist/access-policy.js";
import { createApp, createTestApp } from "../dist/server.js";

const productVersion = JSON.parse(
  readFileSync(new URL("../../../package.json", import.meta.url), "utf8")
).version;

async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind");
  return `http://127.0.0.1:${address.port}`;
}

test("host-owned preview and final profiles are validated at API startup", () => {
  assert.deepEqual(renderProfilesFromEnv({}), {
    preview: { width: 540, height: 960 },
    final: { width: 1080, height: 1920 }
  });
  assert.deepEqual(renderProfilesFromEnv({ PREVIEW_RENDER_WIDTH: "360", PREVIEW_RENDER_HEIGHT: "640", PREVIEW_RENDER_WATERMARK: "Preview" }).preview, {
    width: 360, height: 640, watermark: "Preview"
  });
  assert.throws(() => renderProfilesFromEnv({ PREVIEW_RENDER_WIDTH: "wide" }), /dimensions/);
});

async function fixture({ provision = false, accessPolicy } = {}) {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  const jwksServer = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  const jwksOrigin = await listen(jwksServer);
  const states = new Map([["active-owner", "active"], ["suspended-owner", "suspended"]]);
  let insertCalls = 0;
  const ensureUser = provision
    ? async (ownerId) => {
      insertCalls += 1;
      if (!states.has(ownerId)) states.set(ownerId, "active");
    }
    : undefined;
  const app = createApp({
    projects: new ProjectService(),
    authConfig: {
      issuer: "https://issuer.example",
      audience: "f-engine-reference",
      jwksUrl: new URL("/jwks", jwksOrigin)
    },
    accountState: async (ownerId) => states.get(ownerId),
    ensureUser,
    accessPolicy
  });
  const apiServer = createServer(app);
  const apiOrigin = await listen(apiServer);
  const token = (subject) => new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer("https://issuer.example")
    .setAudience("f-engine-reference")
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
  return {
    apiOrigin,
    token,
    states,
    insertCalls: () => insertCalls,
    close: async () => {
      await Promise.all([
        new Promise((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve())),
        new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()))
      ]);
    }
  };
}

test("all API routes reject requests without a Bearer token", async () => {
  const context = await fixture();
  try {
    const requests = [
      [`${context.apiOrigin}/api/projects`, { method: "GET" }],
      [`${context.apiOrigin}/api/projects`, { method: "POST" }],
      [`${context.apiOrigin}/api/projects/project`, { method: "GET" }],
      [`${context.apiOrigin}/api/projects/project/commands`, { method: "POST" }],
      [`${context.apiOrigin}/api/projects/project/render`, { method: "POST" }],
      [`${context.apiOrigin}/api/providers/fal/credential`, { method: "GET" }],
      [`${context.apiOrigin}/api/providers/fal/credential/test`, { method: "POST" }],
      [`${context.apiOrigin}/api/providers/pexels/credential`, { method: "GET" }],
      [`${context.apiOrigin}/api/providers/pexels/credential/test`, { method: "POST" }],
      [`${context.apiOrigin}/api/pexels/search?q=ocean`, { method: "GET" }],
      [`${context.apiOrigin}/api/music/search?q=hip+hop`, { method: "GET" }],
      [`${context.apiOrigin}/api/projects/project/media/music`, { method: "POST" }],
      [`${context.apiOrigin}/api/me/usage`, { method: "GET" }],
      [`${context.apiOrigin}/api/me/api-keys`, { method: "GET" }],
      [`${context.apiOrigin}/v1/projects`, { method: "GET" }],
      [`${context.apiOrigin}/api/download/job`, undefined]
    ];
    for (const [url, options] of requests) {
      assert.equal((await fetch(url, options)).status, 401);
    }
    assert.equal((await fetch(`${context.apiOrigin}/healthz`)).status, 200);
  } finally {
    await context.close();
  }
});

test("verified active subject owns the route and headers cannot replace it", async () => {
  const context = await fixture();
  try {
    const response = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await context.token("active-owner")}`,
        "content-type": "application/json",
        "x-test-owner": "spoofed-owner"
      },
      body: JSON.stringify({ purpose: "Test" })
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).project.owner_id, "active-owner");
  } finally {
    await context.close();
  }
});

test("inactive and missing accounts are forbidden after token verification", async () => {
  const context = await fixture();
  try {
    for (const subject of ["suspended-owner", "missing-owner"]) {
      const response = await fetch(`${context.apiOrigin}/api/projects`, {
        method: "POST",
        headers: { authorization: `Bearer ${await context.token(subject)}` }
      });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).type, "forbidden");
    }
  } finally {
    await context.close();
  }
});

test("first verified JWT for an unknown subject provisions an active User row", async () => {
  const context = await fixture({ provision: true });
  try {
    const response = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await context.token("new-owner")}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ purpose: "Test" })
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).project.owner_id, "new-owner");
    assert.equal(context.states.get("new-owner"), "active");
    assert.equal(context.insertCalls(), 1);

    const second = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await context.token("new-owner")}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ purpose: "Test" })
    });
    assert.equal(second.status, 201);
    assert.equal(context.insertCalls(), 1, "ensureUser must not run again once the User row exists");
  } finally {
    await context.close();
  }
});

test("provisioning never reactivates a suspended or deletion-pending account", async () => {
  const context = await fixture({ provision: true });
  try {
    const response = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${await context.token("suspended-owner")}` }
    });
    assert.equal(response.status, 403);
    assert.equal(context.insertCalls(), 0, "ensureUser must not run for an already-known account");
    assert.equal(context.states.get("suspended-owner"), "suspended");
  } finally {
    await context.close();
  }
});

test("a JWT from the extra hosted issuer is accepted", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "extra-key", alg: "RS256", use: "sig" };
  const jwksServer = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  const jwksOrigin = await listen(jwksServer);
  const states = new Map([["active-owner", "active"]]);
  const app = createApp({
    projects: new ProjectService(),
    authConfig: {
      issuer: "https://issuer.example",
      audience: "f-engine-reference",
      jwksUrl: new URL("https://issuer.example/missing-jwks"),
      extra: [{
        issuer: "https://partner-host.example",
        audience: "f-engine-reference",
        jwksUrl: new URL("/jwks", jwksOrigin)
      }]
    },
    accountState: async (ownerId) => states.get(ownerId)
  });
  const apiServer = createServer(app);
  const apiOrigin = await listen(apiServer);
  try {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "extra-key" })
      .setIssuer("https://partner-host.example")
      .setAudience("f-engine-reference")
      .setSubject("active-owner")
      .setExpirationTime("5m")
      .sign(privateKey);
    const response = await fetch(`${apiOrigin}/api/projects`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ purpose: "From extra issuer" })
    });
    assert.equal(response.status, 201);
  } finally {
    await Promise.all([
      new Promise((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve())),
      new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()))
    ]);
  }
});

test("an invalid JWT is rejected without provisioning a User row", async () => {
  const context = await fixture({ provision: true });
  try {
    const response = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: { authorization: "Bearer not-a-real-token" }
    });
    assert.equal(response.status, 401);
    assert.equal(context.insertCalls(), 0);
  } finally {
    await context.close();
  }
});

test("invite-only admits and provisions an invited verified subject", async () => {
  const invited = "11111111-1111-4111-8111-111111111111";
  const context = await fixture({
    provision: true,
    accessPolicy: { mode: "invite_only", allowedOwnerIds: new Set([invited]) }
  });
  try {
    const response = await fetch(`${context.apiOrigin}/api/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await context.token(invited)}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ purpose: "Invited" })
    });
    assert.equal(response.status, 201);
    assert.equal(context.states.get(invited), "active");
    assert.equal(context.insertCalls(), 1);
  } finally {
    await context.close();
  }
});

test("invite-only denies valid unknown and existing subjects before provisioning", async () => {
  const invited = "11111111-1111-4111-8111-111111111111";
  const unknown = "22222222-2222-4222-8222-222222222222";
  const existing = "33333333-3333-4333-8333-333333333333";
  const context = await fixture({
    provision: true,
    accessPolicy: { mode: "invite_only", allowedOwnerIds: new Set([invited]) }
  });
  context.states.set(existing, "active");
  try {
    for (const subject of [unknown, existing]) {
      const response = await fetch(`${context.apiOrigin}/api/projects`, {
        headers: { authorization: `Bearer ${await context.token(subject)}` }
      });
      assert.equal(response.status, 403);
      assert.equal((await response.json()).type, "forbidden");
    }
    assert.equal(context.insertCalls(), 0);
    assert.equal(context.states.has(unknown), false);
    assert.equal(context.states.get(existing), "active");
  } finally {
    await context.close();
  }
});

test("open_beta caps first sign-ups at the configured seat count", async () => {
  const first = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const second = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const users = new Set();
  const policy = {
    mode: "open_beta",
    allowedOwnerIds: new Set(),
    openBetaMaxUsers: 1
  };
  const db = {
    async query(sql, params) {
      if (sql.includes("count(*)")) {
        if (users.has(params[0])) return { rowCount: 0 };
        if (users.size >= params[1]) return { rowCount: 0 };
        users.add(params[0]);
        return { rowCount: 1 };
      }
      if (sql.includes('SELECT 1 FROM "User"')) {
        return { rowCount: users.has(params[0]) ? 1 : 0 };
      }
      if (sql.includes('INSERT INTO "User"')) {
        if (users.has(params[0])) return { rowCount: 0 };
        users.add(params[0]);
        return { rowCount: 1 };
      }
      throw new Error(sql);
    }
  };
  const states = new Map();
  const accountState = async (ownerId) => states.get(ownerId);
  const ensureUser = async (ownerId) => {
    const inserted = await provisionUser(db, ownerId, policy);
    if (inserted) states.set(ownerId, "active");
  };
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(publicKey), kid: "test-key", alg: "RS256", use: "sig" };
  const jwksServer = createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  const jwksOrigin = await listen(jwksServer);
  const app = createApp({
    projects: new ProjectService(),
    authConfig: {
      issuer: "https://issuer.example",
      audience: "f-engine-reference",
      jwksUrl: new URL("/jwks", jwksOrigin)
    },
    accountState,
    ensureUser,
    accessPolicy: policy
  });
  const apiServer = createServer(app);
  const apiOrigin = await listen(apiServer);
  const token = (subject) => new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setIssuer("https://issuer.example")
    .setAudience("f-engine-reference")
    .setSubject(subject)
    .setExpirationTime("5m")
    .sign(privateKey);
  try {
    const firstResponse = await fetch(`${apiOrigin}/api/projects`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await token(first)}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ purpose: "First seat" })
    });
    assert.equal(firstResponse.status, 201);
    assert.equal(users.size, 1);
    assert.equal(states.get(first), "active");

    const secondResponse = await fetch(`${apiOrigin}/api/projects`, {
      headers: { authorization: `Bearer ${await token(second)}` }
    });
    assert.equal(secondResponse.status, 403);
    assert.equal((await secondResponse.json()).type, "forbidden");
    assert.equal(users.has(second), false);

    const again = await fetch(`${apiOrigin}/api/projects`, {
      headers: { authorization: `Bearer ${await token(first)}` }
    });
    assert.equal(again.status, 200);
  } finally {
    await Promise.all([
      new Promise((resolve, reject) => apiServer.close((error) => error ? reject(error) : resolve())),
      new Promise((resolve, reject) => jwksServer.close((error) => error ? reject(error) : resolve()))
    ]);
  }
});

test("/readyz reflects an async ready check and /healthz stays process-alive only", async () => {
  let dbUp = true;
  const server = createServer(createTestApp({
    ready: async () => {
      if (!dbUp) throw new Error("connection refused");
      return true;
    }
  }));
  const origin = await listen(server);
  try {
    const ready = await fetch(`${origin}/readyz`);
    assert.equal(ready.status, 200);
    assert.deepEqual(await ready.json(), { status: "ready", version: productVersion });

    dbUp = false;
    const unavailable = await fetch(`${origin}/readyz`);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: "unavailable", version: productVersion });

    const health = await fetch(`${origin}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: "ok", version: productVersion });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("explicit test app adapter injects only its configured identity", async () => {
  const server = createServer(createTestApp({ ownerId: "test-owner" }));
  const origin = await listen(server);
  try {
    const response = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Identity" })
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).project.owner_id, "test-owner");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("project creation validates a bounded string purpose", async () => {
  const server = createServer(createTestApp());
  const origin = await listen(server);
  try {
    for (const purpose of ["", { nested: true }, "x".repeat(501)]) {
      const response = await fetch(`${origin}/api/projects`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ purpose })
      });
      assert.equal(response.status, 422);
      assert.equal((await response.json()).type, "validation");
    }
    const response = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "  A useful clip  " })
    });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).project.brief.purpose, "A useful clip");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("Pexels search is bounded and never exposes provider source URLs", async () => {
  const server = createServer(createTestApp({
    media: {
      repository: {},
      store: {},
      pexels: {
        async search() {
          return [{
            id: 7,
            creator: "Creator",
            attributionUrl: "https://www.pexels.com/video/7",
            previewUrl: "https://images.pexels.com/videos/7/preview.jpg",
            sourceUrl: "https://provider.example/private-source.mp4",
            contentType: "video/mp4"
          }];
        }
      }
    }
  }));
  const origin = await listen(server);
  try {
    assert.equal((await fetch(`${origin}/api/pexels/search?q=`)).status, 422);
    assert.equal((await fetch(`${origin}/api/pexels/search?q=${"x".repeat(101)}`)).status, 422);
    const response = await fetch(`${origin}/api/pexels/search?q=team`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.results.length, 1);
    assert.equal(body.results[0].id, 7);
    assert.equal(typeof body.results[0].fit, "number");
    assert.ok(body.results[0].fit >= 0 && body.results[0].fit <= 100);
    assert.equal(body.results[0].sourceUrl, undefined);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("scene media view is owner-scoped and exposes only validated public fields", async () => {
  const lookups = [];
  const server = createServer(createTestApp({
    media: {
      repository: {
        async get(ownerId, projectId, assetId) {
          lookups.push([ownerId, projectId, assetId]);
          return {
            id: "asset-1",
            ownerId,
            projectId,
            state: "ready",
            objectKey: "private/object/key",
            sealedObjectKey: "private/sealed/key",
            declaredType: "video/mp4",
            maxBytes: 42,
            detected: {
              type: "video/mp4",
              bytes: 42,
              width: 1080,
              height: 1920,
              duration_ms: 12_345
            },
            attribution: {
              source: "Pexels",
              creator: "Fixture Creator",
              url: "https://www.pexels.com/video/7",
              previewUrl: "https://images.pexels.com/videos/7/preview.jpg"
            },
            sourceUrl: "https://provider.example/private-source.mp4"
          };
        }
      },
      store: { async signedGet(key) {
        assert.equal(key, "private/sealed/key");
        return "https://private-storage.example/signed-preview";
      } },
      pexels: {}
    }
  }));
  const origin = await listen(server);
  try {
    const response = await fetch(`${origin}/api/projects/project-1/media/asset-1`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      id: "asset-1",
      state: "ready",
      detected: { type: "video/mp4", bytes: 42, width: 1080, height: 1920, duration_ms: 12_345 },
      attribution: {
        source: "Pexels",
        creator: "Fixture Creator",
        attributionUrl: "https://www.pexels.com/video/7",
        previewUrl: "https://images.pexels.com/videos/7/preview.jpg"
      },
      previewUrl: "https://private-storage.example/signed-preview"
    });
    assert.deepEqual(lookups, [["authenticated-user", "project-1", "asset-1"]]);
    const body = JSON.stringify(await (await fetch(`${origin}/api/projects/project-1/media/asset-1`)).json());
    assert.doesNotMatch(body, /objectKey|private\/object|sourceUrl|private-source/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("project media list is owner-scoped and returns only public ready media fields", async () => {
  const projects = new ProjectService();
  projects.create("authenticated-user", { purpose: "Launch", audience: "Teams", tone: "Warm" }, "project-1");
  const calls = [];
  const asset = (id, extra = {}) => ({
    id,
    ownerId: "authenticated-user",
    projectId: "project-1",
    quarantineObjectKey: `private/${id}`,
    state: "ready",
    declaredType: "image/jpeg",
    maxBytes: 10,
    ...extra
  });
  const server = createServer(createTestApp({
    projects,
    media: {
      repository: {
        async listReady(ownerId, projectId) {
          calls.push([ownerId, projectId]);
          return [
            asset("asset-ready", {
              attribution: { source: "Pexels", creator: "Fixture Creator", url: "https://www.pexels.com/video/7" }
            }),
            asset("asset-plain")
          ];
        }
      },
      store: {},
      pexels: {}
    }
  }));
  const origin = await listen(server);
  try {
    const response = await fetch(`${origin}/api/projects/project-1/media`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.media.map(({ id }) => id), ["asset-ready", "asset-plain"]);
    assert.deepEqual(body.media[0].attribution, {
      source: "Pexels",
      creator: "Fixture Creator",
      attributionUrl: "https://www.pexels.com/video/7"
    });
    assert.doesNotMatch(JSON.stringify(body), /quarantineObjectKey|private\//);
    assert.deepEqual(calls, [["authenticated-user", "project-1"]]);
    assert.equal((await fetch(`${origin}/api/projects/missing/media`)).status, 404);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("legacy and invalid persisted stock metadata never invents a preview", async () => {
  let legacy = true;
  const server = createServer(createTestApp({
    media: {
      repository: {
        async get() {
          return {
            id: "asset-legacy",
            state: "ready",
            objectKey: "private/key",
            attribution: legacy
              ? { source: "Pexels", creator: "Legacy Creator", url: "https://www.pexels.com/video/8" }
              : { source: "Pexels", creator: "Unsafe Creator", url: "http://example.test/video/8", previewUrl: "javascript:alert(1)" }
          };
        }
      },
      store: {},
      pexels: {}
    }
  }));
  const origin = await listen(server);
  try {
    const legacyBody = await (await fetch(`${origin}/api/projects/project-1/media/asset-legacy`)).json();
    assert.deepEqual(legacyBody.attribution, {
      source: "Pexels",
      creator: "Legacy Creator",
      attributionUrl: "https://www.pexels.com/video/8"
    });
    assert.equal("previewUrl" in legacyBody.attribution, false);
    legacy = false;
    const invalidBody = await (await fetch(`${origin}/api/projects/project-1/media/asset-legacy`)).json();
    assert.equal("attribution" in invalidBody, false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("storyboard Pexels matching prefers unique IDs and reports no_result without attaching", async () => {
  const searches = [];
  const copies = [];
  const hits = [
    {
      id: 101,
      creator: "A",
      attributionUrl: "https://www.pexels.com/video/101",
      previewUrl: "https://images.pexels.com/videos/101/preview.jpg",
      sourceUrl: "https://provider.example/a.mp4",
      contentType: "video/mp4"
    },
    {
      id: 102,
      creator: "B",
      attributionUrl: "https://www.pexels.com/video/102",
      previewUrl: "https://images.pexels.com/videos/102/preview.jpg",
      sourceUrl: "https://provider.example/b.mp4",
      contentType: "video/mp4"
    }
  ];
  const server = createServer(createTestApp({
    media: {
      repository: {},
      store: {},
      pexels: {
        async search(query) {
          searches.push(query);
          if (String(query).includes("zzzunmatched")) return [];
          return hits;
        },
        async copy(_ownerId, _projectId, selected) {
          copies.push(selected.id);
          return { id: `asset-${selected.id}`, state: "inspecting" };
        }
      }
    }
  }));
  const origin = await listen(server);
  try {
    const created = await (await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Unique licensed scenes" })
    })).json();
    const selected = await (await fetch(`${origin}/api/projects/${created.project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "select",
        base_revision: 0,
        client_timestamp: "",
        kind: "select_concept",
        payload: { concept_id: "direct" }
      })
    })).json();
    const seed = await (await fetch(`${origin}/api/projects/${created.project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "seed-three",
        base_revision: selected.revision,
        client_timestamp: "",
        kind: "replace_storyboard",
        payload: {
          scenes: [
            { ...selected.scenes[0], id: "s1", order: 0, visual_prompt: "red lighthouse on rocky coast", media_id: undefined },
            { ...selected.scenes[0], id: "s2", order: 1, visual_prompt: "fishing boat in morning fog", media_id: undefined },
            { ...selected.scenes[0], id: "s3", order: 2, visual_prompt: "zzzunmatched footage request", media_id: undefined }
          ]
        }
      })
    })).json();
    assert.equal(seed.scenes.length, 3);
    const response = await fetch(
      `${origin}/api/projects/${created.project.id}/media/pexels/storyboard`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.results.map(({ scene_id, state, asset }) => ({ scene_id, state, asset_id: asset?.id })), [
      { scene_id: "s1", state: "matched", asset_id: "asset-101" },
      { scene_id: "s2", state: "matched", asset_id: "asset-102" },
      { scene_id: "s3", state: "no_result", asset_id: undefined }
    ]);
    assert.deepEqual(copies, [101, 102]);
    assert.ok(searches.length >= 3);
    const matched = body.results.filter(({ state }) => state === "matched");
    assert.ok(matched.every((row) => typeof row.fit === "number"));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("automatic Pexels matching derives a visual query and never exposes the source URL", async () => {
  const queries = [];
  const selected = {
    id: 17,
    creator: "Island Creator",
    attributionUrl: "https://www.pexels.com/video/17",
    previewUrl: "https://images.pexels.com/videos/17/preview.jpg",
    sourceUrl: "https://provider.example/private-island.mp4",
    contentType: "video/mp4"
  };
  const server = createServer(createTestApp({
    media: {
      repository: {},
      store: {},
      pexels: {
        async search(query) {
          queries.push(query);
          return [selected];
        },
        async copy() {
          return { id: "asset-17", state: "inspecting" };
        }
      }
    }
  }));
  const origin = await listen(server);
  try {
    const created = await (await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        purpose: "A lonely island through ocean mist with an abandoned lighthouse."
      })
    })).json();
    const response = await fetch(
      `${origin}/api/projects/${created.project.id}/media/pexels/auto`,
      { method: "POST" }
    );
    assert.equal(response.status, 201);
    assert.ok(queries.includes("lonely island ocean fog abandoned lighthouse"));
    assert.deepEqual(await response.json(), {
      asset: { id: "asset-17", state: "inspecting" },
      match: {
        id: 17,
        creator: "Island Creator",
        attributionUrl: "https://www.pexels.com/video/17",
        previewUrl: "https://images.pexels.com/videos/17/preview.jpg",
        fit: 100
      },
      query: "lonely island ocean fog abandoned lighthouse",
      fit: 100
    });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("project create persists architecture and media glance on brief", async () => {
  const server = createServer(createTestApp());
  const origin = await listen(server);
  try {
    const response = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        purpose: "Launch teaser for YouTube",
        audience: "customers",
        tone: "cinematic, balanced",
        architecture: {
          goal: "promote",
          audience: "customers",
          structure: "story_arc",
          tone: "cinematic",
          pace: "balanced",
          durationSeconds: 30,
          media: "stock",
          delivery: "youtube"
        },
        media_glance: { luminance: 0.4, warmth: 0.2, orientation: "landscape" }
      })
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.project.brief.architecture?.delivery, "youtube");
    assert.equal(body.project.brief.media_glance?.orientation, "landscape");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("stock pick feedback accepts ranked candidates", async () => {
  const server = createServer(createTestApp({
    projects: new ProjectService()
  }));
  const origin = await listen(server);
  try {
    const created = await (await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Feedback test" })
    })).json();
    const selected = await (await fetch(`${origin}/api/projects/${created.project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "select",
        base_revision: 0,
        client_timestamp: "",
        kind: "select_concept",
        payload: { concept_id: "direct" }
      })
    })).json();
    const sceneId = selected.scenes[0].id;
    const response = await fetch(
      `${origin}/api/projects/${created.project.id}/scenes/${sceneId}/media/pexels/feedback`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: "ocean fog lighthouse",
          pexels_id: 42,
          fit: 88,
          candidates: [{ id: 42, fit: 88 }, { id: 17, fit: 55 }]
        })
      }
    );
    assert.equal(response.status, 204);
    const bad = await fetch(
      `${origin}/api/projects/${created.project.id}/scenes/${sceneId}/media/pexels/feedback`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "", pexels_id: 0 })
      }
    );
    assert.equal(bad.status, 422);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("test app rejects invalid command kinds with validation errors", async () => {
  const server = createServer(createTestApp());
  const origin = await listen(server);
  try {
    const created = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Test" })
    });
    const { project } = await created.json();
    const response = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "invalid",
        base_revision: 0,
        client_timestamp: "",
        kind: "delete_scene",
        payload: {}
      })
    });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { type: "validation", message: "invalid command" });
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("render routes accept only a trusted kind and allowlist playback metadata", async () => {
  const admittedKinds = [];
  const server = createServer(createTestApp({
    renders: {
      async create(ownerId, projectId, kind) {
        admittedKinds.push(kind);
        return { jobId: "job", ownerId, projectId, revision: 0, kind, renderProfile: { width: 540, height: 960 }, state: "queued" };
      },
      async result() {
        return {
          jobId: "job", objectKey: "private/job.mp4", kind: "preview", stale: false,
          metadata: { width: 540, height: 960, duration_ms: 12000, secret: "never expose" }
        };
      }
    },
    media: {
      repository: {},
      store: { async signedGet() { return "https://signed.example/job"; } },
      pexels: {}
    }
  }));
  const origin = await listen(server);
  try {
    const { project } = await (await fetch(`${origin}/api/projects`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: "Preview" })
    })).json();
    for (const body of [{}, { kind: "proxy" }, { kind: "preview", width: 999 }]) {
      const rejected = await fetch(`${origin}/api/projects/${project.id}/render`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
      });
      assert.equal(rejected.status, 422);
    }
    const accepted = await fetch(`${origin}/api/projects/${project.id}/render`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "preview" })
    });
    assert.equal(accepted.status, 202);
    const acceptedFinal = await fetch(`${origin}/api/projects/${project.id}/render`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "final" })
    });
    assert.equal(acceptedFinal.status, 202);
    assert.deepEqual(admittedKinds, ["preview", "final"]);
    const profiles = renderProfilesFromEnv({});
    assert.deepEqual(profiles.final, { width: 1080, height: 1920 });
    const playback = await (await fetch(`${origin}/api/render-jobs/job/download`)).json();
    assert.equal(playback.kind, "preview");
    assert.equal(playback.stale, false);
    assert.deepEqual(playback.metadata, { width: 540, height: 960, duration_ms: 12000 });
    assert.equal("secret" in playback.metadata, false);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("scene lifecycle media_id values must be owner-scoped and ready", async () => {
  const assets = new Map();
  const server = createServer(createTestApp({
    media: {
      repository: {
        async get(ownerId, projectId, id) {
          return assets.get(`${ownerId}:${projectId}:${id}`);
        }
      },
      store: {},
      pexels: {},
      async enqueueInspection() {}
    }
  }));
  const origin = await listen(server);
  try {
    const created = await fetch(`${origin}/api/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "Media" })
    });
    const { project } = await created.json();
    const selected = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "select",
        base_revision: 0,
        client_timestamp: "",
        kind: "select_concept",
        payload: { concept_id: "direct" }
      })
    });
    const afterSelect = await selected.json();
    const collapsed = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "collapse",
        base_revision: afterSelect.revision,
        client_timestamp: "",
        kind: "replace_storyboard",
        payload: {
          scenes: [{
            ...afterSelect.scenes[0],
            order: 0,
            visual_prompt: afterSelect.scenes[0].visual_prompt ?? "single scene fixture",
            media_id: undefined
          }]
        }
      })
    });
    assert.equal(collapsed.status, 200);
    const afterCollapse = await collapsed.json();
    const scene = afterCollapse.scenes[0];
    const missing = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "attach-missing",
        base_revision: afterCollapse.revision,
        client_timestamp: "",
        kind: "update_scene",
        payload: { scene: { ...scene, media_id: "missing" } }
      })
    });
    assert.equal(missing.status, 422);

    assets.set(`authenticated-user:${project.id}:quarantined`, {
      id: "quarantined",
      ownerId: "authenticated-user",
      projectId: project.id,
      state: "quarantined"
    });
    const quarantined = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "attach-quarantined",
        base_revision: afterCollapse.revision,
        client_timestamp: "",
        kind: "update_scene",
        payload: { scene: { ...scene, media_id: "quarantined" } }
      })
    });
    assert.equal(quarantined.status, 422);

    assets.set(`authenticated-user:${project.id}:ready-asset`, {
      id: "ready-asset",
      ownerId: "authenticated-user",
      projectId: project.id,
      state: "ready",
      declaredType: "image/jpeg",
      detected: { type: "image/jpeg", bytes: 12 }
    });
    const ready = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "attach-ready",
        base_revision: afterCollapse.revision,
        client_timestamp: "",
        kind: "update_scene",
        payload: { scene: { ...scene, media_id: "ready-asset" } }
      })
    });
    assert.equal(ready.status, 200);
    const afterReady = await ready.json();
    assert.equal(afterReady.scenes[0].media_id, "ready-asset");

    assets.set(`authenticated-user:${project.id}:ready-video`, {
      id: "ready-video",
      ownerId: "authenticated-user",
      projectId: project.id,
      state: "ready",
      declaredType: "video/mp4",
      detected: { type: "video/mp4", bytes: 40, duration_ms: 1200 }
    });
    const readyVideo = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "attach-ready-video",
        base_revision: afterReady.revision,
        client_timestamp: "",
        kind: "update_scene",
        payload: { scene: { ...afterReady.scenes[0], media_id: "ready-video" } }
      })
    });
    assert.equal(readyVideo.status, 200);
    const afterVideo = await readyVideo.json();
    assert.equal(afterVideo.scenes[0].media_id, "ready-video");

    assets.set(`authenticated-user:${project.id}:ready-audio`, {
      id: "ready-audio",
      ownerId: "authenticated-user",
      projectId: project.id,
      state: "ready",
      declaredType: "audio/wav",
      detected: { type: "audio/wav", bytes: 80, duration_ms: 900 }
    });
    const audioAttach = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "attach-audio",
        base_revision: afterVideo.revision,
        client_timestamp: "",
        kind: "update_scene",
        payload: { scene: { ...afterVideo.scenes[0], media_id: "ready-audio" } }
      })
    });
    assert.equal(audioAttach.status, 422);
    const audioBody = await audioAttach.json();
    assert.equal(audioBody.type, "validation");
    assert.equal(audioBody.message, "A scene picture must be an image or a video.");
    const stillVideo = await (await fetch(`${origin}/api/projects/${project.id}`)).json();
    assert.equal(stillVideo.project.scenes[0].media_id, "ready-video");

    assets.set(`authenticated-user:${project.id}:ready-second`, {
      id: "ready-second",
      ownerId: "authenticated-user",
      projectId: project.id,
      state: "ready",
      declaredType: "image/png",
      detected: { type: "image/png", bytes: 18 }
    });
    const added = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "add-ready",
        base_revision: afterVideo.revision,
        client_timestamp: "",
        kind: "add_scene",
        payload: {
          at: 1,
          scene: {
            ...scene,
            id: "second-scene",
            order: 7,
            visual_prompt: "remote island coastline at dusk",
            media_id: "ready-second"
          }
        }
      })
    });
    assert.equal(added.status, 200);
    const afterAdd = await added.json();
    assert.deepEqual(afterAdd.scenes.map(({ media_id }) => media_id), ["ready-video", "ready-second"]);

    const addAudio = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "add-audio",
        base_revision: afterAdd.revision,
        client_timestamp: "",
        kind: "add_scene",
        payload: {
          at: 2,
          scene: {
            ...scene,
            id: "audio-scene",
            order: 8,
            visual_prompt: "should not attach audio",
            media_id: "ready-audio"
          }
        }
      })
    });
    assert.equal(addAudio.status, 422);
    assert.equal((await addAudio.json()).message, "A scene picture must be an image or a video.");
    const afterAddAudio = await (await fetch(`${origin}/api/projects/${project.id}`)).json();
    assert.equal(afterAddAudio.project.scenes.length, 2);

    const replaceMissing = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "replace-missing",
        base_revision: afterAdd.revision,
        client_timestamp: "",
        kind: "replace_storyboard",
        payload: {
          scenes: [{
            ...scene,
            order: 0,
            visual_prompt: "uninhabited island in ocean fog",
            media_id: "missing"
          }]
        }
      })
    });
    assert.equal(replaceMissing.status, 422);

    const replaceAudio = await fetch(`${origin}/api/projects/${project.id}/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        command_id: "replace-audio",
        base_revision: afterAdd.revision,
        client_timestamp: "",
        kind: "replace_storyboard",
        payload: {
          scenes: [{
            ...afterAdd.scenes[0],
            order: 0,
            media_id: "ready-audio"
          }]
        }
      })
    });
    assert.equal(replaceAudio.status, 422);
    assert.equal((await replaceAudio.json()).message, "A scene picture must be an image or a video.");
    const afterReplaceAudio = await (await fetch(`${origin}/api/projects/${project.id}`)).json();
    assert.deepEqual(afterReplaceAudio.project.scenes.map(({ media_id }) => media_id), ["ready-video", "ready-second"]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("a project that already holds audio in a scene still loads on read", async () => {
  const projects = new ProjectService();
  const created = await projects.create("authenticated-user", { purpose: "Legacy audio scene" });
  const selected = await projects.command("authenticated-user", {
    command_id: "select",
    project_id: created.id,
    base_revision: 0,
    client_timestamp: "",
    kind: "select_concept",
    payload: { concept_id: "direct" }
  });
  const withAudio = await projects.command("authenticated-user", {
    command_id: "plant-audio",
    project_id: created.id,
    base_revision: selected.revision,
    client_timestamp: "",
    kind: "update_scene",
    payload: { scene: { ...selected.scenes[0], media_id: "legacy-audio-wav" } }
  });
  assert.equal(withAudio.scenes[0].media_id, "legacy-audio-wav");
  const server = createServer(createTestApp({ projects }));
  const origin = await listen(server);
  try {
    const response = await fetch(`${origin}/api/projects/${created.id}`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.project.scenes[0].media_id, "legacy-audio-wav");
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("pexels storyboard offers scenes holding audio and skips ready pictures", async () => {
  const projects = new ProjectService();
  const assets = new Map();
  const copies = [];
  const hits = [
    {
      id: 201,
      creator: "A",
      attributionUrl: "https://www.pexels.com/video/201",
      previewUrl: "https://images.pexels.com/videos/201/preview.jpg",
      sourceUrl: "https://provider.example/a.mp4",
      contentType: "video/mp4"
    },
    {
      id: 202,
      creator: "B",
      attributionUrl: "https://www.pexels.com/video/202",
      previewUrl: "https://images.pexels.com/videos/202/preview.jpg",
      sourceUrl: "https://provider.example/b.mp4",
      contentType: "video/mp4"
    }
  ];
  const created = await projects.create("authenticated-user", { purpose: "Fill around audio" });
  const selected = await projects.command("authenticated-user", {
    command_id: "select",
    project_id: created.id,
    base_revision: 0,
    client_timestamp: "",
    kind: "select_concept",
    payload: { concept_id: "direct" }
  });
  assets.set(`authenticated-user:${created.id}:picture-still`, {
    id: "picture-still",
    ownerId: "authenticated-user",
    projectId: created.id,
    state: "ready",
    declaredType: "image/jpeg",
    detected: { type: "image/jpeg", bytes: 20 }
  });
  assets.set(`authenticated-user:${created.id}:voice-take`, {
    id: "voice-take",
    ownerId: "authenticated-user",
    projectId: created.id,
    state: "ready",
    declaredType: "audio/wav",
    detected: { type: "audio/wav", bytes: 40, duration_ms: 800 }
  });
  // Domain plant: HTTP guard blocks audio writes, but legacy rows still exist.
  const { media_id: _dropMedia, ...base } = selected.scenes[0];
  await projects.command("authenticated-user", {
    command_id: "seed-mix",
    project_id: created.id,
    base_revision: selected.revision,
    client_timestamp: "",
    kind: "replace_storyboard",
    payload: {
      scenes: [
        { ...base, id: "s-picture", order: 0, visual_prompt: "red lighthouse on rocky coast", media_id: "picture-still" },
        { ...base, id: "s-audio", order: 1, visual_prompt: "fishing boat in morning fog", media_id: "voice-take" },
        { ...base, id: "s-empty", order: 2, visual_prompt: "calm harbor at dusk" }
      ]
    }
  });
  const server = createServer(createTestApp({
    projects,
    media: {
      repository: {
        async get(ownerId, projectId, id) {
          return assets.get(`${ownerId}:${projectId}:${id}`);
        }
      },
      store: {},
      pexels: {
        async search() {
          return hits;
        },
        async copy(_ownerId, _projectId, selectedHit) {
          copies.push(selectedHit.id);
          return { id: `asset-${selectedHit.id}`, state: "inspecting", declaredType: "video/mp4" };
        }
      }
    }
  }));
  const origin = await listen(server);
  try {
    const response = await fetch(
      `${origin}/api/projects/${created.id}/media/pexels/storyboard`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.results.map(({ scene_id, state, message, asset }) => ({
      scene_id,
      state,
      message,
      asset_id: asset?.id
    })), [
      { scene_id: "s-picture", state: "skipped", message: "scene already has media", asset_id: undefined },
      { scene_id: "s-audio", state: "matched", message: undefined, asset_id: "asset-201" },
      { scene_id: "s-empty", state: "matched", message: undefined, asset_id: "asset-202" }
    ]);
    assert.deepEqual(copies, [201, 202]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("civitai storyboard offers scenes holding audio and skips ready pictures", async () => {
  const projects = new ProjectService();
  const assets = new Map();
  const copies = [];
  const images = [301, 302].map((id) => ({
    id,
    creator: "Fixture Creator",
    attributionUrl: `https://civitai.com/images/${id}`,
    postId: id,
    postUrl: `https://civitai.com/posts/${id}`,
    previewUrl: `https://image.civitai.com/x/u/original=true/thumb-${id}.jpeg`,
    sourceUrl: `https://image.civitai.com/x/u/original=true/still-${id}.jpeg`,
    contentType: "image/jpeg",
    mediaType: "image",
    width: 1080,
    height: 1920,
    nsfwLevel: "None",
    browsingLevel: 1
  }));
  const created = await projects.create("authenticated-user", { purpose: "Civitai fill around audio" });
  const selected = await projects.command("authenticated-user", {
    command_id: "select",
    project_id: created.id,
    base_revision: 0,
    client_timestamp: "",
    kind: "select_concept",
    payload: { concept_id: "direct" }
  });
  assets.set(`authenticated-user:${created.id}:picture-still`, {
    id: "picture-still",
    ownerId: "authenticated-user",
    projectId: created.id,
    state: "ready",
    declaredType: "image/jpeg",
    detected: { type: "image/jpeg", bytes: 20 }
  });
  assets.set(`authenticated-user:${created.id}:voice-take`, {
    id: "voice-take",
    ownerId: "authenticated-user",
    projectId: created.id,
    state: "ready",
    declaredType: "audio/wav",
    detected: { type: "audio/wav", bytes: 40, duration_ms: 800 }
  });
  const { media_id: _dropMedia, ...base } = selected.scenes[0];
  await projects.command("authenticated-user", {
    command_id: "seed-mix",
    project_id: created.id,
    base_revision: selected.revision,
    client_timestamp: "",
    kind: "replace_storyboard",
    payload: {
      scenes: [
        { ...base, id: "s-picture", order: 0, visual_prompt: "red lighthouse on rocky coast", media_id: "picture-still" },
        { ...base, id: "s-audio", order: 1, visual_prompt: "fishing boat in morning fog", media_id: "voice-take" },
        { ...base, id: "s-empty", order: 2, visual_prompt: "calm harbor at dusk" }
      ]
    }
  });
  const server = createServer(createTestApp({
    projects,
    media: {
      repository: {
        async get(ownerId, projectId, id) {
          return assets.get(`${ownerId}:${projectId}:${id}`);
        }
      },
      store: {},
      civitai: {
        async search() {
          return { results: images };
        },
        async copy(_ownerId, _projectId, picked) {
          copies.push(picked.id);
          return {
            id: `civitai-asset-${copies.length}`,
            state: "inspecting",
            declaredType: "image/jpeg",
            detected: { type: "image/jpeg", bytes: 12 }
          };
        }
      }
    }
  }));
  const origin = await listen(server);
  try {
    const response = await fetch(
      `${origin}/api/projects/${created.id}/media/civitai/storyboard`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }
    );
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.results.map(({ scene_id, state, message, asset }) => ({
      scene_id,
      state,
      message,
      asset_id: asset?.id
    })), [
      { scene_id: "s-picture", state: "skipped", message: "scene already has media", asset_id: undefined },
      { scene_id: "s-audio", state: "matched", message: undefined, asset_id: "civitai-asset-1" },
      { scene_id: "s-empty", state: "matched", message: undefined, asset_id: "civitai-asset-2" }
    ]);
    assert.equal(copies.length, 2);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
