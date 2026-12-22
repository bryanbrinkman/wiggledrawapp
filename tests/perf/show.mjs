// Prints one or two perf result files side by side. Usage: node tests/perf/show.mjs before.json [after.json]
import { readFileSync } from 'node:fs';
const files = process.argv.slice(2).map(f => JSON.parse(readFileSync(f, 'utf8')));
const f = s => !s ? 'n/a' : `${s.median} (p95 ${s.p95})`;
for (const name of Object.keys(files[0].cases)){
  console.log(name);
  for (const d of files){ const v = d.cases[name]; if (!v) continue;
    console.log(`  ${d.label.padEnd(28)} svg ${(v.svgBytes / 1024).toFixed(0)} KB | load ${v.loadMs} ms | frame ${f(v.playbackFrameMs)} ms | export ${f(v.exportMs)} ms | down ${f(v.pointerdownMs)} | move ${f(v.pointermoveMs)} | up ${f(v.pointerupMs)} | heap ${v.heapMB} MB`); }
}
