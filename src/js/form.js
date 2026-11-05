/* Havora Configurator – Formulare aus dem Schema (eigener Renderer, kein
 * Framework, ADR 0031). Wenige Feldarten: Text, Zahl, Auswahl, ja/nein,
 * Liste (eine Zeile je Eintrag), Liste von Abschnitten, YAML für Tabellen
 * und gemischte Werte. Werte stehen in einem Objekt (state); leere Felder
 * kommen nicht in die Datei.
 * SPDX-License-Identifier: AGPL-3.0-or-later */
var HavoraForm = (function () {
  'use strict';

  var uid = 0;

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'className') node.className = v;
      else node.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  function nextId(prefix) {
    uid += 1;
    return prefix + '-' + uid;
  }

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  // --- Werte im Zustand ------------------------------------------------------

  function getAt(state, path) {
    var node = state;
    for (var i = 0; i < path.length; i++) {
      if (node === null || node === undefined) return undefined;
      node = node[path[i]];
    }
    return node;
  }

  function setAt(state, path, value) {
    var node = state;
    for (var i = 0; i < path.length - 1; i++) {
      var key = path[i];
      if (node[key] === null || typeof node[key] !== 'object') node[key] = typeof path[i + 1] === 'number' ? [] : {};
      node = node[key];
    }
    var last = path[path.length - 1];
    if (value === undefined) {
      if (Array.isArray(node)) node[last] = undefined;
      else delete node[last];
    } else {
      node[last] = value;
    }
  }

  // --- Schema ----------------------------------------------------------------

  function resolve(schema, root) {
    return HavoraCheck.resolve(schema || {}, root);
  }

  // Varianten (oneOf/anyOf) aufgelöst
  function branches(schema, root) {
    var list = schema.oneOf || schema.anyOf || [];
    return list.map(function (b) { return resolve(b, root); });
  }

  // Auswahlwerte: enum, const oder nur const-Varianten
  function choices(schema, root) {
    if (Array.isArray(schema['enum'])) return schema['enum'].slice();
    if (Object.prototype.hasOwnProperty.call(schema, 'const')) return [schema['const']];
    var bs = branches(schema, root);
    if (bs.length && bs.every(function (b) { return Array.isArray(b['enum']) || 'const' in b; })) {
      var out = [];
      bs.forEach(function (b) { (b['enum'] || [b['const']]).forEach(function (v) { out.push(v); }); });
      return out;
    }
    return null;
  }

  function types(schema, root) {
    if (typeof schema.type === 'string') return [schema.type];
    if (Array.isArray(schema.type)) return schema.type.slice();
    var out = [];
    branches(schema, root).forEach(function (b) {
      types(b, root).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
      if ('const' in b) {
        var t = typeof b['const'] === 'number' ? (Number.isInteger(b['const']) ? 'integer' : 'number') : typeof b['const'];
        if (out.indexOf(t) < 0) out.push(t);
      }
    });
    return out;
  }

  function isSecret(schema) {
    return typeof schema.pattern === 'string' && schema.pattern.indexOf('^secret:') === 0;
  }

  function kind(schema, root) {
    if (schema['x-havora-setup'] === 'ask') return 'ask';
    var t = types(schema, root);
    var c = choices(schema, root);
    if (c && c.length) return 'choice';
    if (isObj(schema.properties) || (t.length === 1 && t[0] === 'object' && !isObj(schema.additionalProperties))) {
      return 'object';
    }
    if (t.length === 1 && t[0] === 'object') return 'map';
    if (t.length === 1 && t[0] === 'array') {
      var items = resolve(schema.items, root);
      if (isObj(items.properties)) return 'objects';
      var ic = choices(items, root);
      if (ic && ic.length) return 'multi';
      return 'lines';
    }
    if (t.length === 1 && t[0] === 'boolean') return 'boolean';
    if (t.length === 1 && (t[0] === 'integer' || t[0] === 'number')) return 'number';
    if (t.length === 1 && t[0] === 'string') return isSecret(schema) ? 'secret' : 'text';
    if (t.length === 2 && t.indexOf('boolean') >= 0 && t.indexOf('null') >= 0) return 'boolean';
    return 'yaml';
  }

  // Text → Wert, passend zu den erlaubten Typen
  function coerce(text, schema, root) {
    var t = types(schema, root);
    var trimmed = text.trim();
    if (trimmed === '') return undefined;
    if ((t.indexOf('integer') >= 0) && /^-?[0-9]+$/.test(trimmed)) return parseInt(trimmed, 10);
    if ((t.indexOf('number') >= 0) && /^-?[0-9]+(\.[0-9]+)?$/.test(trimmed)) return parseFloat(trimmed);
    if (t.indexOf('boolean') >= 0 && (trimmed === 'true' || trimmed === 'false')) return trimmed === 'true';
    return trimmed;
  }

  function display(value) {
    if (value === undefined || value === null) return '';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  // --- Renderer ----------------------------------------------------------------

  /**
   * ctx: {t(key, vars), label(path, key, schema), help(path, schema), promote(pathPattern),
   *       root (Schema), state, onChange(), rerender()}
   */
  function Renderer(ctx) {
    this.ctx = ctx;
  }

  function pattern(path) {
    return path.map(function (p) { return typeof p === 'number' ? '*' : p; }).join('/');
  }

  Renderer.prototype.fieldShell = function (path, schema, required, inner, labelFor, extraHelp) {
    var ctx = this.ctx;
    var key = path[path.length - 1];
    var id = labelFor || nextId('f');
    var helpId = id + '-help';
    var errId = id + '-err';
    var label = el('label', {'for': id, className: 'label'}, [ctx.label(path, key, schema)]);
    if (required) label.appendChild(el('span', {className: 'req', text: ' (' + ctx.t('required') + ')'}));
    var helpText = ctx.help(path, schema);
    var help = [];
    if (helpText) help.push(el('p', {className: 'help', id: helpId, text: helpText}));
    (extraHelp || []).forEach(function (h) { help.push(el('p', {className: 'help hint', text: h})); });
    var wrap = el('div', {className: 'field', 'data-path': path.join('/')},
      [label].concat(help, [inner, el('p', {className: 'error', id: errId, 'aria-live': 'polite'})]));
    var described = (helpText ? helpId + ' ' : '') + errId;
    var target = inner.tagName === 'DIV' ? inner.querySelector('input,select,textarea') : inner;
    if (target) {
      target.id = id;
      target.setAttribute('aria-describedby', described);
      if (required) target.setAttribute('aria-required', 'true');
    }
    return wrap;
  };

  Renderer.prototype.render = function (schema, path, required, parentRequired) {
    var ctx = this.ctx;
    var root = ctx.root;
    schema = resolve(schema, root);
    var k = kind(schema, root);
    var self = this;
    var value = getAt(ctx.state, path);
    var defaultValue = schema['default'];
    var prefer = schema['x-havora-setup'] === 'prefer' ? [ctx.t('prefer_hint')] : [];
    var input;

    switch (k) {
      case 'ask':
        return el('div', {className: 'field ask', 'data-path': path.join('/')}, [
          el('p', {className: 'label', text: ctx.label(path, path[path.length - 1], schema)}),
          el('p', {className: 'help hint', text: ctx.t('ask_hint')})]);

      case 'object':
        return this.object(schema, path, required, parentRequired);

      case 'objects':
        return this.objects(schema, path, required);

      case 'choice': {
        var values = choices(schema, root);
        input = el('select', {});
        var first = required ? ctx.t('please_choose') :
          (defaultValue !== undefined ? ctx.t('default_choice', {value: display(defaultValue)}) : ctx.t('no_choice'));
        input.appendChild(el('option', {value: '', text: first}));
        values.forEach(function (v, i) {
          input.appendChild(el('option', {value: String(i), text: display(v)}));
        });
        var idx = -1;
        values.forEach(function (v, i) { if (JSON.stringify(v) === JSON.stringify(value)) idx = i; });
        input.value = idx >= 0 ? String(idx) : '';
        if (value !== undefined && idx < 0) {
          // Wert aus einer geöffneten Datei, den das Schema nicht kennt: sichtbar lassen
          input.appendChild(el('option', {value: 'keep', text: display(value)}));
          input.value = 'keep';
        }
        input.addEventListener('change', function () {
          if (input.value === 'keep') return;
          self.set(path, input.value === '' ? undefined : values[parseInt(input.value, 10)]);
        });
        return this.fieldShell(path, schema, required, input, null, prefer);
      }

      case 'boolean': {
        input = el('select', {});
        var firstB = required ? ctx.t('please_choose') :
          (defaultValue !== undefined ? ctx.t('default_choice', {value: ctx.t(defaultValue ? 'yes' : 'no')}) : ctx.t('no_choice'));
        input.appendChild(el('option', {value: '', text: firstB}));
        input.appendChild(el('option', {value: 'true', text: ctx.t('yes')}));
        input.appendChild(el('option', {value: 'false', text: ctx.t('no')}));
        input.value = value === true ? 'true' : value === false ? 'false' : '';
        input.addEventListener('change', function () {
          self.set(path, input.value === '' ? undefined : input.value === 'true');
        });
        return this.fieldShell(path, schema, required, input, null, prefer);
      }

      case 'number': {
        input = el('input', {type: 'number', inputmode: 'numeric', step: types(schema, root)[0] === 'integer' ? '1' : 'any',
          min: schema.minimum, max: schema.maximum, placeholder: defaultValue !== undefined ? display(defaultValue) : null});
        input.value = display(value);
        input.addEventListener('input', function () { self.set(path, coerce(input.value, schema, root)); });
        return this.fieldShell(path, schema, required, input, null,
          defaultValue !== undefined ? prefer.concat([ctx.t('default', {value: display(defaultValue)})]) : prefer);
      }

      case 'secret':
      case 'text': {
        var ex = /secret:[a-z0-9_]+/.exec(schema.description || '');
        input = el('input', {type: 'text', spellcheck: 'false', autocomplete: 'off',
          placeholder: k === 'secret' ? (ex ? ex[0] : 'secret:' + String(path[path.length - 1])) :
            (defaultValue !== undefined ? display(defaultValue) : null)});
        input.value = display(value);
        input.addEventListener('input', function () { self.set(path, coerce(input.value, schema, root)); });
        var extra = prefer.slice();
        if (k === 'secret') extra.push(ctx.t('secret_hint'));
        else if (defaultValue !== undefined) extra.push(ctx.t('default', {value: display(defaultValue)}));
        return this.fieldShell(path, schema, required, input, null, extra);
      }

      case 'lines': {
        var items = resolve(schema.items, root);
        input = el('textarea', {rows: '3', spellcheck: 'false'});
        input.value = Array.isArray(value) ? value.map(display).join('\n') : display(value);
        input.addEventListener('input', function () {
          var list = input.value.split('\n').map(function (l) { return coerce(l, items, root); })
            .filter(function (v) { return v !== undefined; });
          self.set(path, list.length ? list : undefined);
        });
        var hints = prefer.concat([ctx.t('lines_hint')]);
        if (Array.isArray(defaultValue) && defaultValue.length) hints.push(ctx.t('default', {value: defaultValue.join(', ')}));
        return this.fieldShell(path, schema, required, input, null, hints);
      }

      case 'multi': {
        var options = choices(resolve(schema.items, root), root);
        var groupId = nextId('g');
        var box = el('div', {className: 'checks', role: 'group', 'aria-labelledby': groupId + '-l'});
        options.forEach(function (opt) {
          var cid = nextId('c');
          var cb = el('input', {type: 'checkbox', id: cid});
          cb.checked = Array.isArray(value) && value.indexOf(opt) >= 0;
          cb.addEventListener('change', function () {
            var current = (getAt(ctx.state, path) || []).slice();
            if (cb.checked && current.indexOf(opt) < 0) current.push(opt);
            if (!cb.checked) current = current.filter(function (v) { return v !== opt; });
            self.set(path, current.length ? current : undefined);
          });
          box.appendChild(el('div', {className: 'check'}, [cb, el('label', {'for': cid, text: display(opt)})]));
        });
        var helpM = ctx.help(path, schema);
        var hintM = Array.isArray(defaultValue) ? ctx.t('default', {value: defaultValue.join(', ') || '–'}) : null;
        return el('fieldset', {className: 'field multi', 'data-path': path.join('/')}, [
          el('legend', {id: groupId + '-l', className: 'label', text: ctx.label(path, path[path.length - 1], schema)}),
          helpM ? el('p', {className: 'help', text: helpM}) : null,
          hintM ? el('p', {className: 'help hint', text: hintM}) : null,
          box, el('p', {className: 'error', 'aria-live': 'polite'})]);
      }

      case 'map':
      case 'yaml':
      default: {
        input = el('textarea', {rows: k === 'map' ? '3' : '2', spellcheck: 'false'});
        var Y = HavoraAnswers.YAML;
        if (value !== undefined) {
          input.value = (typeof value === 'object') ? Y.stringify(value, {version: '1.1'}).trim() : display(value);
        }
        var err = null;
        input.addEventListener('input', function () {
          var text = input.value.trim();
          if (!text) { self.set(path, undefined); return; }
          try {
            var parsed = HavoraAnswers.parse(text).data;
            input.removeAttribute('aria-invalid');
            if (err) err.textContent = '';
            self.set(path, parsed);
          } catch (e) {
            input.setAttribute('aria-invalid', 'true');
            err = input.parentNode && input.parentNode.querySelector('.error');
            if (err) err.textContent = ctx.t('yaml_error', {message: e.message.split('\n')[0]});
          }
        });
        var hintsY = prefer.concat([ctx.t(k === 'map' ? 'map_hint' : 'yaml_hint')]);
        if (defaultValue !== undefined) hintsY.push(ctx.t('default', {value: display(defaultValue)}));
        return this.fieldShell(path, schema, required, input, null, hintsY);
      }
    }
  };

  Renderer.prototype.set = function (path, value) {
    setAt(this.ctx.state, path, value);
    this.ctx.onChange(path);
  };

  // Felder eines Abschnitts: Pflicht und wichtige zuerst, der Rest unter
  // „Weitere Einstellungen“
  Renderer.prototype.object = function (schema, path, required, parentRequired) {
    var ctx = this.ctx;
    var root = ctx.root;
    var self = this;
    var props = schema.properties || {};
    var req = Array.isArray(schema.required) ? schema.required : [];
    var basic = [], more = [];
    Object.keys(props).forEach(function (key) {
      var childPath = path.concat([key]);
      if (ctx.hidden(childPath)) return;
      var sub = resolve(props[key], root);
      var isReq = req.indexOf(key) >= 0;
      var hasValue = getAt(ctx.state, childPath) !== undefined;
      var important = isReq || ctx.promote(pattern(childPath)) || sub['x-havora-setup'];
      var simple = !('default' in sub) && kind(sub, root) !== 'object' && kind(sub, root) !== 'objects';
      if (important || (simple && path.length <= 1) || hasValue) basic.push([key, sub, isReq]);
      else more.push([key, sub, isReq]);
    });
    // Pflichtfelder in der Reihenfolge von required zuerst (Schema-Schlüssel
    // sind im Bündel alphabetisch sortiert)
    basic.sort(function (a, b) {
      var ia = req.indexOf(a[0]), ib = req.indexOf(b[0]);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return 0;
    });
    var body = [];
    basic.forEach(function (e) { body.push(self.render(e[1], path.concat([e[0]]), e[2], required)); });
    if (more.length) {
      var details = el('details', {className: 'more'}, [el('summary', {text: ctx.t('more_settings', {n: more.length})})]);
      more.forEach(function (e) { details.appendChild(self.render(e[1], path.concat([e[0]]), e[2], required)); });
      body.push(details);
    }
    var key = path[path.length - 1];
    var helpText = ctx.help(path, schema);
    var conditional = !required && req.length > 0;
    if (path.length === 1) {
      return el('section', {className: 'section', 'data-path': path.join('/'), 'aria-labelledby': 'sec-' + key}, [
        el('h3', {id: 'sec-' + key, text: ctx.label(path, key, schema)}),
        helpText ? el('p', {className: 'help', text: helpText}) : null,
        conditional ? el('p', {className: 'help hint', text: ctx.t('required_if')}) : null,
        el('p', {className: 'error', 'aria-live': 'polite'})
      ].concat(body));
    }
    var legend = el('legend', {text: ctx.label(path, key, schema)});
    if (required) legend.appendChild(el('span', {className: 'req', text: ' (' + ctx.t('required') + ')'}));
    return el('fieldset', {className: 'group', 'data-path': path.join('/')}, [
      legend,
      helpText ? el('p', {className: 'help', text: helpText}) : null,
      el('p', {className: 'error', 'aria-live': 'polite'})
    ].concat(body));
  };

  // Liste von Abschnitten (z. B. Nutzer, WireGuard-Geräte)
  Renderer.prototype.objects = function (schema, path, required) {
    var ctx = this.ctx;
    var self = this;
    var items = resolve(schema.items, ctx.root);
    var list = getAt(ctx.state, path);
    if (!Array.isArray(list)) list = [];
    var key = path[path.length - 1];
    var legend = el('legend', {text: ctx.label(path, key, schema)});
    if (required) legend.appendChild(el('span', {className: 'req', text: ' (' + ctx.t('required') + ')'}));
    var helpText = ctx.help(path, schema);
    var box = el('fieldset', {className: 'group list', 'data-path': path.join('/')}, [
      legend, helpText ? el('p', {className: 'help', text: helpText}) : null,
      el('p', {className: 'error', 'aria-live': 'polite'})]);
    list.forEach(function (item, i) {
      if (item === undefined) return;
      var itemPath = path.concat([i]);
      var part = self.object(items, itemPath, true);
      part.classList.add('item');
      var leg = part.querySelector('legend');
      if (leg) leg.textContent = ctx.t('item', {n: i + 1});
      var remove = el('button', {type: 'button', className: 'secondary small', text: ctx.t('remove_item', {n: i + 1})});
      remove.addEventListener('click', function () {
        var current = (getAt(ctx.state, path) || []).filter(function (_, j) { return j !== i; });
        setAt(ctx.state, path, current.length ? current : undefined);
        ctx.onChange(path);
        ctx.rerender(path.join('/'));
      });
      part.appendChild(remove);
      box.appendChild(part);
    });
    var add = el('button', {type: 'button', className: 'secondary', text: ctx.t('add_item')});
    add.addEventListener('click', function () {
      var current = (getAt(ctx.state, path) || []).filter(function (v) { return v !== undefined; });
      current.push({});
      setAt(ctx.state, path, current);
      ctx.onChange(path);
      ctx.rerender(path.concat([current.length - 1]).join('/'));
    });
    box.appendChild(add);
    return box;
  };

  return {Renderer: Renderer, el: el, getAt: getAt, setAt: setAt, kind: kind, resolve: resolve, pattern: pattern};
})();
