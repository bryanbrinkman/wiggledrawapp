// The gallery's SVG gate: genuine exports pass unchanged, everything else is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeSVG, SVG_MAX_BYTES } from '../../api/_lib/sanitize.js';
import { keccakHex, namehash } from '../../api/_lib/keccak.js';
import { buildSVG } from '../../src/lib/svg.js';
import { framePaths } from '../../src/lib/path.js';
import { cleanProject } from '../../src/lib/doc.js';
import { symMatrices } from '../../src/lib/symmetry.js';
import { ROOT } from '../helpers.mjs';

const dir = join(ROOT, 'tests/fixtures'), goldens = readdirSync(dir).filter(f => /^golden-.*\.svg$/.test(f));
const layerAmp = (L, d) => L.amp === undefined ? d.amp : L.amp;
const exportOf = doc => { const d = cleanProject(doc); return buildSVG(d, (st, L) => framePaths(st, st.j, layerAmp(L, d), d.seed, d.frames)); };
const BASE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" fill="none" stroke-linecap="round" stroke-linejoin="round"><rect width="512" height="512" fill="#fbfaf3"/>';
const wrap = inner => BASE + inner + '</svg>';

test('every genuine export passes and comes back byte for byte', () => {
  assert.ok(goldens.length >= 5);
  for (const f of goldens){
    const svg = readFileSync(join(dir, f), 'utf8'), r = sanitizeSVG(svg);
    assert.equal(r.ok, true, f + ': ' + r.reason); assert.equal(r.svg, svg, f); assert.equal(r.w, 512);
  }
  assert.equal(sanitizeSVG(readFileSync(join(dir, 'golden-still.svg'), 'utf8')).animated, false);
  assert.equal(sanitizeSVG(readFileSync(join(dir, 'golden-basic.svg'), 'utf8')).animated, true);
});

test('exports using every feature pass: symmetry copies, pressure, glitch, opacity, erasers, frames', () => {
  const pts = [[100, 100], [180, 140], [260, 120], [300, 200]];
  const doc = { app: 'chainpainter', v: 3, name: 't', desc: '', w: 512, h: 512, bg: '#fbfaf3', amp: 2, fps: 8, frames: 3, seed: 7, anim: true, cur: 0, layers: [
    { name: 'a', visible: true, glitch: true, opacity: 0.4, strokes: [
      { color: '#ff2a2a', size: 6, pts, j: 1, sym: symMatrices({ mode: 'kaleido', n: 6, cx: 256, cy: 256 }) },
      { color: '#161616', size: 10, pts, pw: [0.3, 1.2, 1.7, 0.5], j: 2, f: 1 },
      { color: '#161616', size: 12, pts: [[90, 90], [300, 220]], erase: true, j: 3 },
      { color: '#1f6bff', size: 2, fill: true, pts: [[50, 50], [200, 60], [120, 200]], holes: [[[90, 80], [130, 80], [110, 120]]], j: 4, sym: symMatrices({ mode: 'radial', n: 16, cx: 200, cy: 300 }) },
      { color: '#161616', size: 4, pts: [[10, 10], [400, 10], [400, 300], [10, 300]], closed: true, sharp: true, j: 5, f: 2 } ] },
    { name: 'b', visible: true, amp: 0, strokes: [{ color: '#00aa55', size: 3, pts, j: 6 }] } ] };
  const svg = exportOf(doc), r = sanitizeSVG(svg);
  assert.equal(r.ok, true, r.reason); assert.equal(r.svg, svg); assert.equal(r.animated, true);
  for (const needle of ['<use href="#s', 'filter="url(#gr)"', '<mask id="m1f0', 'clip-path="url(#c1b', 'opacity=".4"', 'fill-rule="evenodd"', '<animate ']) assert.ok(svg.includes(needle), 'fixture exercises ' + needle);
});

