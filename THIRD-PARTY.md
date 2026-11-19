# Drittsoftware im Havora Configurator

Eigener Code: AGPL-3.0-or-later (`LICENSE`). Die Seite enthält außerdem diese freien Bestandteile; alle Lizenzen sind mit der AGPL vereinbar. Die npm-Pakete liegen unverändert als Tarball unter `vendor/npm/` (Prüfsumme in `vendor/vendor.json`), die Lizenztexte unter `vendor/licenses/` und auf der Seite unter `licenses/`.

| Bestandteil | Version | Lizenz | Quelle | Zweck |
|---|---|---|---|---|
| ajv | 8.20.0 | MIT | https://registry.npmjs.org/ajv/-/ajv-8.20.0.tgz | Prüfer beim Bau vorkompilieren (standalone); Laufzeithilfen in der Seite |
| ajv-formats | 3.0.1 | MIT | https://registry.npmjs.org/ajv-formats/-/ajv-formats-3.0.1.tgz | Formate (`uri`) |
| yaml | 2.9.1 | ISC | https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz | havora.yaml lesen und schreiben (YAML 1.1) |
| fast-deep-equal | 3.1.3 | MIT | https://registry.npmjs.org/fast-deep-equal/-/fast-deep-equal-3.1.3.tgz | Abhängigkeit von ajv (Seite) |
| fast-uri | 3.1.9 | BSD-3-Clause | https://registry.npmjs.org/fast-uri/-/fast-uri-3.1.9.tgz | Abhängigkeit von ajv |
| json-schema-traverse | 1.0.0 | MIT | https://registry.npmjs.org/json-schema-traverse/-/json-schema-traverse-1.0.0.tgz | Abhängigkeit von ajv (nur Bau) |
| require-from-string | 2.0.2 | MIT | https://registry.npmjs.org/require-from-string/-/require-from-string-2.0.2.tgz | Abhängigkeit von ajv (nur Bau) |
| Schrift Sora | variabel | SIL OFL 1.1 | freehold-brand `design/fonts/` (github.com/sora-xor/sora-font) | Schrift der Seite |
| Schema-Bündel | havora-schema 0.1.3 | AGPL-3.0-or-later | Release-Asset von freehold-schema (`vendor/schema/`) | Felder, Regeln, Testvektoren |

Logo („Leuchtfeuer“, `src/img/`) und der Name „Havora“ stammen aus freehold-brand und sind Marken von Spille IT Solutions; sie sind nicht von der Softwarelizenz umfasst. Forks ersetzen Logo und Namen.
