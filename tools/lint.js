#!/usr/bin/env node
'use strict';
// Lint ohne fremde Werkzeuge (ADR 0031: speichert nichts, keine Verbindung,
// keine Codeerzeugung): Syntax, verbotene Schnittstellen im eigenen Code,
// SRI und CSP in dist/, gleiche Header in allen Vorlagen, Texte vollständig.
//   node tools/lint.js [dist]
const fs = require('fs');
const path = require('path');
const {execFileSync} = require('child_process');
const {CSP, META_CSP, HEADERS} = require('./headers.js');

const ROOT = path.resolve(__dirname, '..');
const dist = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const problems = [];
const fail = (text) => problems.push(text);
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

function files(dir, ext) {
  return fs.readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => path.join(dir, f));
}

// 1. Syntax
for (const file of [...files(path.join(ROOT, 'src', 'js'), '.js'), ...files(path.join(ROOT, 'tools'), '.js')]) {
  try { execFileSync(process.execPath, ['--check', file], {stdio: 'pipe'}); } catch (e) {
    fail(`${path.relative(ROOT, file)}: ${e.stderr.toString().trim()}`);
  }
}
for (const file of [path.join(ROOT, 'bundles.json'), path.join(ROOT, 'vendor', 'vendor.json'),
  path.join(ROOT, 'src', 'config', 'page.json'), ...files(path.join(ROOT, 'src', 'i18n'), '.json')]) {
  try { JSON.parse(read(file)); } catch (e) { fail(`${path.relative(ROOT, file)}: ${e.message}`); }
}

// 2. Eigener Code der Seite: nichts speichern, nichts senden, kein eval
const FORBIDDEN = [
  [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie|\bcaches\./, 'Speicher im Browser'],
  [/\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|sendBeacon|EventSource/, 'Verbindung nach außen'],
  [/\beval\s*\(|new Function\b|setTimeout\s*\(\s*['"]/, 'Codeerzeugung zur Laufzeit'],
  [/\.innerHTML\b|\.outerHTML\s*=|insertAdjacentHTML|document\.write/, 'HTML aus Text (eigener Renderer nutzt DOM)'],
  [/https?:\/\//, 'Adresse im Code']
];
for (const file of files(path.join(ROOT, 'src', 'js'), '.js')) {
  const text = read(file);
  text.split('\n').forEach((line, i) => {
    // Kommentare dürfen die Wörter nennen
    if (/^\s*(\/\/|\/?\*)/.test(line)) return;
    for (const [re, what] of FORBIDDEN) {
      if (re.test(line)) fail(`${path.relative(ROOT, file)}:${i + 1}: ${what}: ${line.trim()}`);
    }
  });
}

// 3. dist/: SRI, CSP, keine Codeerzeugung im ausgelieferten Code
if (fs.existsSync(dist)) {
  const index = read(dist, 'index.html');
  const offline = read(dist, 'offline.html');
  for (const [name, html, sri] of [['index.html', index, true], ['offline.html', offline, false]]) {
    const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
    if (!meta || meta[1] !== META_CSP) fail(`${name}: meta-CSP fehlt bzw. weicht ab`);
    for (const m of html.matchAll(/<(script|link)\b[^>]*>/g)) {
      const tag = m[0];
      if (/\b(src|href)="(https?:)?\/\//.test(tag)) fail(`${name}: fremde Quelle: ${tag}`);
      if (m[1] === 'link' && !/rel="stylesheet"/.test(tag)) continue;
      if (sri && !/integrity="sha384-/.test(tag)) fail(`${name}: ohne SRI: ${tag}`);
      if (!sri && /integrity=/.test(tag)) fail(`${name}: SRI bei file:// (Chromium blockiert): ${tag}`);
    }
    if (/\sstyle="|<style\b|\son[a-z]+="/.test(html)) fail(`${name}: Inline-Stil bzw. -Handler (CSP)`);
  }
  for (const file of [...files(path.join(dist, 'js'), '.js'), ...files(path.join(dist, 'bundles'), '.js')]) {
    const text = read(file);
    if (/\bnew Function\s*\(|[^.\w]eval\s*\(/.test(text)) fail(`${path.relative(dist, file)}: eval/new Function`);
  }
} else {
  fail('dist/ fehlt (erst node tools/build.js)');
}

// 4. Vorlagen der Hosting-Wege: dieselben Header
for (const file of ['deploy/Caddyfile', 'deploy/caddy-eigener-server.Caddyfile', 'deploy/nginx.conf', 'deploy/apache.conf']) {
  const text = read(ROOT, file);
  if (!text.includes(CSP)) fail(`${file}: CSP weicht von tools/headers.js ab`);
  for (const [name, value] of Object.entries(HEADERS)) {
    if (!text.includes(name) || !text.includes(value)) fail(`${file}: Header ${name} fehlt bzw. weicht ab`);
  }
}

// 5. Texte: alle benutzten Schlüssel im Deutschen, Übersetzungen ohne Fremdschlüssel
const de = JSON.parse(read(ROOT, 'src', 'i18n', 'de.json'));
const used = new Set();
for (const file of files(path.join(ROOT, 'src', 'js'), '.js')) {
  for (const m of read(file).matchAll(/\bt\('([a-z_0-9]+)'/g)) used.add(m[1]);
}
for (const m of read(ROOT, 'src', 'index.html').matchAll(/data-i18n="([a-z_0-9]+)"/g)) used.add(m[1]);
for (const key of used) if (!(key in de.ui)) fail(`i18n/de.json: ui.${key} fehlt`);
for (const file of files(path.join(ROOT, 'src', 'i18n'), '.json')) {
  const lang = JSON.parse(read(file));
  for (const group of Object.keys(lang)) {
    if (typeof lang[group] !== 'object') continue;
    for (const key of Object.keys(lang[group])) {
      if (!(group in de) || !(key in de[group])) fail(`${path.basename(file)}: ${group}.${key} gibt es im Deutschen nicht`);
    }
  }
}

for (const p of problems) console.log(`FEHLER ${p}`);
console.log(`Ergebnis Lint: ${problems.length ? `${problems.length} Fehler` : 'OK'}`);
process.exit(problems.length ? 1 : 0);
