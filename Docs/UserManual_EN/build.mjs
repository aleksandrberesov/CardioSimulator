// Builds the manual: User Manual.md + images/ -> PDF.
// Run: node build.mjs   (needs only Node.js and Microsoft Edge or Google Chrome)
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const root = dirname(fileURLToPath(import.meta.url));
const source = join(root, 'User Manual.md');
const target = join(root, 'User Manual.pdf');
const md = readFileSync(source, 'utf8').replace(/\r\n/g, '\n');

// Head of the file between the --- lines: title, subtitle, version, edition, build, date
const front = {};
const head = md.match(/^---\n([\s\S]*?)\n---\n/);
if (head) for (const l of head[1].split('\n')) { const i = l.indexOf(':'); if (i > 0) front[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
const body = head ? md.slice(head[0].length) : md;

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const missing = [];
function pngSize(file) { const b = readFileSync(file); return [b.readUInt32BE(16), b.readUInt32BE(20)]; }
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(“[^*]+?”)\*\*/g, '<b class="ui">$1</b>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/ \((\d{1,2})\)/g, '&nbsp;($1)').replace(/\((\d{1,2})\)([.,:;]?)/g, '<span class="nb"><span class="n">$1</span>$2</span>')
    .replace(/&lt;br&gt;/g, '<br>');
}
let fig = 0; const heads = []; const ids = new Set();
function figure(m) {
  const [, alt, src, opt] = m; const file = join(root, src); fig++;
  if (!existsSync(file)) { missing.push(src); return `<figure><div class="lost">no file ${esc(src)}</div></figure>`; }
  const w = /w=(\d+)/.exec(opt || '')?.[1] ?? 100; const [pw, ph] = pngSize(file);
  return `<figure style="--w:${w}%"><img src="${src.split('/').map(encodeURIComponent).join('/')}" width="${pw}" height="${ph}" alt="${esc(alt).replace(/"/g, '&quot;')}"><figcaption><b>Fig. ${fig}.</b> ${inline(alt)}</figcaption></figure>`;
}
const reImg = /^!\[(.*)\]\(([^)]+)\)(?:\{([^}]*)\})?\s*$/;
function blocks(lines) {
  let out = '', i = 0;
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (!l.trim()) { i++; continue; }
    if (/^<!--\s*pagebreak\s*-->/.test(l)) { out += '<div class="pb"></div>'; i++; continue; }
    if (/^<!--/.test(l)) { while (i < lines.length && !lines[i].includes('-->')) i++; i++; continue; }
    if (/^<a id="[^"]+"><\/a>\s*$/.test(l)) { i++; continue; }
    if ((m = /^(#{1,4})\s+(.*?)\s*$/.exec(l))) {
      const n = m[1].length, text = m[2];
      const prev = /^<a id="([^"]+)"><\/a>\s*$/.exec(lines[i - 1] || '');
      const id = prev ? prev[1] : `h${heads.length}`;
      if (ids.has(id)) throw new Error('Duplicate anchor: ' + id); ids.add(id);
      heads.push({ n, id, text }); out += `<h${n} id="${id}">${inline(text)}</h${n}>`; i++; continue;
    }
    if ((m = reImg.exec(l))) { out += figure(m); i++; continue; }
    if (/^\|/.test(l)) {
      const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
      const h = cells(rows[0]);
      out += `<table class="c${h.length}${h[0] === 'No.' ? " num" : ""}"><thead><tr>${h.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>` +
        rows.slice(2).map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') + '</tbody></table>'; continue;
    }
    if (/^>/.test(l)) {
      const q = []; while (i < lines.length && /^>/.test(lines[i])) q.push(lines[i++].replace(/^> ?/, ''));
      const k = /^\[!(\w+)\]\s*$/.exec(q[0]); const kind = (k ? k[1] : 'NOTE').toLowerCase(); if (k) q.shift();
      const label = { tip: 'Tip', warning: 'Warning', important: 'Important', note: 'Note' }[kind] ?? 'Note';
      out += `<aside class="${kind}"><div class="lab">${label}</div>${blocks(q)}</aside>`; continue;
    }
    if ((m = /^(\d+)\.\s+|^[-*]\s+/.exec(l))) {
      const ol = !!m[1], start = m[1]; const items = [];
      const re = ol ? /^\d+\.\s+/ : /^[-*]\s+/;
      while (i < lines.length && re.test(lines[i])) {
        const ind = re.exec(lines[i])[0].length; const it = [lines[i++].slice(ind)];
        while (i < lines.length && (/^\s{2,}/.test(lines[i]) || (!lines[i].trim() && /^\s{2,}\S/.test(lines[i + 1] || '')))) it.push(lines[i++].replace(/^ {2,4}/, ''));
        items.push(it);
        let j = i; while (j < lines.length && !lines[j].trim()) j++; if (re.test(lines[j] || '')) i = j;
      }
      const one = it => { const b = blocks(it); return b.replace(/^<p>([\s\S]*?)<\/p>/, '<div class="t">$1</div>'); };
      out += ol ? `<ol start="${start}" style="counter-reset:s ${start - 1}">${items.map(x => `<li>${one(x)}</li>`).join('')}</ol>` : `<ul>${items.map(x => `<li>${one(x)}</li>`).join('')}</ul>`; continue;
    }
    const p = []; while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\||>|<!--|!\[|\d+\.\s|[-*]\s)/.test(lines[i])) p.push(lines[i++]);
    if (!p.length) { p.push(lines[i++]); }
    out += `<p>${inline(p.join(' '))}</p>`;
  }
  return out;
}
const content = blocks(body.split('\n'));
for (const m of content.matchAll(/href="#([^"]+)"/g)) if (!ids.has(m[1])) missing.push('link #' + m[1]);

