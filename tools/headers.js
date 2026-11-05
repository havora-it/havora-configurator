'use strict';
// Sicherheitsheader der Seite (ADR 0031, Abschnitt 5), für jeden Hosting-Weg
// gleich. tools/lint.js prüft, dass deploy/* und index.html dieselbe CSP
// nennen.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; " +
  "connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

// Permissions-Policy: alles aus; nur Schreiben in die Zwischenablage (Knopf
// „Kopieren“) bleibt für die Seite selbst
const PERMISSIONS = 'accelerometer=(), autoplay=(), browsing-topics=(), camera=(), clipboard-read=(), ' +
  'clipboard-write=(self), display-capture=(), encrypted-media=(), fullscreen=(), geolocation=(), gyroscope=(), ' +
  'hid=(), idle-detection=(), magnetometer=(), microphone=(), midi=(), payment=(), picture-in-picture=(), ' +
  'publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), xr-spatial-tracking=()';

const HEADERS = {
  'Content-Security-Policy': CSP,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': PERMISSIONS,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // nur über HTTPS wirksam
  'Strict-Transport-Security': 'max-age=63072000'
};

// CSP im <meta> der Seite: frame-ancestors gilt dort nicht
const META_CSP = CSP.replace("; frame-ancestors 'none'", '');

module.exports = {CSP, META_CSP, PERMISSIONS, HEADERS};
