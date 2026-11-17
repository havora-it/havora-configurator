#!/usr/bin/env node
'use strict';
// Bau der statischen Seite (ADR 0031): vendored npm-Pakete prüfen und
// entpacken, je Schema-Bündel die Prüfer mit Ajv vorkompilieren (standalone,
// keine Codeerzeugung zur Laufzeit, keine unsafe-eval), alles als klassische
// Skripte nach dist/ schreiben und index.html mit Subresource Integrity
// versehen.
//
//   node tools/build.js [--schema <entpacktes havora-schema-<v>>] [--out dist]
// Ohne --schema: das Release-Asset aus vendor/schema/ (bundles.json).
//
// Braucht nur Node.js (Debian-Paket nodejs) und tar; kein npm, kein Netz.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {execFileSync} = require('child_process');
const {Bundler, RUNTIME} = require('./cjs.js');
const {META_CSP} = require('./headers.js');

const ROOT = path.resolve(__dirname, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// JSON mit sortierten Schlüsseln (Vergleich mit Pythons sort_keys)
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sri(content) {
  return `sha384-${crypto.createHash('sha384').update(content).digest('base64')}`;
}

// Vendored Tarballs gegen die Prüfsumme aus vendor.json prüfen und entpacken
function extractVendor(target) {
  const manifest = readJson(path.join(ROOT, 'vendor', 'vendor.json'));
  fs.rmSync(target, {recursive: true, force: true});
  for (const pkg of manifest.packages) {
    const file = path.join(ROOT, 'vendor', pkg.file);
    const [algo, expected] = pkg.integrity.split(/-(.*)/s);
    const actual = crypto.createHash(algo).update(fs.readFileSync(file)).digest('base64');
    if (actual !== expected) throw new Error(`${pkg.file}: Prüfsumme stimmt nicht (${pkg.integrity})`);
    const dir = path.join(target, pkg.name);
    fs.mkdirSync(dir, {recursive: true});
    execFileSync('tar', ['-xzf', file, '-C', dir, '--strip-components=1', '--no-same-owner']);
  }
  return manifest;
}

// Release-Asset von havora-schema aus vendor/schema/ prüfen und entpacken
function extractSchema(schema) {
  const file = path.join(ROOT, 'vendor', schema.file.replace('{version}', schema.version));
  const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (actual !== schema.sha256) throw new Error(`${file}: Prüfsumme ${actual} statt ${schema.sha256} (bundles.json)`);
  const target = path.join(ROOT, 'build', 'schema');
  fs.rmSync(target, {recursive: true, force: true});
  fs.mkdirSync(target, {recursive: true});
  execFileSync('tar', ['-xzf', file, '-C', target, '--no-same-owner']);
  return path.join(target, `havora-schema-${schema.version}`);
}

// Bündel aus dem entpackten havora-schema: Kanal bundles (Release) und
// preview (Vorschau), alle Minor-Stände der letzten `majors` Hauptversionen
function findBundles(schemaDir, majors) {
  const found = [];
  for (const channel of ['bundles', 'preview']) {
    const dir = path.join(schemaDir, channel);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      const m = /^(\d+)\.(\d+)\.json$/.exec(name);
      if (m) found.push({channel, major: +m[1], minor: +m[2], file: path.join(dir, name)});
    }
  }
  if (!found.length) throw new Error(`keine Bündel unter ${schemaDir}`);
  const newest = Math.max(...found.map((b) => b.major));
  return found.filter((b) => b.major > newest - majors)
    .sort((a, b) => a.major - b.major || a.minor - b.minor || a.channel.localeCompare(b.channel));
}

// Abschnittsregeln des Bündels (havora.bundle.section_rules): prüft die
// Querprüfung mit eigener Meldung, wie havora answers check (compose() ohne
// diese Regeln)
function sectionRules(owners, modules) {
  const rules = [];
  for (const [name, module] of Object.entries(modules)) {
    if (module.tier === 'base') continue;
    const sections = Object.keys(owners).filter((s) => owners[s] === name).sort();
    if (!sections.length) continue;
    const enabled = {properties: {modules: {properties: {optional: {contains: {const: name}}}, required: ['optional']}},
      required: ['modules']};
    rules.push({if: {not: enabled}, then: {not: {anyOf: sections.map((s) => ({required: [s]}))}}});
  }
  return rules;
}

function stripRules(schema, rules) {
  const wanted = new Set(rules.map(canonical));
  const copy = JSON.parse(JSON.stringify(schema));
  const before = (copy.allOf || []).length;
  copy.allOf = (copy.allOf || []).filter((r) => !wanted.has(canonical(r)));
  if (before - copy.allOf.length !== rules.length) {
    throw new Error(`Abschnittsregeln nicht gefunden (${before - copy.allOf.length} von ${rules.length}): ` +
      'Bündelformat geändert?');
  }
  if (!copy.allOf.length) delete copy.allOf;
  return copy;
}

