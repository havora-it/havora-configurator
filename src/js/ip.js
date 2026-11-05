/* Havora Configurator – IP-Adressen und Netze wie Pythons ipaddress
 * (ip_address, ip_network mit strict, ip_interface, subnet_of), soweit die
 * Querprüfungen von havora-core sie brauchen.
 * SPDX-License-Identifier: AGPL-3.0-or-later */
var HavoraIP = (function () {
  'use strict';

  function fail(text) {
    var e = new Error(text);
    e.name = 'ValueError';
    throw e;
  }

  function parseV4(text) {
    var parts = text.split('.');
    if (parts.length !== 4) return null;
    var value = 0n;
    for (var i = 0; i < 4; i++) {
      var p = parts[i];
      // wie Python ab 3.9.5: keine führenden Nullen, höchstens drei Ziffern
      if (!/^[0-9]{1,3}$/.test(p) || (p.length > 1 && p[0] === '0')) return null;
      var n = parseInt(p, 10);
      if (n > 255) return null;
      value = (value << 8n) | BigInt(n);
    }
    return value;
  }

  function parseV6(text) {
    var scope = text.indexOf('%');
    if (scope >= 0) {
      if (scope === text.length - 1) return null;
      text = text.slice(0, scope);
    }
    if (text.indexOf(':') < 0) return null;
    var tail = [];
    var last = text.lastIndexOf(':');
    var lastPart = text.slice(last + 1);
    if (lastPart.indexOf('.') >= 0) {
      var v4 = parseV4(lastPart);
      if (v4 === null) return null;
      tail = [Number(v4 >> 16n), Number(v4 & 0xffffn)];
      text = text.slice(0, last + 1) + '0';    // Platzhalter, wird ersetzt
    }
    var halves = text.split('::');
    if (halves.length > 2) return null;
    function groups(s) {
      if (s === '') return [];
      var out = s.split(':');
      for (var i = 0; i < out.length; i++) {
        if (!/^[0-9a-fA-F]{1,4}$/.test(out[i])) return null;
      }
      return out.map(function (g) { return parseInt(g, 16); });
    }
    var head = groups(halves[0]);
    var rest = halves.length === 2 ? groups(halves[1]) : [];
    if (head === null || rest === null) return null;
    if (tail.length) {
      // Platzhalter "0" am Ende durch die beiden Gruppen der IPv4-Adresse ersetzen
      var target = halves.length === 2 ? rest : head;
      target.pop();
      target.push(tail[0], tail[1]);
    }
    var all;
    if (halves.length === 2) {
      var fill = 8 - head.length - rest.length;
      if (fill < 1) return null;
      all = head.concat(new Array(fill).fill(0), rest);
    } else {
      all = head;
    }
    if (all.length !== 8) return null;
    var value = 0n;
    for (var i = 0; i < 8; i++) value = (value << 16n) | BigInt(all[i]);
    return value;
  }

  // ip_address: {version, value}; wirft ValueError
  function address(text) {
    if (typeof text !== 'string') fail('keine Adresse: ' + text);
    var v4 = parseV4(text);
    if (v4 !== null) return {version: 4, value: v4, bits: 32};
    var v6 = parseV6(text);
    if (v6 !== null) return {version: 6, value: v6, bits: 128};
    fail(text + ' does not appear to be an IPv4 or IPv6 address');
  }

  function prefixOf(text, addr) {
    if (/^[0-9]+$/.test(text)) {
      var n = parseInt(text, 10);
      if (n > addr.bits) fail('ungültiges Präfix ' + text);
      return n;
    }
    if (addr.version === 4) {
      // Netzmaske bzw. Hostmaske wie Python
      var mask = parseV4(text);
      if (mask === null) fail('ungültige Maske ' + text);
      for (var len = 0; len <= 32; len++) {
        var m = len === 0 ? 0n : ((1n << 32n) - 1n) ^ ((1n << BigInt(32 - len)) - 1n);
        if (m === mask || (((1n << 32n) - 1n) ^ m) === mask) return len;
      }
    }
    fail('ungültiges Präfix ' + text);
  }

  function split(text) {
    if (typeof text !== 'string') fail('kein Netz: ' + text);
    var parts = text.split('/');
    if (parts.length > 2) fail('kein Netz: ' + text);
    var addr = address(parts[0]);
    var prefix = parts.length === 2 ? prefixOf(parts[1], addr) : addr.bits;
    return {addr: addr, prefix: prefix};
  }

  function hostmask(bits, prefix) {
    return (1n << BigInt(bits - prefix)) - 1n;
  }

  // ip_network(text, strict): {version, value, prefix, bits}
  function network(text, strict) {
    var s = split(text);
    var mask = hostmask(s.addr.bits, s.prefix);
    if (strict !== false && (s.addr.value & mask) !== 0n) fail(text + ' has host bits set');
    return {version: s.addr.version, value: s.addr.value & ~mask, prefix: s.prefix, bits: s.addr.bits};
  }

  // ip_interface: Adresse mit beliebigem Präfix
  function iface(text) {
    var s = split(text);
    return {version: s.addr.version, value: s.addr.value, prefix: s.prefix, bits: s.addr.bits};
  }

  // a.subnet_of(b), beide gleiche Version
  function subnetOf(a, b) {
    if (a.version !== b.version || a.prefix < b.prefix) return false;
    var mask = hostmask(b.bits, b.prefix);
    return (a.value & ~mask) === b.value;
  }

  function contains(net, addr) {
    if (net.version !== addr.version) return false;
    return (addr.value & ~hostmask(net.bits, net.prefix)) === net.value;
  }

  // Netz bzw. null wie havora.check._network
  function tryNetwork(text) {
    try { return network(text, true); } catch (e) { return null; }
  }

  var PRIVATE = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'].map(function (n) {
    return network(n, true);
  });

  function isPrivateNetwork(net) {
    return PRIVATE.some(function (p) { return net.version === p.version && subnetOf(net, p); });
  }

  function isPrivateAddress(addr) {
    return PRIVATE.some(function (p) { return contains(p, addr); });
  }

  return {
    address: address, network: network, iface: iface, subnetOf: subnetOf, contains: contains,
    tryNetwork: tryNetwork, isPrivateNetwork: isPrivateNetwork, isPrivateAddress: isPrivateAddress,
    PRIVATE: PRIVATE
  };
})();
if (typeof module !== 'undefined') module.exports = HavoraIP;
