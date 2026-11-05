/* Havora Configurator – havora.yaml lesen und schreiben.
 * YAML 1.1 wie PyYAML (yaml.safe_load) auf dem Server: "off", "yes" usw.
 * sind dort Wahrheitswerte, deshalb liest und schreibt die Seite in 1.1
 * und setzt solche Texte in Anführungszeichen. Doppelte Schlüssel gelten
 * wie bei PyYAML (der letzte gewinnt).
 * SPDX-License-Identifier: AGPL-3.0-or-later */
var HavoraAnswers = (function () {
  'use strict';
  var YAML = HavoraModules.load('yaml/dist/index.js');

  function toNumbers(value) {
    if (typeof value === 'bigint') return Number(value);
    if (Array.isArray(value)) return value.map(toNumbers);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      var out = {};
      Object.keys(value).forEach(function (k) { out[k] = toNumbers(value[k]); });
      return out;
    }
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return value;
  }

  // Ergebnis: {data, floatSchemaVersion}; wirft bei Syntaxfehlern
  function parse(text) {
    var options = {version: '1.1', uniqueKeys: false, intAsBigInt: true, prettyErrors: true};
    var raw = YAML.parse(text, options);
    if (raw === undefined) raw = null;
    // PyYAML: 1.0 ist eine Gleitkommazahl, keine Version
    var floatSchemaVersion = !!raw && typeof raw === 'object' && typeof raw.schema_version === 'number';
    return {data: toNumbers(raw), floatSchemaVersion: floatSchemaVersion};
  }

  // Leere Werte entfernen (nicht ausgefüllte Felder)
  function prune(value) {
    if (Array.isArray(value)) {
      var items = value.map(prune).filter(function (v) { return v !== undefined; });
      return items.length ? items : undefined;
    }
    if (value && typeof value === 'object') {
      var out = {}, any = false;
      Object.keys(value).forEach(function (k) {
        var v = prune(value[k]);
        if (v !== undefined) { out[k] = v; any = true; }
      });
      return any ? out : undefined;
    }
    if (value === '' || value === null || value === undefined) return undefined;
    return value;
  }

  // Text der Datei: Kopfkommentar, schema_version zuerst, dann die Abschnitte
  // in der Reihenfolge des Schemas
  function stringify(data, header, order) {
    var ordered = {};
    if (data.schema_version !== undefined) ordered.schema_version = data.schema_version;
    (order || []).forEach(function (k) { if (data[k] !== undefined && k !== 'schema_version') ordered[k] = data[k]; });
    Object.keys(data).forEach(function (k) { if (!(k in ordered)) ordered[k] = data[k]; });
    var doc = new YAML.Document(ordered, {version: '1.1'});
    var body = doc.toString({version: '1.1', lineWidth: 0, indentSeq: true});
    var comment = (header || []).map(function (line) { return line ? '# ' + line : '#'; }).join('\n');
    return (comment ? comment + '\n' : '') + body;
  }

  return {parse: parse, prune: prune, stringify: stringify, YAML: YAML};
})();
if (typeof module !== 'undefined') module.exports = HavoraAnswers;
