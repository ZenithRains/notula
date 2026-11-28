# Obsidian Community Plugins release checklist

Plugin ID `notula-scores` · First release target `0.5.0`

## Release repository

- [ ] Prepare a public GitHub repository dedicated to the plugin. Keep `manifest.json`, `versions.json`, the plugin README, the MIT `LICENSE`, and third-party notices at the root. Include a reproducible build tied to the matching Notula source revision so reviewers can inspect the source and verify the build.
- [ ] Copy the built `manifest.json` to the repository root. Commit it on the default branch. Check `id: "notula-scores"`, `version: "0.5.0"`, `minAppVersion: "1.4.0"`, and `isDesktopOnly: false` against the actual build and compatibility results.
- [ ] Add `versions.json` with the compatibility mapping `{"0.5.0": "1.4.0"}`. Update the mapping if the minimum supported Obsidian version changes. [Versions reference](https://docs.obsidian.md/Reference/Versions)
- [ ] Run `npm ci`, `npm run build:obsidian`, and `npm test` from the matching Notula checkout. Confirm the release repository can reproduce the artifacts in `dist-obsidian/`.
- [ ] Define a `"build"` script in the dedicated repository's `package.json` that produces the release's CommonJS `main.js`. The Obsidian directory scanner runs the first available script in this order: `build`, `build:plugin`, `compile`. In the Notula monorepo, `npm run build:obsidian` builds the plugin and `npm run build` builds the Playground. [Obsidian scanner FAQ](https://docs.obsidian.md/community-directory/faq#Which+build+script+is+used+when+scanning%3F)

## Desktop and mobile checks

- [ ] Install the three release files in a test vault under `.obsidian/plugins/notula-scores/`. Enable the plugin on desktop and mobile. Verify on the oldest supported version and a current version.
- [ ] In Reading view and Live Preview on each platform, open a `notula` fence. Confirm score rendering, `</>` source toggle and return, theme contrast, settings, directive overrides, and clean re-rendering after editing.
- [ ] Resize or rotate the device in Wrap mode. In Panorama, verify scrolling, playback following, and resuming follow after a manual scroll.
- [ ] Play, stop, and replay after changing speed. Verify that changing notes, closing the view, or disabling the plugin cleans up playback and controls.
- [ ] Review the sources and built `main.js` for zero `innerHTML` and zero `eval`. With the vault offline, verify scores render. Check the network log for zero sample requests when opening, editing, and rendering scores or changing the sound selection.

- [ ] Confirm **Grand Piano (smplr)** is selected by default in Obsidian and the Playground. Verify only Play can trigger downloads from `smpldsnds.github.io`. On iOS, test the first Play after opening the app or page with a suspended audio context.
- [ ] Select **Built-in Synth (Offline)** in Obsidian or **Built-in Piano (Offline)** in the Playground and verify Play makes zero sample requests. In Obsidian, also test `% notula: sound=builtin` and the block toolbar. Check Stop, sound switching, playing another block, and closing a note or disabling the plugin during loading. Confirm that the source toggle preserves loading, playback, and highlighting.
- [ ] Stall the sample host and verify **Offline fallback** plays the built-in synth after about 2.5 seconds. Repeat with an HTTP 200 `text/html` response and verify immediate fallback. Check the settings disclosure and root plugin README for the sample host, reason for access, and offline toggle. [Obsidian developer policies](https://docs.obsidian.md/community-directory/developer-policies#disclosures)
- [ ] Verify `notula/audio` defaults to the offline synth with zero runtime dependencies. Check `dist-lib` and the `npm pack` tarball for the absence of sampler code.
- [ ] Confirm the MIT notice for `smplr` is present in bundled `main.js` and the release README and notices credit the public-domain SplendidGrandPiano Steinway samples.

## Publish and submit

- [ ] Create a GitHub Release with tag `0.5.0`. The tag must match `manifest.json` exactly, with no leading `v`. Attach the bare `main.js`, `manifest.json`, and `styles.css` files from `dist-obsidian/` individually.
- [ ] Sign in to the Obsidian Community directory, link the GitHub account that owns the release repository, and submit its URL for `notula-scores`. Obsidian maintains the registry in `obsidianmd/obsidian-releases` and accepts new submissions through the Community directory. [Submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin) · [Community registry](https://github.com/obsidianmd/obsidian-releases)
- [ ] Address the review feedback and verify installation from Community plugins after approval.
