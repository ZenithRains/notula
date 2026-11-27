# Notula for Obsidian

This zero-dependency TypeScript reference adapter demonstrates how to wire a `notula` fenced code block processor for Obsidian using **zero-font standalone SVG `<path>` rendering** and **built-in Web Audio playback**.

To keep the core `notula` npm package strictly free of runtime dependencies, `examples/obsidian-plugin/main.ts` intentionally avoids importing the `obsidian` package directly and codes against structural interfaces (`ObsidianPluginLike` and a plain `MarkdownRenderChild`-shaped lifecycle object). Creating an installable Obsidian community plugin requires wrapping this adapter in a real `extends Plugin` entry class, instantiating Obsidian's `MarkdownRenderChild` for `ctx.addChild(...)`, and bundling `main.js` against the `obsidian` API (pre-built plugin packaging is tracked in `../../ROADMAP.md`).

## Usage in Obsidian Notes

````markdown
```notula
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```
````

Because `standalone: true` is enabled by default, Obsidian does not need local `Bravura.woff2` font installation or external CSS to display crisp SMuFL notation.
