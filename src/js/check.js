/* Havora Configurator – Prüfung einer Antwortdatei ohne Server.
 *
 * Nachbau von `havora answers check` (havora-core, havora/check.py und
 * havora/answers_cli.py, Stand 0.50.1): Schema des Bündels (vorkompiliert,
 * Ajv standalone) plus die Querprüfungen ohne Server-Fakten. Beide
 * Implementierungen halten die Testvektoren aus havora-schema gleich
 * (tools/vectors.js in der CI). Meldungen wie in havora-core (Deutsch).
 * SPDX-License-Identifier: AGPL-3.0-or-later */
var HavoraCheck = (function (IP) {
  'use strict';

  var ERROR = 'FEHLER', WARNING = 'WARNUNG', INFO = 'HINWEIS';
  var SCHEMA_MAJOR = 1;
  var VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?$/;
  var REMOVED_SMTP = [['identity', 'authelia', 'smtp'], ['vault', 'smtp'], ['cloud', 'smtp'], ['mail', 'smarthost']];

  // Fehlender Schlüssel bzw. falscher Typ (KeyError, TypeError in Python):
  // in einer Teil-Datei entfällt die Prüfung
  function Missing(what) {
    this.name = 'Missing';
    this.message = 'fehlt: ' + what;
  }
  Missing.prototype = Object.create(Error.prototype);

  function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
  function has(o, k) { return isObj(o) && Object.prototype.hasOwnProperty.call(o, k); }
  // o[k] wie in Python: fehlt der Schlüssel, Abbruch der Prüfung
  function req(o, k) {
    if (!has(o, k)) throw new Missing(k);
    return o[k];
  }
  // o.get(k, d)
  function get(o, k, d) { return has(o, k) ? o[k] : d; }
  // Wahrheitswert wie in Python
  function truthy(v) {
    if (Array.isArray(v)) return v.length > 0;
    if (isObj(v)) return Object.keys(v).length > 0;
    return !!v;
  }
  function or(v, d) { return truthy(v) ? v : d; }
  function list(v) {
    if (!Array.isArray(v)) throw new Missing('Liste');
    return v;
  }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function finding(level, path, message, missing) {
    return {level: level, path: path, message: message, missing: !!missing};
  }
  function joinPath(parts) { return parts.map(String).join('/'); }

  function parseVersion(value, isFloat) {
    if (typeof value === 'number' && Number.isInteger(value) && !isFloat) return [value, null];
    if (typeof value === 'string') {
      var m = VERSION.exec(value);
      if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    }
    var shown = typeof value === 'string' ? "'" + value + "'" : String(value);
    throw new Error('schema_version ' + shown + ': erwartet "MAJOR.MINOR", z. B. "1.4"');
  }

  // --- Schema ---------------------------------------------------------------

  function resolve(schema, root) {
    var guard = 0;
    while (isObj(schema) && typeof schema.$ref === 'string' && guard++ < 32) {
      var ref = schema.$ref;
      if (ref.indexOf('#/') !== 0) throw new Error('Nur lokale $ref unterstützt: ' + ref);
      var target = root;
      ref.slice(2).split('/').forEach(function (part) { target = target[part]; });
      var merged = {};
      Object.keys(target).forEach(function (k) { merged[k] = target[k]; });
      Object.keys(schema).forEach(function (k) { if (k !== '$ref') merged[k] = schema[k]; });
      schema = merged;
    }
    return schema;
  }

  // havora.schema.apply_defaults
  function applyDefaults(schema, instance, root) {
    root = root || schema;
    schema = resolve(schema, root);
    if (isObj(instance)) {
      var props = schema.properties || {};
      Object.keys(props).forEach(function (key) {
        var sub = resolve(props[key], root);
        if (!has(instance, key)) {
          if (has(sub, 'default')) {
            instance[key] = clone(sub['default']);
          } else if (has(sub, 'properties') && !truthy(sub.required)) {
            var filled = applyDefaults(sub, {}, root);
            if (truthy(filled)) instance[key] = filled;
            return;
          } else {
            return;
          }
        }
        applyDefaults(sub, instance[key], root);
      });
    } else if (Array.isArray(instance) && isObj(schema.items)) {
      instance.forEach(function (item) { applyDefaults(schema.items, item, root); });
    }
    return instance;
  }

  function at(instance, pointer) {
    if (!pointer) return instance;
    var node = instance;
    pointer.slice(1).split('/').forEach(function (raw) {
      var key = raw.replace(/~1/g, '/').replace(/~0/g, '~');
      node = node == null ? undefined : node[key];
    });
    return node;
  }

  function pointerParts(pointer) {
    if (!pointer) return [];
    return pointer.slice(1).split('/').map(function (raw) { return raw.replace(/~1/g, '/').replace(/~0/g, '~'); });
  }

  // Ajv-Meldungen auf Deutsch (havora-core zeigt die englischen von
  // python3-jsonschema; Pfade und Ergebnis sind gleich)
  function ajvMessage(e) {
    var p = e.params || {};
    switch (e.keyword) {
      case 'required': return "Pflichtfeld '" + p.missingProperty + "' fehlt";
      case 'type': return 'erwartet ' + ({string: 'Text', integer: 'ganze Zahl', number: 'Zahl', boolean: 'ja/nein',
        object: 'Abschnitt (Objekt)', array: 'Liste', 'null': 'leer'}[p.type] || p.type);
      case 'pattern': return 'Form passt nicht (Muster ' + p.pattern + ')';
      case 'format': return 'kein gültiges Format ' + p.format;
      case 'enum': return 'erlaubt: ' + (p.allowedValues || []).map(function (v) { return JSON.stringify(v); }).join(', ');
      case 'const': return 'erlaubt nur ' + JSON.stringify(p.allowedValue);
      case 'minimum': return 'mindestens ' + p.limit;
      case 'maximum': return 'höchstens ' + p.limit;
      case 'exclusiveMinimum': return 'größer als ' + p.limit;
      case 'exclusiveMaximum': return 'kleiner als ' + p.limit;
      case 'minLength': return 'mindestens ' + p.limit + ' Zeichen';
      case 'maxLength': return 'höchstens ' + p.limit + ' Zeichen';
      case 'minItems': return 'mindestens ' + p.limit + ' Einträge';
      case 'maxItems': return 'höchstens ' + p.limit + ' Einträge';
      case 'uniqueItems': return 'Einträge doppelt (' + p.j + ' und ' + p.i + ')';
      case 'additionalProperties': return "unbekanntes Feld '" + p.additionalProperty + "'";
      case 'oneOf': return 'passt nicht zu genau einer der erlaubten Formen';
      case 'anyOf': return 'passt zu keiner der erlaubten Formen';
      case 'not': return 'diese Angabe ist hier nicht erlaubt';
      case 'contains': return 'ein passender Eintrag fehlt';
      case 'dependentRequired': return "braucht auch '" + p.missingProperty + "'";
      case 'multipleOf': return 'muss ein Vielfaches von ' + p.multipleOf + ' sein';
      default: return e.message || e.keyword;
    }
  }

  // --- Querprüfungen (havora/check.py) -------------------------------------

  // Stufe (ADR 0045, havora/tiers.py): stage aus dem Bündel; ältere Bündel
  // nur mit tier base (installiert = aktiv) bzw. optional
  function stageOf(module) {
    return module.stage || module.tier;
  }

  function activeModules(config, modules) {
    var section = req(config, 'modules');
    var enabled = list(req(section, 'optional'));
    var disabled = list(get(section, 'disabled', []));
    var out = {};
    Object.keys(modules).forEach(function (n) {
      var stage = stageOf(modules[n]);
      var on = stage === 'optional' ? enabled.indexOf(n) >= 0
        : stage === 'standard' ? disabled.indexOf(n) < 0 : true;
      if (on) out[n] = modules[n];
    });
    return out;
  }

  function acmeCa(config) {
    var acme = or(get(or(get(config, 'proxy'), {}), 'acme'), {});
    if (get(config, 'certificates') === 'pki' || get(req(config, 'domain'), 'mode') === 'local' ||
        get(acme, 'ca') === 'pki') return 'pki';
    return or(get(acme, 'ca'), 'letsencrypt');
  }

  // havora.certs.mode
  function certMode(config, active) {
    if (!has(active, 'proxy')) return null;
    if (acmeCa(config) === 'pki') return 'local';
    var acme = or(get(or(get(config, 'proxy'), {}), 'acme'), {});
    return get(acme, 'fallback', 'auto');
  }

  function certFallback(config, modules) {
    return certMode(config, activeModules(config, modules)) === 'auto';
  }

  function stepModules(config, modules, findings) {
    list(req(req(config, 'modules'), 'optional')).forEach(function (name, i) {
      var module = modules[name];
      if (!module) {
        findings.push(finding(ERROR, 'modules/optional/' + i, 'Modul ' + name + ' gibt es im Schema-Bündel nicht'));
      } else if (stageOf(module) === 'base') {
        findings.push(finding(ERROR, 'modules/optional/' + i, name + ' ist ein Basismodul und immer aktiv'));
      } else if (stageOf(module) === 'required') {
        findings.push(finding(ERROR, 'modules/optional/' + i, name + ' gehört zum Grundsystem und ist immer aktiv'));
      } else if (stageOf(module) === 'standard') {
        findings.push(finding(WARNING, 'modules/optional/' + i, name + ' ist ein Standardmodul und mit dem Paket ' +
          'aktiv; Eintrag überflüssig (abwählen: modules.disabled)'));
      }
    });
    var optional = list(req(req(config, 'modules'), 'optional'));
    list(get(req(config, 'modules'), 'disabled', [])).forEach(function (name, i) {
      var module = modules[name];
      var stage = module && stageOf(module);
      if (!module) {
        findings.push(finding(ERROR, 'modules/disabled/' + i, 'Modul ' + name + ' gibt es im Schema-Bündel nicht'));
      } else if (stage === 'required' || stage === 'base') {
        findings.push(finding(ERROR, 'modules/disabled/' + i, name + ' gehört zum Grundsystem und lässt sich nicht abwählen'));
      } else if (stage === 'optional') {
        findings.push(finding(WARNING, 'modules/disabled/' + i, name + ' ist optional und ohne Eintrag in ' +
          'modules.optional ohnehin aus; Eintrag überflüssig'));
      } else if (optional.indexOf(name) >= 0) {
        findings.push(finding(ERROR, 'modules/disabled/' + i, name + ' steht in modules.optional und modules.disabled'));
      }
    });
    var active = activeModules(config, modules);
    Object.keys(modules).forEach(function (name) {
      var module = modules[name];
      // Abgewähltes Standardmodul: Einstellungen dürfen für ein späteres Einschalten stehen bleiben
      if (!has(active, name) && stageOf(module) !== 'standard') {
        (module.sections || []).forEach(function (section) {
          if (has(config, section)) {
            findings.push(finding(ERROR, section, 'gehört zum optionalen Modul ' + name +
              ': in modules.optional aufnehmen oder Abschnitt entfernen'));
          }
        });
      }
      (module.requires || []).forEach(function (dep) {
        if (!has(modules, dep)) {
          findings.push(finding(ERROR, 'modules/' + name, 'benötigt Modul ' + dep + ', das nicht installiert ist'));
        }
      });
    });
  }

  function secretRefs(node, path, out) {
    if (isObj(node)) {
      Object.keys(node).forEach(function (k) { secretRefs(node[k], path.concat([k]), out); });
    } else if (Array.isArray(node)) {
      node.forEach(function (v, i) { secretRefs(v, path.concat([i]), out); });
    } else if (typeof node === 'string' && node.indexOf('secret:') === 0) {
      out.push([path, node.slice(7)]);
    }
    return out;
  }

  // Ohne secrets.yaml (der Configurator fragt nie nach Secrets)
  function stepSecrets(config, modules, findings) {
    var fallback = certFallback(config, modules);
    secretRefs(config, [], []).forEach(function (ref) {
      var path = ref[0], name = ref[1];
      if (path.length === 2 && path[0] === 'dns' && path[1] === 'credentials' && fallback) {
        findings.push(finding(WARNING, joinPath(path), 'DNS-Token ' + name + ' fehlt in secrets.yaml: kein ' +
          'Wildcard-Zertifikat (DNS-01), havora-proxy nutzt HTTP-01 bzw. vorläufig die interne CA (havora cert)'));
      } else {
        findings.push(finding(INFO, joinPath(path), 'Secret ' + name + ': fragt die Einrichtung ab'));
      }
    });
  }

  function stepStorage(config, modules, findings) {
    var storage = or(get(config, 'storage'), {});
    var devices = get(storage, 'devices'), count = get(storage, 'device_count');
    if (truthy(devices) && count !== undefined && count !== null && devices.length !== count) {
      findings.push(finding(ERROR, 'storage/device_count',
        count + ' Platte(n) angegeben, storage.devices nennt ' + devices.length));
    }
  }

  function stepAccess(config, modules, findings) {
    var access = req(config, 'access');
    var wg = req(access, 'wireguard');
    try {
      IP.iface(req(wg, 'address'));
    } catch (e) {
      if (e instanceof Missing) throw e;
      findings.push(finding(ERROR, 'access/wireguard/address', 'keine gültige Adresse mit Präfix (z. B. 10.77.0.1/24)'));
    }
    list(req(wg, 'peers')).forEach(function (peer, i) {
      list(req(peer, 'allowed_ips')).forEach(function (net, j) {
        if (IP.tryNetwork(net) === null) {
          findings.push(finding(ERROR, 'access/wireguard/peers/' + i + '/allowed_ips/' + j, 'kein gültiges Netz: ' + net));
        }
      });
    });
    list(req(access, 'internal_networks')).forEach(function (net, i) {
      var parsed = IP.tryNetwork(net);
      var path = 'access/internal_networks/' + i;
      if (parsed === null) {
        findings.push(finding(ERROR, path, 'kein gültiges Netz (CIDR, ohne Host-Bits): ' + net));
      } else if (!IP.isPrivateNetwork(parsed)) {
        findings.push(finding(ERROR, path, net + ' ist kein privates Netz; erlaubt sind 10.0.0.0/8, ' +
          '172.16.0.0/12, 192.168.0.0/16 und fc00::/7'));
      }
    });
  }

  // havora/firewall.py
  var DENIED = [
    ['tcp', 22, 22, 'SSH'],
    ['tcp', 53, 53, 'DNS des Samba-DC'], ['udp', 53, 53, 'DNS des Samba-DC'],
    ['tcp', 88, 88, 'Kerberos'], ['udp', 88, 88, 'Kerberos'],
    ['udp', 123, 123, 'NTP (nur intern, ADR 0013)'],
    ['tcp', 135, 135, 'RPC des Samba-DC'],
    ['tcp', 137, 139, 'NetBIOS'], ['udp', 137, 139, 'NetBIOS'],
    ['tcp', 389, 389, 'LDAP'], ['udp', 389, 389, 'LDAP'],
    ['tcp', 445, 445, 'SMB'],
    ['tcp', 464, 464, 'Kerberos-Passwort (kpasswd)'], ['udp', 464, 464, 'Kerberos-Passwort (kpasswd)'],
    ['tcp', 636, 636, 'LDAPS'],
    ['tcp', 2375, 2376, 'Container-API'],
    ['tcp', 3268, 3269, 'Global Catalog des Samba-DC'],
    ['tcp', 3306, 3306, 'MariaDB'],
    ['tcp', 5432, 5432, 'PostgreSQL'],
    ['tcp', 6060, 6060, 'CrowdSec-Metriken'],
    ['tcp', 6379, 6379, 'Redis/Valkey'],
    ['tcp', 8180, 8180, 'CrowdSec Local API'],
    ['tcp', 10053, 10636, 'Samba-DC (hohe Ports hinter der Umleitung)'],
    ['udp', 10053, 10464, 'Samba-DC (hohe Ports hinter der Umleitung)'],
    ['tcp', 13268, 13269, 'Global Catalog des Samba-DC (hohe Ports)'],
    ['tcp', 50000, 50100, 'RPC des Samba-DC']
  ];

  function parseRange(value) {
    var text = (typeof value === 'boolean' ? (value ? 'True' : 'False') : String(value)).trim();
    var m = /^([0-9]{1,5})(?:-([0-9]{1,5}))?$/.exec(text);
    if (!m) throw new Error('kein Port bzw. Bereich: ' + value);
    var low = parseInt(m[1], 10), high = parseInt(m[2] || m[1], 10);
    if (!(low >= 1 && low <= high && high <= 65535)) {
      throw new Error('Port außerhalb 1–65535 bzw. Bereich verkehrt herum: ' + value);
    }
    return [low, high];
  }

  function portText(low, high) { return low === high ? String(low) : low + '-' + high; }

  function parseSource(text) {
    if (text === 'internal') return text;
    if (text === 'public') throw new Error('--from public gibt es nicht; dafür --public');
    var net;
    try { net = IP.network(text, true); } catch (e) {
      throw new Error('kein gültiges Netz (CIDR, ohne Host-Bits): ' + text);
    }
    if (net.prefix === 0) throw new Error(text + ' ist das ganze Internet; dafür --public');
    return net;
  }

  function stepFirewall(config, modules, findings) {
    var seen = {};
    list(req(req(config, 'firewall'), 'rules')).forEach(function (rule, i) {
      var path = 'firewall/rules/' + i;
      var range;
      try { range = parseRange(req(rule, 'port')); } catch (e) {
        if (e instanceof Missing) throw e;
        findings.push(finding(ERROR, path + '/port', e.message));
        return;
      }
      var low = range[0], high = range[1], proto = req(rule, 'proto');
      var key = low + ':' + high + ':' + proto;
      if (has(seen, key)) {
        findings.push(finding(ERROR, path, portText(low, high) + '/' + proto + ' steht schon in firewall/rules/' +
          seen[key] + '; Quellen dort zusammenfassen'));
      } else {
        seen[key] = i;
      }
      var from = get(rule, 'from', 'internal');
      var items = typeof from === 'string' ? [from] : list(from).slice();
      var networks = [];
      items.forEach(function (item, j) {
        if (item === 'public' && items.length > 1) {
          findings.push(finding(ERROR, path + '/from', 'public schließt alle anderen Quellen ein; allein angeben'));
        }
        if (item === 'internal' || item === 'public') return;
        try { networks.push({net: parseSource(item), text: item}); } catch (e) {
          findings.push(finding(ERROR, path + '/from/' + j, e.message));
        }
      });
      var blocked = DENIED.filter(function (d) {
        return d[0] === proto && low <= d[2] && d[1] <= high;
      }).map(function (d) { return portText(d[1], d[2]) + '/' + d[0] + ' (' + d[3] + ')'; });
      if (!blocked.length) return;
      var what = blocked.join(', ');
      if (items.indexOf('public') >= 0) {
        findings.push(finding(ERROR, path + '/from', what + ' nie öffentlich (CLAUDE.md); erlaubt sind internal ' +
          '(WireGuard, access.internal_networks) oder private Netze'));
      }
      networks.forEach(function (n) {
        if (!IP.isPrivateNetwork(n.net)) {
          findings.push(finding(ERROR, path + '/from', what + ' nur aus privaten Netzen (10.0.0.0/8, 172.16.0.0/12, ' +
            '192.168.0.0/16, fc00::/7) bzw. über WireGuard, nicht aus ' + n.text));
        }
      });
    });
  }

  function stepEncryption(config, modules, findings) {
    var storage = req(config, 'storage');
    var encryption = or(get(storage, 'encryption'), {});
    var tang = get(encryption, 'tang');
    if (truthy(tang) && get(tang, 'threshold', 1) > list(req(tang, 'servers')).length) {
      findings.push(finding(ERROR, 'storage/encryption/tang/threshold', 'Schwelle ' + tang.threshold + ' bei ' +
        tang.servers.length + ' Tang-Server(n): der Pool ließe sich nie entsperren'));
    }
    unlockPins(storage, encryption, tang, findings);
  }

  function unlockPins(storage, encryption, tang, findings) {
    var unlock = get(storage, 'unlock');
    if (unlock === undefined || unlock === null) {
      if (get(encryption, 'method') === 'tang-sss' && !truthy(tang)) {
        findings.push(finding(ERROR, 'storage/encryption/tang', 'method tang-sss ohne Tang-Server'));
      }
      return;
    }
    if (truthy(get(encryption, 'method'))) {
      findings.push(finding(WARNING, 'storage/encryption/method', 'veraltet und ignoriert: storage.unlock legt die Pins fest'));
    }
    var pins = get(unlock, 'pins', 'auto');
    if (pins === 'auto') return;
    pins = list(pins);
    var hasPin = function (p) { return pins.indexOf(p) >= 0; };
    var count = pins.length;
    if (hasPin('manual') && count > 1) {
      findings.push(finding(ERROR, 'storage/unlock/pins', 'manual heißt kein automatischer Pin und steht allein'));
    }
    if (hasPin('tang') && !(truthy(tang) && truthy(get(tang, 'servers')))) {
      findings.push(finding(ERROR, 'storage/unlock/pins', 'Pin tang ohne Tang-Server (storage.encryption.tang.servers)'));
    }
    if (!hasPin('tang') && truthy(tang)) {
      findings.push(finding(WARNING, 'storage/encryption/tang', 'Tang-Server eingetragen, aber Pin tang nicht gewählt: werden nicht genutzt'));
    }
    if (hasPin('tang') && hasPin('tpm') && truthy(tang) && get(tang, 'threshold', 1) > 1) {
      findings.push(finding(ERROR, 'storage/encryption/tang/threshold', 'Tang-Schwelle über 1 zusammen mit tpm geht noch nicht (verschachteltes SSS)'));
    }
    if (hasPin('keyfile') && count > 1) {
      findings.push(finding(WARNING, 'storage/unlock/pins', 'keyfile zusammen mit ' + pins
        .filter(function (p) { return p !== 'keyfile'; }).join(', ') +
        ': die Schlüsseldatei hebt deren Schutz auf (ein Plattenabbild entsperrt)'));
    }
    var pcrs = get(unlock, 'tpm_pcrs', 'auto');
    if (pcrs !== 'auto' && !hasPin('tpm')) {
      findings.push(finding(WARNING, 'storage/unlock/tpm_pcrs', 'ohne Pin tpm ohne Wirkung'));
    }
    if (pcrs !== 'auto' && Array.isArray(pcrs)) {
      var risky = [0, 2, 4].filter(function (p) { return pcrs.indexOf(p) >= 0; });
      if (risky.length) {
        findings.push(finding(WARNING, 'storage/unlock/tpm_pcrs', 'PCR ' + risky.join(', ') + ' ändert sich bei ' +
          'Firmware- bzw. ZFSBootMenu-Updates: der nächste Neustart entsperrt dann nicht automatisch'));
      }
    }
  }

  function stepRecovery(config, modules, findings) {
    var recovery = or(get(config, 'recovery'), {});
    var escrow = get(recovery, 'escrow', 'customer');
    var recipients = or(get(recovery, 'recipients'), {});
    var operator = get(config, 'operator');
    if ((escrow === 'operator' || escrow === 'both') && !truthy(operator)) {
      findings.push(finding(ERROR, 'recovery/escrow', 'escrow ' + escrow +
        ': Hinterlegung beim Dienstleister, aber kein operator eingetragen'));
    }
    if ((escrow === 'operator' || escrow === 'both') && !truthy(get(recipients, 'operator'))) {
      findings.push(finding(WARNING, 'recovery/recipients/operator', 'escrow ' + escrow + ' ohne age-Empfänger des ' +
        'Dienstleisters: Hinterlegung nur als Ausdruck im Tresor, nicht verschlüsselt am Dataset'));
    }
    if (escrow === 'customer' && truthy(get(recipients, 'operator'))) {
      findings.push(finding(WARNING, 'recovery/recipients/operator', 'escrow customer: die age-Empfänger des ' +
        'Dienstleisters werden nicht genutzt (Hinterlegung nur auf ausdrücklichen Wunsch des Kunden, escrow operator bzw. both)'));
    }
    var tang = or(get(or(get(req(config, 'storage'), 'encryption'), {}), 'tang'), {});
    (get(tang, 'servers') || []).forEach(function (server, i) {
      if (get(server, 'owner') === 'operator' && !truthy(operator)) {
        findings.push(finding(WARNING, 'storage/encryption/tang/servers/' + i + '/owner', 'owner operator, aber kein operator eingetragen'));
      }
    });
  }

  var LOCAL_TLD = 'internal';
  var FORBIDDEN_TLDS = ['local', 'localhost', 'test', 'example', 'invalid', 'onion', 'alt'];
  var RISKY_TLDS = ['lan', 'home', 'corp', 'intranet', 'private', 'localdomain', 'intern', 'arpa'];
  var PUBLIC_ONLY = {
    mail: 'Mail aus dem Internet, MX, SPF/DKIM/DMARC, MTA-STS und DANE brauchen eine öffentliche Domain',
    chat: 'Föderation, Push-Benachrichtigungen der Apps und Anrufe von außen brauchen eine öffentliche Domain',
    meet: 'externe Gäste und Einwahl brauchen eine öffentliche Domain mit öffentlichem Zertifikat',
    turn: 'TURN ist für Teilnehmer außerhalb gedacht und nutzt das Wildcard-Zertifikat von havora-proxy'
  };

  function stepCertificates(config, answers, modules, findings) {
    var local = get(req(config, 'domain'), 'mode') === 'local';
    var explicit = get(answers, 'certificates');
    var acme = get(or(get(answers, 'proxy'), {}), 'acme');
    var acmeCaValue = get(or(acme, {}), 'ca');
    if (acmeCaValue === 'pki') {
      findings.push(finding(WARNING, 'proxy/acme/ca', 'veraltet: statt proxy.acme.ca pki den gemeinsamen Schalter ' +
        'certificates: pki auf oberster Ebene setzen und proxy.acme.ca entfernen'));
      if (explicit === 'letsencrypt') findings.push(finding(ERROR, 'proxy/acme/ca', 'pki widerspricht certificates: letsencrypt'));
      explicit = explicit || 'pki';
    }
    var cert = explicit || (local ? 'pki' : 'letsencrypt');
    if (local && cert !== 'pki') {
      findings.push(finding(ERROR, 'certificates', "Let's Encrypt stellt für eine lokale Domain keine Zertifikate aus: " +
        'certificates pki (Standard bei domain.mode local)'));
    }
    if (cert === 'pki' && acmeCaValue !== undefined && acmeCaValue !== null && acmeCaValue !== 'pki') {
      findings.push(finding(ERROR, 'proxy/acme/ca', acmeCaValue + ' gilt nur mit certificates: letsencrypt; mit ' +
        'certificates: pki holt havora-proxy alle Zertifikate von der eigenen CA'));
    }
    config.certificates = cert;
    if (!has(modules, 'identity')) return;
    if (!has(config, 'identity')) config.identity = {};
    var identity = config.identity;
    var wanted = get(or(get(answers, 'identity'), {}), 'certificates');
    if (cert === 'pki') {
      if (wanted === 'letsencrypt') {
        findings.push(finding(ERROR, 'identity/certificates', 'mit certificates: pki stellt die eigene CA das ' +
          'LDAPS-Zertifikat des DC aus (internal-ca); letsencrypt geht dann nicht'));
      }
      identity.certificates = 'internal-ca';
    } else {
      identity.certificates = wanted || 'letsencrypt';
    }
  }

  function stepDomain(config, modules, findings) {
    var domain = req(config, 'domain');
    var primary = req(domain, 'primary');
    var tld = primary.split('.').pop();
    var local = get(domain, 'mode') === 'local';
    var active = activeModules(config, modules);
    if (tld === 'local' || (local && FORBIDDEN_TLDS.indexOf(tld) >= 0)) {
      var reason = tld === 'local' ? 'gehört mDNS (Bonjour, Avahi) und stört Windows-, Mac- und Linux-Clients im AD'
        : 'ist reserviert und nicht für Netze gedacht';
      findings.push(finding(ERROR, 'domain/primary', '.' + tld + ' ' + reason + ': lokale Domain mit .internal ' +
        '(z. B. firma.internal) oder einer Subdomain einer eigenen Domain (z. B. intern.firma.de)'));
    } else if (local && RISKY_TLDS.indexOf(tld) >= 0) {
      findings.push(finding(WARNING, 'domain/primary', '.' + tld + ' ist nicht reserviert: Namenskollisionen mit ' +
        'öffentlichem DNS möglich. Besser .internal oder eine Subdomain einer eigenen Domain'));
    } else if (local && tld !== LOCAL_TLD) {
      findings.push(finding(INFO, 'domain/primary', 'lokale Domain ' + primary + ' unter einer öffentlichen Endung: ' +
        'Sie muss eine Subdomain einer Domain des Kunden sein, die öffentliche Zone darf dafür nichts anderes auflösen'));
    }
    if (!local && (tld === LOCAL_TLD || RISKY_TLDS.indexOf(tld) >= 0)) {
      findings.push(finding(ERROR, 'domain/mode', '.' + tld + ' ist keine öffentliche Domain: domain.mode local ' +
        '(eigene CA, havora-pki)'));
    }
    var pki = req(config, 'certificates') === 'pki';
    if (has(active, 'proxy')) {
      if (!has(config, 'proxy')) config.proxy = {};
      if (!has(config.proxy, 'acme')) config.proxy.acme = {};
    }
    if (!local && !has(config, 'dns') && !pki) {
      if (certFallback(config, modules)) {
        findings.push(finding(INFO, 'dns', 'kein DNS-Zugang: Zertifikate per HTTP-01, solange die Namen auf den ' +
          'Server zeigen, sonst vorläufig von der internen CA (Rückfallkette, havora cert). Wildcard per DNS-01 ' +
          'mit dns.provider und dns.credentials'));
      } else {
        findings.push(finding(ERROR, 'dns', "fehlt: Let's Encrypt per DNS-01 braucht dns.provider und " +
          'dns.credentials (proxy.acme.fallback off; bei lokaler Domain domain.mode local, sonst certificates: pki)'));
      }
    }
    if (local) {
      if (!has(domain, 'internal_address')) domain.internal_address = 'wireguard';
      var address = domain.internal_address;
      if (address === 'lan') {
        var access = req(config, 'access');
        if (!truthy(req(access, 'internal_networks')) && !truthy(get(access, 'internal_interfaces'))) {
          findings.push(finding(ERROR, 'domain/internal_address', 'lan braucht ein eigenes Netz: ' +
            'access.internal_networks (bzw. internal_interfaces) eintragen'));
        }
      } else if (address !== 'wireguard') {
        var ok = false;
        try { ok = IP.isPrivateAddress(IP.address(address)); } catch (e) { ok = false; }
        if (!ok) {
          findings.push(finding(ERROR, 'domain/internal_address', address + ' ist keine interne Adresse (RFC 1918): ' +
            'Die Namen der lokalen Domain zeigen nur ins interne Netz'));
        }
      }
      if (has(config, 'dns')) findings.push(finding(WARNING, 'dns', 'wird bei domain.mode local nicht genutzt'));
      Object.keys(PUBLIC_ONLY).forEach(function (name) {
        if (has(active, name)) {
          findings.push(finding(ERROR, 'modules/' + name, 'nicht mit lokaler Domain: ' + PUBLIC_ONLY[name] +
            '. Paket havora-' + name + ' entfernen bzw. Modul abschalten oder eine öffentliche Domain nutzen'));
        }
      });
    } else if (has(domain, 'internal_address')) {
      findings.push(finding(WARNING, 'domain/internal_address', 'wird nur bei domain.mode local genutzt'));
    }
    if (pki) {
      if (!has(modules, 'pki')) {
        findings.push(finding(ERROR, 'certificates', 'pki braucht die eigene CA: Paket havora-pki installieren (Basismodul)'));
      } else if (!has(active, 'pki')) {
        findings.push(finding(ERROR, 'modules/optional', 'certificates pki: Modul pki ist nicht aktiv ' +
          '(ältere Pakete: pki in modules.optional aufnehmen)'));
      }
    }
    if (pki && !local) {
      ['mail', 'turn'].forEach(function (name) {
        if (has(active, name)) {
          findings.push(finding(ERROR, 'modules/' + name, "braucht das Wildcard-Zertifikat von Let's Encrypt " +
            '(DNS-01); mit certificates pki nicht möglich'));
        }
      });
      findings.push(finding(INFO, 'certificates', 'Zertifikate von der eigenen CA: Geräte und Browser vertrauen ihnen ' +
        'nur mit verteilter Root (havora-pki export; GPO, MDM, RMM). Gäste und private Geräte sehen eine Warnung'));
    }
  }

  function stepResolver(config, modules, findings) {
    var resolver = req(config, 'resolver');
    var custom = list(req(resolver, 'upstream')).indexOf('custom') >= 0;
    var servers = req(resolver, 'custom');
    if (custom && !truthy(servers)) {
      findings.push(finding(ERROR, 'resolver/custom', 'upstream enthält custom, aber keine Server unter custom'));
    }
    if (truthy(servers) && !custom) {
      findings.push(finding(WARNING, 'resolver/custom', 'Server unter custom werden nur mit upstream: custom genutzt'));
    }
    list(servers).forEach(function (server, i) {
      var addr = req(server, 'address');
      try { IP.address(addr); } catch (e) {
        findings.push(finding(ERROR, 'resolver/custom/' + i + '/address', 'keine IP-Adresse: ' + addr +
          ' (unbound braucht die Adresse, den Namen nur für TLS)'));
      }
    });
  }

  function splitSender(text) {
    var m = /^\s*"?([\s\S]*?)"?\s*<([^<>]+)>\s*$/.exec(text);
    if (m) return [m[1].trim(), m[2].trim()];
    return ['', text.trim()];
  }

  var SENDER = /^[^@\s<>"]+@([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

  function stepSmtp(config, modules, findings) {
    var smtp = get(config, 'smtp');
    if (!truthy(smtp)) return;
    var entries = has(smtp, 'sender') ? [['smtp/sender', smtp.sender]] : [];
    var senders = get(smtp, 'senders', {});
    Object.keys(senders).forEach(function (name) { entries.push(['smtp/senders/' + name, senders[name]]); });
    entries.forEach(function (entry) {
      if (!SENDER.test(splitSender(entry[1])[1])) {
        findings.push(finding(ERROR, entry[0], 'keine gültige Absenderadresse: ' + entry[1] +
          ' (Form: adresse@domain oder Name <adresse@domain>)'));
      }
    });
    Object.keys(senders).forEach(function (name) {
      if (!has(modules, name)) findings.push(finding(WARNING, 'smtp/senders/' + name, 'Modul ' + name + ' ist nicht installiert'));
    });
  }

  function netbiosFromId(customerId) {
    var name = String(customerId).toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 15).replace(/-+$/, '');
    return /^[A-Z][A-Z0-9-]{0,14}$/.test(name) ? name : null;
  }

  function stepIdentity(config, modules, findings) {
    var identity = get(config, 'identity');
    if (identity === undefined || identity === null) {
      if (!has(modules, 'identity')) return;
      identity = config.identity = {};
    }
    var primary = req(req(config, 'domain'), 'primary');
    if (!has(identity, 'realm')) identity.realm = 'ad.' + primary;
    if (!has(identity, 'netbios_domain')) {
      var id = req(req(config, 'customer'), 'id');
      var derived = netbiosFromId(id);
      if (derived === null) {
        findings.push(finding(ERROR, 'identity/netbios_domain', "lässt sich aus customer.id '" + id +
          "' nicht ableiten (muss mit einem Buchstaben beginnen); bitte angeben"));
      } else {
        identity.netbios_domain = derived;
      }
    }
    var realm = identity.realm;
    if (get(identity, 'certificates') === 'letsencrypt' && !String(realm).endsWith('.' + primary)) {
      findings.push(finding(ERROR, 'identity/realm', realm + ' liegt nicht unterhalb von ' + primary + '; das ' +
        "Let's-Encrypt-Zertifikat des DC braucht den Realm in der Kundenzone (ADR 0018), sonst certificates: internal-ca"));
    }
  }

  function stepUsers(config, modules, findings) {
    var primary = req(req(config, 'domain'), 'primary');
    var seen = {};
    list(get(config, 'users', [])).forEach(function (user, i) {
      var name = req(user, 'username');
      if (has(seen, name)) findings.push(finding(ERROR, 'users/' + i + '/username', 'Nutzer ' + name + ' doppelt'));
      seen[name] = true;
      if (!has(user, 'display_name')) user.display_name = req(user, 'given_name') + ' ' + req(user, 'surname');
      if (!has(user, 'must_change_password')) user.must_change_password = false;
      var email = get(user, 'email') || name;
      user.email = email.indexOf('@') >= 0 ? email : email + '@' + primary;
    });
  }

  // Abschnitt aus den entfernten SMTP-Feldern bereinigen (havora-core 0.13.2)
  function removedSmtp(answers, findings) {
    var result = answers;
    REMOVED_SMTP.forEach(function (path) {
      var node = answers;
      for (var i = 0; i < path.length - 1; i++) node = isObj(node) ? node[path[i]] : undefined;
      if (!isObj(node) || !has(node, path[path.length - 1])) return;
      findings.push(finding(ERROR, path.join('/'), 'entfernt: SMTP-Zugang nur noch im gemeinsamen Abschnitt smtp ' +
        '(Host, Port, encryption, username, password, sender; Absender je Modul unter smtp.senders). Ist havora-mail ' +
        'aktiv, senden die Module über Stalwart und smtp ist dessen Smarthost'));
      if (result === answers) result = clone(answers);
      var target = result;
      for (var j = 0; j < path.length - 1; j++) target = target[path[j]];
      delete target[path[path.length - 1]];
    });
    return result;
  }

  // Ajv-Fehler wie die oberste Ebene von python3-jsonschema: die Meldung
  // "if" begleitet immer die Fehler aus "then" und entfällt
  function schemaErrors(validate, data) {
    validate(data);
    return (validate.errors || []).filter(function (e) { return e.keyword !== 'if'; });
  }

  /**
   * Prüft eine Antwortdatei wie `havora answers check`.
   * bundle: registriertes Bündel (meta + validate.full/prefill)
   * options: {profile: 'prefill'|'full', allowMissing: bool, floatSchemaVersion: bool}
   * Ergebnis: {ok, findings: [{level, path, message, missing}], missing: [Pfad]}
   */
  function run(answers, bundle, options) {
    options = options || {};
    var profile = options.profile || 'prefill';
    var allowMissing = !!options.allowMissing;
    var result = check(answers, bundle, profile, allowMissing, options.floatSchemaVersion);
    var findings = result.findings;
    if (allowMissing && isObj(answers) && !has(answers, 'schema_version')) {
      findings.unshift(finding(INFO, 'schema_version', 'fehlt: geprüft gegen das neueste Bündel ' + bundle.bundle +
        ', die Einrichtung trägt den aktuellen Stand ein'));
    }
    var ok = !findings.some(function (f) { return f.level === ERROR; });
    return {
      ok: ok,
      bundle: bundle.bundle,
      profile: profile,
      findings: findings.filter(function (f) { return !f.missing; }),
      missing: findings.filter(function (f) { return f.missing; }).map(function (f) { return f.path; }),
      config: result.config
    };
  }

  function check(answers, bundle, profile, allowMissing, floatSchemaVersion) {
    var findings = [];
    if (!isObj(answers)) return {findings: [finding(ERROR, '', 'Antwortdatei ist kein YAML-Objekt')], config: null};
    if (has(answers, 'schema_version')) {
      var major;
      try { major = parseVersion(answers.schema_version, floatSchemaVersion)[0]; } catch (e) {
        return {findings: [finding(ERROR, 'schema_version', e.message)], config: null};
      }
      if (major !== SCHEMA_MAJOR) {
        return {findings: [finding(ERROR, 'schema_version', 'Hauptversion ' + major + ', dieses havora-core kennt ' +
          SCHEMA_MAJOR + ': Datei umschreiben (havora answers migrate, sobald verfügbar) bzw. passendes ' +
          'havora-core verwenden')], config: null};
      }
    }
    var owners = bundle.owners;
    var known = {};
    Object.keys(answers).forEach(function (k) {
      if (has(owners, k)) {
        known[k] = answers[k];
      } else {
        findings.push(finding(ERROR, k, 'kein Modul des Schema-Bündels kennt diesen Abschnitt (Tippfehler?)'));
      }
    });
    known = removedSmtp(known, findings);

    var validate = profile === 'full' ? bundle.validate.full : bundle.validate.prefill;
    var missing = [];
    schemaErrors(validate, known).forEach(function (e) {
      var parts = pointerParts(e.instancePath);
      if (allowMissing && e.keyword === 'required' && isObj(at(known, e.instancePath))) {
        missing.push(joinPath(parts.concat([e.params.missingProperty])));
        return;
      }
      var f = finding(ERROR, joinPath(parts), ajvMessage(e));
      if (e.keyword === 'required') f.property = e.params.missingProperty;
      findings.push(f);
    });
    if (findings.length) return {findings: findings, config: null};
    missing.filter(function (p, i) { return missing.indexOf(p) === i && p !== 'schema_version'; }).sort()
      .forEach(function (p) { findings.push(finding(INFO, p, 'fehlt, wird abgefragt', true)); });

    // Standardwerte: in schema und prefill gleich (prefill ändert nur required)
    var schema = bundle.prefill;
    var modules = bundle.modules;
    var config = applyDefaults(schema, clone(known));
    // Standardwerte legen keine Abschnitte nicht aktivierter Module an
    var active;
    try { active = activeModules(config, modules); } catch (e) { active = null; }
    if (active) {
      Object.keys(owners).forEach(function (section) {
        var owner = owners[section];
        if (owner !== 'core' && !has(active, owner) && !has(answers, section)) delete config[section];
      });
    }
    var steps = [
      function (c, m, f) { stepCertificates(c, known, m, f); },
      stepModules, stepSecrets, stepStorage, stepAccess, stepDomain, stepFirewall, stepEncryption,
      stepRecovery, stepResolver, stepSmtp, stepIdentity, stepUsers
    ];
    steps.forEach(function (step) {
      if (!allowMissing) {
        step(config, modules, findings);
        return;
      }
      var own = [];
      try {
        step(config, modules, own);
      } catch (e) {
        if (missing.length) return;
        throw e;
      }
      own.forEach(function (f) {
        if (f.level === ERROR && !has(answers, f.path.split('/')[0])) {
          f = finding(INFO, f.path, 'fehlt, wird abgefragt (' + f.message + ')', true);
        }
        findings.push(f);
      });
    });
    return {findings: findings, config: config};
  }

  return {
    run: run, applyDefaults: applyDefaults, resolve: resolve, netbiosFromId: netbiosFromId,
    parseVersion: parseVersion, ERROR: ERROR, WARNING: WARNING, INFO: INFO, SCHEMA_MAJOR: SCHEMA_MAJOR,
    // für tools/stages-test.js (Stufen ohne passendes Bündel prüfen)
    internal: {activeModules: activeModules, stepModules: stepModules}
  };
})(typeof HavoraIP !== 'undefined' ? HavoraIP : require('./ip.js'));
if (typeof module !== 'undefined') module.exports = HavoraCheck;
