import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// Measured reduction metrics for the Phase 3 pass. Read-only: it reports the
// shape of the browser asset tree so merges can be justified by numbers rather
// than by speculation. Usage: node tools/reduction-metrics.mjs [assets-dir]

const root = path.resolve(process.argv[2] || "app/src/main/assets");
const walk = dir => fs.readdirSync(dir, {withFileTypes: true}).flatMap(ent => {
  const p = path.join(dir, ent.name);
  return ent.isDirectory() ? walk(p) : [p];
});
const files = walk(root).filter(f => /\.(js|html|css)$/.test(f));
const rel = f => path.relative(root, f).replaceAll("\\", "/");
const text = f => fs.readFileSync(f, "utf8");
const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
const lines = files.reduce((n, f) => n + text(f).split("\n").length, 0);
const byExt = ext => files.filter(f => f.endsWith(ext));

const groups = new Map();
for (const f of files) {
  if (!fs.statSync(f).size) continue;
  const hash = crypto.createHash("sha256").update(text(f)).digest("hex").slice(0, 16);
  if (!groups.has(hash)) groups.set(hash, []);
  groups.get(hash).push(f);
}
const duplicates = [...groups.values()].filter(g => g.length > 1);

const tokens = f => new Set(text(f).split(/\s+/).filter(Boolean));
function jaccard(a, b) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let hit = 0;
  for (const t of small) if (large.has(t)) hit++;
  return hit / (a.size + b.size - hit || 1);
}
const near = [];
const css = byExt(".css");
for (let i = 0; i < css.length; i++) {
  for (let j = i + 1; j < css.length; j++) {
    const score = jaccard(tokens(css[i]), tokens(css[j]));
    if (score >= 0.9) near.push({score, a: rel(css[i]), b: rel(css[j])});
  }
}
near.sort((x, y) => y.score - x.score);

const controlCss = fs.readdirSync(path.join(root, "controls")).filter(f => f.endsWith(".css")).map(f => path.join(root, "controls", f));
let controlMax = {score: 0, a: "", b: ""};
for (let i = 0; i < controlCss.length; i++) {
  for (let j = i + 1; j < controlCss.length; j++) {
    const score = jaccard(tokens(controlCss[i]), tokens(controlCss[j]));
    if (score > controlMax.score) controlMax = {score, a: rel(controlCss[i]), b: rel(controlCss[j])};
  }
}

const bootstraps = byExt(".html").filter(f => /PerformanceKeyboard/.test(text(f)));

console.log(`root: ${root}`);
console.log(`files: ${files.length} (html ${byExt(".html").length}, js ${byExt(".js").length}, css ${byExt(".css").length})`);
console.log(`bytes: ${bytes}`);
console.log(`lines: ${lines}`);
console.log(`identical-content groups: ${duplicates.length} (files involved ${duplicates.reduce((n, g) => n + g.length, 0)})`);
for (const g of duplicates.slice(0, 8)) console.log(`  x${g.length}: ${g.map(rel).join(", ")}`);
console.log(`near-identical CSS pairs (>=0.90 token overlap): ${near.length}`);
for (const p of near.slice(0, 8)) console.log(`  ${p.score.toFixed(3)} ${p.a} ~ ${p.b}`);
console.log(`controls/*.css: ${controlCss.length} files, ${controlCss.reduce((n, f) => n + fs.statSync(f).size, 0)} bytes, closest pair ${controlMax.score.toFixed(3)} (${controlMax.a} ~ ${controlMax.b})`);
console.log(`pages still carrying the inline performance-keyboard bootstrap: ${bootstraps.length}`);
