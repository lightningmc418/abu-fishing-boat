# Development and deployment

[简体中文](DEVELOPMENT.md) · [Overview](../README.en.md)

## Run and build

Use Node.js 22.12+ (22.x) and npm. In the repository root run

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run dev
```

Open the local URL printed by Vite. To test the built files use `npm run preview`. Pushes to main run [Pages CI](../.github/workflows/pages.yml), publish the contents of dist and upload the downloadable web build. Use relative asset paths under the repository subdirectory.

## Code map

- `src/main.ts` connects the render loop, input, simulation and UI.
- `src/scene`, `src/core` and `src/art` implement the boat, water, sky, textures and rendering.
- `src/fishing` defines gear, fish selection, line physics and the fishing state machine.
- `src/game` manages time, weather, storage, awards and save migration.
- `src/ui` contains menus, the HUD and the guide. Change English labels in `src/data/ui.en.json` and species notes in `src/data/fish.en.json`. Preserve IDs, Chinese source keys and form values. Run `npm test` to check the catalog.
- `src/audio/sfx.ts` synthesizes effects with Web Audio. Test after a user gesture and verify mute after reload.
- `public/fish` and `public/sky` contain runtime assets. See [Credits](CREDITS.en.md) before regenerating taxonomy or textures.

## Testing

Use an isolated browser profile. Demo and self-test modes modify the current save. Use `?lang=en` or `?lang=zh` for a language override. A manual selection is saved under `abu-language`.

| Query | Purpose |
| --- | --- |
| `?selftest=1` | Look for END cycles=2 in #selftest |
| `?demo=hold&port=1` | Seed fish and test trading |
| `?demo=hold&wh=1` | Check storage and specimens |
| `?demo=land` | Check the catch animation |
| `?hour=18&weather=rain&skipintro=1` | Inspect evening rain |
| `?uidebug=1` | Inspect UI bounds |
| `?fishgrid=*` | Preview all fish |
| `?auto=1&skipintro=1` | Check automatic fishing |

For a 390 × 844 frame use `/tools/portrait-test.html` on the dev server. Append `?scene=home`, `?scene=port` or `?scene=warehouse`. For screenshots create a shots directory and run the following with the dev server running. Set BROWSER to the Chromium executable if necessary.

```sh
node tools/shot.mjs "http://127.0.0.1:5173/?lang=en" shots/home.png 390 844 1
```
