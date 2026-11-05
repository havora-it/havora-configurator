/* Havora Configurator – Verzeichnis der eingebauten Schema-Bündel.
 * Jede Datei bundles/<kanal>-<M.m>.js meldet sich hier an; die Prüfer
 * werden erst beim ersten Gebrauch geladen.
 * SPDX-License-Identifier: AGPL-3.0-or-later */
var HavoraBundles = (function () {
  'use strict';
  var list = [];

  function register(meta, loader) {
    var validate = null;
    Object.defineProperty(meta, 'validate', {
      enumerable: false,
      get: function () {
        if (!validate) validate = loader();
        return validate;
      }
    });
    list.push(meta);
  }

  function version(meta) {
    var p = meta.schema_version.split('.');
    return [parseInt(p[0], 10), parseInt(p[1], 10)];
  }

  // Neueste zuerst; bei gleichem Stand Release vor Vorschau
  function all() {
    return list.slice().sort(function (a, b) {
      var va = version(a), vb = version(b);
      return vb[0] - va[0] || vb[1] - va[1] || (a.preview === b.preview ? 0 : a.preview ? 1 : -1);
    });
  }

  function get(key) {
    for (var i = 0; i < list.length; i++) if (list[i].key === key) return list[i];
    return null;
  }

  // Standard: neuestes Release-Bündel, sonst neuestes Vorschau-Bündel
  function standard() {
    var sorted = all();
    for (var i = 0; i < sorted.length; i++) if (!sorted[i].preview) return sorted[i];
    return sorted[0] || null;
  }

  return {register: register, all: all, get: get, standard: standard};
})();
