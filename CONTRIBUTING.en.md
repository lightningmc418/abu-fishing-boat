# Contributing to Abu’s Fishing Boat

[简体中文](CONTRIBUTING.md) · [Development](docs/DEVELOPMENT.en.md) · [Feedback](https://github.com/lightningmc418/abu-fishing-boat/issues/new/choose)

Search existing issues first. Include the browser, device, language, orientation, graphics preset, in-game time and weather. Explain whether the problem appeared after reloading, returning to port or upgrading. Keep saves and personal data private. Use the [security policy](.github/SECURITY.en.md) for vulnerabilities.

Branch from main and focus each change on one problem. Explain what players will notice and how you tested it. Run `npm ci`, `npm run typecheck`, `npm test` and `npm run build`.

- Check fishing changes with the two-cycle self-test and manual casts, losses and catches.
- Check both languages on desktop and a 390 × 844 viewport. Make sure deck actions do not also cast.
- Use a separate profile for old saves, storage, locked fish, sales and reloading.
- Check the float and line in clear weather, at midnight and in rain.
- Preview Markdown and verify links. Add new asset sources to [Credits](docs/CREDITS.en.md). Keep temporary screenshots in shots.