test('active content and anything outside the format is refused', () => {
  const bad = {
    script: wrap('<script>alert(1)</script>'), scriptTag: wrap('<script href="https://evil.example/x.js"/>'),
    handler: wrap('<g onload="alert(1)"><path d="M0 0"/></g>'), handlerOnSvg: BASE.replace('<svg ', '<svg onload="alert(1)" ') + '</svg>',
    foreignObject: wrap('<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><iframe src="https://evil.example"/></body></foreignObject>'),
    style: wrap('<style>*{background:url(https://evil.example/t.gif)}</style>'), styleAttr: wrap('<path d="M0 0" style="fill:url(https://evil.example)"/>'),
    image: wrap('<image href="https://evil.example/pixel.png"/>'), anchor: wrap('<a href="javascript:alert(1)"><path d="M0 0"/></a>'),
    externalUse: wrap('<use href="https://evil.example/a.svg#x"/>'), dataUse: wrap('<use href="data:image/svg+xml;base64,AAAA#x"/>'), xlink: wrap('<use xlink:href="#a"/>'),
    externalPaint: wrap('<g fill="url(https://evil.example/#p)"><path d="M0 0"/></g>'), externalMask: wrap('<g mask="url(https://evil.example/m.svg#m)"><path d="M0 0"/></g>'),
    jsHrefAnimate: wrap('<g><animate attributeName="href" values="javascript:alert(1)" dur="1s" calcMode="discrete" repeatCount="indefinite"/></g>'),
    set: wrap('<set attributeName="onmouseover" to="alert(1)"/>'), text: wrap('<text>hello</text>'), looseText: wrap('hello'),
    comment: wrap('<!-- x -->'), cdata: wrap('<![CDATA[<script>]]>'), entity: wrap('<path d="&#x4d;0 0"/>'),
    doctype: '<!DOCTYPE svg [<!ENTITY x "y">]>' + wrap(''), pi: '<?xml version="1.0"?>' + wrap(''), leading: ' ' + wrap(''), trailing: wrap('') + '<script/>', twoRoots: wrap('') + wrap(''),
    singleQuotes: wrap("<path d='M0 0'/>"), unquoted: wrap('<path d=M0/>'), dupAttr: wrap('<path d="M0 0" d="M1 1"/>'), unclosed: BASE + '<g>', mismatched: wrap('<g></defs>'),
    wrongNs: BASE.replace('http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xhtml') + '</svg>', html: '<html><body><script>alert(1)</script></body></html>',
    notSvg: 'GIF89a', empty: '', pathJs: wrap('<path d="M0 0);alert(1"/>'), colourExpr: wrap('<g stroke="red;background:url(x)"><path d="M0 0"/></g>'),
    missingRef: wrap('<use href="#nope"/>'), useNonGroup: wrap('<defs><mask id="m"><rect width="1" height="1" fill="#fff"/></mask></defs><use href="#m"/>'),
    selfUse: wrap('<g id="a"><use href="#a"/></g>'), loop: wrap('<g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g>'), dupId: wrap('<g id="a"></g><g id="a"></g>'),
    animateOther: wrap('<g><animate attributeName="d" values="inline;none" dur="1s" calcMode="discrete" repeatCount="indefinite"/></g>'),
    hugeCanvas: BASE.replace('viewBox="0 0 512 512"', 'viewBox="0 0 99999 512"') + '</svg>', offsetViewBox: BASE.replace('viewBox="0 0 512 512"', 'viewBox="5 5 512 512"') + '</svg>',
    nul: wrap('<path d="M0 0\u0000"/>'), backslash: wrap('<g id="a\\"></g>'), upperTag: wrap('<SCRIPT>x</SCRIPT>'), nsTag: wrap('<svg:script/>'),
  };
  for (const [name, svg] of Object.entries(bad)){ const r = sanitizeSVG(svg); assert.equal(r.ok, false, name + ' must be refused'); assert.equal(typeof r.reason, 'string'); assert.equal(r.svg, undefined); }
  for (const v of [null, undefined, 42, {}, ['<svg ']]) assert.equal(sanitizeSVG(v).ok, false);
});

test('size bombs are refused: oversized files, deep nesting, and copies of copies', () => {
  assert.equal(sanitizeSVG(wrap('<path d="' + 'M0 0'.repeat(SVG_MAX_BYTES / 4) + '"/>')).reason, 'too large');
  assert.equal(sanitizeSVG(wrap('<g>'.repeat(60) + '</g>'.repeat(60))).reason, 'nested too deeply');
  // 12 levels, each holding ten copies of the level below: 10^12 shapes from a few hundred bytes
  let bomb = '<g id="l0"><path d="M0 0l9 9"/></g>';
  for (let i = 1; i <= 12; i++) bomb += `<g id="l${i}">` + `<use href="#l${i - 1}"/>`.repeat(10) + '</g>';
  assert.equal(sanitizeSVG(wrap(bomb)).reason, 'too many copies');
  // while honest nesting of the same shape (what the symmetry brush writes) is fine
  let ok = '<g id="l0"><path d="M0 0l9 9"/></g>'; for (let i = 1; i <= 4; i++) ok += `<g id="l${i}">` + `<use href="#l${i - 1}"/>`.repeat(4) + '</g>';
  assert.equal(sanitizeSVG(wrap(ok)).ok, true);
});

test('keccak-256 and ENS name hashes match the published values', () => {
  assert.equal(keccakHex(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(keccakHex('abc'), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  assert.equal(keccakHex('Transfer(address,address,uint256)'), '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
  assert.equal(keccakHex('a'.repeat(200)).length, 66);
  assert.equal(namehash(''), '0x' + '0'.repeat(64));
  assert.equal(namehash('eth'), '0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae');
  assert.equal(namehash('foo.eth'), '0xde9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f');
});
