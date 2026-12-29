import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const deploy=await readFile(new URL("../.github/workflows/deploy.yml",import.meta.url),"utf8");
const sw=await readFile(new URL("../public/sw.js",import.meta.url),"utf8");
const preview=await readFile(new URL("../.github/workflows/v3-preview.yml",import.meta.url),"utf8");
const main=await readFile(new URL("../src/main.tsx",import.meta.url),"utf8");
const workspace=await readFile(new URL("../src/ui/real/V3RealWorkspace.tsx",import.meta.url),"utf8");
const classic=await readFile(new URL("../src/AppRoot.tsx",import.meta.url),"utf8");

// The published V2 route MUST remain the authoritative app while the V3
// standalone demo is attached only as an explicitly selected, verified, isolated artifact.
assert.match(deploy,/on:\s*\r?\n\s*workflow_dispatch:/);
assert.doesNotMatch(deploy,/^\s{2}(?:push|pull_request|workflow_run|schedule):/m, "Deployment must not consume Actions automatically");
assert.match(deploy,/gh run download "\$DEMO_RUN" --name v3-static-preview/);
assert.match(deploy,/i\.browserVerified\s*!==\s*true/);
assert.match(deploy,/i\.type\s*!==\s*"demo-only"/);
assert.match(deploy,/i\.sha\s*!==\s*process\.argv\[2\]/);
assert.match(deploy,/r\.head_sha!==process\.argv\[1\]/);
assert.match(deploy,/r\.head_repository\?\.full_name!==process\.argv\[2\]/);
assert.match(deploy,/r\.head_branch!=="refactor\/core-v3-architecture-20261108"/);
assert.match(deploy,/test -f "\$RUNNER_TEMP\/v3-preview\/index\.html"/);
assert.match(deploy,/mkdir -p dist\/v3-preview/);
assert.match(deploy,/Write deployment build info/);
assert.match(deploy,/Verify live deployment SHA/);
assert.match(deploy,/Verify explicitly selected V3 demo/);
assert.match(deploy,/Update deployment-status branch/);
assert.match(deploy,/if: inputs\.attach_demo_run_id != '' && inputs\.attach_demo_sha != ''/);
assert.match(deploy,/ref: \$\{\{ inputs\.expected_sha \}\}/);
assert.match(deploy,/test "\$BUILT_SHA" = "\$EXPECTED_SHA"/);
assert.match(deploy,/git push origin HEAD:refs\/heads\/deployment-status/);
assert.doesNotMatch(deploy,/git push --force|checkout --orphan|gh run list --workflow v3-preview\.yml/);

// Service Worker must not route any V3 preview subpaths through the V2
// navigation fallback or stale-while-revalidate cache.
assert.match(sw,/const previewPath = new URL\("v3-preview\/", self\.registration\.scope\)\.pathname/);
assert.match(sw,/if \(sameOrigin && url\.pathname\.startsWith\(previewPath\)\) return/);
assert.ok(sw.indexOf("if (sameOrigin && url.pathname.startsWith(previewPath)) return") <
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
assert.match(workspace,/const result=await scoped\.runtime\.synchronize\(/);
assert.match(sw,/const CACHE_NAME = "live-memory-v7"/);
console.log("V3 production routing passed: V3 home, reversible V2 editing, server writer fence, live SHA identity.");
