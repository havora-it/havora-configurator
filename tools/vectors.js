#!/usr/bin/env node
'use strict';
// Testvektoren aus havora-schema (vectors/vectors.json) gegen den
// JavaScript-Prüfer der gebauten Seite: lädt genau die Dateien aus dist/
// (vendor.js, ip.js, check.js, Bündel) in einen eigenen Kontext und
// vergleicht wie tools/schema_ci.py in freehold-schema (`havora answers
// check`): Ergebnis gültig/ungültig, gemeldete Fehlerpfade (mindestens die
// erwarteten), bei allow_missing die als fehlend gemeldeten Pfade. Vektoren
// mit bundle_min gelten erst ab diesem Bündel (ältere: übersprungen).
//
//   node tools/vectors.js [--dist dist] [--vectors <havora-schema>/vectors]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

// "1.2" bzw. "1.2.0" → vergleichbare Zahl (MAJOR, MINOR), wie bundle_minor in schema_ci.py
function minor(text) {
  const m = /^(\d+)\.(\d+)(?:\.\d+)?$/.exec(text || '');
  if (!m) throw new Error(`Bündelversion ${text}: erwartet MAJOR.MINOR[.PATCH]`);
  return parseInt(m[1], 10) * 10000 + parseInt(m[2], 10);
}

function loadPage(dist) {
  const context = vm.createContext({console});
  const files = ['js/vendor.js', 'js/ip.js', 'js/check.js', 'js/answers.js', 'js/bundles.js'];
  for (const name of fs.readdirSync(path.join(dist, 'bundles')).sort()) files.push(`bundles/${name}`);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(dist, file), 'utf8'), context, {filename: file});
  }
  return context;
}

function main() {
  const dist = path.resolve(arg('--dist', path.join(ROOT, 'dist')));
  const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'bundles.json'), 'utf8'));
  const dir = path.resolve(arg('--vectors',
    path.join(ROOT, 'build', 'schema', `havora-schema-${conf.schema.version}`, 'vectors')));
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'vectors.json'), 'utf8'));
  if (manifest.format !== 1) throw new Error(`vectors.json: Format ${manifest.format} unbekannt`);
  const page = loadPage(dist);
  const bundles = vm.runInContext('HavoraBundles.all()', page);
  let failed = 0, total = 0;
  for (const bundle of bundles) {
    const label = bundle.key;
    let passed = 0;
    for (const vec of manifest.vectors) {
      total++;
      const problems = [];
      let text = '';
      if (vec.bundle_min && minor(bundle.bundle) < minor(vec.bundle_min)) {
        // Vektor für neuere Felder (z. B. modules.disabled ab Bündel 1.2)
        passed++;
        console.log(`OK     ${label} ${vec.id}: übersprungen: erst ab Bündel ${vec.bundle_min}`);
        continue;
      }
      if (vec.secrets) {
        problems.push('secrets.yaml in Vektoren noch nicht nachgebaut (Configurator fragt keine Secrets ab)');
      } else {
        const source = fs.readFileSync(path.join(dir, vec.file), 'utf8');
        page.__source = source;
        page.__bundle = bundle;
        page.__options = {profile: vec.profile, allowMissing: !!vec.allow_missing};
        const out = vm.runInContext(`(function () {
          var parsed = HavoraAnswers.parse(__source);
          var o = __options; o.floatSchemaVersion = parsed.floatSchemaVersion;
          var r = HavoraCheck.run(parsed.data, __bundle, o);
          return JSON.stringify({ok: r.ok, findings: r.findings, missing: r.missing});
        })()`, page);
        const result = JSON.parse(out);
        const errors = [...new Set(result.findings.filter((f) => f.level === 'FEHLER').map((f) => f.path))].sort();
        if (result.ok !== vec.valid) {
          problems.push(`erwartet ${vec.valid ? 'gültig' : 'ungültig'}, Ergebnis ${result.ok ? 'gültig' : 'ungültig'}`);
        }
        const notReported = (vec.errors || []).map((e) => e.path).filter((p) => !errors.includes(p));
        if (notReported.length) problems.push(`Fehler an ${notReported.join(', ')} nicht gemeldet`);
        const asked = (vec.missing || []).filter((p) => !result.missing.includes(p));
        if (asked.length) problems.push(`${asked.join(', ')} nicht als fehlend (missing) gemeldet`);
        if (problems.length) {
          text = ` – gemeldet: ${result.findings.filter((f) => f.level === 'FEHLER')
            .map((f) => `${f.path || '(Wurzel)'}: ${f.message}`).join('; ')}`;
        } else {
          text = result.ok ? 'gültig' : `ungültig: ${errors.map((p) => p || '(Wurzel)').join(', ')}`;
        }
      }
      if (problems.length) {
        failed++;
        console.log(`FEHLER ${label} ${vec.id}: ${problems.join('; ')}${text}`);
      } else {
        passed++;
        console.log(`OK     ${label} ${vec.id} (${vec.check}): ${text}`);
      }
    }
    console.log(`Ergebnis ${label}: ${passed} von ${manifest.vectors.length} Vektoren wie erwartet`);
  }
  console.log(`Ergebnis gesamt: ${total - failed} von ${total} wie erwartet (${bundles.length} Bündel)`);
  process.exit(failed ? 1 : 0);
}

main();
