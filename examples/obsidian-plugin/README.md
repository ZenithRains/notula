# Notula for Obsidian

Notula Music Scores renders fenced `notula` blocks as standalone SVG paths and plays them with Web Audio. The plugin works in Reading View and Live Preview on Obsidian 1.4 and later. The score follows your vault theme and needs no local music font.

## Build and install

1. From the repository root, run `npm ci` and `npm run build:obsidian`.
2. Copy `main.js`, `manifest.json`, and `styles.css` from `dist-obsidian/` into your vault’s `.obsidian/plugins/notula-scores/` directory.
3. Reload Obsidian. In **Settings → Community plugins**, enable **Notula Music Scores**.

## Score blocks

````markdown
```notula
% notula: zoom=1.25 view=panorama speed=0.75 audio=on theme=inherit
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```
````

The optional `% notula:` comment must be the first non-empty line. Set `zoom` and `speed` to values from `0.5` to `2`, `view` to `wrap` or `panorama`, and `audio` to `on` or `off`. `theme=inherit` uses the surrounding text color. Unknown or invalid directives are ignored.

In the **Notula Music Scores** settings tab, choose a default zoom, view, and speed for the vault. A block header overrides the corresponding global defaults. Toolbar changes take precedence for the current rendered block. Select the zoom percentage to reset that block to 100%. Changing speed during playback starts the score again at the selected rate.

**Wrap** reflows the systems to fit the available width. **Pano** displays one horizontal score and follows the active notes during playback. Drag the score, use the horizontal scrollbar, or scroll horizontally with a trackpad or touch gesture to pause following. Select **Resume follow** to return to the current note. Use Tab to reach the controls with the keyboard.
