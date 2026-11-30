# Integrate Notula into a site or vault

Install with `npm install notula`. To test a local checkout, run `npm ci` and `npm pack` in the Notula repository, then run `npm install` with the path to the generated tarball from your app.

The package entry points are `notula` for rendering, `notula/element` for declarative HTML, `notula/integrations` for Markdown and DOM adapters, `notula/audio` for playback, `notula/obsidian` for the Obsidian adapter, and `notula/lilypond` for importing short LilyPond snippets.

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

## The `<notula-score>` Web Component

For a single HTML file, load the CDN module and add `<notula-score>` wherever you want a score. The module registers the element automatically.

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/notula/dist-lib/element.js"></script>
<notula-score>c'4 e' g' c'' |.</notula-score>
<notula-score lang="lilypond" theme="dark">
  <script type="text/plain">\relative c' { c4 d e f \bar "|." }</script>
</notula-score>
```

In an npm app, run `npm install notula` and add `import 'notula/element'` to your browser entry to register the same tag. To register a custom tag, call the `defineNotulaScoreElement(tagName)` export.

The default language is Notula. Set `lang="lilypond"` or `lang="ly"` for LilyPond. Language names are case insensitive. Imports report omitted notation and show the original source if rejected. Set `theme="light"` or `theme="dark"` to override `auto`, and use `px-per-sp` to scale the SVG.

Put the score in direct text or in a `<script type="text/plain">` child. Use the script form for chords containing `<`. A pre-rendered `<svg>` child can serve as a fallback if the module is blocked.

Set the `source` attribute to update a mounted score. Remove it to restore the initial text. Set `streaming` during incremental updates and remove it when the source is complete.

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

## Opt in to LilyPond fences

All three adapters accept `languages` and `preprocess` for fenced blocks. Language names match case-insensitively and default to `['notula']`, so ordinary `lilypond` fences stay as code. The legacy `language` option selects one language when `languages` is omitted. Inline `notula:` and `notula-compact:` keep their own syntax.

`preprocess(source, lang)` receives the original block text and the lowercased language name. Return a string or a `PreprocessResult` with `source`, optional `notice`, and optional `reject`. A rejection, a thrown exception, or a failed or empty render leaves the original code block in place. A successful render can include a plain-text footnote.

Save this as `score-blocks.ts` and use the function for your pipeline. Register the rehype plugin after Markdown has been converted to HAST. Keep the selected fences available to the adapter by running syntax highlighting afterward or excluding those languages.

```typescript
import MarkdownIt from 'markdown-it';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import { fromLilypond } from 'notula/lilypond';
import {
  createRehypeNotulaPlugin, notulaMarkdownItPlugin, renderNotulaInElement,
  type MarkdownNotulaOptions,
} from 'notula/integrations';

const options: MarkdownNotulaOptions = {
  languages: ['notula', 'lilypond'],
  preprocess(source, lang) {
    if (lang === 'notula') return source;
    const imported = fromLilypond(source);
    if (!imported.ok) return { source: '', reject: true };
    const notice = imported.omitted.length ? `Omitted: ${imported.omitted.join(', ')}` : undefined;
    return { source: imported.source, notice };
  },
};

export const markdownIt = new MarkdownIt().use(notulaMarkdownItPlugin, options);
export const rehype = unified().use(remarkParse).use(remarkRehype)
  .use(createRehypeNotulaPlugin(options)).use(rehypeStringify);

export function mountScoreBlocks(article: HTMLElement) {
  const handle = renderNotulaInElement(article, { ...options, autoResize: true });
  return () => handle.destroy();
}
```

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

## Streaming scores in chat

Give each `notula` fence an empty host keyed by the message and fence position. Pass the accumulated fence body to `mountNotulaBlock` on mount and to `handle.update` as tokens arrive. Set `streaming: false` when the fence closes so Notula renders the full source, including a final measure without a barline. Call `handle.destroy()` when the host unmounts. The block supplies a source toggle, collapsible score view, and an optional `notice` footnote.

For a custom preview, `extractCompletedPrefix(source)` returns `renderable`, `completedMeasures`, `hasPendingTail`, and `holdWholeBlock`. While streaming, use `renderable` when it is non-empty and show a pending state until there is a safe prefix. Some multi-staff constructs need the whole block before they can be previewed. Pass the full source to your renderer when the fence closes. `mountNotulaBlock` already handles this preview logic and coalesces streaming updates.

### Shared playback

Save this as `chat-score-audio.ts` and share the module across message components. `onPlay` runs from the click handler, so it can create and resume one page-owned `AudioContext` before loading `notula/audio`. Returning cleanup immediately lets the mount cancel pending playback when the user stops or the component unmounts. Call `closeChatAudio()` after the page has destroyed all its score handles.

```typescript
import type { MountNotulaPlayContext } from 'notula/integrations';
import type { NotulaPlayer } from 'notula/audio';

