#!/usr/bin/env node
'use strict';
// Browser-Test der gebauten Seite mit Chromium (headless, DevTools-Protokoll):
//  1. über HTTP mit den Sicherheitsheadern (index.html mit SRI) und
//  2. lokal per file:// (offline.html)
// je: Seite lädt ohne CSP- bzw. SRI-Meldung, ein Durchlauf mit Vorlage
// Standard füllt die Pflichtfelder aus, die Prüfung meldet gültig, die
// erzeugte Datei besteht HavoraCheck (Profil prefill), keine Netzanfrage
// außer den eigenen Dateien. Bildschirmfotos nach build/shots/.
//
//   node --experimental-websocket tools/browser-test.js [dist] [chromium]
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawn} = require('child_process');
const {serve} = require('./serve.js');

const ROOT = path.resolve(__dirname, '..');
const dist = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
const chromium = process.argv[3] || 'chromium';
const shots = path.join(ROOT, 'build', 'shots');

function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function devtools(port) {
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return (await res.json()).webSocketDebuggerUrl;
    } catch (e) { /* Chromium startet noch */ }
    await delay(100);
  }
  throw new Error('Chromium antwortet nicht');
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) {
        const {resolve, reject} = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    };
  }
  open() { return new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; }); }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({id, method, params, sessionId}));
    return new Promise((resolve, reject) => this.pending.set(id, {resolve, reject}));
  }
}

// Hilfen in der Seite: Feld über data-path finden und ausfüllen
const HELPERS = `
window.__t = {
  input(path) {
    const box = document.querySelector('[data-path="' + path + '"]');
    if (!box) throw new Error('Feld fehlt: ' + path);
    return box.querySelector('input,select,textarea');
  },
  fill(path, value) {
    const i = this.input(path);
    if (i.tagName === 'SELECT') {
      const opt = [...i.options].find((o) => o.textContent === value);
      if (!opt) throw new Error('Auswahl ' + value + ' fehlt in ' + path);
      i.value = opt.value;
      i.dispatchEvent(new Event('change', {bubbles: true}));
    } else {
      i.value = value;
      i.dispatchEvent(new Event('input', {bubbles: true}));
    }
  },
  add(path) {
    const box = document.querySelector('[data-path="' + path + '"]');
    [...box.querySelectorAll(':scope > button')].pop().click();
  },
  step(n) { [...document.querySelectorAll('#steps button')][n - 1].click(); },
  title() { return document.getElementById('step-title').textContent; }
};`;

