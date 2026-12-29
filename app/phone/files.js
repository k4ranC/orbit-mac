// The files the phone can load: this list and nothing else. No path from a request ever reaches the disk.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', webmanifest: 'application/manifest+json', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf' };
// address → file, inside the interface's folder (src/)
const MAP = {
  '/': 'phone/index.html',
  '/phone.css': 'phone/phone.css', '/manifest.webmanifest': 'phone/manifest.webmanifest', '/sw.js': 'phone/sw.js',
  '/app.js': 'phone/app.js', '/net.js': 'phone/net.js', '/ui.js': 'phone/ui.js', '/format.js': 'phone/format.js', '/pair.js': 'phone/pair.js',
  '/today.js': 'phone/today.js', '/chat.js': 'phone/chat.js', '/tasks.js': 'phone/tasks.js', '/mail.js': 'phone/mail.js', '/more.js': 'phone/more.js',
  '/voice.js': 'phone/voice.js', '/pcm.js': 'phone/pcm.js', // the live voice
  '/bridge.js': 'phone/bridge.js', // rich.js imports ./bridge.js: here that is the phone's own small one
  '/rich.js': 'rich.js', '/drawing.js': 'drawing.js', '/bare-math.js': 'bare-math.js', '/icons.js': 'icons.js', '/style.css': 'style.css',
  '/vendor/katex/katex.min.css': 'vendor/katex/katex.min.css', '/vendor/katex/katex.min.js': 'vendor/katex/katex.min.js',
  '/vendor/mermaid/mermaid.min.js': 'vendor/mermaid/mermaid.min.js',
};
const FONT = /^\/vendor\/katex\/fonts\/(KaTeX_[A-Za-z0-9]+-[A-Za-z]+\.(?:woff2|woff|ttf))$/;

function fileFor(url) {
  if (Object.hasOwn(MAP, url)) return MAP[url];
  const font = FONT.exec(url);
  return font ? `vendor/katex/fonts/${font[1]}` : null;
}

// dir(): the interface's folder now (it moves if Orbit falls back to its bundled copy)
// icon(size): Orbit's icon as a PNG, cut to its edges (the Home Screen rounds the corners itself)
function createFiles({ dir, icon = () => null }) {
  const zipped = new Map(); // file → { tag, body }
  async function serve(url, req, res, headers) {
    const size = /^\/icon-(180|192|512)\.png$/.exec(url)?.[1];
    if (size) {
      const png = icon(+size);
      if (png) { res.writeHead(200, { ...headers, 'content-type': 'image/png', 'content-length': png.length, 'cache-control': 'private, max-age=86400' }); return res.end(req.method === 'HEAD' ? undefined : png); }
    }
    const rel = fileFor(url);
    if (!rel) { res.writeHead(404, { ...headers, 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const full = path.join(dir(), ...rel.split('/'));
    let st, body;
    try { st = await fs.promises.stat(full); } catch { res.writeHead(404, { ...headers, 'content-type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const tag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    const type = TYPES[rel.split('.').pop()] || 'application/octet-stream';
    // Orbit's own files are checked every time (they change when Orbit does); the bundled libraries are kept for a day
    const head = { ...headers, 'content-type': type, etag: tag, vary: 'accept-encoding', 'cache-control': rel.startsWith('vendor/') ? 'private, max-age=86400' : 'no-cache' };
    if (String(req.headers['if-none-match'] || '').replace(/^W\//, '') === tag) { res.writeHead(304, head); return res.end(); }
    const zip = /^(text|application)\//.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
    try {
      const had = zip && zipped.get(rel);
      if (had && had.tag === tag) body = had.body;
      else {
        body = await fs.promises.readFile(full);
        if (zip) { body = await new Promise((ok, no) => zlib.gzip(body, (e, b) => (e ? no(e) : ok(b)))); zipped.set(rel, { tag, body }); }
      }
    } catch { res.writeHead(500, headers); return res.end(); }
    if (zip) head['content-encoding'] = 'gzip';
    head['content-length'] = body.length;
    res.writeHead(200, head);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  return { serve };
}

module.exports = { createFiles, fileFor, MAP };
