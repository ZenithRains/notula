# Notula for Obsidian

Notula Music Scores renders fenced `notula` blocks as standalone SVG paths and plays them with Web Audio. The plugin works in Reading view and Live Preview on Obsidian 1.4 and later. The score follows your vault theme and needs no local music font.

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

The optional `% notula:` comment must be the first non-empty line. Set `zoom` and `speed` to values from `0.5` to `2`, `view` to `wrap` or `panorama`, and `audio` to `on` or `off`. Use `sound=builtin` for the offline synth or `sound=smplr` for the sampled grand piano. `theme=inherit` uses the surrounding text color. Unknown or invalid directives are ignored.

In the **Notula Music Scores** settings tab, configure **Default zoom**, **Default view**, **Default playback speed**, and **Sound source** for the vault. A block header overrides the corresponding global defaults. Toolbar changes take precedence for the current rendered block. Select the zoom percentage to reset that block to 100%. Changing speed during playback starts the score again at the selected rate.

**Wrap** reflows the systems to fit the available width. **Pano** displays one horizontal score and follows the active notes during playback. Drag the score, use the horizontal scrollbar, or scroll horizontally with a trackpad or touch gesture to pause following. Select **Resume follow** to return to the current note. Use Tab to reach the controls with the keyboard.

## Export image

Hover over a score to reveal the toolbar, or use Tab to reach its controls. On touch screens, the toolbar is visible. Open the export button menu and choose **Copy PNG** to copy to a supported clipboard, **Save PNG (2×)** to save a raster image, or **Save SVG** to save a standalone vector image.

The **Export theme** setting offers **Print light (white)** by default, **Follow current theme**, and **Transparent (SVG only, white for PNG)**. Wide scores in **Pano** automatically export PNG at a lower scale when 2× exceeds the device’s canvas limits. Use **Save SVG** for ultra-wide scores that exceed those limits even at 1×.

On desktop, saves normally go to your downloads. On mobile, saves go to the vault’s attachment location. When the attachment path API is unavailable, the plugin saves next to the source note, or in the vault root when the note path is unavailable. Image export works 100% offline with zero network requests.

## Playback and network use

**Grand piano (smplr)** is selected by default under **Sound source**. Rendering and editing scores make zero sample requests. For immediate offline playback, choose **Built-in synth (offline)**, select **Synth** in the block toolbar, or set `% notula: sound=builtin` on the first non-empty line. Use `audio=off` to hide a block’s audio controls. You can switch between the score and `</>` source view during loading or playback.

Grand piano downloads public-domain Steinway audio samples from `smpldsnds.github.io` only when you press **Play** and samples are needed. Requests fetch sample files and send no score text or vault contents. The plugin displays **Loading…** during loading. If samples fail to load, loading reaches the 2.5-second timeout, or the sampled instrument fails during playback, the plugin plays with the built-in synth and shows **Offline fallback**. [Sample host](https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/)

The `notula/audio` npm entry defaults to the offline synth with zero runtime dependencies. The sampler is bundled with the Playground and the Obsidian plugin.

smplr is distributed under the MIT License. AKAI released the SplendidGrandPiano Steinway samples into the public domain. The upstream credits kinwie for sample fixes and SFZ mapping. [smplr](https://github.com/danigb/smplr) · [SplendidGrandPiano](https://github.com/sfzinstruments/SplendidGrandPiano) · [Third-party notices](https://github.com/ZenithRains/notula/blob/main/THIRD_PARTY_NOTICES.md)
