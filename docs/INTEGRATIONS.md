# Integrate Notula into a site or vault

Once Notula is published to npm, install it with `npm install notula`. To install from a checkout, run `npm ci` and `npm pack` in the Notula repository. Copy the tarball to your app and run `npm install ./notula-<version>.tgz`, replacing `<version>` with the version in the generated filename.

The package entry points are `notula` for rendering, `notula/integrations` for Markdown and DOM adapters, `notula/audio` for playback, `notula/obsidian` for the Obsidian adapter, and `notula/lilypond` for importing short LilyPond snippets.

Call `fromLilypond(lilypondSource)` from `notula/lilypond`. A successful import returns Notula DSL in `source` and lists any skipped musical markings or contexts in `omitted`. Pass `source` to `compile` to render and check its diagnostics. A rejected import returns `ok: false` and a `reason`.

## Static HTML and inline SVG

Save this as `score-assets.ts` and run `node score-assets.ts` with Node.js 22.18 or later to produce two SVG files alongside the script. Paste their contents into an HTML template at build time or reference the files with `<img>`. The default, `standalone: true`, embeds music glyphs as SVG `<path>` elements. Pass `{ standalone: false }` to use Bravura font `<text>` elements and load Bravura in the host. Free-form text annotations can still use ordinary text fonts.

```ts score-assets.ts
import { writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { compileMicro, renderToString } from 'notula';

const source = String.raw`\clef treble \time 3/4 c'4 e' g' | c''2. |.`;
writeFileSync(new URL('./score.svg', import.meta.url), renderToString(source, { standalone: true }));
writeFileSync(new URL('./note.svg', import.meta.url), compileMicro(String.raw`\note 4.`, { standalone: true }).svg);
```

For a dynamic score, place `<div id="score"></div>` on the page and run this module from your site's browser bundle. `render` creates SVG DOM nodes and replaces the host's contents on each call.

```ts mount-score.ts
import { render } from 'notula';

const host = document.getElementById('score');
if (host) render(String.raw`\time 2/4 c'4 d' | e'2 |.`, host, { standalone: true });
```

## VitePress and markdown-it

In VitePress, add this to `.vitepress/config.ts`, or merge `markdown` into your existing config. In a plain markdown-it project, call `md.use(notulaMarkdownItPlugin)` on your MarkdownIt instance.

```ts vitepress-config.ts
import { notulaMarkdownItPlugin } from 'notula/integrations';

export default {
  markdown: {
    config: notulaMarkdownItPlugin,
  },
};
```

Use a `notula` fence for a score block, `notula:` for a single inline symbol, or `notula-compact:` for a short inline staff.

````markdown
A secondary dominant is `notula:\rn "V/V"`.

```notula display maxWidth=56
\clef treble \time 2/4 c'4 e' | d'4 g' | c''2 |.
```
````

## Astro, Next.js, and unified

For Astro's unified Markdown processor, use this in `astro.config.mjs`. Exclude `notula` from syntax highlighting so the score fence reaches the rehype plugin intact. [Astro unified processor](https://docs.astro.build/en/reference/markdown-processors/unified/)

```js astro.config.mjs
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import { createRehypeNotulaPlugin } from 'notula/integrations';

export default defineConfig({
  markdown: {
    syntaxHighlight: { type: 'shiki', excludeLangs: ['notula'] },
    processor: unified({
      rehypePlugins: [createRehypeNotulaPlugin({ standalone: true })],
    }),
  },
});
```

In a Next.js app with `@next/mdx` and `mdx-components` set up, register the same plugin in `next.config.mjs`. Build with `next build --webpack` for this function-based configuration. [Next.js MDX guide](https://nextjs.org/docs/app/guides/mdx)

```js next.config.mjs
import createMDX from '@next/mdx';
import { createRehypeNotulaPlugin } from 'notula/integrations';

const withMDX = createMDX({
  options: { rehypePlugins: [createRehypeNotulaPlugin({ standalone: true })] },
});
export default withMDX({ pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'mdx'] });
```

For a separate Markdown build, including a Next.js app using Turbopack, install `unified remark-parse remark-rehype rehype-stringify` and use this module.

```ts markdown-to-html.ts
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { renderToHast } from 'notula';
import { createRehypeNotulaPlugin } from 'notula/integrations';

const processor = unified()
  .use(remarkParse)
  .use(remarkRehype)
  .use(createRehypeNotulaPlugin({ standalone: true }))
  .use(rehypeStringify);

export async function markdownToHtml(markdown: string) {
  return String(await processor.process(markdown));
}

