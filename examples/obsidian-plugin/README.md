# Notula for Obsidian

This reference plugin registers a `notula` fenced code block processor inside Obsidian using **zero-font standalone SVG `<path>` rendering** and **built-in Web Audio playback**.

## Usage in Obsidian Notes

````markdown
```notula
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```
````

Because `standalone: true` is enabled by default, Obsidian does not need local `Bravura.woff2` font installation or external CSS to display crisp SMuFL notation.