async function run(cdp, sessionId, url, label) {
  const ev = (expr) => cdp.send('Runtime.evaluate', {expression: expr, awaitPromise: true, returnByValue: true}, sessionId)
    .then((r) => {
      if (r.exceptionDetails) throw new Error(`${label}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    });
  const shot = async (name) => {
    const r = await cdp.send('Page.captureScreenshot', {format: 'png', captureBeyondViewport: true}, sessionId);
    fs.writeFileSync(path.join(shots, `${label}-${name}.png`), Buffer.from(r.data, 'base64'));
  };
  const start = cdp.events.length;
  await cdp.send('Page.navigate', {url}, sessionId);
  for (let i = 0; i < 100; i++) {
    await delay(100);
    if (await ev(`!!document.getElementById('step-title')`).catch(() => false)) break;
  }
  await ev(HELPERS);
  if (await ev('__t.title()') !== 'Start') throw new Error(`${label}: Startseite nicht geladen`);
  await shot('1-start');

  await ev(`__t.step(2)`);
  await shot('2-module');
  await ev(`__t.step(3)`);
  await ev(`__t.fill('customer/id', 'muster-gmbh'); __t.fill('customer/name', 'Muster GmbH');
    __t.fill('customer/contact_email', 'it@muster-gmbh.de');
    __t.fill('customer/legal/company', 'Muster GmbH'); __t.fill('customer/legal/street', 'Musterweg 2');
    __t.fill('customer/legal/postal_code', '54321'); __t.fill('customer/legal/city', 'Musterhausen');
    __t.fill('customer/legal/email', 'info@muster-gmbh.de');`);
  await shot('3-kunde');
  await ev(`__t.step(4)`);
  await ev(`__t.fill('domain/primary', 'muster-gmbh.de')`);
  await ev(`__t.step(5)`);
  await ev(`__t.fill('server/provider', 'netcup'); __t.fill('storage/layout', 'mirror'); __t.fill('storage/device_count', '2')`);
  await shot('5-server');
  await ev(`__t.step(6)`);
  await ev(`__t.fill('access/wireguard/address', '10.77.0.1/24'); __t.add('access/wireguard/peers')`);
  await ev(`__t.fill('access/wireguard/peers/0/name', 'admin');
    __t.fill('access/wireguard/peers/0/public_key', 'AxGtOOWDuGo6c8OEQ3Pw9vxF5aXZ8hYlNWDC/VMV2i0=');
    __t.fill('access/wireguard/peers/0/allowed_ips', '10.77.0.10/32');
    __t.fill('access/ssh_authorized_keys', 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleOnlyNotARealKeyxxxxxxxxxxxxxxxxxxx admin@muster');
    __t.add('users')`);
  await ev(`__t.fill('users/0/username', 'max.muster'); __t.fill('users/0/given_name', 'Max');
    __t.fill('users/0/surname', 'Muster'); __t.fill('users/0/admin', document.documentElement.lang === 'de' ? 'ja' : 'yes')`);
  await shot('6-zugang');
  await ev(`__t.step(7)`);
  await shot('7-dienste');
  await ev(`__t.step(9)`);
  await shot('9-pruefen');
  const result = await ev(`({status: document.querySelector('.check-result').textContent,
    download: !document.querySelector('.actions button').disabled,
    yaml: document.querySelector('pre.yaml').textContent})`);
  if (!result.download) throw new Error(`${label}: Prüfung nicht gültig: ${result.status}`);
  // Datei noch einmal unabhängig vom Formular prüfen
  const again = await ev(`(function () {
    var p = HavoraAnswers.parse(${JSON.stringify(result.yaml)});
    var b = HavoraBundles.all()[0];
    var r = HavoraCheck.run(p.data, b, {profile: 'prefill'});
    return {ok: r.ok, findings: r.findings, cloud: !!p.data.cloud || (p.data.modules || {}).optional,
      staged: Object.keys(b.modules || {}).some(function (n) { return !!b.modules[n].stage; })};
  })()`);
  if (!again.ok) throw new Error(`${label}: erzeugte Datei ungültig: ${JSON.stringify(again.findings)}`);
  // Bündel mit Stufen (ADR 0045): cloud ist Standard und ohne Abwahl aktiv,
  // die Datei braucht dann weder modules.optional noch modules.disabled.
  // Ältere Bündel: cloud ist optional und steht in modules.optional.
  const needles = ['schema_version: "1.', 'device_count: 2', 'layout: mirror'];
  if (!again.staged) needles.push('optional:', '- cloud');
  for (const needle of needles) {
    if (!result.yaml.includes(needle)) throw new Error(`${label}: "${needle}" fehlt in der Datei:\n${result.yaml}`);
  }
  if (again.staged && result.yaml.includes('disabled:')) {
    throw new Error(`${label}: nichts abgewählt, trotzdem modules.disabled in der Datei:\n${result.yaml}`);
  }
  // Englisch umschalten (Texte nachrüstbar)
  await ev(`(function () { var s = document.getElementById('lang'); s.value = 'en';
    s.dispatchEvent(new Event('change')); })()`);
  if (!(await ev(`document.getElementById('step-title').textContent`)).startsWith('Check')) {
    throw new Error(`${label}: Umschalten auf Englisch wirkt nicht`);
  }
  await shot('9-pruefen-en');

  // Konsole und Netz: keine CSP-/SRI-Meldungen, keine fremden Anfragen
  const events = cdp.events.slice(start).filter((e) => e.sessionId === sessionId);
  const problems = [];
  for (const e of events) {
    if (e.method === 'Log.entryAdded' && /Content Security Policy|Subresource Integrity|Refused/i.test(e.params.entry.text)) {
      problems.push(e.params.entry.text);
    }
    if (e.method === 'Runtime.exceptionThrown') problems.push(e.params.exceptionDetails.exception?.description || 'Ausnahme');
    if (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') {
      problems.push(e.params.args.map((a) => a.value || a.description).join(' '));
    }
    if (e.method === 'Network.requestWillBeSent') {
      const u = e.params.request.url;
      const base = url.replace(/[^/]*$/, '');
      if (!u.startsWith(base) && !u.startsWith('data:') && !u.startsWith('blob:')) problems.push(`fremde Anfrage: ${u}`);
    }
  }
  if (problems.length) throw new Error(`${label}:\n  ${problems.join('\n  ')}`);
  console.log(`OK ${label}: Durchlauf gültig, keine CSP-/SRI-Meldung, keine fremde Anfrage`);
}

async function main() {
  fs.mkdirSync(shots, {recursive: true});
  const server = await serve(dist, 0, '127.0.0.1');
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cfg-chromium-'));
  const browser = spawn(chromium, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1280,1000',
    '--allow-file-access-from-files=false', 'about:blank'], {stdio: 'ignore'});
  let failed = false;
  try {
    const cdp = new Cdp(await devtools(port));
    await cdp.open();
    for (const [label, url] of [['http', `http://127.0.0.1:${server.address().port}/index.html`],
      ['file', `file://${path.join(dist, 'offline.html')}`]]) {
      const {targetId} = await cdp.send('Target.createTarget', {url: 'about:blank'});
      const {sessionId} = await cdp.send('Target.attachToTarget', {targetId, flatten: true});
      for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await cdp.send(`${domain}.enable`, {}, sessionId);
      await cdp.send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false}, sessionId);
      try {
        await run(cdp, sessionId, url, label);
      } catch (e) {
        failed = true;
        console.log(`FEHLER ${e.message}`);
      }
    }
  } finally {
    const exited = new Promise((r) => browser.once('exit', r));
    browser.kill();
    await exited;
    server.close();
    // Hilfsprozesse von Chromium schreiben nach dem Ende noch ins Profil;
    // bleibt trotz Wiederholung etwas liegen, ist das kein Testfehler
    try {
      fs.rmSync(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    } catch (e) {
      console.log(`WARNUNG Profil ${profile} nicht vollständig gelöscht: ${e.code || e.message}`);
    }
  }
  console.log(`Ergebnis Browser-Test: ${failed ? 'FEHLER' : 'OK'} (Bildschirmfotos: build/shots/)`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log(`FEHLER ${e.stack}`); process.exit(1); });
