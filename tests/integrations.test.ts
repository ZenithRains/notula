import { describe, expect, it } from 'vitest';
import {
  createRehypeNotulaPlugin,
  notulaMarkdownItPlugin,
  type HastNode,
  type MarkdownItLike,
} from '../src/index.js';

describe('Phase 4: Markdown & Rehype Zero-Dependency Integrations', () => {
  it('renders fenced notula blocks and inline micro/compact spans via markdown-it plugin', () => {
    const fakeMd: MarkdownItLike = {
      renderer: {
        rules: {
          fence: (tokens, idx) => `<pre><code>${tokens[idx]!.content}</code></pre>`,
          code_inline: (tokens, idx) => `<code>${tokens[idx]!.content}</code>`,
        },
      },
    };

    notulaMarkdownItPlugin(fakeMd, { standalone: true });

    const blockHtml = fakeMd.renderer.rules.fence!(
      [{ info: 'notula maxWidth=50', content: '\\clef treble c\'4 d\' e\' f\' |.' }],
      0,
    );
    expect(blockHtml).toContain('class="notula-block"');
    expect(blockHtml).toContain('<path class="notula-glyph');
    expect(blockHtml).not.toContain('font-family="Bravura');

    const jsHtml = fakeMd.renderer.rules.fence!(
      [{ info: 'typescript', content: 'const x = 1;' }],
      0,
    );
    expect(jsHtml).toBe('<pre><code>const x = 1;</code></pre>');

    const microHtml = fakeMd.renderer.rules.code_inline!([{ content: 'notula:F#' }], 0);
    expect(microHtml).toContain('notula-micro-wrap');
    expect(microHtml).toContain('<path class="notula-glyph');

    const compactHtml = fakeMd.renderer.rules.code_inline!(
      [{ content: 'notula-compact:\\clef treble <c\' e\' g\'>4' }],
      0,
    );
    expect(compactHtml).toContain('notula-compact-wrap');
    expect(compactHtml).toContain('width:');
    expect(compactHtml).not.toContain('font-family="Bravura');

    const plainCode = fakeMd.renderer.rules.code_inline!([{ content: 'plain()' }], 0);
    expect(plainCode).toBe('<code>plain()</code>');
  });

  it('transforms HAST syntax trees cleanly via createRehypeNotulaPlugin', () => {
    const tree: HastNode = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          children: [
            { type: 'text', value: 'Leading tone ' },
            { type: 'element', tagName: 'code', children: [{ type: 'text', value: 'notula:F#' }] },
          ],
        },
        {
          type: 'element',
          tagName: 'pre',
          children: [
            {
              type: 'element',
              tagName: 'code',
              properties: { className: ['language-notula'] },
              children: [{ type: 'text', value: '\\clef treble c\'1 |.' }],
            },
          ],
        },
      ],
    };

    const plugin = createRehypeNotulaPlugin({ standalone: true });
    const out = plugin()(tree);

    const pInline = out.children![0]!.children![1]!;
    expect(pInline.type).toBe('raw');
    expect(pInline.value).toContain('notula-micro');
    expect(pInline.value).toContain('<path class="notula-glyph');

    const block = out.children![1]!;
    expect(block.type).toBe('raw');
    expect(block.value).toContain('notula-block');
    expect(block.value).not.toContain('font-family="Bravura');
  });
});
