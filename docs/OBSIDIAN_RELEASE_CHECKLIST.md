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
- [ ] Review the sources and built `main.js` for zero `innerHTML` and zero `eval`. With the vault offline, verify scores and synthesized playback still work. Check the network log for zero plugin-initiated requests with default settings.

- [ ] Confirm **Built-in Synth (Offline)** is the default for both Obsidian and Playground and works with zero external requests.
- [ ] In Obsidian, opt into **Grand Piano (smplr)** via **Default Sound**, a `sound=smplr` block header, and the block toolbar. Verify that only Play triggers downloads from `smpldsnds.github.io`. Check Stop, switching to Synth, playing another block, and closing a note or disabling the plugin during loading. Confirm that the source toggle preserves loading, playback, and highlighting.
- [ ] Block the sample host and verify **Offline fallback** plays the built-in synth. Verify the settings disclosure and root plugin README identify the host, the reason for network access, and the offline default. [Obsidian developer policies](https://docs.obsidian.md/community-directory/developer-policies#disclosures)
- [ ] Confirm the MIT notice for `smplr` is present in bundled `main.js` and the release README and notices credit the public-domain SplendidGrandPiano Steinway samples.

## Publish and submit

- [ ] Create a GitHub Release with tag `0.5.0`. The tag must match `manifest.json` exactly, with no leading `v`. Attach the bare `main.js`, `manifest.json`, and `styles.css` files from `dist-obsidian/` individually.
- [ ] Sign in to the Obsidian Community directory, link the GitHub account that owns the release repository, and submit its URL for `notula-scores`. Obsidian maintains the registry in `obsidianmd/obsidian-releases` and accepts new submissions through the Community directory. [Submission guide](https://docs.obsidian.md/Plugins/Releasing/Submit%20your%20plugin) · [Community registry](https://github.com/obsidianmd/obsidian-releases)
- [ ] Address the review feedback and verify installation from Community plugins after approval.
