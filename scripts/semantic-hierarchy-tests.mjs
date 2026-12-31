import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const css = read("src/ui/semanticLabels.css");
const luminance = hex => {
  const linear = (offset) => {
    const rgb = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return rgb <= .04045 ? rgb / 12.92 : ((rgb + .055) / 1.055) ** 2.4;
  };
  return .2126 * linear(1) + .7152 * linear(3) + .0722 * linear(5);
};
const tokens = css.matchAll(/--lm-label-(\w+)-ink: (#[0-9a-f]{6}); --lm-label-\1-surface: (#[0-9a-f]{6});/g);
let min = Infinity;
const countByTone = new Map();
for (const [, tone, ink, paper] of tokens) {
  const high = Math.max(luminance(ink), luminance(paper));
  const low = Math.min(luminance(ink), luminance(paper));
  const contrast = (high + .05) / (low + .05);
  assert.ok(contrast >= 4.5, tone + " must be legible in its theme");
  min = Math.min(min, contrast);
  countByTone.set(tone, (countByTone.get(tone) ?? 0) + 1);
}
assert.equal(countByTone.size, 5);
assert.ok([...countByTone.values()].every(count => count === 2));
assert.match(css, /forced-colors: active/);

const label = read("src/ui/SemanticLabel.tsx");
assert.match(label, /watched: "positive"/);
assert.match(label, /planned: "accent"/);
assert.match(label, /wish: "neutral"/);
assert.match(label, /\{statusLabels\[status\]\}/, "Do not encode meaning only in color");
const editor = read("src/overlays.tsx");
assert.doesNotMatch(editor, /所有内容保存在你的私人档案中|先记录这场演出的基本信息/);
assert.match(editor, /isDirty&&<small role="status"><SemanticLabel tone="attention">修改未保存/);
assert.match(editor, /role="alert">\{saveError\}/);
const settings = read("src/ui/real/V3RealWorkspace.tsx");
assert.match(settings, /profileUnsynced&&.*tone="attention">设置尚未上传/);
assert.match(settings, /restorePreview&&restorePreview\.scope===actualScope/);
assert.match(settings, /只补齐缺失档案，不覆盖已有记录/);
assert.match(read("src/TicketWatchPage.tsx"), /不自动查公告、推送或下单/);
assert.match(read("src/shareStudio.tsx"), /在分享图中显示座位和票价/);
console.log("Semantic status and contextual copy verified; 10 theme contrast pairs, minimum " + min.toFixed(2) + ":1.");
