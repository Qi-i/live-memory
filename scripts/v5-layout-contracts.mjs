import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const [appRoot, archiveCss, bannerCss, studio, studioCss, main, visualAudit, qidesign, qidesignApp, theme, archive] = await Promise.all([
  readFile("src/AppRoot.tsx", "utf8"),
  readFile("src/archive.css", "utf8"),
  readFile("src/archiveBanner.css", "utf8"),
  readFile("src/shareStudio.tsx", "utf8"),
  readFile("src/shareStudio.css", "utf8"),
  readFile("src/main.tsx", "utf8"),
  readFile("scripts/visual-audit.mjs", "utf8"),
  readFile("src/qidesign-v2.web.css", "utf8"),
  readFile("src/qidesign-v2.app.css", "utf8"),
  readFile("src/experience.tsx", "utf8"),
  readFile("src/archive.tsx", "utf8"),
]);

assert.match(appRoot, /useState<ShareFormat>\("adaptive-landscape"\)/, "Share studio should open in smart landscape format");
assert.match((await readFile("src/archive.tsx", "utf8")), /<h2>把现场，留在时间里<\/h2>/, "Archive heading must be visible semantic text");
assert.match(bannerCss, /white-space:\s*nowrap/);
assert.match(bannerCss, /archive-highlight-card-4,[\s\S]*display:\s*none/);
assert.match(studio, /function partitionByAspect/);
assert.match(studio, /function buildWallFillSlots/);
assert.match(studio, /function buildWeightedMosaic/);
assert.match(studio, /isLandscapeFormat\(spec\.format\)/);
assert.match(studio, /featuredIds/);
assert.match(studio, /contentResolutionScale/);
assert.doesNotMatch(studio, /const scaledWidth = area\.width \* scale/, "Magazine must not collapse the whole composition into a narrow centered strip");
assert.match(archiveCss, /archive-wallet-grid[\s\S]*minmax\(560px, 1fr\)/);
assert.match(bannerCss, /archive-wallet-grid[\s\S]*minmax\(540px, 1fr\)/);
assert.match(studio, /useLayoutEffect\(\(\) => \{[\s\S]*setManualScale\(null\);[\s\S]*recalculateFit\(\);/, "Format changes must fit the preview before paint");
assert.match(studio, /ResizeObserver/);
assert.match(studio, /drawCover/);
assert.doesNotMatch(studio, /function centerSlots/, "Unused layout helpers must not remain in production code");
assert.match(studioCss, /share-preview-area\.is-long \{ overflow-x:\s*hidden; overflow-y:\s*auto;/);
assert.match(studioCss, /share-poster-foreground[\s\S]*object-fit:\s*cover/);
assert.match(visualAudit, /hasText:\s*"竖版 3:4"/);
assert.match(visualAudit, /viewportRect\.bottom <= areaRect\.bottom \+ 2/);
assert.match(visualAudit, /Mobile share wall/);
assert.doesNotMatch(main, /shareStudioRefinement\.css/);
assert.match(appRoot, /import "\.\/qidesign-v2\.web\.css";/);
assert.match(appRoot, /import "\.\/qidesign-v2\.app\.css";/);
assert.match(theme, /root\.dataset\.theme = appearance/);
assert.match(qidesign, /--qd-accent:\s*#d97706/i);
assert.match(qidesign, /--qd-accent:\s*#fbbf24/i);
assert.match(qidesign, /prefers-reduced-transparency:\s*reduce/);
assert.match(qidesignApp, /--experience-canvas:\s*var\(--qd-canvas\)/);
assert.match(qidesignApp, /archive-command[\s\S]*var\(--qd-surface-l2-pill\)/);
assert.match(qidesignApp, /archive-poster-card[\s\S]*var\(--poster-ambient/);
assert.match(qidesignApp, /prefers-reduced-motion:\s*reduce/);
assert.match(qidesignApp, /prefers-reduced-transparency:\s*reduce/);
assert.match(qidesignApp, /font-variant-numeric:\s*tabular-nums/);
assert.match(qidesignApp, /width:\s*min\(calc\(100% - 24px\), 1120px\)/);
assert.match(qidesignApp, /experience-mobile-nav\s*\{\s*display:\s*grid/);
assert.match(archive, /--poster-ambient":\s*record\.colors\[0\]/);
assert.match(theme, /aria-label=\{itemMeta\.label\}/);

console.log("V5 layout contracts passed.");
