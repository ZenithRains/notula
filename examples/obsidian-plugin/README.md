# Notula for Obsidian

This zero-dependency TypeScript reference adapter demonstrates how to wire a `notula` fenced code block processor for Obsidian using **zero-font standalone SVG `<path>` rendering** and **built-in Web Audio playback**.

The reference adapter accepts Obsidian's `MarkdownRenderChild` constructor as the second argument to `adapter.onload(plugin, MarkdownRenderChild)`. Without that argument it uses a compatible component lifecycle. Run `npm run build:obsidian` to build the installable plugin with Reading View and Live Preview support.

## Usage in Obsidian Notes

````markdown
```notula
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```
````

Because `standalone: true` is enabled by default, Obsidian does not need local `Bravura.woff2` font installation or external CSS to display crisp SMuFL notation.
