'use strict';
// Kleiner CommonJS-Bündler für klassische Skripte (ohne Netz, ohne fremde
// Werkzeuge): sammelt ab den Einstiegsmodulen alle require()-Aufrufe mit
// festem Namen, legt die Module in eine Tabelle und liefert Quelltext, der
// im Browser ohne ES-Module und ohne eval läuft (ADR 0031: file://, CSP).
const fs = require('fs');
const path = require('path');

const REQUIRE = /\brequire\(\s*(['"])([^'"]+)\1\s*\)/g;

class Bundler {
  // nodeModules: Verzeichnis mit den entpackten Paketen
  // shims: {name: Quelltext eines Ersatzmoduls} für Node-Builtins
  // external: Modul-IDs, die schon ein anderes Skript registriert
  constructor(nodeModules, shims = {}, external = new Set()) {
    this.nodeModules = nodeModules;
    this.shims = shims;
    this.external = external;
    this.modules = new Map();     // id -> {source, deps: {request: id}}
  }

  resolveFile(file) {
    for (const candidate of [file, `${file}.js`, `${file}.json`, path.join(file, 'index.js')]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    return null;
  }

  resolve(request, fromDir) {
    if (Object.prototype.hasOwnProperty.call(this.shims, request)) return `shim:${request}`;
    if (request.startsWith('./') || request.startsWith('../')) {
      const file = this.resolveFile(path.resolve(fromDir, request));
      if (!file) throw new Error(`${request} aus ${fromDir} nicht gefunden`);
      return file;
    }
    const parts = request.split('/');
    const pkgName = request.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    const rest = parts.slice(pkgName.split('/').length).join('/');
    const pkgDir = path.join(this.nodeModules, pkgName);
    if (!fs.existsSync(pkgDir)) throw new Error(`Paket ${pkgName} fehlt (vendor/)`);
    let target;
    if (rest) {
      target = this.resolveFile(path.join(pkgDir, rest));
    } else {
      const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
      target = this.resolveFile(path.join(pkgDir, pkg.main || 'index.js'));
    }
    if (!target) throw new Error(`${request} nicht auflösbar`);
    return target;
  }

  id(file) {
    return file.startsWith('shim:') ? file : path.relative(this.nodeModules, file).split(path.sep).join('/');
  }

  add(file) {
    const id = this.id(file);
    if (this.modules.has(id) || this.external.has(id)) return id;
    let source;
    if (file.startsWith('shim:')) {
      source = this.shims[file.slice(5)];
    } else if (file.endsWith('.json')) {
      source = `module.exports = ${fs.readFileSync(file, 'utf8')};`;
    } else {
      source = fs.readFileSync(file, 'utf8');
    }
    const entry = {source, deps: {}};
    this.modules.set(id, entry);
    if (!file.startsWith('shim:')) {
      for (const m of source.matchAll(REQUIRE)) {
        entry.deps[m[2]] = this.add(this.resolve(m[2], path.dirname(file)));
      }
    }
    return id;
  }

  // Modul aus Quelltext (z. B. von Ajv erzeugt), Abhängigkeiten aus nodeModules
  addSource(id, source, fromDir) {
    const entry = {source, deps: {}};
    this.modules.set(id, entry);
    for (const m of source.matchAll(REQUIRE)) {
      entry.deps[m[2]] = this.add(this.resolve(m[2], fromDir || this.nodeModules));
    }
    return id;
  }

  // Quelltext: registriert alle Module in der globalen Tabelle "registry"
  // (z. B. HavoraModules) und gibt keine Werte aus.
  emit(registry) {
    const out = [`(function (R) {`, `  'use strict';`];
    for (const [id, entry] of this.modules) {
      out.push(`  R.define(${JSON.stringify(id)}, ${JSON.stringify(entry.deps)}, function (module, exports, require) {`);
      out.push(entry.source);
      out.push(`  });`);
    }
    out.push(`})(${registry});`);
    return out.join('\n') + '\n';
  }
}

// Laufzeit der Modultabelle (klassisches Skript, kein eval)
const RUNTIME = `var HavoraModules = (function () {
  'use strict';
  var defs = {}, cache = {};
  function load(id) {
    if (cache[id]) return cache[id].exports;
    var def = defs[id];
    if (!def) throw new Error('Modul fehlt: ' + id);
    var module = {exports: {}};
    cache[id] = module;
    def.factory.call(module.exports, module, module.exports, function (request) {
      var target = def.deps[request];
      if (!target) throw new Error('require(' + request + ') in ' + id + ' nicht gebündelt');
      return load(target);
    });
    return module.exports;
  }
  return {
    define: function (id, deps, factory) { if (!defs[id]) defs[id] = {deps: deps, factory: factory}; },
    load: load
  };
})();
`;

module.exports = {Bundler, RUNTIME};
