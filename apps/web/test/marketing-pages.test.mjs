import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";

test("home is a centered title with feature buttons", async () => {
  const source = await readFile(new URL("../src/MarketingPages.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/marketing.css", import.meta.url), "utf8");
  const repo = await readFile(new URL("../src/repo.ts", import.meta.url), "utf8");
  assert.match(source, /mkt-splash/);
  assert.match(source, /mkt-hyphen/);
  assert.match(source, /is-studio/);
  assert.match(source, /mkt-cube/);
  assert.match(source, /mkt-cube-shell/);
  assert.match(source, /mkt-cube-rig/);
  assert.match(source, /rotateY\(\$\{yaw\}deg\)/);
  assert.match(source, /is-facing/);
  assert.match(source, /is-away/);
  assert.match(source, /SECTIONS/);
  assert.match(source, /sectionAtWall/);
  assert.match(source, /stepDelta/);
  assert.match(source, /raw > n \/ 2 \? raw - n : raw/);
  assert.match(source, /WordCube/);
  assert.match(source, /setTimeout\(\(\) => setFacing\(page\), 420\)/);
  assert.match(source, /setTimeout\(\(\) => setTurning\(false\), 420\)/);
  assert.match(css, /mktEdgeGlint/);
  assert.match(css, /perspective: 42rem/);
  assert.match(css, /--s: min\(62vw, 22rem\)/);
  assert.match(css, /\.mkt-cube-rig/);
  assert.match(css, /transition: transform 0\.38s/);
  assert.doesNotMatch(css, /fonts\.googleapis/);
  assert.match(css, /mktCubeDrift/);
  assert.match(css, /\.mkt-cube-core\.is-away/);
  assert.match(css, /position: fixed/);
  assert.match(css, /padding-bottom: 8\.75rem/);
  assert.doesNotMatch(css, /rotateY\(20deg\)/);
  assert.match(source, /--mkt-pace/);
  assert.match(source, /readyState/);
  assert.match(source, /paceRef/);
  assert.match(source, /seedStars/);
  assert.match(source, /linkStars/);
  assert.match(source, /0\.34/);
  assert.match(source, /0\.66/);
  assert.match(source, /strokeStyle/);
  assert.match(source, /lineWidth = 1/);
  assert.match(source, /prefers-reduced-motion/);
  assert.doesNotMatch(source, /mkt-splash-brand/);
  assert.doesNotMatch(css, /mkt-splash-brand/);
  assert.match(css, /\.mkt-splash-lede \{/);
  assert.doesNotMatch(source, /mkt-cube-home/);
  assert.match(source, /F-Motion/);
  assert.match(source, /aria-label="Features"/);
  assert.match(source, /"Home"/);
  assert.match(source, /"Studio"/);
  assert.match(source, /\/how-it-works/);
  assert.match(source, /href="\/integrate.html"/);
  assert.match(source, />GitHub</);
  assert.match(source, /skills\/fmotion/);
  assert.match(source, /\/self-host/);
  assert.match(repo, /ivanillka\/f-motion/);
  assert.match(repo, /advisor\/133-design-contract/);
  assert.doesNotMatch(source, />Hosted</);
  assert.doesNotMatch(source, /href="\/hosted"/);
  assert.doesNotMatch(source, /mkt-hero-media|mkt-recipes|\bComingSoon\b/);
});

test("hosted splash is the static marketing site, not the cube", async () => {
  const site = await readFile(new URL("../src/site.tsx", import.meta.url), "utf8");
  const home = await readFile(new URL("../public/web/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(site, /MarketingSite/);
  assert.doesNotMatch(site, /isMarketingPath/);
  assert.doesNotMatch(site, /mkt-cube/);
  assert.match(site, /lazy\(\(\) => import\("\.\/main"\)/);
  assert.match(
    home,
    /Models make one long clip\. F-Motion makes a hundred personal ones from your own stills/
  );
  assert.doesNotMatch(home, /fotium/i);
  assert.match(home, /href="\/app\/"/);
  assert.doesNotMatch(home, /href="\/login"/);
  assert.match(home, /href="\/cs\/"/);
});

test("home links the live studio and shows approved English and Czech copy", async () => {
  const home = await readFile(new URL("../public/web/index.html", import.meta.url), "utf8");
  const cs = await readFile(new URL("../public/web/cs/index.html", import.meta.url), "utf8");
  const en = [
    "Models make one long clip. F-Motion makes a hundred personal ones from your own stills.",
    "View on GitHub",
    "https://github.com/ivanillka/f-motion",
    "Open Studio",
    "What's in the studio",
    "1. Import.",
    "Bring in stills, clips, or a partner feed.",
    "2. Compose.",
    "Order beats, timing, and look in the studio.",
    "3. Render.",
    "Export a reel ready for the studio or your own host.",
    "Seekable preview",
    "Scrub the timeline. A paused frame, a scrub, and playback all show the frame the export would render.",
    "Voice inside the beat",
    "Scenes keep their own timing and your spoken take plays inside it; a scene grows only when the take runs longer. The lit word follows the measured cue window.",
    "Type that matches the export",
    "The stage paints the export's own faces, weights, tracking, and leading.",
    "Fill empty scenes",
    "Fill every empty scene from your own media in one step.",
    "Civitai video toggle",
    "Turn safe Civitai videos on in Settings, and they fill the scenes stock left empty.",
    "Gentle motion",
    "Gentle is a 1.00 to 1.06 zoom, so text printed into a photo stays whole. Strong is there when you want the bigger move.",
    "Quiet compact mark",
    "The F-Motion mark sits in the corner at a quiet opacity. Standard makes it larger.",
    "Reel, desktop, or both",
    "Render 9:16, 16:9, or both, and switch the preview between them.",
    "Mix mode",
    "Mix your own photos with a connected source, then close on your own question.",
    "F-Motion turns photos and clips into short motion reels. Studio UI, partner import API, reel engine. Self-host when you want the pipeline on your own stack.",
    "Atelier, sitting room, still life, mist.",
    "Architecture and design contract on GitHub",
    "Built for Prague studio workflows and short motion reels.",
    "f-motion.com",
    "github.com/ivanillka/f-motion"
  ];
  const czech = [
    "Modely udělají jeden dlouhý klip. F-Motion z tvých vlastních fotek udělá stovku osobních.",
    ">GitHub<",
    "Otevřít Studio",
    "Co je ve studiu",
    "Jak to funguje",
    "Fotky, klipy, partner feed.",
    "2. Skladba.",
    "Rytmus, timing, look.",
    "Reel pro studio nebo vlastní host.",
    "Náhled s posouváním",
    "Projížděj časovou osu. Pozastavený snímek, posun i přehrávání ukážou frame, který by vyrenderoval export.",
    "Hlas ve rytmu scény",
    "Scény drží vlastní timing a namluvený take se do něj vejde; scéna povyroste, jen když je take delší. Rozsvícené slovo sleduje změřené cue okno.",
    "Typografie jako v exportu",
    "Stage kreslí stejné řezy, váhy, prostrkání a řádkování jako export.",
    "Doplnění prázdných scén",
    "Doplň každou prázdnou scénu z vlastních médií jedním krokem.",
    "Přepínač videí z Civitai",
    "Zapni v Nastavení bezpečná videa z Civitai a doplní scény, které stock nechal prázdné.",
    "Jemný pohyb",
    "Jemný pohyb je zoom 1,00 až 1,06, takže text vtisknutý do fotky zůstane celý. Silný je tam pro větší pohyb.",
    "Tichá kompaktní značka",
    "Značka F-Motion sedí v rohu s tichou průhledností. Standardní ji zvětší.",
    "Reel, desktop, nebo obojí",
    "Renderuj 9:16, 16:9, nebo obojí a přepínej mezi nimi náhled.",
    "Mix režim",
    "Míchej vlastní fotky s připojeným zdrojem a zakonči vlastní otázkou.",
    "krátké motion reels z fotek a klipů. Studio, partner import API, reel engine. Self-host když chceš pipeline u sebe.",
    "Ateliér, obývák, zátiší, mlha.",
    "Architektura a kontrakt designu na GitHubu",
    "Pro pražské studio workflow a krátké reels."
  ];
  for (const phrase of en) assert.match(home, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  for (const phrase of czech) assert.match(cs, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(home, /fotium/i);
  assert.doesNotMatch(cs, /fotium/i);
  assert.doesNotMatch(home, />Soon</);
  assert.doesNotMatch(cs, />Brzy</);
  assert.match(cs, /href="https:\/\/github\.com\/ivanillka\/f-motion"/);
  assert.match(cs, /href="\/"/);
  assert.match(home, /href="\/app\/">Open Studio<\/a>/);
  assert.match(cs, /href="\/app\/">Otevřít Studio<\/a>/);
  assert.doesNotMatch(home, /href="\/login"/);
  assert.doesNotMatch(cs, /href="\/login"/);
  // The page sells what shipped: no desktop app and no public pricing yet.
  assert.doesNotMatch(home, /desktop app|Download for|pricing|€|\d+ ?Kč/i);
  assert.doesNotMatch(cs, /desktop aplikace|aplikace pro|pricing|cena|€|\d+ ?Kč/i);
  assert.match(home, /<video id="demo-reel" autoplay muted loop playsinline preload="metadata"/);
  assert.match(cs, /<video id="demo-reel" autoplay muted loop playsinline preload="metadata"/);
  assert.match(home, /aria-label="Studio photographs rendered as a vertical reel"/);
  assert.match(cs, /aria-label="Studiové fotky vykreslené jako vertikální reel"/);
  const homeWebm = home.indexOf("demo-reel.webm");
  const homeMp4 = home.indexOf("demo-reel.mp4");
  assert.ok(homeWebm > 0 && homeMp4 > homeWebm);
  const csWebm = cs.indexOf("demo-reel.webm");
  const csMp4 = cs.indexOf("demo-reel.mp4");
  assert.ok(csWebm > 0 && csMp4 > csWebm);
  assert.doesNotMatch(home, /\u2014|\u2013|---/);
  assert.doesNotMatch(cs, /\u2014|\u2013|---/);
});

test("soft-launch hero wordmark is the inline flow loop and the cube has no text", async () => {
  const css = await readFile(new URL("../public/web/web.css", import.meta.url), "utf8");
  const markRule = css.match(/\.launch-mark \{[^}]+\}/);
  assert.ok(markRule);
  assert.match(markRule[0], /width:\s*262px/);
  assert.match(markRule[0], /max-width:\s*100%/);
  assert.match(markRule[0], /aspect-ratio:\s*4566\s*\/\s*775/);
  assert.ok(262 * 775 / 4566 > 32, "hero trail mark must stay above the 32px blur floor");
  assert.doesNotMatch(markRule[0], /translateZ|launch-hyphen/);
  assert.doesNotMatch(css, /\.launch-hyphen/);
  const flowStart = css.indexOf(".fmt-flo .fmt-flo-el");
  const flow = css.slice(flowStart, css.indexOf(".launch-sub {", flowStart));
  assert.ok(flow.length > 0);
  for (const step of ["s0", "s1", "s2", "s3"]) {
    assert.match(flow, new RegExp(`fmt-flo-flow-${step} 2800ms linear 0ms infinite`));
    assert.match(flow, new RegExp(`@keyframes fmt-flo-flow-${step}`));
  }
  assert.match(flow, /@media \(prefers-reduced-motion: reduce\) \{ \.fmt-flo \.fmt-flo-el \{ animation: none !important; \} \}/);
  assert.doesNotMatch(flow, /\b(left|top|width|height|margin|filter|box-shadow)\s*:/);
  for (const rel of ["../public/web/index.html", "../public/web/cs/index.html"]) {
    const html = await readFile(new URL(rel, import.meta.url), "utf8");
    assert.match(html, /<h1 id="launch-title" class="launch-mark">/);
    assert.match(html, /<span class="launch-visually-hidden">F-Motion<\/span>/);
    assert.match(html, /<svg class="launch-wordmark fmt-flo" aria-hidden="true" width="262" height="44\.46" viewBox="0 -711 4566 775">/);
    assert.match(html, /<title><\/title>/);
    assert.match(html, /class="fmt-flo-el fmt-flo-f" fill="#f1f2f3"/);
    assert.match(html, /class="fmt-flo-el fmt-flo-bar" fill="#d989a0" d="M807 -711h84v775h-84z"/);
    assert.match(html, /class="fmt-flo-el fmt-flo-s1" fill="#d989a0" opacity="0\.5"/);
    assert.match(html, /class="fmt-flo-el fmt-flo-s0" fill="#d989a0" opacity="0"/);
    assert.doesNotMatch(html, /<style[\s>]/);
    assert.doesNotMatch(html, /M725 -711h84v775h-84z/);
    assert.doesNotMatch(html, /fill="#111213"|fill="#a54d67"/);
    assert.doesNotMatch(html, /<svg[^>]*\sstyle=/);
    assert.match(html, /rel="icon" href="\/icon\.svg"/);
    const scene = html.match(/<div class="launch-scene"[^>]*>[\s\S]*?<\/div>\s*<\/div>/);
    assert.ok(scene, rel);
    assert.equal(scene[0].replace(/<[^>]+>/g, "").trim(), "");
    assert.doesNotMatch(scene[0], /launch-mark|launch-hyphen|F-Motion/);
  }
});

test("every marketing page stays on the splash and animates the swap", async () => {
  const pages = await readFile(new URL("../src/MarketingPages.tsx", import.meta.url), "utf8");
  assert.match(pages, /How it works/);
  assert.match(pages, /Coming soon on f-motion\.com/);
  assert.match(pages, /SECTIONS/);
  assert.match(pages, /sectionAtWall/);
  assert.match(pages, /goFace/);
  assert.match(pages, /ArrowRight/);
  assert.match(pages, /prefers-reduced-motion/);
});

test("hosted /app mounts the studio instead of a coming soon screen", async () => {
  const site = await readFile(new URL("../src/site.tsx", import.meta.url), "utf8");
  assert.match(site, /return <Studio \/>/);
  assert.doesNotMatch(site, /VITE_STUDIO_COMING_SOON/);
  assert.doesNotMatch(site, /Coming soon on f-motion\.com/);
  assert.doesNotMatch(site, /MarketingSite/);
});

test("landing cube tumbles inside a clipped scene and freezes when motion is reduced", async () => {
  const css = await readFile(new URL("../public/web/web.css", import.meta.url), "utf8");
  const script = await readFile(new URL("../public/web/launch-cube.js", import.meta.url), "utf8");
  const sky = await readFile(new URL("../public/web/launch-sky.js", import.meta.url), "utf8");
  const scene = css.match(/\.launch-scene \{[^}]+\}/);
  assert.ok(scene);
  assert.match(scene[0], /overflow:\s*hidden/);
  const tumble = css.match(/animation:\s*launchTumble (\d+)s linear infinite/);
  assert.ok(tumble);
  assert.ok(Number(tumble[1]) >= 24, "tumble stays slow enough to read as a mark");
  assert.match(css, /@keyframes launchTumble \{[^]*rotateY\(360deg\)/);
  assert.match(css, /@keyframes launchSweep/);
  assert.match(css, /\.launch-cube > \.launch-face::after \{[^}]*inset:\s*0/);
  assert.doesNotMatch(css, /@keyframes launchDrift|@keyframes launchGlint|translateY\(130%\)|background-size:\s*400%/);
  assert.match(css, /animation:\s*none !important/);
  assert.match(css, /\.launch-cube > \.launch-face::after \{ content: none; \}/);
  assert.match(css, /\.launch-sky \{/);
  assert.match(script, /if \(reduce\.matches\) return;/);
  assert.ok(script.indexOf("prefers-reduced-motion") < script.indexOf("addEventListener"));
  assert.match(script, /pointerType !== "touch"/);
  assert.match(script, /pointerleave/);
  assert.doesNotMatch(script, /eval\(|WebAssembly|new Worker|blob:/);
  assert.match(sky, /linkStars|links/);
  assert.match(sky, /0\.34/);
  assert.match(sky, /0\.66/);
  assert.match(sky, /prefers-reduced-motion/);
  assert.match(sky, /strokeStyle/);
  assert.doesNotMatch(sky, /eval\(|WebAssembly|new Worker|blob:/);
  for (const rel of ["../public/web/index.html", "../public/web/cs/index.html"]) {
    const html = await readFile(new URL(rel, import.meta.url), "utf8");
    assert.match(html, /class="launch-stage"/);
  assert.match(html, /class="launch-tilt"/);
    assert.match(html, /class="launch-sky"/);
    assert.match(html, /<script src="(?:\.\/|\.\.\/)launch-sky\.js"><\/script>/);
    assert.match(html, /<script src="(?:\.\/|\.\.\/)launch-cube\.js"><\/script>/);
    assert.doesNotMatch(html, /<style[\s>]/);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
    assert.doesNotMatch(html, /<svg[^>]*\sstyle=/);
  }
});

test("landing demo reel stays in the 9:16 frame and respects reduced motion", async () => {
  const css = await readFile(new URL("../public/web/web.css", import.meta.url), "utf8");
  const script = await readFile(new URL("../public/web/demo-reel.js", import.meta.url), "utf8");
  assert.match(css, /\.launch-frame \{[^}]*width:\s*260px/);
  assert.match(css, /\.launch-frame \{[^}]*aspect-ratio:\s*9\s*\/\s*16/);
  assert.match(css, /\.launch-frame \{[^}]*max-width:\s*100%/);
  assert.match(css, /@media \(min-width:\s*401px\) \{\s*\.launch-frame \{ width: 220px; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.launch-frame video \{ display: none; \}\s*\.launch-still \{ display: block; \}/);
  assert.match(script, /prefers-reduced-motion: reduce/);
  assert.match(script, /removeAttribute\("autoplay"\)/);
  assert.match(script, /\.pause\(\)/);
  const home = await readFile(new URL("../public/web/index.html", import.meta.url), "utf8");
  const cs = await readFile(new URL("../public/web/cs/index.html", import.meta.url), "utf8");
  assert.match(home, /poster="\.\/assets\/demo-reel\.webp"/);
  assert.match(cs, /poster="\.\.\/assets\/demo-reel\.webp"/);
  assert.match(home, /<source srcset="\.\/assets\/demo-reel\.webp" type="image\/webp">/);
  assert.match(home, /<img src="\.\/assets\/demo-reel\.jpg"/);
  let videoBytes = 0;
  for (const name of ["demo-reel.mp4", "demo-reel.webm"]) {
    videoBytes += (await stat(new URL(`../public/web/assets/${name}`, import.meta.url))).size;
  }
  assert.ok(videoBytes < 1.2 * 1024 * 1024, `demo reel video is ${videoBytes} bytes`);
  const webp = (await stat(new URL("../public/web/assets/demo-reel.webp", import.meta.url))).size;
  const jpg = (await stat(new URL("../public/web/assets/demo-reel.jpg", import.meta.url))).size;
  assert.ok(webp > 0 && webp < 48000, `webp poster is ${webp} bytes`);
  assert.ok(jpg > 0 && jpg < 80 * 1024, `jpg poster is ${jpg} bytes`);
});

test("cube path walks the short way around a ring of any length", () => {
  const wrap = (index, n) => ((index % n) + n) % n;
  const stepDelta = (from, to, n) => {
    const raw = wrap(to - from, n);
    if (raw === 0) return 0;
    return raw > n / 2 ? raw - n : raw;
  };
  assert.equal(stepDelta(0, 1, 4), 1);
  assert.equal(stepDelta(0, 3, 4), -1);
  assert.equal(stepDelta(0, 2, 4), 2);
  assert.equal(stepDelta(0, 3, 8), 3);
  assert.equal(stepDelta(0, 5, 8), -3);
  assert.equal(wrap(-1, 5), 4);
});

test("site router keeps self-host on studio-only App", async () => {
  const source = await readFile(new URL("../src/site.tsx", import.meta.url), "utf8");
  assert.match(source, /return <Studio \/>/);
  assert.match(source, /lazy\(\(\) => import\("\.\/main"\)/);
  assert.doesNotMatch(source, /import \{ App \} from "\.\/main"/);
  assert.doesNotMatch(source, /MarketingSite/);
});
