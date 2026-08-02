/**
 * Turn the single-file Vite build into an Artifact-ready fragment.
 *
 * The Artifact renderer wraps whatever it is given in its own
 * <!doctype html><head>…</head><body> skeleton, so shipping a full document
 * would nest one document inside another. This lifts the <title>, the inlined
 * <style> blocks and the body contents out of the built page and concatenates
 * them into a single fragment.
 *
 * Everything is already inlined by vite-plugin-singlefile, so the result loads
 * nothing from the network — which is mandatory: an Artifact runs under a CSP
 * that blocks every external host.
 */

import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(here, '../dist-single/index.html');
const out = resolve(here, '../../dist/cardguard-artifact.html');

const html = readFileSync(src, 'utf8');

const pick = (re) => {
  const m = html.match(re);
  return m ? m[1] : '';
};

const title = pick(/<title>([\s\S]*?)<\/title>/i) || 'CardGuard';
const head = pick(/<head[^>]*>([\s\S]*?)<\/head>/i);
const body = pick(/<body[^>]*>([\s\S]*?)<\/body>/i);

// Keep only the inlined style/script from <head>; drop <meta charset> and the
// viewport tag, which the wrapper supplies itself.
const headAssets = [...head.matchAll(/<(style|script)\b[\s\S]*?<\/\1>/gi)].map((m) => m[0]).join('\n');

const fragment = `<title>${title}</title>\n${headAssets}\n${body.trim()}\n`;

writeFileSync(out, fragment);

const kb = (statSync(out).size / 1024).toFixed(0);
console.log(`artifact fragment → ${out}  (${kb} KB, fully self-contained)`);
