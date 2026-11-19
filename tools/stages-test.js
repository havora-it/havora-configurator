#!/usr/bin/env node
'use strict';
// Querprüfung der Modul-Stufen (ADR 0045) in check.js gegen die Regeln von
// havora/check.py (_modules, active_modules) in havora-core 0.138.0 mit
// erfundenen Modulen: Grenzfälle und ältere Bündel ohne Stufen (stage). Die
// Testvektoren ab Bündel 1.2 (havora-schema 0.1.3) prüfen die Stufen
// zusätzlich (tools/vectors.js).
//   node tools/stages-test.js
const assert = require('assert');
const path = require('path');
const check = require(path.join(__dirname, '..', 'src', 'js', 'check.js'));
const {activeModules, stepModules} = check.internal;

const modules = {
  identity: {tier: 'base', stage: 'required', requires: [], sections: ['identity']},
  mail: {tier: 'base', stage: 'standard', requires: [], sections: ['mail']},
  cloud: {tier: 'base', stage: 'standard', requires: [], sections: ['cloud']},
  meet: {tier: 'optional', stage: 'optional', requires: [], sections: ['meet']}
};
const legacy = {
  identity: {tier: 'base', requires: [], sections: ['identity']},
  cloud: {tier: 'optional', requires: [], sections: ['cloud']}
};

function findings(config, mods) {
  const out = [];
  stepModules(config, mods || modules, out);
  return out.map((f) => `${f.level} ${f.path}`).sort();
}

let n = 0;
function t(name, fn) { fn(); n++; console.log(`OK     ${name}`); }

t('aktiv: Grundsystem, Standard ohne disabled, optional nur in optional', () => {
  assert.deepStrictEqual(Object.keys(activeModules({modules: {optional: [], disabled: ['cloud']}}, modules)).sort(),
    ['identity', 'mail']);
  assert.deepStrictEqual(Object.keys(activeModules({modules: {optional: ['meet']}}, modules)).sort(),
    ['cloud', 'identity', 'mail', 'meet']);
});
t('ältere Bündel: base aktiv, optional nur in optional', () => {
  assert.deepStrictEqual(Object.keys(activeModules({modules: {optional: []}}, legacy)), ['identity']);
  assert.deepStrictEqual(findings({modules: {optional: ['identity']}}, legacy), ['FEHLER modules/optional/0']);
});
t('gültig: Standardmodul abgewählt, Abschnitt darf bleiben', () => {
  assert.deepStrictEqual(findings({modules: {optional: ['meet'], disabled: ['cloud']}, cloud: {}, meet: {}}), []);
});
t('Abschnitt eines nicht eingeschalteten optionalen Moduls: Fehler', () => {
  assert.deepStrictEqual(findings({modules: {optional: []}, meet: {}}), ['FEHLER meet']);
});
t('Grundsystem in disabled bzw. optional: Fehler', () => {
  assert.deepStrictEqual(findings({modules: {optional: ['identity'], disabled: ['identity']}}),
    ['FEHLER modules/disabled/0', 'FEHLER modules/optional/0']);
});
t('Standard in optional, optional in disabled: Warnung; beides zugleich: Fehler', () => {
  assert.deepStrictEqual(findings({modules: {optional: ['mail'], disabled: ['meet']}}),
    ['WARNUNG modules/disabled/0', 'WARNUNG modules/optional/0']);
  assert.deepStrictEqual(findings({modules: {optional: ['mail'], disabled: ['mail']}}),
    ['FEHLER modules/disabled/0', 'WARNUNG modules/optional/0']);
});
t('unbekanntes Modul in disabled: Fehler', () => {
  assert.deepStrictEqual(findings({modules: {optional: [], disabled: ['gibtsnicht']}}), ['FEHLER modules/disabled/0']);
});
console.log(`Ergebnis Stufen: ${n} Tests OK`);
