# Zap

A macOS sandbox for graphics and demoscene sketches in JavaScript.

## Run from source

Needs Node 22.12 or later.

    npm install
    npm start

The first start downloads the modules the templates use into `seed/`.

`npm test` drives the real app end to end. `npm run test:catalog` downloads and imports every module in the browser, then repeats that offline. `npm run package` builds `release/Zap-arm64.zip`; for an Intel Mac, run `npm run package -- x64`.

## Layout

- `src/main`: window, menu, project files, and `modules.js`, which downloads modules
- `src/main/catalog.json`: the modules listed in the browser
- `src/app`: editor, console, projects screen, module browser, live preview
- `src/runtime`: the output page every template shares
- `src/templates/<id>`: one folder per template
- `assets`: logo and icon (`npm run icon` redraws them)

## Add a template

Copy a folder in `src/templates` and change:

- `template.json`: name, summary, order, and the modules it needs with exact versions. `jsx` turns on JSX. `sound` keeps saved projects silent until Run.
- `setup.js`: what the sketch can use. The options are described at the top of `src/runtime/base.js`.
- `globals.d.ts`: the same names, for completions and highlighting
- `starter.js`: the code in a new project
- `readme.html`: the in-app guide. The tests run every `<pre>` in it, except those with the class `no-run`.

If it needs new modules, run `npm run seed` so they ship with the app.

## Add a module to the browser

Add an entry to `src/main/catalog.json` with an exact version, then run `npm run test:catalog`.

## How modules work

Zap downloads the package and its dependencies from npm, checks them against npm's published hashes, and never runs their install scripts. It bundles each into one ES module with esbuild. Peer dependencies, React and Three.js stay separate so there is only one copy of each. The output page finds them through an import map.

## How the output works

Sketches run in a sandboxed frame on their own origin, which Chromium puts in a separate process. Each edit loads behind the current version and takes over once its first frame has drawn. Zap pings the sketch twice a second; after 3 seconds without an answer it ends that process.

Projects and modules are saved in `~/Library/Application Support/Zap`.

## Acknowledgement

Made with love by [Michael Hamilton](http://miska.me).