let audioContext: AudioContext | undefined;

export async function closeChatAudio() {
  const ctx = audioContext;
  audioContext = undefined;
  await ctx?.close();
}

export function playChatScore({ source, isPlaying, setPlaying }: MountNotulaPlayContext) {
  if (isPlaying) return;
  const Audio = window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) { setPlaying(false); return; }
  const ctx = audioContext ??= new Audio();
  let cancelled = false;
  let player: NotulaPlayer | undefined;
  void Promise.all([ctx.resume(), import('notula/audio')]).then(([, audio]) => {
    if (cancelled) return;
    player = new audio.NotulaPlayer(ctx);
    player.play(source, { sound: 'felt', onEnd: () => setPlaying(false) });
  }).catch(() => setPlaying(false));
  return () => {
    cancelled = true;
    player?.dispose();
  };
}
```

### React

Keep the mount and update effects separate so new tokens reuse the same handle. In React StrictMode, the setup and cleanup cycle gets a fresh handle each time and disposes the previous observer, timer, and playback. This example enables playback once the fence closes.

```tsx
'use client';

import { useEffect, useRef } from 'react';
import { mountNotulaBlock, type NotulaBlockHandle } from 'notula/integrations';
import { playChatScore } from './chat-score-audio.js';

export function ChatScore({ source, streaming }: { source: string; streaming: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<NotulaBlockHandle | null>(null);

  useEffect(() => {
    if (!host.current) return;
    const block = mountNotulaBlock(host.current, '', { streaming: true });
    handle.current = block;
    return () => {
      handle.current = null;
      block.destroy();
    };
  }, []);

  useEffect(() => {
    handle.current?.update(source, { streaming, onPlay: streaming ? undefined : playChatScore });
  }, [source, streaming]);

  return <div ref={host} />;
}
```

### Svelte 5

```svelte
<script lang="ts">
  import { onMount } from 'svelte';
  import { mountNotulaBlock, type NotulaBlockHandle } from 'notula/integrations';
  import { playChatScore } from './chat-score-audio.js';

  let { source, streaming }: { source: string; streaming: boolean } = $props();
  let host: HTMLDivElement;
  let handle = $state<NotulaBlockHandle>();

  onMount(() => {
    const block = mountNotulaBlock(host, '', { streaming: true });
    handle = block;
    return () => block.destroy();
  });

  $effect(() => {
    handle?.update(source, { streaming, onPlay: streaming ? undefined : playChatScore });
  });
</script>

<div bind:this={host}></div>
```

## Obsidian

In the **Notula Music Scores** community plugin, **Grand piano (offline)** uses a single Steinway Audio Sprite (about 485 KiB of MP3 audio) embedded in the plugin bundle. The plugin decodes it on the first **Play** with zero per-note sample fetches and falls back to **Felt piano (synth)** if decoding fails.

Add a fenced `notula` block to a note. Use `% notula: zoom=1.25 view=panorama speed=0.75 audio=on sound=builtin theme=inherit` as its first non-empty line to override the vault defaults. The `sound=builtin` setting selects Felt Piano directly. Use the `</>` toolbar toggle to switch between source and score. Panorama keeps the music on one scrollable system and follows the active notes during playback.

Open **Export image** in the score toolbar for **Copy PNG**, **Save PNG (2×)**, and **Save SVG**. Set **Export theme**, default zoom, view, and playback options in **Settings → Notula Music Scores**. [Community plugin installation and controls](https://github.com/ZenithRains/obsidian-notula-scores#readme)

## Optional sampled piano

Importing `notula` and rendering SVG require zero network requests. The zero-dependency `notula/audio` API defaults to `sound: 'grand'`. On `play()`, it fetches the public-domain Steinway samples needed by the score from `smpldsnds.github.io`. If the network or CSP blocks loading, or loading exceeds 2.5 seconds, playback falls back to the offline Felt Piano synth and pauses sample attempts for 60 seconds.

Use `{ sound: 'felt' }` for fully offline playback, `{ sampleBaseUrl }` to use a mirror, or `{ sampleFetcher }` to provide your own transport. The example below uses `{ backend }` to supply a custom `AudioVoiceBackend` powered by `smplr`. [smplr piano documentation](https://github.com/danigb/smplr#splendidgrandpiano)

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