export function scoreToHtml(source: string) {
  const score = renderToHast(source, { standalone: true });
  return processor.stringify({ type: 'root', children: [score] });
}
```

For container-driven wrapping, keep the original code blocks in that part of the page and mount them on the client. Give the Markdown container the ID `article`. The helper replaces `pre > code.language-notula` blocks and recognized inline code. It observes the layout width when `ResizeObserver` is available. Omit `maxWidthSp` so the measured width controls wrapping.

```ts responsive-article.ts
import { renderNotulaInElement } from 'notula/integrations';

export function mountArticle(article: HTMLElement) {
  const handle = renderNotulaInElement(article, { standalone: true, autoResize: true });
  return () => handle.destroy();
}
```

Call `mountArticle` with the container after it mounts and call the returned cleanup function when leaving the page. Build-time SVG is already rendered, so use this path on the original code elements when you need client reflow.

## React and Vue

Give Notula an empty host element whose contents it can own. In Next.js, the React example can be used directly as a Client Component.

```tsx Score.tsx
'use client';

import { useEffect, useRef } from 'react';
import { render } from 'notula';

export function Score({ source }: { source: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (host.current) render(source, host.current, { standalone: true });
  }, [source]);
  return <div ref={host} />;
}
```

```ts VueScore.ts
import { defineComponent, h, onMounted, ref, watch } from 'vue';
import { render } from 'notula';

export const VueScore = defineComponent({
  props: { source: { type: String, required: true } },
  setup(props) {
    const host = ref<HTMLDivElement | null>(null);
    const draw = () => {
      if (host.value) render(props.source, host.value, { standalone: true });
    };
    onMounted(draw);
    watch(() => props.source, draw);
    return () => h('div', { ref: host });
  },
});
```

For server rendering into a HAST pipeline, `renderToHast` returns an SVG element tree. See `scoreToHtml` above for a direct serialization example.

## Obsidian

Add a fenced `notula` block to a note. Use `% notula: zoom=1.25 view=panorama speed=0.75 audio=on sound=builtin theme=inherit` as its first non-empty line to override the vault defaults. Choose `sound=builtin` for the offline synth or `sound=smplr` for the sampled grand piano. Use the `</>` toolbar toggle to switch between source and score. Panorama keeps the music on one scrollable system and follows the active notes during playback.

Open **Export image** in the score toolbar for **Copy PNG**, **Save PNG (2×)**, and **Save SVG**. Set **Export theme**, default zoom, view, and playback options in **Settings → Notula Music Scores**. [Installation and plugin controls](../examples/obsidian-plugin/README.md)

## Optional sampled piano

Importing `notula` and rendering SVG are 100% offline with zero network requests. `notula/audio` ships a zero-dependency on-demand sampled grand piano (`sound: 'grand'`, default) that fetches only the public-domain Steinway samples needed for the current score from `smpldsnds.github.io` when `play()` is called, falling back silently to the built-in offline Felt Piano synth on network/CSP failure or after 2.5 seconds (with a 60-second circuit breaker). Pass `{ sound: 'felt' }` for 100% offline playback, `{ sampleBaseUrl }` to point at a self-hosted mirror, or `{ sampleFetcher }` for non-Fetch transports (such as Obsidian's `requestUrl`). You can still pass a custom `AudioVoiceBackend` (for example, `smplr`) via `{ backend }` to bypass the built-in sampler completely. [smplr piano documentation](https://github.com/danigb/smplr#splendidgrandpiano)

```ts sampled-piano.ts
import { NotulaPlayer, type AudioPlayerOptions, type AudioVoiceBackend } from 'notula/audio';
import { SplendidGrandPiano } from 'smplr';

export async function playSampledScore(ctx: AudioContext, source: string) {
  await ctx.resume();
  const output = ctx.createGain();
  const piano = SplendidGrandPiano(ctx, { destination: output });
  try {
    await piano.ready;
  } catch (error) {
    piano.dispose();
    throw error;
  }

  const backend: AudioVoiceBackend = { sharedOutput: true,
    noteOn(_ctx, dest, note) { output.connect(dest); piano.start({ note: note.midi,
      time: note.startTime, duration: note.durationSec, velocity: Math.round(note.velocity * 127) }); },
    stopAll() { piano.stop(); output.disconnect(); },
    dispose() { piano.dispose(); } };
  const options: AudioPlayerOptions = { backend };
  const player = new NotulaPlayer(ctx);
  player.play(source, options);
  return player;
}
```

Call `playSampledScore` from a click handler with an `AudioContext` created or reused by the app. Retain the returned player to stop playback. Call `player.dispose()` when leaving the page and close the app-owned context when it is no longer needed.
