# Notula for Obsidian

Notula Music Scores renders fenced `notula` blocks as standalone SVG paths and plays them with Web Audio. The plugin works in Reading View and Live Preview on Obsidian 1.4 and later. The score follows your vault theme and needs no local music font.

## Build and install

1. From the repository root, run `npm ci` and `npm run build:obsidian`.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `dist-obsidian/` into your vault’s `.obsidian/plugins/notula-scores/` directory.
3. Reload Obsidian. In **Settings → Community plugins**, enable **Notula Music Scores**.

## Score blocks

````markdown
```notula
% notula: zoom=1.25 view=panorama speed=0.75 audio=on sound=builtin theme=inherit
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```
````

The optional `% notula:` comment must be the first non-empty line. Set `zoom` and `speed` to values from `0.5` to `2`, `view` to `wrap` or `panorama`, and `audio` to `on` or `off`. `theme=inherit` uses the surrounding text color. Unknown or invalid directives are ignored.

In the **Notula Music Scores** settings tab, choose default zoom, view, playback speed, and sound for the vault. A block header overrides the corresponding global defaults. Toolbar changes take precedence for the current rendered block. Select the zoom percentage to reset that block to 100%. Changing speed during playback starts the score again at the selected rate.

**Wrap** reflows the systems to fit the available width. **Pano** displays one horizontal score and follows the active notes during playback. Drag the score, use the horizontal scrollbar, or scroll horizontally with a trackpad or touch gesture to pause following. Select **Resume follow** to return to the current note. Use Tab to reach the controls with the keyboard.

## Playback and network use

**Grand Piano (smplr)** is the default in the Obsidian plugin and the Playground. Rendering and editing scores make zero sample requests. For immediate offline playback, choose **Built-in Synth (Offline)** under **Default Sound**, select **Synth** in the block toolbar, or set `% notula: sound=builtin` on the first nonempty line. Toolbar changes take precedence over block headers and vault settings. Use `audio=off` to hide a block’s audio controls. You can switch between the score and `</>` source view during loading or playback.

Grand Piano downloads public-domain Steinway audio samples from `smpldsnds.github.io` only when you press **Play** and samples are needed. Requests fetch sample files and send no score text or vault contents. The plugin displays **Loading…** during loading. If samples fail to load, loading reaches the 2.5-second timeout, or the sampled instrument fails during playback, the plugin plays with the built-in synth and shows **Offline fallback**. [Sample host](https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/)

The `notula/audio` npm entry defaults to the offline synth with zero runtime dependencies. The sampler is bundled with the Playground and the Obsidian plugin.

[smplr](https://github.com/danigb/smplr) is distributed under the MIT License. AKAI released the [SplendidGrandPiano Steinway samples](https://github.com/sfzinstruments/SplendidGrandPiano) into the public domain. The upstream credits kinwie for sample fixes and SFZ mapping. See the [third-party notices](../../THIRD_PARTY_NOTICES.md) for attribution and license text.
