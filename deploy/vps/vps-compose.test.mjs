import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const vps = join(root, "deploy/vps");

test("VPS compose path is single-seat, BYOK, and partner-host-free", async () => {
  const compose = await readFile(join(vps, "docker-compose.yml"), "utf8");
  const envExample = await readFile(join(vps, ".env.example"), "utf8");
  const script = await readFile(join(root, "scripts/vps-up.sh"), "utf8");
  const install = await readFile(join(root, "install.sh"), "utf8");
  const webDocker = await readFile(join(root, "apps/web/Dockerfile"), "utf8");
  const guide = await readFile(join(root, "docs/runbooks/vps-self-host.md"), "utf8");
  const nginx = await readFile(join(vps, "nginx.conf"), "utf8");
  const readme = await readFile(join(root, "README.md"), "utf8");

  assert.match(compose, /postgres:/);
  assert.match(compose, /cgr\.dev\/chainguard\/minio/);
  assert.match(compose, /cgr\.dev\/chainguard\/minio-client/);
  assert.doesNotMatch(compose, /quay\.io\/minio/);
  assert.match(compose, /api:/);
  assert.match(compose, /worker:/);
  assert.match(compose, /web:/);
  assert.match(compose, /WEB_PUBLISH_PORT:-8090/);
  assert.match(compose, /VITE_GIT_SHA/);
  assert.match(compose, /VITE_APP_VERSION/);
  assert.match(webDocker, /VITE_GIT_SHA/);
  assert.match(webDocker, /VITE_APP_VERSION/);
  assert.match(script, /VITE_APP_VERSION/);
  assert.match(compose, /R2_PUBLIC_ENDPOINT/);
  assert.match(compose, /FENGINE_ENV: \$\{FENGINE_ENV:-selfhost\}/);
  assert.match(compose, /FENGINE_ACCESS_MODE: \$\{FENGINE_ACCESS_MODE:-single_user\}/);
  assert.doesNotMatch(compose, /fly\.toml|partner-host\.example|FENGINE_IMPORT_|VITE_PARTNER_BRAND/i);

  assert.match(envExample, /FENGINE_ENV=selfhost/);
  assert.match(envExample, /FENGINE_ACCESS_MODE=single_user/);
  assert.match(envExample, /FENGINE_PEXELS_BYOK_ENABLED=1/);
  assert.match(envExample, /FENGINE_FAL_BYOK_ENABLED=1/);
  assert.match(envExample, /invite_only/);
  assert.match(envExample, /paid corporate product|corporate/);
  assert.match(envExample, /partner host chrome/);
  assert.doesNotMatch(envExample, /^VITE_PARTNER_BRAND_EMAIL=/m);
  assert.doesNotMatch(envExample, /^FENGINE_IMPORT_TOKEN=/m);

  assert.match(script, /deploy\/vps/);
  assert.match(script, /partner host/);
  assert.match(script, /exactly one FENGINE_ALLOWED_USER_IDS/);
  assert.match(script, /single_user/);
  assert.match(install, /Open-source F-Motion installer/);
  assert.match(install, /scripts\/vps-up\.sh/);
  assert.match(install, /single seat/);
  assert.match(install, /FENGINE_ALLOWED_USER_IDS/);
  assert.match(readme, /\.\/install\.sh/);
  assert.match(guide, /\.\/install\.sh/);
  assert.match(webDocker, /VITE_PARTNER_BRAND_EMAIL=/);
  assert.match(webDocker, /VITE_ALLOW_DEMO_AUTH=/);
  assert.match(guide, /single user|single-seat|single seat/i);
  assert.match(guide, /corporate|paid/);
  assert.match(guide, /partner host/);
  assert.match(guide, /hosted-deploy|Hetzner/);
  assert.match(nginx, /script-src 'self' https:\/\/static\.cloudflareinsights\.com/);
  assert.match(nginx, /connect-src[^"]*https:\/\/cloudflareinsights\.com/);
  assert.match(nginx, /media-src 'self'/);
  assert.doesNotMatch(nginx, /script-src[^;]*unsafe-inline/);
});

test("install.sh refuses placeholder env and prints next steps", () => {
  const result = spawnSync("bash", ["install.sh"], {
    cwd: root,
    env: { ...process.env, PATH: process.env.PATH },
    encoding: "utf8"
  });
  assert.notEqual(result.status, 0);
  assert.match(
    `${result.stdout}${result.stderr}`,
    /deploy\/vps\/\.env|Supabase|FENGINE_ALLOWED_USER_IDS|install\.sh|docker/i
  );
});

test("vps-up refuses a missing env file", () => {
  const result = spawnSync("bash", ["scripts/vps-up.sh"], {
    cwd: root,
    env: { ...process.env, PATH: process.env.PATH },
    encoding: "utf8"
  });
  // Without deploy/vps/.env the script copies the example and exits 1, or
  // refuses placeholders if .env already exists from a prior operator.
  assert.notEqual(result.status, 0);
  assert.match(
    `${result.stdout}${result.stderr}`,
    /deploy\/vps\/\.env|Supabase|credential|partner host|docker|single|UUID|paid/i
  );
});