function pageMeta(bundle, entry) {
  const owners = {};
  for (const section of Object.keys(bundle.core.schema.properties)) owners[section] = 'core';
  const modules = {};
  for (const [name, m] of Object.entries(bundle.modules)) {
    for (const s of m.sections) owners[s] = name;
    // stage: Stufe nach ADR 0045 (havora-core >= 0.138.0); tier bleibt base|optional
    modules[name] = {package: m.package, version: m.version, tier: m.tier, stage: m.stage, requires: m.requires,
      sections: m.sections};
  }
  const i18n = {core: bundle.core.i18n || {}, modules: {}};
  for (const [name, m] of Object.entries(bundle.modules)) {
    if (m.i18n && Object.keys(m.i18n).length) i18n.modules[name] = m.i18n;
  }
  return {
    key: `${entry.channel}/${entry.major}.${entry.minor}`,
    channel: entry.channel,
    preview: !!bundle.preview || entry.channel === 'preview',
    bundle: bundle.bundle,
    schema_version: bundle.schema_version,
    built: bundle.built,
    suite: bundle.suite,
    core: {package: bundle.core.package, version: bundle.core.version},
    owners,
    modules,
    i18n
  };
}

function compileValidators(nodeModules, schema, prefill) {
  const Ajv2020 = require(path.join(nodeModules, 'ajv', 'dist', '2020.js')).default;
  const addFormats = require(path.join(nodeModules, 'ajv-formats', 'dist', 'index.js')).default;
  const standaloneCode = require(path.join(nodeModules, 'ajv', 'dist', 'standalone', 'index.js')).default;
  // strict: false – Module dürfen eigene Schlüsselwörter x-havora-* setzen
  const ajv = new Ajv2020({allErrors: true, strict: false, code: {source: true, lines: false, optimize: true}});
  addFormats(ajv);
  ajv.addSchema({...schema, $id: 'urn:havora:answerfile:full'});
  ajv.addSchema({...prefill, $id: 'urn:havora:answerfile:prefill'});
  return standaloneCode(ajv, {full: 'urn:havora:answerfile:full', prefill: 'urn:havora:answerfile:prefill'});
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, content);
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, {recursive: true});
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dest, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  const conf = readJson(path.join(ROOT, 'bundles.json'));
  const schemaDir = arg('--schema') ? path.resolve(arg('--schema')) : extractSchema(conf.schema);
  const out = path.resolve(arg('--out', path.join(ROOT, 'dist')));
  const version = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  const nodeModules = path.join(ROOT, 'build', 'node_modules');

  const manifest = extractVendor(nodeModules);
  fs.rmSync(out, {recursive: true, force: true});
  const scripts = [];
  // inIndex: als <script> in index.html; Bündel lädt die Seite erst bei Bedarf
  const add = (rel, content, inIndex = true) => {
    write(path.join(out, rel), content);
    if (inIndex) scripts.push({rel, content});
    return sri(content);
  };

  // Laufzeit: YAML und die Hilfen der vorkompilierten Prüfer
  const shims = {process: 'module.exports = {env: {}};', buffer: 'module.exports = {};'};
  const vendor = new Bundler(nodeModules, shims);
  for (const request of ['yaml', 'ajv/dist/runtime/equal', 'ajv/dist/runtime/ucs2length', 'ajv/dist/runtime/uri',
    'ajv/dist/runtime/validation_error', 'ajv-formats/dist/formats']) {
    vendor.add(vendor.resolve(request, nodeModules));
  }
  const header = `/* Havora Configurator ${version}: vendored Bibliotheken (THIRD-PARTY.md) – ` +
    `${manifest.packages.map((p) => `${p.name} ${p.version} (${p.license})`).join(', ')} */\n`;
  add('js/vendor.js', header + RUNTIME + vendor.emit('HavoraModules'));
  const external = new Set(vendor.modules.keys());

  for (const name of ['ip.js', 'check.js', 'answers.js', 'bundles.js']) {
    add(`js/${name}`, fs.readFileSync(path.join(ROOT, 'src', 'js', name), 'utf8'));
  }

  // Bündel: Seite (Schema prefill, Module, Texte) und vorkompilierte Prüfer
  const entries = findBundles(schemaDir, conf.majors || 2);
  const bundleList = [];
  const bundleIndex = [];
  for (const entry of entries) {
    const bundle = readJson(entry.file);
    const meta = pageMeta(bundle, entry);
    const rules = sectionRules(meta.owners, bundle.modules);
    const schema = stripRules(bundle.schema, rules);
    const prefill = stripRules(bundle.prefill, rules);
    meta.prefill = prefill;
    const code = compileValidators(nodeModules, schema, prefill);
    if (/\bnew Function\b|\beval\(/.test(code)) throw new Error('vorkompilierter Prüfer enthält eval/new Function');
    const b = new Bundler(nodeModules, shims, external);
    const id = `bundle:${meta.key}`;
    b.addSource(id, code, nodeModules);
    const file = `bundles/${entry.channel}-${entry.major}.${entry.minor}.js`;
    const content = `/* Schema-Bündel ${bundle.bundle} (${meta.preview ? 'Vorschau, ' : ''}${bundle.suite}, ` +
      `gebaut ${bundle.built}) aus havora-schema ${conf.schema.version} */\n` +
      b.emit('HavoraModules') +
      `HavoraBundles.register(${JSON.stringify(meta)}, function () { return HavoraModules.load(${JSON.stringify(id)}); });\n`;
    bundleIndex.push({key: meta.key, file, integrity: add(file, content, false), bundle: bundle.bundle,
      schema_version: bundle.schema_version, preview: meta.preview, built: bundle.built, suite: bundle.suite});
    bundleList.push(`${meta.key} (Bündel ${bundle.bundle})`);
  }

  // Texte und Einstellungen der Seite als klassische Skripte (file://)
  const i18nDir = path.join(ROOT, 'src', 'i18n');
  const i18n = {};
  for (const name of fs.readdirSync(i18nDir).sort()) {
    if (name.endsWith('.json')) i18n[name.slice(0, -5)] = readJson(path.join(i18nDir, name));
  }
  add('js/i18n.js', `var HavoraI18n = ${JSON.stringify(i18n)};\n`);
  const config = readJson(path.join(ROOT, 'src', 'config', 'page.json'));
  config.version = version;
  config.schemaPackage = conf.schema.version;
  config.bundles = bundleIndex;
  config.thirdParty = manifest.packages.map((p) => ({name: p.name, version: p.version, license: p.license,
    use: p.use, source: p.source, file: `licenses/${p.name}-${p.version}.txt`}));
  add('js/config.js', `var HavoraConfig = ${JSON.stringify(config)};\n`);
  for (const name of ['form.js', 'app.js']) {
    add(`js/${name}`, fs.readFileSync(path.join(ROOT, 'src', 'js', name), 'utf8'));
  }

  // Stylesheet, Schrift, Bilder, Lizenzen
  const css = fs.readFileSync(path.join(ROOT, 'src', 'css', 'app.css'), 'utf8');
  write(path.join(out, 'css', 'app.css'), css);
  copyDir(path.join(ROOT, 'src', 'fonts'), path.join(out, 'fonts'));
  copyDir(path.join(ROOT, 'src', 'img'), path.join(out, 'img'));
  fs.mkdirSync(path.join(out, 'licenses'), {recursive: true});
  for (const p of manifest.packages) {
    fs.copyFileSync(path.join(ROOT, 'vendor', 'licenses', `${p.name}-${p.version}.LICENSE`),
      path.join(out, 'licenses', `${p.name}-${p.version}.txt`));
  }
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(out, 'licenses', 'AGPL-3.0-or-later.txt'));
  fs.copyFileSync(path.join(ROOT, 'src', 'fonts', 'Sora-OFL.txt'), path.join(out, 'licenses', 'Sora-OFL.txt'));
  fs.copyFileSync(path.join(ROOT, 'THIRD-PARTY.md'), path.join(out, 'THIRD-PARTY.md'));

  // index.html: Skripte und Stylesheet mit Subresource Integrity
  let html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
  const tags = scripts.map((s) => `  <script src="${s.rel}" integrity="${sri(s.content)}" defer></script>`).join('\n');
  html = html.replace('<!-- @scripts -->', tags.trimStart())
    .replace('<!-- @styles -->', `<link rel="stylesheet" href="css/app.css" integrity="${sri(css)}">`)
    .replace(/@version@/g, version)
    .replace('@csp@', META_CSP);
  write(path.join(out, 'index.html'), html);
  // Chromium blockiert SRI bei file:// (keine CORS-Anfrage möglich): für das
  // lokale Öffnen dieselbe Seite ohne integrity-Attribute (gleiche CSP)
  const local = html.replace(/ integrity="sha384-[A-Za-z0-9+/=]+"/g, '')
    .replace('<html lang="de">', '<html lang="de" data-local="1">');
  write(path.join(out, 'offline.html'), local);

  // Prüfsummen aller Dateien (Selbstbetrieb: sha256sum -c SHA256SUMS)
  const sums = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (name !== 'SHA256SUMS') {
        sums.push(`${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}  ${path.relative(out, p)}`);
      }
    }
  };
  walk(out);
  write(path.join(out, 'SHA256SUMS'), sums.join('\n') + '\n');
  console.log(`dist/ gebaut: Havora Configurator ${version}, Bündel ${bundleList.join(', ')}`);
}

main();
