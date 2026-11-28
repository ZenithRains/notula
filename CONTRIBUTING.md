# Contributing to Notula

For a bug report, include the smallest Notula DSL snippet that reproduces the issue, the expected and actual results, and your environment. For a pull request, describe what changes for users and how you verified it.

## MIT clean-room development

Notula is MIT licensed. Do not read or copy GPL, AGPL, or LGPL engraving source, including LilyPond, MuseScore, and Verovio. Use public engraving references, the SMuFL specification, and Bravura's openly licensed metrics. See [AGENTS.md](AGENTS.md) for the complete policy and specification requirements.

## Layout and tests

Keep layout pure and express geometry in staff spaces (`sp`). The `LayoutTree` uses Y-up coordinates with the middle staff line at `y = 0`. The SVG emitter converts coordinates for display. Assert geometry and collision invariants directly on the `LayoutTree` with a short DSL example.

## Checks before opening a pull request

```sh
npm ci
npm run typecheck
npm run build:lib
npm run build:obsidian
npm test
```
