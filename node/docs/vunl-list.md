# vunl list

Dependency review for Saito, 17 December 2026. Paths are relative to the repository root.

## Current local findings

The seven nonempty npm lockfiles have 24 distinct advisory IDs. The table counts affected packages within each project, including packages that depend on a vulnerable version. The same advisory can appear in multiple projects.

| Project | Critical | High | Moderate | Low | Total | Production only |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `node` | 0 | 1 | 23 | 5 | 29 | 6 |
| `rust/saito-wasm` | 0 | 0 | 0 | 0 | 0 | 0 |
| `rust/saito-js` | 0 | 0 | 0 | 4 | 4 | 0 |
| Both E2E projects and both NWASM lockfiles | 0 | 0 | 0 | 0 | 0 | 0 |

| Package | Node | WASM | JS SDK | Where to look |
| --- | ---: | ---: | ---: | --- |
| `tar` | 1 high | — | — | `sqlite3` and `node-gyp` installation. One npm package finding covers 22 advisories. |
| `elliptic` | 5 low | — | 4 low | `crypto-browserify` in both projects and `secp256k1` in Node. |
| `glob` | 23 moderate | — | — | [One advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) shared by Jest, ts-jest, Archiver and ts-node-dev. |

## Compatibility review

| Change | Result |
| --- | --- |
| Node HTML parser | Upgraded to 9.0.22 with `css-what` 8.1.0. Cleared three moderate production findings. TypeScript 5.7.3 supports the parser's `SetIterator` declaration and passed the application type check. Jest 27 now transforms the shared HTML parser dependencies. |
| ESLint | Upgraded to 10.17.0 with typescript-eslint 8.76.0. Cleared seven moderate development findings. Rules and exclusions now live in `node/eslint.config.cjs`. |
| JS SDK | Removed `ts-node-dev` and the unused Jest types. Cleared three moderate development findings. Run `npm test` in `rust/saito-js` to compile and run the wrapper tests with Node. |
| PDF.js | Upgraded to 6.5.438 and cleared the [high PDF.js finding](https://github.com/advisories/GHSA-hq66-cqwq-w95j). All 14 completed-PDF tests passed on the deployment minimum of Node 22.22.1 using `task.destroy()` for cleanup. Chromium loaded the worker, rendered text and graphics, and released the canvas. SaitoSign remains disabled in the local configuration. |
| Jest and Archiver | Separate trials of Jest 30.5.2 and Archiver 8.0.0 each added a [minimatch advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249) and left Node at 30 findings when retaining PDF.js 5 (29 in the PDF.js 6 trial). Jest passed 36 focused tests. Archiver required switching to `new ZipArchive()` to reproduce the same 27 entries and contents for Stack. Neither upgrade was adopted. |

The previous RustSec scan reported two vulnerabilities, five maintenance warnings and one soundness warning. Cargo rejected both patched versions in isolated resolution tests. The lockfile remains unchanged.

| Rust dependency | Required by | First patched version |
| --- | --- | --- |
| [h2](https://rustsec.org/advisories/RUSTSEC-2026-0258.html) 0.3.27 | `hyper`, `reqwest`, and `tonic` require 0.3.x. Review `warp`, `reqwest` and `console-subscriber` together. | 0.4.16 |
| [ring](https://rustsec.org/advisories/RUSTSEC-2025-0009.html) 0.16.20 | `saito-core` uses `merkle` 1.11.0, which requires `ring` 0.16.x. | 0.17.12 |

## Critical findings from the branch comparison

The npm advisory comparison used `prod` at `ad0f86b63c` and `staging_ii` at `94f0b4fcc1`. GitHub reports Dependabot alerts on the default branch, `prod` at the time of the review. These are local audit results.

| Package | Status |
| --- | --- |
| `cross-spawn` | Critical finding cleared on staging. |
| `proxy-addr` | Critical finding cleared on staging. |
| `tar` | Critical finding cleared on staging. High findings remain under `sqlite3` and `node-gyp`. Revisit the SQLite driver when Node 24 is deployed everywhere. |
| `shell-quote` | Critical finding cleared on staging. |
| `websocket-driver` | Local removal of `webpack-dev-server` removed the SockJS dependency chain. |

## WASM development dependencies

The starting point for this review is the local `rust/saito-wasm` package after removing `webpack-dev-server`.

| Dependency path | Finding | Status |
| --- | --- | --- |
| `copy-webpack-plugin` → `serialize-javascript` | High | Removed locally. |
| `html-webpack-plugin` → `pretty-error` → `renderkid` → `css-select` → `css-what` | Moderate | Removed locally. Both WASM Webpack configurations are commented out. The build scripts use `wasm-pack`. |
| Jest and `ts-node-dev` → `glob` | Moderate | Removed locally along with `@types/jest`. The WASM tests use Node's built-in runner. |

Removing the two Webpack plugins reduced the clean install from 697 to 646 packages. All 51 removed entries were development dependencies. WASM npm audit findings went from 1 high and 25 moderate to 19 moderate, all associated with `glob`.

With both plugins removed in an isolated copy, development and production builds passed for browser and Node, all 10 WASM tests passed in each build, and the JavaScript SDK compiled. The development install used 12.3 MiB less disk space. Packing the same production artifacts with the two manifests saved 18 compressed bytes. Only `package.json` differed in the archives.

Removing Jest, `@types/jest`, and `ts-node-dev` reduced the clean WASM install from 646 to 312 packages and cleared all 19 remaining findings. Only development dependencies were removed. The Node app still has separate paths to `glob`.

After a fresh install in `rust/saito-wasm`, run `npm run build-nodejs` to generate `pkg/node`, then `npm test`. The old `npm start` script was removed because its entry point, `index.ts`, was missing.

## Remaining candidates to investigate

Check usage in `rust/saito-wasm` separately from `rust/saito-js`, which has active Webpack configuration. These candidates have not been cleared for removal.

- `webpack`, `webpack-cli`, `webpack-merge`, `@wasm-tool/wasm-pack-plugin`
- `babel-loader`, `file-loader`, `source-map-loader`, `ts-loader`
- `path-browserify`, `babel-regenerator-runtime`
