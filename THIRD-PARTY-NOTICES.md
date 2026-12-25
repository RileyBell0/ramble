# Third-party notices

Made from the `license` field of each package's `package.json` under `node_modules/` after `bun install` (macOS on Apple
silicon; for `webgl-constants`, which has no such field, its `LICENSE` file), and from a search of this repository for code
copied in; remake it when a dependency changes.

## Code copied into this repository

This repository is under the MIT License (`LICENSE`). Two pieces in it come from other projects under the same licence,
whose notices are kept below as it asks.

- **opencode** (https://opencode.ai): the ordinary tools (`read`, `grep`, `glob`, `list`, `edit`, `write`, `shell`) follow
  opencode v2.4.3's (`list`, opencode v1.0.0's `ls`): their code in `src/container/tools/`, their arguments in
  `src/shared/tools/specs.ts`, and their descriptions in `src/shared/tools/prompts/`, adapted where these tools answer
  differently. Copyright (c) 2025 opencode. MIT License.
- **llama.cpp** (https://github.com/ggml-org/llama.cpp): `tools/state-reader/llama.cpp.patch` changes its source and
  quotes the lines around each change. Copyright (c) 2023-2026 The ggml authors. MIT License.

The MIT License, as it applies to each of the two above with its own copyright line:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
> permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Models and programs you fetch yourself

None of these is in the repository. The two local models, Qwen3-Embedding 0.6B and Qwen3.5 9B, are under Apache-2.0; Ollama and
llama.cpp, which run them, are under the MIT License. Bun and Docker have licences of their own. The hosted models (through OpenRouter, Anthropic's API or Claude Code)
are used under their providers' terms, on your own account.

## Packages installed by `bun install`

None of these is copied into the repository: `bun install` fetches each from the npm registry, with its own licence
and notice files, at the versions `bun.lock` pins. Every licence below allows use and distribution beside code under
the MIT License (they are MIT, ISC, the BSD licences, 0BSD, the Unlicense, Apache-2.0, and the Python Software Foundation
licence of `argparse`). A few packages are native binaries chosen by platform: on another
machine `bun install` fetches that platform's (for instance `@biomejs/cli-linux-x64` in place of
`@biomejs/cli-darwin-arm64`), under the same licence. "Declared here" marks the packages `package.json` names; the
rest come in through them.

| package | version | licence | declared here |
|---|---|---|---|
| `@anthropic-ai/sdk` | 1.3.0 | Apache-2.0 | yes |
| `@babel/runtime` | 7.29.10 | MIT |  |
| `@biomejs/biome` | 2.6.9 | MIT OR Apache-2.0 | yes |
| `@biomejs/cli-darwin-arm64` | 2.6.9 | MIT OR Apache-2.0 |  |
| `@codemirror/autocomplete` | 6.20.4 | MIT |  |
| `@codemirror/lang-yaml` | 6.1.4 | MIT | yes |
| `@codemirror/language` | 6.13.1 | MIT | yes |
| `@codemirror/state` | 6.7.6 | MIT | yes |
| `@codemirror/streamparser` | 6.0.0 | MIT |  |
| `@codemirror/view` | 6.44.4 | MIT | yes |
| `@dimforge/rapier3d-compat` | 0.12.0 | Apache-2.0 |  |
| `@egjs/hammerjs` | 2.0.17 | MIT |  |
| `@floating-ui/core` | 1.8.0 | MIT |  |
| `@floating-ui/dom` | 1.8.0 | MIT |  |
| `@floating-ui/react-dom` | 2.1.9 | MIT |  |
| `@floating-ui/utils` | 0.2.12 | MIT |  |
| `@lezer/common` | 1.5.7 | MIT |  |
| `@lezer/highlight` | 1.2.5 | MIT | yes |
| `@lezer/lr` | 1.4.14 | MIT |  |
| `@lezer/yaml` | 1.1.0 | MIT |  |
| `@marijn/find-cluster-break` | 1.0.4 | MIT |  |
| `@mediapipe/tasks-vision` | 0.10.17 | Apache-2.0 |  |
| `@monogrid/gainmap-js` | 3.7.5 | MIT |  |
| `@opentelemetry/api` | 1.10.0 | Apache-2.0 |  |
| `@radix-ui/number` | 1.1.3 | MIT |  |
| `@radix-ui/primitive` | 1.2.0 | MIT |  |
| `@radix-ui/react-accessible-icon` | 1.2.0 | MIT |  |
| `@radix-ui/react-accordion` | 1.3.1 | MIT |  |
| `@radix-ui/react-alert-dialog` | 1.2.1 | MIT |  |
| `@radix-ui/react-arrow` | 1.1.17 | MIT |  |
| `@radix-ui/react-aspect-ratio` | 1.2.0 | MIT |  |
| `@radix-ui/react-avatar` | 1.3.1 | MIT |  |
| `@radix-ui/react-checkbox` | 1.4.1 | MIT |  |
| `@radix-ui/react-collapsible` | 1.2.1 | MIT |  |
| `@radix-ui/react-collection` | 1.2.0 | MIT |  |
| `@radix-ui/react-compose-refs` | 1.1.5 | MIT |  |
| `@radix-ui/react-context` | 1.3.0 | MIT |  |
| `@radix-ui/react-context-menu` | 2.4.1 | MIT |  |
| `@radix-ui/react-dialog` | 1.3.1 | MIT |  |
| `@radix-ui/react-direction` | 1.2.0 | MIT |  |
| `@radix-ui/react-dismissable-layer` | 1.2.1 | MIT |  |
| `@radix-ui/react-dropdown-menu` | 2.2.1 | MIT |  |
| `@radix-ui/react-focus-guards` | 1.2.0 | MIT |  |
| `@radix-ui/react-focus-scope` | 1.3.1 | MIT |  |
| `@radix-ui/react-form` | 0.3.0 | MIT |  |
| `@radix-ui/react-hover-card` | 1.2.1 | MIT |  |
| `@radix-ui/react-id` | 1.1.4 | MIT |  |
| `@radix-ui/react-label` | 2.1.17 | MIT |  |
| `@radix-ui/react-menu` | 2.2.1 | MIT |  |
| `@radix-ui/react-menubar` | 1.2.1 | MIT |  |
| `@radix-ui/react-navigation-menu` | 1.4.1 | MIT |  |
| `@radix-ui/react-one-time-password-field` | 0.2.1 | MIT |  |
| `@radix-ui/react-password-toggle-field` | 0.2.1 | MIT |  |
| `@radix-ui/react-popover` | 1.3.1 | MIT |  |
| `@radix-ui/react-popper` | 1.4.0 | MIT |  |
| `@radix-ui/react-portal` | 1.2.0 | MIT |  |
| `@radix-ui/react-presence` | 1.1.11 | MIT |  |
| `@radix-ui/react-primitive` | 2.2.0 | MIT |  |
| `@radix-ui/react-progress` | 1.2.1 | MIT |  |
| `@radix-ui/react-radio-group` | 1.5.1 | MIT |  |
| `@radix-ui/react-roving-focus` | 1.2.1 | MIT |  |
| `@radix-ui/react-scroll-area` | 1.4.0 | MIT |  |
| `@radix-ui/react-select` | 2.4.1 | MIT |  |
| `@radix-ui/react-separator` | 1.2.0 | MIT |  |
| `@radix-ui/react-slider` | 1.6.1 | MIT |  |
| `@radix-ui/react-slot` | 1.5.0 | MIT |  |
| `@radix-ui/react-switch` | 1.4.1 | MIT |  |
| `@radix-ui/react-tabs` | 1.2.1 | MIT |  |
| `@radix-ui/react-toast` | 1.3.1 | MIT |  |
| `@radix-ui/react-toggle` | 1.2.1 | MIT |  |
| `@radix-ui/react-toggle-group` | 1.2.1 | MIT |  |
| `@radix-ui/react-toolbar` | 1.2.1 | MIT |  |
| `@radix-ui/react-tooltip` | 1.4.1 | MIT |  |
| `@radix-ui/react-use-callback-ref` | 1.1.5 | MIT |  |
| `@radix-ui/react-use-controllable-state` | 1.3.0 | MIT |  |
| `@radix-ui/react-use-effect-event` | 0.0.5 | MIT |  |
| `@radix-ui/react-use-escape-keydown` | 1.1.6 | MIT |  |
| `@radix-ui/react-use-is-hydrated` | 0.1.3 | MIT |  |
| `@radix-ui/react-use-layout-effect` | 1.1.4 | MIT |  |
| `@radix-ui/react-use-previous` | 1.1.4 | MIT |  |
| `@radix-ui/react-use-rect` | 1.1.4 | MIT |  |
| `@radix-ui/react-use-size` | 1.1.5 | MIT |  |
| `@radix-ui/react-visually-hidden` | 1.2.13 | MIT |  |
| `@radix-ui/rect` | 1.1.3 | MIT |  |
| `@react-three/drei` | 10.7.9 | MIT | yes |
| `@react-three/fiber` | 9.8.2 | MIT | yes |
| `@stablelib/base64` | 1.0.1 | MIT |  |
| `@tanstack/query-core` | 5.108.9 | MIT |  |
| `@tanstack/react-query` | 5.108.9 | MIT | yes |
| `@tweenjs/tween.js` | 23.1.3 | MIT |  |
| `@types/bun` | 1.4.5 | MIT | yes |
| `@types/draco3d` | 1.4.10 | MIT |  |
| `@types/hammerjs` | 2.0.46 | MIT |  |
| `@types/linkify-it` | 5.0.0 | MIT |  |
| `@types/markdown-it` | 14.1.2 | MIT | yes |
| `@types/mdurl` | 2.0.0 | MIT |  |
| `@types/node` | 26.6.5 | MIT |  |
| `@types/offscreencanvas` | 2019.7.3 | MIT |  |
| `@types/react` | 19.3.3 | MIT | yes |
| `@types/react-dom` | 19.3.0 | MIT | yes |
| `@types/react-reconciler` | 0.28.9 | MIT |  |
| `@types/stats.js` | 0.17.4 | MIT |  |
| `@types/three` | 0.186.0 | MIT | yes |
| `@types/webxr` | 0.5.24 | MIT |  |
| `@typescript/typescript-darwin-arm64` | 7.0.2 | Apache-2.0 |  |
| `@use-gesture/core` | 10.3.1 | MIT |  |
| `@use-gesture/react` | 10.3.1 | MIT |  |
| `argparse` | 2.0.1 | Python-2.0 |  |
| `aria-hidden` | 1.2.6 | MIT |  |
| `base64-js` | 1.5.1 | MIT |  |
| `bidi-js` | 1.1.0 | MIT |  |
| `buffer` | 6.0.3 | MIT |  |
| `bun-plugin-tailwind` | 0.1.2 | MIT | yes |
| `bun-types` | 1.4.5 | MIT |  |
| `camera-controls` | 3.1.2 | MIT |  |
| `commander` | 15.0.0 | MIT | yes |
| `commander` | 2.20.3 | MIT |  |
| `component-emitter` | 1.3.1 | MIT |  |
| `crelt` | 1.0.7 | MIT |  |
| `cross-env` | 7.0.3 | MIT |  |
| `cross-spawn` | 7.1.2 | MIT |  |
| `cssfilter` | 0.0.10 | MIT |  |
| `csstype` | 3.2.3 | MIT |  |
| `d3-binarytree` | 1.0.2 | MIT |  |
| `d3-dispatch` | 3.0.1 | ISC |  |
| `d3-force-3d` | 3.0.6 | MIT | yes |
| `d3-octree` | 1.1.0 | MIT | yes |
| `d3-quadtree` | 3.0.1 | ISC |  |
| `d3-timer` | 3.0.1 | ISC |  |
| `detect-gpu` | 5.0.70 | MIT |  |
| `detect-node-es` | 1.1.0 | MIT |  |
| `draco3d` | 1.5.9 | Apache-2.0 |  |
| `entities` | 4.5.0 | BSD-2-Clause |  |
| `fast-sha256` | 1.3.0 | Unlicense |  |
| `fflate` | 0.6.11 | MIT |  |
| `fflate` | 0.8.3 | MIT |  |
| `get-nonce` | 1.0.1 | MIT |  |
| `glsl-noise` | 0.0.0 | MIT |  |
| `hls.js` | 1.7.5 | Apache-2.0 |  |
| `ieee754` | 1.2.1 | BSD-3-Clause |  |
| `immediate` | 3.0.6 | MIT |  |
| `is-promise` | 2.2.2 | MIT |  |
| `isexe` | 2.0.0 | ISC |  |
| `its-fine` | 2.1.1 | MIT |  |
| `json-schema-to-ts` | 3.1.1 | MIT |  |
| `keycharm` | 0.4.0 | (Apache-2.0 OR MIT) |  |
| `lie` | 3.3.0 | MIT |  |
| `linkify-it` | 5.0.2 | MIT |  |
| `lucide-react` | 1.65.0 | ISC | yes |
| `maath` | 0.10.8 | MIT |  |
| `markdown-it` | 14.1.0 | MIT | yes |
| `mdurl` | 2.1.0 | MIT |  |
| `meshline` | 3.3.1 | MIT |  |
| `meshoptimizer` | 1.1.1 | MIT |  |
| `moment` | 2.31.0 | MIT |  |
| `path-key` | 3.1.1 | MIT |  |
| `potpack` | 1.0.2 | ISC |  |
| `promise-worker-transferable` | 1.0.4 | Apache-2.0 |  |
| `propagating-hammerjs` | 3.0.0 | MIT |  |
| `punycode.js` | 2.3.1 | MIT |  |
| `radix-ui` | 1.8.1 | MIT | yes |
| `react` | 19.3.1 | MIT | yes |
| `react-dom` | 19.3.1 | MIT | yes |
| `react-remove-scroll` | 2.7.2 | MIT |  |
| `react-remove-scroll-bar` | 2.3.8 | MIT |  |
| `react-style-singleton` | 2.2.3 | MIT |  |
| `react-use-measure` | 2.1.7 | MIT |  |
| `react-virtuoso` | 4.18.27 | MIT | yes |
| `require-from-string` | 2.0.2 | MIT |  |
| `scheduler` | 0.28.0 | MIT |  |
| `shebang-command` | 2.0.0 | MIT |  |
| `shebang-regex` | 3.0.0 | MIT |  |
| `standardwebhooks` | 1.1.1 | MIT |  |
| `stats-gl` | 2.4.2 | MIT |  |
| `stats.js` | 0.17.0 | MIT |  |
| `style-mod` | 4.1.5 | MIT |  |
| `suspend-react` | 0.1.3 | MIT |  |
| `tailwindcss` | 4.3.5 | MIT | yes |
| `three` | 0.170.0 | MIT |  |
| `three` | 0.186.0 | MIT | yes |
| `three-mesh-bvh` | 0.8.3 | MIT |  |
| `three-stdlib` | 2.36.1 | MIT |  |
| `troika-three-text` | 0.52.5 | MIT |  |
| `troika-three-utils` | 0.52.5 | MIT |  |
| `troika-worker-utils` | 0.52.0 | MIT |  |
| `ts-algebra` | 2.0.0 | MIT |  |
| `tslib` | 2.9.1 | 0BSD |  |
| `tunnel-rat` | 0.1.2 | MIT |  |
| `typescript` | 7.0.2 | Apache-2.0 | yes |
| `uc.micro` | 2.1.0 | MIT |  |
| `undici-types` | 8.9.0 | MIT |  |
| `use-callback-ref` | 1.3.3 | MIT |  |
| `use-sidecar` | 1.1.3 | MIT |  |
| `use-sync-external-store` | 1.7.0 | MIT |  |
| `utility-types` | 3.11.0 | MIT |  |
| `uuid` | 14.0.3 | MIT |  |
| `vis-data` | 8.0.6 | (Apache-2.0 OR MIT) | yes |
| `vis-timeline` | 8.7.0 | (Apache-2.0 OR MIT) | yes |
| `vis-util` | 6.0.4 | (Apache-2.0 OR MIT) |  |
| `w3c-keyname` | 2.2.8 | MIT |  |
| `webgl-constants` | 1.1.1 | MIT |  |
| `webgl-sdf-generator` | 1.1.1 | MIT |  |
| `which` | 2.0.2 | ISC |  |
| `xss` | 1.0.17 | MIT |  |
| `yaml` | 2.9.1 | ISC | yes |
| `zod` | 4.6.7 | MIT | yes |
| `zustand` | 4.5.7 | MIT |  |
| `zustand` | 5.1.1 | MIT |  |
