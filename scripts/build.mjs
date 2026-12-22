// Builds the single-file app (index.html) from src/.
//   src/index.html   page template with /*@css*/, /*@app*/ and /*@mint*/ slots
//   src/styles.css   all styles
//   src/lib/*.js     pure ES modules (no DOM). Shared with the tests and the gallery API.
//   src/app/*.js     editor fragments, concatenated in file-name order into one scope after the libs
//   src/mint/*.js    the mint module (its own scope; talks to the editor through window.ChainPainter)
// Lib modules are inlined by stripping their import lines and export keywords, so every exported name must be
// unique across src/lib. Run: node scripts/build.mjs   (add --check to fail if index.html is out of date)
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = p => readFileSync(join(root, p), 'utf8');
const list = dir => existsSync(join(root, dir)) ? readdirSync(join(root, dir)).filter(f => f.endsWith('.js')).sort().map(f => dir + '/' + f) : [];

// Order the libs so that a module comes after the modules it imports.
function libOrder(files){
  const deps = new Map(files.map(f => [f, [...read(f).matchAll(/^import\s[^'"]*['"]\.\/([\w.-]+)['"];?\s*$/gm)].map(m => 'src/lib/' + m[1])]));
  const out = [], seen = new Set();
  const visit = (f, trail) => {
    if (seen.has(f)) return; if (trail.includes(f)) throw new Error('import cycle: ' + [...trail, f].join(' -> '));
    if (!deps.has(f)) throw new Error('unknown import ' + f + ' from ' + trail[trail.length - 1]);
    deps.get(f).forEach(d => visit(d, [...trail, f])); seen.add(f); out.push(f);
  };
  files.forEach(f => visit(f, [])); return out;
}
const inline = f => '// ── ' + f + ' ──\n' + read(f).replace(/^import\s[^\n]*\n/gm, '').replace(/^export\s+(?=(async\s+)?(function|const|let|class)\b)/gm, '').trimEnd() + '\n';
const names = src => [...src.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);

export function build(){
  const libs = libOrder(list('src/lib'));
  const seen = new Map();
  for (const f of libs) for (const n of names(read(f))){ if (seen.has(n)) throw new Error(`export "${n}" is defined in both ${seen.get(n)} and ${f}`); seen.set(n, f); }
  // Which libs each bundle needs is declared in the bundle's first fragment: // @libs a.js b.js   (default: all)
  const pick = entry => { const m = /^\/\/ @libs (.+)$/m.exec(read(entry)); if (!m) return libs; const want = new Set(); const add = f => { if (want.has(f)) return; want.add(f); [...read(f).matchAll(/^import\s[^'"]*['"]\.\/([\w.-]+)['"];?\s*$/gm)].forEach(x => add('src/lib/' + x[1])); }; m[1].trim().split(/\s+/).forEach(n => add('src/lib/' + n)); return libs.filter(f => want.has(f)); };
  const appFiles = list('src/app'), mintFiles = list('src/mint');
  const app = "(() => {\n'use strict';\n" + (appFiles.length ? pick(appFiles[0]) : []).map(inline).join('') + appFiles.map(f => read(f).trimEnd() + '\n').join('') + '})();';
  const mint = mintFiles.map(f => read(f).trimEnd()).join('\n');
  const slot = (html, tag, body) => { const k = '/*@' + tag + '*/'; if (html.split(k).length !== 2) throw new Error('template needs exactly one ' + k); return html.replace(k, () => body); };
  let html = read('src/index.html');
  html = slot(html, 'css', read('src/styles.css').trimEnd());
  html = slot(html, 'app', app);
  html = slot(html, 'mint', mint);
  return { html, app, mint };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]){
  const { html, app, mint } = build();
  if (process.argv.includes('--check')){
    if (read('index.html') !== html){ console.error('index.html is out of date: run `node scripts/build.mjs`'); process.exit(1); }
    console.log('index.html is up to date');
  } else {
    writeFileSync(join(root, 'index.html'), html);
    if (process.argv.includes('--emit')){ mkdirSync(join(root, '.build'), { recursive: true }); writeFileSync(join(root, '.build/app.js'), app); writeFileSync(join(root, '.build/mint.js'), mint); }
    console.log('index.html written (' + (html.length / 1024).toFixed(0) + ' KB)');
  }
}