const css = readFileSync(join(root, 'style.css'), 'utf8').replace(/%VERSION%/g, front.version ?? '');
const page = pages => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(front.title)} — ${esc(front.subtitle)}</title><style>${css}</style></head><body>
<section class="cover"><div class="brand">${esc(front.title)}</div><div class="ttl">${esc(front.subtitle)}</div>${existsSync(join(root, 'images/cover.png')) ? '<img src="images/cover.png" alt="">' : ''}
<table class="ver"><tr><td>App version</td><td>${esc(front.version)}</td></tr><tr><td>Build date</td><td>${esc(new Date(front.build + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }))}</td></tr><tr><td>Edition</td><td>${esc(front.edition)}</td></tr><tr><td>Manual date</td><td>${esc(front.date)}</td></tr></table></section>
<section class="toc"><div class="toch">Contents</div>${heads.filter(h => h.n <= 2).map(h => `<a class="l${h.n}" href="#${h.id}"><span>${inline(h.text)}</span><i></i><em>${pages?.[h.id] ?? '00'}</em></a>`).join('')}</section>
<main>${content}</main></body></html>`;

const browser = [process.env.BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
if (!browser) throw new Error('Microsoft Edge or Google Chrome not found. Give its path in the BROWSER variable.');
const html = join(root, '.build.html');
function print(pages, out) {
  writeFileSync(html, page(pages)); const prof = mkdtempSync(join(tmpdir(), 'manual-'));
  try { execFileSync(browser, ['--headless=new', '--disable-gpu', '--no-first-run', `--user-data-dir=${prof}`, '--allow-file-access-from-files', '--no-pdf-header-footer', '--generate-pdf-document-outline', `--print-to-pdf=${out}`, pathToFileURL(html).href], { stdio: 'ignore', timeout: 240000 }); }
  finally { try { rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { } }
}
// Page numbers for the contents come from the bookmarks of the finished PDF (second pass).
function readPages(file) {
  const s = readFileSync(file).toString('latin1'); const objs = new Map();
  for (const m of s.matchAll(/(?:^|[\r\n])(\d+) 0 obj\s*([\s\S]*?)endobj/g)) objs.set(m[1], m[2].split('stream')[0]);
  const order = []; const walk = n => { const o = objs.get(n) ?? ''; const k = /\/Kids\s*\[([^\]]*)\]/.exec(o); if (k) for (const r of k[1].matchAll(/(\d+) 0 R/g)) walk(r[1]); else order.push(n); };
  const cat = [...objs.values()].find(o => /\/Type\s*\/Catalog/.test(o)); walk(/\/Pages (\d+) 0 R/.exec(cat)[1]);
  const list = []; const tree = n => { while (n) { const o = objs.get(n); const d = /\/Dest\s*\[\s*(\d+) 0 R/.exec(o) ?? /\/D\s*\[\s*(\d+) 0 R/.exec(o); if (/\/Title/.test(o)) list.push(d ? order.indexOf(d[1]) + 1 : 0); const f = /\/First (\d+) 0 R/.exec(o); if (f) tree(f[1]); n = /\/Next (\d+) 0 R/.exec(o)?.[1]; } };
  const ol = /\/Outlines (\d+) 0 R/.exec(cat); if (ol) tree(/\/First (\d+) 0 R/.exec(objs.get(ol[1]))?.[1]);
  return { list, total: order.length };
}
const draft = join(tmpdir(), `manual-${process.pid}.pdf`);
print(null, draft); const a = readPages(draft);
if (a.list.length !== heads.length) console.warn(`${a.list.length} bookmarks, ${heads.length} headings: page numbers may be wrong`);
const map = {}; heads.forEach((h, i) => map[h.id] = a.list[i]);
print(map, target); const b = readPages(target);
if (JSON.stringify(a.list) !== JSON.stringify(b.list)) console.warn('Page numbers moved between the passes');
rmSync(draft, { force: true }); if (!process.argv.includes('--keep-html')) rmSync(html, { force: true });
if (missing.length) console.warn('Not found:\n  ' + [...new Set(missing)].join('\n  '));
console.log(`Done: ${target}\n${b.total} pages, ${fig} figures, ${(statSync(target).size / 1048576).toFixed(1)} MB`);
