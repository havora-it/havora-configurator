/* Havora Configurator – Ablauf der Seite: Zielversion und Vorlage, Module,
 * Abschnitte als Schritte, Prüfung, Vorschau, Download (ADR 0031).
 * Speichert nichts (kein localStorage, keine Cookies) und baut keine
 * Verbindung auf; Bündel werden als Skripte mit SRI nachgeladen.
 * SPDX-License-Identifier: AGPL-3.0-or-later */
(function () {
  'use strict';

  var CONFIG = HavoraConfig;
  var I18N = HavoraI18n;
  var el = HavoraForm.el;
  var ROOT_REQUIRED = [];

  var app = {
    lang: 'de',
    bundle: null,
    template: null,
    selected: [],          // gewählte Module aus CONFIG.choosable bzw. optionale
    state: {},             // Antworten ohne schema_version und modules
    step: 0,
    dirty: false,
    notice: null,          // Meldung im Startschritt (Datei geladen …)
    lastCheck: null
  };

  // --- Texte -------------------------------------------------------------------

  function lookup(group, key) {
    var own = I18N[app.lang] && I18N[app.lang][group];
    if (own && Object.prototype.hasOwnProperty.call(own, key)) return own[key];
    var de = I18N.de[group];
    return de && Object.prototype.hasOwnProperty.call(de, key) ? de[key] : undefined;
  }

  function t(key, vars) {
    var text = lookup('ui', key);
    if (text === undefined) text = key;
    Object.keys(vars || {}).forEach(function (k) { text = text.split('{' + k + '}').join(String(vars[k])); });
    return text;
  }

  function humanize(key) {
    var s = String(key).replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function pointer(path) {
    var out = '';
    path.forEach(function (p) { out += typeof p === 'number' ? '/items' : '/properties/' + p; });
    return out;
  }

  // Übersetzung aus dem Bündel (JSON-Pointer des Felds, ADR 0031)
  function bundleText(path, field) {
    if (app.lang === 'de' || !app.bundle) return undefined;
    var ptr = pointer(path);
    var owner = app.bundle.owners[path[0]];
    var src = owner === 'core' ? app.bundle.i18n.core : (app.bundle.i18n.modules[owner] || {});
    var entry = src[app.lang] && src[app.lang][ptr];
    return entry ? entry[field] : undefined;
  }

  function label(path, key, schema) {
    var pat = HavoraForm.pattern(path);
    var text = lookup('fields', pat) || bundleText(path, 'title');
    if (!text && path.length === 1) {
      var owner = app.bundle && app.bundle.owners[key];
      text = lookup('sections', key) || (owner && owner !== 'core' && lookup('modules', key));
    }
    return text || (schema && schema.title) || humanize(key);
  }

  function help(path, schema) {
    return bundleText(path, 'description') || (schema && schema.description) || '';
  }

  // --- Bündel ------------------------------------------------------------------

  function loadBundle(key, done) {
    var have = HavoraBundles.get(key);
    if (have) { done(have); return; }
    var entry = CONFIG.bundles.filter(function (b) { return b.key === key; })[0];
    var script = document.createElement('script');
    script.src = entry.file;
    // offline.html (file://): ohne SRI, Chromium prüft sie dort nicht
    if (!document.documentElement.hasAttribute('data-local')) script.integrity = entry.integrity;
    script.onload = function () { done(HavoraBundles.get(key)); };
    script.onerror = function () { showError(new Error('Bündel ' + entry.file + ' nicht ladbar')); };
    document.head.appendChild(script);
  }

  function useBundle(bundle) {
    app.bundle = bundle;
    ROOT_REQUIRED = bundle.prefill.required || [];
  }

  function defaultBundleKey() {
    var list = CONFIG.bundles.slice().sort(function (a, b) {
      var va = a.schema_version.split('.').map(Number), vb = b.schema_version.split('.').map(Number);
      return vb[0] - va[0] || vb[1] - va[1] || (a.preview === b.preview ? 0 : a.preview ? 1 : -1);
    });
    var release = list.filter(function (b) { return !b.preview; });
    return (release[0] || list[0]).key;
  }

  // --- Module --------------------------------------------------------------------

  function template() {
    return CONFIG.templates.filter(function (x) { return x.id === app.template; })[0] || CONFIG.templates[0];
  }

  // Stufe (ADR 0045): stage aus dem Bündel (havora-core >= 0.138.0); ältere
  // Bündel kennen nur tier base|optional, base gilt dann nach der Liste
  // grundsystem als required, sonst als standard
  function stageOf(name) {
    var mod = app.bundle.modules[name];
    if (mod.stage) return mod.stage;
    if (mod.tier !== 'base') return 'optional';
    return CONFIG.grundsystem.indexOf(name) >= 0 ? 'required' : 'standard';
  }

  // Kennt das Bündel modules.disabled? Erst mit Stufen (stage); bei älteren
  // stehen Standardmodule nicht in der Datei, die Auswahl wählt nur Abschnitte
  function hasStages() {
    var mods = app.bundle.modules;
    return Object.keys(mods).some(function (n) { return !!mods[n].stage; });
  }

  // Grundsystem: immer dabei, nicht abwählbar
  function fixedModules() {
    return Object.keys(app.bundle.modules).filter(function (n) { return stageOf(n) === 'required'; })
      .sort(function (a, b) { return CONFIG.grundsystem.indexOf(a) - CONFIG.grundsystem.indexOf(b); });
  }

  // Zur Wahl: Standardmodule (ohne Helfer, die nur als Abhängigkeit kommen) und optionale
  function choosable() {
    var mods = app.bundle.modules;
    var list = CONFIG.choosable.filter(function (n) { return mods[n] && stageOf(n) !== 'required'; });
    Object.keys(mods).forEach(function (n) {
      if (stageOf(n) === 'optional' && list.indexOf(n) < 0) list.push(n);
    });
    return list;
  }

  // Aktive Module: Grundsystem, Auswahl, Abhängigkeiten
  function activeModules() {
    var mods = app.bundle.modules;
    var out = [];
    function add(name) {
      if (!mods[name] || out.indexOf(name) >= 0) return;
      out.push(name);
      (mods[name].requires || []).forEach(add);
      (CONFIG.implies[name] || []).forEach(add);
    }
    fixedModules().forEach(add);
    app.selected.forEach(add);
    return out;
  }

  // Abgewählte Standardmodule (modules.disabled); Helfer nie, sie kommen nur mit den Modulen, die sie brauchen
  function disabledModules() {
    if (!hasStages()) return [];
    var active = activeModules();
    return Object.keys(app.bundle.modules).filter(function (n) {
      return stageOf(n) === 'standard' && active.indexOf(n) < 0 && CONFIG.helpers.indexOf(n) < 0;
    }).sort();
  }

  function sectionsOf(modules) {
    var owners = app.bundle.owners;
    var out = [];
    modules.forEach(function (m) {
      Object.keys(owners).forEach(function (s) { if (owners[s] === m && out.indexOf(s) < 0) out.push(s); });
    });
    return out;
  }

  function stepSections(step) {
    if (!step.sections) return [];
    var owners = app.bundle.owners;
    var explicit = [];
    CONFIG.steps.forEach(function (s) { if (Array.isArray(s.sections)) explicit = explicit.concat(s.sections); });
    var props = app.bundle.prefill.properties;
    var visible = function (s) { return props[s] && CONFIG.hidden.indexOf(s) < 0; };
    if (step.sections === '@modules') {
      return sectionsOf(activeModules()).filter(function (s) { return explicit.indexOf(s) < 0 && visible(s); });
    }
    if (step.sections === '@rest') {
      return Object.keys(props).filter(function (s) {
        return owners[s] === 'core' && explicit.indexOf(s) < 0 && visible(s);
      });
    }
    return step.sections.filter(function (s) {
      var owner = owners[s];
      return visible(s) && (owner === 'core' || activeModules().indexOf(owner) >= 0);
    });
  }

  function stepOf(section) {
    for (var i = 0; i < CONFIG.steps.length; i++) {
      if (stepSections(CONFIG.steps[i]).indexOf(section) >= 0) return i;
    }
    if (section === 'modules' || section === 'schema_version') return 1;
    return CONFIG.steps.length - 1;
  }

  // --- Datei ---------------------------------------------------------------------

  function fileData() {
    var data = HavoraAnswers.prune(JSON.parse(JSON.stringify(app.state))) || {};
    var active = activeModules();
    var owners = app.bundle.owners;
    Object.keys(data).forEach(function (s) {
      var owner = owners[s];
      if (owner && owner !== 'core' && active.indexOf(owner) < 0) delete data[s];
    });
    var optional = active.filter(function (m) { return stageOf(m) === 'optional'; });
    var disabled = disabledModules();
    delete data.modules;
    if (optional.length || disabled.length) data.modules = {optional: optional};
    if (disabled.length) data.modules.disabled = disabled;
    // Pflichtabschnitte ohne eigene Pflichtfelder (z. B. storage im Profil
    // prefill) als leerer Abschnitt: dann gelten die Standardwerte, und die
    // Einrichtung fragt den Rest
    var props = app.bundle.prefill.properties;
    ROOT_REQUIRED.forEach(function (s) {
      var schema = HavoraForm.resolve(props[s] || {}, app.bundle.prefill);
      if (data[s] === undefined && schema.type === 'object' && !(schema.required || []).length) data[s] = {};
    });
    data.schema_version = app.bundle.schema_version;
    return data;
  }

  function fileOrder() {
    var order = [];
    CONFIG.steps.forEach(function (s) {
      stepSections(s).forEach(function (x) { if (order.indexOf(x) < 0) order.push(x); });
      if (s.id === 'access') order.push('modules');
    });
    return order;
  }

  function fileText() {
    var b = app.bundle;
    var fixed = fixedModules();
    var extra = activeModules().filter(function (m) { return fixed.indexOf(m) < 0; });
    var header = [
      'havora.yaml – erzeugt mit dem Havora Configurator ' + CONFIG.version,
      'Schema-Bündel ' + b.bundle + (b.preview ? ' (Vorschau)' : '') + ', ' + b.suite + ', Stand ' + b.built,
      'Vorlage: ' + template().id + (extra.length ? ', dazu: ' + extra.join(', ') : ''),
      'Erstellt: ' + new Date().toISOString().slice(0, 10),
      'Secrets stehen nie in dieser Datei; die Einrichtung fragt sie auf dem Server ab.'
    ];
    return HavoraAnswers.stringify(fileData(), header, fileOrder());
  }

  function runCheck(allowMissing) {
    var data = fileData();
    var result = HavoraCheck.run(data, app.bundle, {profile: 'prefill', allowMissing: allowMissing});
    app.lastCheck = result;
    return result;
  }

  // --- Darstellung -----------------------------------------------------------------

  function translateStatic() {
    document.documentElement.lang = app.lang;
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (node) {
      node.textContent = t(node.getAttribute('data-i18n'));
    });
    document.getElementById('version').textContent = t('footer_version', {version: CONFIG.version, schema: CONFIG.schemaPackage});
  }

  function renderSteps() {
    var list = document.getElementById('steps');
    list.textContent = '';
    CONFIG.steps.forEach(function (step, i) {
      var item = el('li', {}, []);
      var button = el('button', {type: 'button', className: 'step-link', text: lookup('steps', step.id) || step.id,
        'aria-current': i === app.step ? 'step' : null});
      button.addEventListener('click', function () { go(i); });
      item.appendChild(button);
      list.appendChild(item);
    });
  }

  function renderer() {
    return new HavoraForm.Renderer({
      t: t, label: label, help: help, root: app.bundle.prefill, state: app.state,
      promote: function (pat) { return CONFIG.promote.indexOf(pat) >= 0; },
      hidden: function (path) { return path.length === 1 && CONFIG.hidden.indexOf(path[0]) >= 0; },
      onChange: function () { app.dirty = true; },
      rerender: function (focusPath) { render(focusPath); }
    });
  }

  function heading(text) {
    return el('h2', {id: 'step-title', tabindex: '-1', text: text});
  }

  function renderStart(box) {
    box.appendChild(heading(t('start_title')));
    box.appendChild(el('p', {text: t('start_intro')}));
    if (app.notice) box.appendChild(el('p', {className: 'notice', role: 'status', text: app.notice}));

    var sel = el('select', {id: 'bundle', 'aria-describedby': 'bundle-help'});
    CONFIG.bundles.slice().reverse().forEach(function (b) {
      sel.appendChild(el('option', {value: b.key, text: t('bundle_option', {schema_version: b.schema_version, bundle: b.bundle,
        built: b.built, preview: b.preview ? ', ' + t('preview') : ''})}));
    });
    sel.value = app.bundle.key;
    sel.addEventListener('change', function () {
      loadBundle(sel.value, function (b) { useBundle(b); render(); });
    });
    box.appendChild(el('div', {className: 'field'}, [el('label', {'for': 'bundle', className: 'label', text: t('target_version')}),
      el('p', {className: 'help', id: 'bundle-help', text: t('target_help')}), sel]));

    var group = el('fieldset', {className: 'field templates'}, [el('legend', {className: 'label', text: t('template')}),
      el('p', {className: 'help', text: t('template_help')})]);
    CONFIG.templates.forEach(function (tpl) {
      var id = 'tpl-' + tpl.id;
      var info = lookup('templates', tpl.id) || {label: tpl.id, description: ''};
      var radio = el('input', {type: 'radio', name: 'template', id: id, value: tpl.id, 'aria-describedby': id + '-d'});
      radio.checked = app.template === tpl.id;
      radio.addEventListener('change', function () { setTemplate(tpl.id); render(); });
      group.appendChild(el('div', {className: 'choice-card'}, [radio,
        el('label', {'for': id}, [el('strong', {text: info.label}), el('span', {id: id + '-d', text: info.description})])]));
    });
    box.appendChild(group);

    var file = el('input', {type: 'file', id: 'open', accept: '.yaml,.yml,application/yaml,text/yaml', 'aria-describedby': 'open-help'});
    file.addEventListener('change', function () { if (file.files[0]) openFile(file.files[0]); });
    box.appendChild(el('div', {className: 'field'}, [el('label', {'for': 'open', className: 'label', text: t('open_file')}),
      el('p', {className: 'help', id: 'open-help', text: t('open_help')}), file]));
  }

  function moduleName(name) {
    return lookup('modules', name) || name;
  }

  function stageLabel(name) {
    var stage = stageOf(name);
    return stage === 'required' ? t('stage_required') : stage === 'standard' ? t('stage_standard') : t('stage_optional');
  }

  function renderModules(box) {
    box.appendChild(heading(t('modules_title')));
    var fixed = fixedModules();
    box.appendChild(el('p', {text: t('modules_intro', {fixed: fixed.map(moduleName).join(', ')})}));
    var group = el('fieldset', {className: 'field modules'}, [el('legend', {className: 'label', text: t('modules_title')})]);
    choosable().forEach(function (name) {
      var mod = app.bundle.modules[name];
      var id = 'mod-' + name;
      var cb = el('input', {type: 'checkbox', id: id, 'aria-describedby': id + '-d'});
      cb.checked = app.selected.indexOf(name) >= 0;
      cb.addEventListener('change', function () {
        app.selected = app.selected.filter(function (m) { return m !== name; });
        if (cb.checked) app.selected.push(name);
        app.dirty = true;
      });
      var deps = (mod.requires || []).concat(CONFIG.implies[name] || []).filter(function (d, i, all) {
        return d !== 'host' && fixed.indexOf(d) < 0 && all.indexOf(d) === i;
      });
      var section = app.bundle.prefill.properties[mod.sections[0]] || {};
      var desc = (section.description || '').split(/\.\s|:\s/)[0];
      var text = [desc, deps.length ? t('modules_implied', {modules: deps.map(moduleName).join(', ')}) : '']
        .filter(Boolean).join(' – ');
      group.appendChild(el('div', {className: 'choice-card'}, [cb, el('label', {'for': id}, [
        el('strong', {text: moduleName(name) + ' (' + (stageOf(name) === 'optional' ? name + ', ' : '') +
          stageLabel(name) + ')'}),
        el('span', {id: id + '-d', text: text})])]));
    });
    box.appendChild(group);
    box.appendChild(el('p', {className: 'help', text: t(hasStages() ? 'modules_note' : 'modules_note_legacy')}));
  }

  function renderSections(box, step) {
    box.appendChild(heading(lookup('steps', step.id) || step.id));
    if (step.id === 'more') box.appendChild(el('p', {text: t('more_intro')}));
    var sections = stepSections(step);
    if (!sections.length) {
      box.appendChild(el('p', {text: t('empty_section')}));
      return;
    }
    var r = renderer();
    var props = app.bundle.prefill.properties;
    sections.forEach(function (s) {
      var node = r.render(props[s], [s], ROOT_REQUIRED.indexOf(s) >= 0);
      if (node.tagName !== 'SECTION') {
        node = el('section', {className: 'section'}, [node]);
      }
      box.appendChild(node);
    });
  }

  function guessRefs(data) {
    var refs = [];
    (function walk(node) {
      if (Array.isArray(node)) node.forEach(walk);
      else if (node && typeof node === 'object') Object.keys(node).forEach(function (k) { walk(node[k]); });
      else if (typeof node === 'string' && node.indexOf('secret:') === 0 && refs.indexOf(node.slice(7)) < 0) refs.push(node.slice(7));
    })(data);
    return refs;
  }

  function renderFinish(box) {
    box.appendChild(heading(t('finish_title')));
    var full = runCheck(false);
    var partial = full.ok ? full : runCheck(true);
    var status = el('div', {className: 'check-result', role: 'status'});
    var errors = full.findings.filter(function (f) { return f.level === HavoraCheck.ERROR; });
    var complete = full.ok;
    var partialOk = !complete && partial.ok;
    if (complete) {
      status.appendChild(el('p', {className: 'ok', text: t('check_ok', {bundle: app.bundle.bundle})}));
    } else if (partialOk) {
      status.appendChild(el('p', {className: 'warn', text: t('check_ok_partial', {missing: partial.missing.join(', ')})}));
    } else {
      var realErrors = partial.findings.filter(function (f) { return f.level === HavoraCheck.ERROR; });
      var shown = realErrors.length ? realErrors : errors;
      status.appendChild(el('p', {className: 'bad', text: t('check_failed', {n: shown.length})}));
      status.appendChild(findingList(shown));
    }
    var notes = (complete ? full : partial).findings.filter(function (f) { return f.level !== HavoraCheck.ERROR; });
    if (notes.length) {
      status.appendChild(el('p', {text: t('notes')}));
      status.appendChild(findingList(notes));
    }
    box.appendChild(status);

    var text = fileText();
    var actions = el('div', {className: 'actions'});
    var download = el('button', {type: 'button', text: t('download')});
    download.disabled = !complete;
    download.addEventListener('click', function () { save(text); });
    actions.appendChild(download);
    if (partialOk) {
      var dl2 = el('button', {type: 'button', className: 'secondary', text: t('download_partial')});
      dl2.addEventListener('click', function () { save(text); });
      actions.appendChild(dl2);
    }
    var copy = el('button', {type: 'button', className: 'secondary', text: t('copy')});
    var copied = el('span', {className: 'copied', role: 'status'});
    copy.addEventListener('click', function () {
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { copied.textContent = t('copied'); });
    });
    actions.appendChild(copy);
    actions.appendChild(copied);
    box.appendChild(actions);

    box.appendChild(el('h3', {text: t('preview_title')}));
    box.appendChild(el('pre', {className: 'yaml', tabindex: '0', 'aria-label': t('preview_title')}, [el('code', {text: text})]));

    var refs = guessRefs(fileData());
    var guide = el('ol', {className: 'guide'}, [el('li', {text: t('guide_1')}), el('li', {text: t('guide_2')}),
      el('li', {text: t('guide_3')}), el('li', {text: t('guide_4')})]);
    box.appendChild(el('section', {className: 'section guide-box', 'aria-labelledby': 'guide-h'}, [
      el('h3', {id: 'guide-h', text: t('guide_title')}), guide,
      el('p', {text: t('guide_secrets', {refs: refs.length ? ' (' + refs.join(', ') + ')' : ''})}),
      el('p', {text: t('guide_hardware')})]));
  }

  function findingList(findings) {
    var list = el('ul', {className: 'findings'});
    findings.forEach(function (f) {
      var path = f.property ? (f.path ? f.path + '/' : '') + f.property : f.path;
      var item = el('li', {className: f.level === HavoraCheck.ERROR ? 'bad' : 'note'},
        [t('error_at', {path: path || t('root'), message: f.message}) + ' ']);
      var target = path.split('/')[0];
      if (target) {
        var link = el('button', {type: 'button', className: 'linkish', text: t('goto')});
        link.addEventListener('click', function () { go(stepOf(target), path); });
        item.appendChild(link);
      }
      list.appendChild(item);
    });
    return list;
  }

  // Meldungen an die Felder schreiben (nur Fehler, die zu diesem Schritt gehören)
  function markErrors(box, sections) {
    if (!sections.length) return;
    var result = runCheck(true);
    var mine = result.findings.filter(function (f) {
      return f.level === HavoraCheck.ERROR && sections.indexOf(f.path.split('/')[0]) >= 0;
    });
    if (!mine.length) return;
    var summary = el('div', {className: 'check-result', role: 'alert'}, [el('p', {className: 'bad', text: t('errors_in_step')}),
      findingList(mine)]);
    box.insertBefore(summary, box.children[1] || null);
    mine.forEach(function (f) {
      var target = findTarget(box, f.path);
      if (!target) return;
      var err = target.querySelector(':scope > .error');
      if (err) err.textContent = (err.textContent ? err.textContent + ' ' : '') + f.message;
      var input = target.querySelector(':scope > input, :scope > select, :scope > textarea');
      if (input) input.setAttribute('aria-invalid', 'true');
    });
  }

  function findTarget(box, path) {
    var parts = path.split('/');
    while (parts.length) {
      var node = box.querySelector('[data-path="' + parts.join('/').replace(/"/g, '') + '"]');
      if (node) return node;
      parts.pop();
    }
    return null;
  }

  function render(focusPath) {
    var box = document.getElementById('step');
    box.textContent = '';
    var step = CONFIG.steps[app.step];
    try {
      if (step.id === 'start') renderStart(box);
      else if (step.id === 'modules') renderModules(box);
      else if (step.id === 'finish') renderFinish(box);
      else {
        renderSections(box, step);
        if (app.dirty) markErrors(box, stepSections(step));
      }
    } catch (e) {
      showError(e);
    }
    renderSteps();
    document.getElementById('step-count').textContent = t('step_of', {n: app.step + 1, total: CONFIG.steps.length});
    document.getElementById('back').disabled = app.step === 0;
    document.getElementById('next').hidden = app.step === CONFIG.steps.length - 1;
    var target = focusPath ? findTarget(box, focusPath) : null;
    if (target) {
      var input = target.querySelector('input,select,textarea,button') || target;
      if (input.focus) input.focus();
      if (target.scrollIntoView) target.scrollIntoView({block: 'center'});
    }
  }

  function go(i, focusPath) {
    app.step = Math.max(0, Math.min(CONFIG.steps.length - 1, i));
    render(focusPath);
    if (!focusPath) {
      var h = document.getElementById('step-title');
      if (h) h.focus();
      window.scrollTo(0, 0);
    }
  }

  function showError(e) {
    var box = document.getElementById('step');
    box.appendChild(el('p', {className: 'bad', role: 'alert', text: t('js_error', {message: e && e.message})}));
    if (window.console) console.error(e);
  }

  // --- Datei öffnen und speichern -------------------------------------------------

  function setTemplate(id) {
    app.template = id;
    app.selected = (template().preselect || []).slice();
  }

  function openFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try {
        parsed = HavoraAnswers.parse(String(reader.result));
        if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) throw new Error('kein YAML-Objekt');
      } catch (e) {
        app.notice = t('open_failed', {name: file.name, message: e.message.split('\n')[0]});
        render();
        return;
      }
      var data = parsed.data;
      var wanted = typeof data.schema_version === 'string' ? data.schema_version : null;
      var match = wanted && CONFIG.bundles.filter(function (b) { return b.schema_version === wanted; })
        .sort(function (a, b) { return (a.preview ? 1 : 0) - (b.preview ? 1 : 0); })[0];
      loadBundle(match ? match.key : app.bundle.key, function (bundle) {
        useBundle(bundle);
        var listed = function (key) {
          return (data.modules && Array.isArray(data.modules[key])) ? data.modules[key] : [];
        };
        var optional = listed('optional'), disabled = listed('disabled');
        delete data.schema_version;
        delete data.modules;
        var present = Object.keys(data).map(function (s) { return bundle.owners[s]; });
        // Mit Stufen: Standardmodule gewählt, außer in modules.disabled; sonst wie bisher nach den Abschnitten
        var stages = hasStages();
        app.selected = choosable().filter(function (m) {
          if (stageOf(m) === 'optional') return optional.indexOf(m) >= 0 || present.indexOf(m) >= 0;
          return stages ? disabled.indexOf(m) < 0 : present.indexOf(m) >= 0;
        });
        var standard = CONFIG.templates[1];
        var useStandard = standard.preselect.some(function (m) { return app.selected.indexOf(m) >= 0; });
        app.template = useStandard ? standard.id : CONFIG.templates[0].id;
        app.state = data;
        app.dirty = true;
        app.notice = t('opened', {name: file.name, bundle: bundle.bundle}) +
          (wanted && !match ? ' ' + t('open_version', {version: wanted, bundle: bundle.schema_version}) : '');
        render();
      });
    };
    reader.readAsText(file);
  }

  function save(text) {
    var blob = new Blob([text], {type: 'application/yaml'});
    var url = URL.createObjectURL(blob);
    var a = el('a', {href: url, download: 'havora.yaml'});
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    app.dirty = false;
  }

  // --- Start -------------------------------------------------------------------------

  function initLanguage() {
    var sel = document.getElementById('lang');
    Object.keys(I18N).forEach(function (code) {
      sel.appendChild(el('option', {value: code, text: I18N[code].language || code}));
    });
    sel.value = app.lang;
    sel.addEventListener('change', function () {
      app.lang = sel.value;
      translateStatic();
      render();
    });
  }

  function initLicenses() {
    var dialog = document.getElementById('licenses');
    var list = document.getElementById('licenses-list');
    list.appendChild(el('li', {}, [el('a', {href: 'licenses/AGPL-3.0-or-later.txt', text: t('license_own')})]));
    CONFIG.thirdParty.forEach(function (p) {
      list.appendChild(el('li', {}, [el('a', {href: p.file, text: p.name + ' ' + p.version + ' (' + p.license + ')'}),
        ' – ' + p.use]));
    });
    list.appendChild(el('li', {}, [el('a', {href: 'licenses/Sora-OFL.txt', text: t('license_font')})]));
    list.appendChild(el('li', {text: t('license_brand')}));
    document.getElementById('licenses-open').addEventListener('click', function () { dialog.showModal(); });
    document.getElementById('licenses-close').addEventListener('click', function () { dialog.close(); });
  }

  function init() {
    var loading = document.getElementById('loading');
    if (loading) loading.hidden = true;
    initLanguage();
    initLicenses();
    translateStatic();
    document.getElementById('back').addEventListener('click', function () { go(app.step - 1); });
    document.getElementById('next').addEventListener('click', function () { go(app.step + 1); });
    window.addEventListener('beforeunload', function (e) {
      if (app.dirty) { e.preventDefault(); e.returnValue = t('leave_warning'); }
    });
    setTemplate(CONFIG.templates[CONFIG.templates.length - 1].id);
    loadBundle(defaultBundleKey(), function (bundle) {
      useBundle(bundle);
      // #schritt=N öffnet einen Schritt direkt (Verweise, Bildschirmfotos)
      var m = /schritt=(\d+)/.exec(window.location.hash);
      go(m ? parseInt(m[1], 10) - 1 : 0);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
