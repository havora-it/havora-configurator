#!/usr/bin/env node
'use strict';
// Kleiner Webserver nur für Tests und zum Ausprobieren: liefert dist/ mit
// den Sicherheitsheadern aus tools/headers.js (wie die Vorlagen in deploy/).
//   node tools/serve.js [dist] [port] [adresse]
const http = require('http');
const fs = require('fs');
const path = require('path');
const {HEADERS} = require('./headers.js');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8'
};

function serve(dir, port, host) {
  const root = path.resolve(dir);
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(root, url);
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404, HEADERS); res.end('nicht gefunden'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, {...HEADERS, 'Content-Type': type});
    res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (require.main === module) {
  const [dir = 'dist', port = '8080', host = '127.0.0.1'] = process.argv.slice(2);
  serve(dir, +port, host).then((s) => console.log(`http://${host}:${s.address().port}/`));
}

module.exports = {serve};
