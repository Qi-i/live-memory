import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const deploy=await readFile(new URL("../.github/workflows/deploy.yml",import.meta.url),"utf8");
const sw=await readFile(new URL("../public/sw.js",import.meta.url),"utf8");
const preview=await readFile(new URL("../.github/workflows/v3-preview.yml",import.meta.url),"utf8");
const main=await readFile(new URL("../src/main.tsx",import.meta.url),"utf8");
const workspace=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
const classic=await readFile(new URL("../src/AppRoot.tsx",import.meta.url),"utf8");

// The published V2 route MUST remain the authoritative app while the V3
// standalone demo is attached as a verified, isolated artifact.
assert.match(deploy,/on:\s*\r?\n\s*workflow_dispatch:/);
assert.doesNotMatch(deploy,/^\s{2}(?:push|pull_request|workflow_run|schedule):/m, "Deployment must not consume Actions automatically");
assert.match(deploy,/gh run download "\$source_run" --name v3-static-preview/);
assert.match(deploy,/info\.browserVerified !== true/);
assert.match(deploy,/info\.type !== "demo-only"/);
assert.match(deploy,/manifest\.sha !== process\.argv\[2\]/);
assert.match(deploy,/test -f "\$RUNNER_TEMP\/v3-preview\/index\.html"/);
assert.match(deploy,/mkdir -p dist\/v3-preview/);
assert.match(deploy,/Write deployment build info/);
assert.match(deploy,/Verify live deployment SHA/);
assert.match(deploy,/Verify independently published V3 demo/);
assert.match(deploy,/Update deployment-status branch/);

// Service Worker must not route any V3 preview subpaths through the V2
// navigation fallback or stale-while-revalidate cache.
assert.match(sw,/const previewPath = new URL\("v3-preview\/", self\.registration\.scope\)\.pathname/);
assert.match(sw,/const betaPath = new URL\("v3-beta\/", self\.registration\.scope\)\.pathname/);
assert.match(sw,/if \(sameOrigin && \[previewPath, betaPath\]\.some/);
assert.ok(sw.indexOf("if (sameOrigin && [previewPath, betaPath].some") <
  sw.indexOf('if (request.mode === "navigate")'),
  "Preview bypass must come BEFORE V2 navigation caching");
assert.match(preview,/browserVerified=true/);
assert.match(preview,/name: v3-static-preview/);

// Never pass V2 production credentials to the separately packaged demo.
assert.doesNotMatch(preview,/VITE_ACCOUNT_SUPABASE_URL|VITE_ACCOUNT_SUPABASE_ANON_KEY/);
// Production V3 is the default UI, but does not turn on V3 cloud writers.
assert.match(deploy,/VITE_V3_PRODUCTION: "1"/);
assert.match(deploy,/"app":"v3-main-safe"/);
assert.match(deploy,/info\.app === "v3-main-safe"/);
assert.match(main,/const v3Production = import\.meta\.env\.VITE_V3_PRODUCTION === "1"/);
assert.match(main,/const classicMode = v3Production &&/);
assert.match(main,/\(v3Production && !classicMode\)/);
assert.match(workspace,/url\.searchParams\.set\("v2-classic", "1"\)/);
assert.match(classic,/url\.searchParams\.delete\("v2-classic"\)/);
assert.match(workspace,/writerMode\(\)!=="v3"/);
assert.match(sw,/const CACHE_NAME = "live-memory-v7"/);
console.log("V3 production routing passed: V3 home, reversible V2 editing, server writer fence, live SHA identity.");

/* Execute the actual parent worker in a controlled worker-like environment.
 * A fresh beta visit may still be controlled by the parent registration. */
const scope = "https://example.test/live-memory/";
const handlers = new Map();
let cacheOpens = 0;
const cache = { match: async () => undefined, put: async () => undefined };
vm.runInNewContext(sw, {
  URL,
  self: {
    location: { origin: new URL(scope).origin },
    registration: { scope },
    addEventListener: (name, handler) => handlers.set(name, handler),
  },
  caches: { open: async () => { cacheOpens++; return cache; } },
  fetch: async () => new Response("synthetic"),
});
for (const path of ["v3-beta", "v3-beta/", "v3-beta/index.html?next=1",
  "v3-beta/assets/app.js", "v3-beta/beta-sw.js", "v3-preview",
  "v3-preview/", "v3-preview/assets/demo.js"]) {
  for (const mode of ["navigate", "cors"]) {
    handlers.get("fetch")({
      request: { method: "GET", url: new URL(path, scope).href, mode },
      respondWith: () => assert.fail("parent intercepted " + path),
      waitUntil: () => assert.fail("parent updated cache for " + path),
    });
  }
}
assert.equal(cacheOpens, 0, "child paths must not open the parent cache");
for (const path of ["", "assets/main.js", "v3-beta-old/index.html"]) {
  let result;
  handlers.get("fetch")({
    request: { method: "GET", url: new URL(path, scope).href, mode: "navigate" },
    respondWith: promise => { result = promise; },
    waitUntil: () => undefined,
  });
  assert.ok(result, "production path must retain its existing offline handler: " + path);
  await result;
}
assert.equal(cacheOpens, 3);

for (const workflow of ["v3-beta-build.yml", "v3-beta-publish.yml", "v3-preview.yml"]) {
  const source = await readFile(new URL("../.github/workflows/" + workflow, import.meta.url), "utf8");
  assert.match(source, /npm ci/);
  assert.match(source, /npx --no-install playwright install --with-deps chromium/);
  assert.doesNotMatch(source, /npm install --no-save/);
}
const betaPublish = await readFile(new URL("../.github/workflows/v3-beta-publish.yml", import.meta.url), "utf8");
assert.match(betaPublish, /replace_root_with_v2:[\s\S]*?type: boolean\s+default: false/);
assert.match(betaPublish, /if: inputs\.replace_root_with_v2 == true/);
assert.match(deploy, /github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'/);
assert.match(deploy, /ref: \$\{\{ github\.sha \}\}/);
console.log("Parent worker isolation and explicit publication contracts passed.");
