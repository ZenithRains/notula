import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import {
  add,
  mul,
  rational,
  sub,
  tryAdd,
  tryMul,
  tryRational,
} from '../src/core/rational.js';
import { MAX_INPUT_LENGTH, tokenize } from '../src/dsl/lexer.js';
import {
  MAX_NESTING_DEPTH,
  MAX_OCTAVE_MARKS,
  MAX_TIME_NUMERATOR,
  parse,
} from '../src/dsl/parser.js';
import {
  analyze,
  MAX_EVENTS_PER_STAFF,
  MAX_GRACE_PER_HOST,
  MAX_MEASURES,
  MAX_NOTES_PER_CHORD,
} from '../src/ir/analyze.js';
import {
  createRehypeNotulaPlugin,
  notulaMarkdownItPlugin,
  parseFenceParams,
  renderNotulaInElement,
  type MarkdownItLike,
} from '../src/integrations/markdown.js';
import { compile, compileMicroSvgTree, render, renderToHast, renderToString, renderToSvgTree } from '../src/index.js';
import { emitSvg } from '../src/svg/emitter.js';
import { parseNotulaBlockHeader } from '../src/integrations/obsidian.js';
import { DEFAULT_PALETTE } from '../src/layout/annotations.js';
import { MockElement, mockDocument, readSvgTree, SVG_NS } from './helpers/dom.js';
import type { LayoutTree } from '../src/layout/types.js';

describe('Security & Robustness Guards', () => {
  it('rejects inherited prototype names as commands and sustain marks', () => {
    for (const score of [String.raw`c4-\constructor d4`, String.raw`c4\toString d4`, String.raw`c4-\valueOf d4`]) {
      const ast = parse(score);
      expect(ast.diagnostics).toContainEqual(expect.objectContaining({ code: 'PARSE_UNKNOWN_COMMAND' }));
      expect(ast.statements.map(stmt => stmt.kind)).toEqual(['note', 'note']);
      expect(ast.statements[0]).toMatchObject({ pedals: undefined });
    }
  });

  it('bounds Obsidian header scanning with 32,000 spaces and a Unicode line separator', () => {
    const source = '% notula:' + ' '.repeat(32_000) + 'audio=off\u2028zoom=1.25';
    const start = performance.now();
    const header = parseNotulaBlockHeader(source);
    expect(performance.now() - start).toBeLessThan(5);
    expect(header).toEqual({});
    const atLimit = '% notula:' + ' '.repeat(1006) + 'audio=off';
    expect(parseNotulaBlockHeader(atLimit + 'site')).toEqual({});
    expect(parseNotulaBlockHeader(atLimit + '\nc4')).toEqual({ audio: 'off' });
  });

  describe('Rational overflow-safe primitives', () => {
    it('tryRational returns null for invalid/unsafe inputs and reduces valid inputs', () => {
      expect(tryRational(NaN, 1)).toBeNull();
      expect(tryRational(1, NaN)).toBeNull();
      expect(tryRational(Infinity, 1)).toBeNull();
      expect(tryRational(1.5, 2)).toBeNull();
      expect(tryRational(1, 0)).toBeNull();
      expect(tryRational(Number.MAX_SAFE_INTEGER + 1, 1)).toBeNull();

      expect(tryRational(6, -8)).toEqual({ num: -3, den: 4 });
      expect(tryRational(0, 5)).toEqual({ num: 0, den: 1 });
    });

    it('tryAdd and tryMul pre-reduce via gcd and return null on safe-integer overflow', () => {
      const pow2_50 = 2 ** 50;
      expect(tryAdd({ num: 1, den: pow2_50 }, { num: 1, den: pow2_50 })).toEqual({
        num: 1,
        den: 2 ** 49,
      });

      const pow2_52 = 2 ** 52;
      expect(tryMul({ num: 3, den: pow2_52 }, { num: pow2_52, den: 5 })).toEqual({
        num: 3,
        den: 5,
      });

      // Irreducible products exceeding Number.MAX_SAFE_INTEGER -> null
      expect(tryAdd({ num: 1, den: 1000000007 }, { num: 1, den: 1000000009 })).toBeNull();
      expect(tryMul({ num: 1, den: 1000000007 }, { num: 1, den: 1000000009 })).toBeNull();
      expect(tryAdd({ num: NaN, den: 1 }, { num: 1, den: 2 })).toBeNull();
      expect(tryMul({ num: 1, den: 0 }, { num: 1, den: 2 })).toBeNull();

      // Backwards compatibility of throwing helpers
      expect(() => rational(1, 0)).toThrow(RangeError);
      expect(add(rational(1, 3), rational(1, 6))).toEqual({ num: 1, den: 2 });
      expect(sub(rational(1, 2), rational(1, 3))).toEqual({ num: 1, den: 6 });
      expect(mul(rational(2, 3), rational(3, 4))).toEqual({ num: 1, den: 2 });
    });
  });

  describe('Lexer and Parser limits', () => {
    it('exports expected limit constants', () => {
      expect(MAX_INPUT_LENGTH).toBe(65536);
      expect(MAX_NESTING_DEPTH).toBe(32);
      expect(MAX_TIME_NUMERATOR).toBe(64);
      expect(MAX_OCTAVE_MARKS).toBe(6);
    });

    it('truncates oversized inputs at MAX_INPUT_LENGTH with LEX_INPUT_TOO_LONG', () => {
      const longInput = "c'4 ".repeat(20000); // 80,000 chars > 65536
      expect(longInput.length).toBeGreaterThan(MAX_INPUT_LENGTH);
      const res = tokenize(longInput);
      expect(res.truncated).toBe(true);
      expect(res.diagnostics.some((d) => d.code === 'LEX_INPUT_TOO_LONG')).toBe(true);
      const eof = res.tokens[res.tokens.length - 1]!;
      expect(eof.type).toBe('eof');
      expect(eof.span.end.offset).toBeLessThanOrEqual(MAX_INPUT_LENGTH);
    });

    it('handles oversized integer literals safely without throwing', () => {
      const huge = '9'.repeat(500);
      expect(() => tokenize(`c'${huge}`)).not.toThrow();
      const ast = parse(`\\time ${huge}/4 \\tuplet ${huge}/2 { c'${huge} }`);
      expect(ast.diagnostics.some((d) => d.code === 'PARSE_INVALID_TIME_NUM')).toBe(true);
      expect(ast.diagnostics.some((d) => d.code === 'PARSE_INVALID_TUPLET_RATIO')).toBe(true);
      expect(ast.diagnostics.some((d) => d.code === 'PARSE_INVALID_DURATION')).toBe(true);
    });

    it('enforces MAX_NESTING_DEPTH across block constructs and recovers cleanly', () => {
      const okDepth = '\\hl red { '.repeat(MAX_NESTING_DEPTH) + "c'4" + ' }'.repeat(MAX_NESTING_DEPTH);
      const okAst = parse(okDepth);
      expect(okAst.diagnostics.some((d) => d.code === 'PARSE_MAX_NESTING_DEPTH')).toBe(false);

      const tooDeepHl =
        '\\hl red { '.repeat(MAX_NESTING_DEPTH + 2) +
        "c'4" +
        ' }'.repeat(MAX_NESTING_DEPTH + 2) +
        " d'4";
      const deepAst = parse(tooDeepHl);
      expect(deepAst.diagnostics.some((d) => d.code === 'PARSE_MAX_NESTING_DEPTH')).toBe(true);
      expect(() => analyze(deepAst)).not.toThrow();

      const tooDeepPoly =
        '<< '.repeat(MAX_NESTING_DEPTH + 2) + "c'4" + ' >>'.repeat(MAX_NESTING_DEPTH + 2);
      const deepPolyAst = parse(tooDeepPoly);
      expect(deepPolyAst.diagnostics.some((d) => d.code === 'PARSE_MAX_NESTING_DEPTH')).toBe(true);

      const tooDeepTuplet =
        '\\tuplet 3/2 { '.repeat(MAX_NESTING_DEPTH + 1) + "c'8" + ' }'.repeat(MAX_NESTING_DEPTH + 1);
      expect(parse(tooDeepTuplet).diagnostics.some((d) => d.code === 'PARSE_MAX_NESTING_DEPTH')).toBe(true);
    });

    it('validates \\time numerators and \\tuplet N/M ratios', () => {
      expect(parse('\\time 0/4 c\'4').diagnostics.some((d) => d.code === 'PARSE_INVALID_TIME_NUM')).toBe(true);
      expect(parse('\\time 65/4 c\'4').diagnostics.some((d) => d.code === 'PARSE_INVALID_TIME_NUM')).toBe(true);
      expect(parse('\\time 64/4 c\'4').diagnostics.some((d) => d.code === 'PARSE_INVALID_TIME_NUM')).toBe(false);
      expect(parse('\\time 4/3 c\'4').diagnostics.some((d) => d.code === 'PARSE_INVALID_TIME_DEN')).toBe(true);

      expect(parse('\\tuplet 1/2 { c\'4 }').diagnostics.some((d) => d.code === 'PARSE_INVALID_TUPLET_RATIO')).toBe(true);
      expect(parse('\\tuplet 3/0 { c\'4 }').diagnostics.some((d) => d.code === 'PARSE_INVALID_TUPLET_RATIO')).toBe(true);
      expect(parse('\\tuplet 1025/2 { c\'4 }').diagnostics.some((d) => d.code === 'PARSE_INVALID_TUPLET_RATIO')).toBe(true);
      expect(parse('\\tuplet 3/1025 { c\'4 }').diagnostics.some((d) => d.code === 'PARSE_INVALID_TUPLET_RATIO')).toBe(true);
    });

    it('clamps extreme octave marks beyond MAX_OCTAVE_MARKS with PARSE_EXTREME_OCTAVE warning', () => {
      const upAst = parse("c'''''''4");
      expect(upAst.diagnostics.some((d) => d.code === 'PARSE_EXTREME_OCTAVE' && d.severity === 'warning')).toBe(true);
      expect(upAst.statements[0]!.kind).toBe('note');
      if (upAst.statements[0]!.kind === 'note') {
        expect(upAst.statements[0]!.pitch.octave).toBe(3 + MAX_OCTAVE_MARKS);
      }

      const downAst = parse('c,,,,,,,4');
      expect(downAst.diagnostics.some((d) => d.code === 'PARSE_EXTREME_OCTAVE' && d.severity === 'warning')).toBe(true);
      if (downAst.statements[0]!.kind === 'note') {
        expect(downAst.statements[0]!.pitch.octave).toBe(3 - MAX_OCTAVE_MARKS);
      }

      const okAst = parse("c''''''4");
      expect(okAst.diagnostics.some((d) => d.code === 'PARSE_EXTREME_OCTAVE')).toBe(false);
    });
  });

  describe('IR Analyzer rational overflow and resource budgets', () => {
    it('exports expected IR budget constants', () => {
      expect(MAX_MEASURES).toBe(256);
      expect(MAX_EVENTS_PER_STAFF).toBe(4096);
      expect(MAX_NOTES_PER_CHORD).toBe(16);
      expect(MAX_GRACE_PER_HOST).toBe(16);
    });

    it('emits IR_RATIONAL_OVERFLOW on deeply nested coprime tuplets instead of throwing', () => {
      // (1023/1024)^6 has denominator 1024^6 = 2^60 > MAX_SAFE_INTEGER
      const nested =
        '\\tuplet 1024/1023 { '.repeat(8) + "c'8 d'8" + ' }'.repeat(8);
      const ir = analyze(parse(nested));
      expect(ir.diagnostics.some((d) => d.code === 'IR_RATIONAL_OVERFLOW')).toBe(true);
    });

    it('caps measures at MAX_MEASURES and emits IR_BUDGET_EXCEEDED', () => {
      const dsl = "c'1 | ".repeat(MAX_MEASURES + 10);
      const ir = analyze(parse(dsl));
      expect(ir.measures.length).toBeLessThanOrEqual(MAX_MEASURES);
      expect(ir.diagnostics.some((d) => d.code === 'IR_BUDGET_EXCEEDED')).toBe(true);
    });

    it('caps events per staff at MAX_EVENTS_PER_STAFF and emits IR_BUDGET_EXCEEDED', () => {
      const dsl = '\\cadenzaOn ' + "c'32 ".repeat(MAX_EVENTS_PER_STAFF + 50);
      const ir = analyze(parse(dsl));
      const totalEvents = ir.measures.reduce((acc, m) => acc + m.events.length, 0);
      expect(totalEvents).toBeLessThanOrEqual(MAX_EVENTS_PER_STAFF);
      expect(ir.diagnostics.some((d) => d.code === 'IR_BUDGET_EXCEEDED')).toBe(true);
    });

    it('caps chord notes at MAX_NOTES_PER_CHORD and grace notes per host at MAX_GRACE_PER_HOST', () => {
      // Use distinct diatonic pitches across octaves
      const distinctPitches = [
        'c', 'd', 'e', 'f', 'g', 'a', 'b',
        "c'", "d'", "e'", "f'", "g'", "a'", "b'",
        "c''", "d''", "e''", "f''", "g''", "a''",
      ];
      expect(distinctPitches.length).toBe(20);
      const chordIr = analyze(parse(`<${distinctPitches.join(' ')}>4`));
      const chordEv = chordIr.measures[0]!.events[0]!;
      expect(chordEv.kind).toBe('notes');
      if (chordEv.kind === 'notes') {
        expect(chordEv.notes.length).toBe(MAX_NOTES_PER_CHORD);
      }
      expect(chordIr.diagnostics.some((d) => d.code === 'IR_BUDGET_EXCEEDED')).toBe(true);

      const graceNotes = Array.from({ length: 20 }, () => "d'8").join(' ');
      const graceIr = analyze(parse(`\\grace { ${graceNotes} } c'4`));
      const hostEv = graceIr.measures[0]!.events[0]!;
      expect(hostEv.kind).toBe('notes');
      if (hostEv.kind === 'notes') {
        expect(hostEv.gracePrefix?.length).toBe(MAX_GRACE_PER_HOST);
      }
      expect(graceIr.diagnostics.some((d) => d.code === 'IR_BUDGET_EXCEEDED')).toBe(true);
    });

    it('caps getBeatBoundaries iterations cleanly for synthetic large time signatures', () => {
      const span = {
        start: { line: 1, column: 1, offset: 0 },
        end: { line: 1, column: 1, offset: 0 },
      };
      const ir = analyze({
        statements: [
          { kind: 'time', numerator: 1000, denominator: 4, span },
          { kind: 'note', pitch: { letter: 'c', alter: 0, octave: 4, span }, duration: { baseDen: 8, dots: 0, span }, span },
          { kind: 'note', pitch: { letter: 'd', alter: 0, octave: 4, span }, duration: { baseDen: 8, dots: 0, span }, span },
        ],
        diagnostics: [],
      });
      expect(ir.measures.length).toBe(1);
    });
  });

  describe('SVG Emitter sanitization and escaping', () => {
    it('sanitizes non-finite and out-of-range numeric options and escapes apostrophes', () => {
      const svgFromDsl = renderToString("c'4^\"it's <ok>&\"", {
        pxPerSp: NaN,
        emPerSp: Infinity,
        paddingX: -10,
        paddingY: 999,
        sizeUnit: 'em',
      });
      expect(svgFromDsl).not.toContain('NaN');
      expect(svgFromDsl).not.toContain('Infinity');
      expect(svgFromDsl).toContain('it&apos;s &lt;ok&gt;&amp;');

      const treeWithText: LayoutTree = {
        mode: 'display',
        width: 10,
        minY: -2,
        maxY: 2,
        overflowed: false,
        items: [
          {
            kind: 'text',
            role: 'analysisAbove',
            text: "a'b\"c<d>&e",
            x: 2,
            y: 3,
            fontSizeSp: 1,
            align: 'center',
            bbox: { minX: 1, minY: 2.5, maxX: 3, maxY: 3.5 },
            color: "red'\"<",
            highlightTag: "tag'\"<",
          },
        ],
        debug: { columns: [], anchors: [] },
      };
      const svg = emitSvg(treeWithText, {
        pxPerSp: NaN,
        emPerSp: Infinity,
        paddingX: -10,
        paddingY: 999,
        sizeUnit: 'em',
      });
      expect(svg).not.toContain('NaN');
      expect(svg).not.toContain('Infinity');
      expect(svg).toContain('a&apos;b&quot;c&lt;d&gt;&amp;e');
      expect(svg).not.toContain('fill="red&apos;&quot;&lt;"');
      expect(svg).toContain('fill="#18181b"');
      expect(svg).toContain('data-hl="tag&apos;&quot;&lt;"');
    });

    it('fmt guards non-finite geometric coordinates in LayoutTree', () => {
      const badTree: LayoutTree = {
        mode: 'display',
        width: 10,
        minY: -2,
        maxY: 2,
        overflowed: false,
        items: [
          {
            kind: 'line',
            role: 'staffLine',
            x1: NaN,
            y1: 0,
            x2: Infinity,
            y2: 0,
            thickness: NaN,
          },
        ],
        debug: { columns: [], anchors: [] },
      };
      const svg = emitSvg(badTree);
      expect(svg).not.toContain('NaN');
      expect(svg).not.toContain('Infinity');
    });
  });

  describe('Markdown integration escaping and option sanitization', () => {
    it('escapes HTML special characters in both fence and code_inline fallbacks', () => {
      const md: MarkdownItLike = { renderer: { rules: {} } };
      notulaMarkdownItPlugin(md);

      const fenceHtml = md.renderer.rules.fence!(
        [{ info: 'html', content: '<script>alert("x" & \'y\')</script>' }],
        0
      );
      expect(fenceHtml).toBe(
        '<pre><code>&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;</code></pre>\n'
      );

      const inlineHtml = md.renderer.rules.code_inline!(
        [{ content: '<img src=x onerror="alert(\'xss\')">&' }],
        0
      );
      expect(inlineHtml).toBe(
        '<code>&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;</code>'
      );
    });

    it('sanitizes defaultPxPerSp, maxWidthSp, and emPerSp across markdown plugins', () => {
      const md: MarkdownItLike = { renderer: { rules: {} } };
      notulaMarkdownItPlugin(md, {
        defaultPxPerSp: 0,
        maxWidthSp: NaN,
        emPerSp: Infinity,
      });

      const blockHtml = md.renderer.rules.fence!(
        [{ info: 'notula', content: "c'4 d'4 e'4 f'4" }],
        0
      );
      expect(blockHtml).not.toContain('NaN');
      expect(blockHtml).not.toContain('Infinity');

      const compactHtml = md.renderer.rules.code_inline!(
        [{ content: "notula-compact: c'4 d'4" }],
        0
      );
      expect(compactHtml).not.toContain('NaN');
      expect(compactHtml).not.toContain('Infinity');

      const rehype = createRehypeNotulaPlugin({
        defaultPxPerSp: 1000,
        maxWidthSp: 2,
        emPerSp: 0,
      })();
      const out = rehype({
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'pre',
            children: [
              {
                type: 'element',
                tagName: 'code',
                properties: { className: ['language-notula'] },
                children: [{ type: 'text', value: "c'4 d'4" }],
              },
            ],
          },
        ],
      });
      const blockNode = out.children?.[0];
      expect(blockNode?.type).toBe('element');
      expect(blockNode?.tagName).toBe('div');
      const svgNode = blockNode?.children?.[0];
      expect(svgNode?.type).toBe('element');
      expect(svgNode?.tagName).toBe('svg');
      const inspectHastNode = (node: NonNullable<typeof svgNode>): void => {
        if (node.value !== undefined) {
          expect(node.value).not.toMatch(/NaN|Infinity/);
        }
        for (const v of Object.values(node.properties ?? {})) {
          if (typeof v === 'number') {
            expect(Number.isFinite(v)).toBe(true);
          } else if (Array.isArray(v)) {
            for (const item of v) {
              if (typeof item === 'number') expect(Number.isFinite(item)).toBe(true);
              expect(String(item)).not.toMatch(/NaN|Infinity/);
            }
          } else if (v !== undefined && v !== null) {
            expect(String(v)).not.toMatch(/NaN|Infinity/);
          }
        }
        for (const ch of node.children ?? []) {
          inspectHastNode(ch);
        }
      };
      if (svgNode) inspectHastNode(svgNode);
    });
  });

  describe('package.json configuration', () => {
    it('maintains zero runtime dependencies and correct metrics:extract order', () => {
      const typedPkg = pkg as {
        dependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      expect(typedPkg.dependencies).toBeUndefined();
      expect(typedPkg.scripts?.['metrics:extract']).toBe(
        'node scripts/extract-smufl-metrics.mjs && node scripts/extract-smufl-paths.mjs'
      );
    });
  });

  describe('Codex P1 adversarial regression checks', () => {
    it('clamps cumulative \\relative octave drift, caps ledger lines, and keeps layout finite', () => {
      const climb = Array.from({ length: 40 }, () => "c'''").join(' ');
      const compiled = compile(`\\clef treble \\time 4/4 \\relative c' { ${climb} } |.`);
      expect(compiled.diagnostics.some((d) => d.code === 'IR_EXTREME_PITCH_CLAMPED')).toBe(true);
      const ledgers = compiled.layout.items.filter(
        (i) => i.kind === 'line' && i.role === 'ledgerLine'
      );
      expect(ledgers.length).toBeLessThanOrEqual(40 * 16);
      expect(Number.isFinite(compiled.layout.maxY)).toBe(true);
      expect(compiled.svg).not.toContain('Infinity');

      const singleExtreme = compile("\\clef bass \\relative c' { c''''''4 } |.");
      const upperLedgers = singleExtreme.layout.items.filter(
        (i) => i.kind === 'line' && i.role === 'ledgerLine'
      );
      expect(upperLedgers).toHaveLength(16);
    });

    it('handles full pipeline layout with deeply nested representable 1023/1 tuplets without throwing', () => {
      const dsl = "\\clef treble \\time 4/4 \\tuplet 1023/1 { \\tuplet 1023/1 { \\tuplet 1023/1 { c'1 d'1 } } } |.";
      const res = compile(dsl);
      expect(Number.isFinite(res.layout.width)).toBe(true);
      expect(res.svg).toContain('<svg');

      const fiveDeepMultiStaff = `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 c'4 d'4 f'4 |. }
        \\staff { \\clef bass \\time 4/4 \\tuplet 1023/1 { \\tuplet 1023/1 { \\tuplet 1023/1 { \\tuplet 1023/1 { \\tuplet 1023/1 { e1 } } } } } f4 |. }
      }`;
      const multiRes = compile(fiveDeepMultiStaff);
      expect(Number.isFinite(multiRes.layout.width)).toBe(true);
      expect(multiRes.svg).toContain('<svg');
    });

    it('enforces MAX_STAVES, per-voice MAX_MEASURES without dropping voice 2, Micro bounds, and extreme widths', () => {
      const manyStaves = Array.from({ length: 14 }, () => `\\staff { c'4 d'4 e'4 f'4 |. }`).join('\n');
      const resStaves = compile(manyStaves);
      expect(resStaves.ir.staves.length).toBe(8);
      expect(resStaves.diagnostics.some((d) => d.code === 'IR_BUDGET_EXCEEDED')).toBe(true);

      const v1TooManyBars = Array.from({ length: 257 }, () => "c'1").join(' | ');
      const polyOverflow = compile(`\\clef treble \\time 4/4 << { ${v1TooManyBars} |. } \\\\ { e'1 |. } >>`);
      expect(polyOverflow.ir.staves[0]!.measures.length).toBe(256);
      expect(polyOverflow.ir.staves[0]!.measures[0]!.voices[1]!.events).toHaveLength(1);

      const hugeMicro = renderToString(`\\fig "${'6/'.repeat(500)}"`, { mode: 'micro' });
      expect(hugeMicro).toContain('<svg');
      expect(hugeMicro).not.toContain('NaN');

      const hugeTarget = compile("\\clef treble \\time 4/4 c'4( d'4 e'4 f'4) |.", {
        targetWidth: 1e12,
        debug: true,
      });
      expect(hugeTarget.layout.width).toBeLessThanOrEqual(605);
      expect(Number.isFinite(hugeTarget.layout.width)).toBe(true);

      const tinyMaxBreak = compile("\\clef treble \\time 4/4 c'1 | \\break d'1 |.", {
        maxWidth: 1e-6,
      });
      expect(tinyMaxBreak.layout.systems?.length).toBe(2);
    });
  });
});

describe('Stage 1 rendering boundaries', () => {
  const unsafeColors = [
    'url(javascript:example)', 'expression(example)', 'red;stroke:blue', 'red" onload="example',
    "'red'", 'red\n', 'rgb(1,\t2,3)', 'red\\0000', 'var(--ink, red)', '#12345', '#1234567',
    '<script>', 'red\0', 'blue\u202e',
  ];
  const text = '<script> onload= javascript: url(javascript:example)';
  const strange = '\0\ud800X\udc00\u202e\u2066\uffff🎵';

  it('keeps HTML assignment out of production source and stays within the Safari API boundary', async () => {
    const fs = (await import('node:fs' as string)) as {
      readdirSync(path: URL): string[];
      statSync(path: URL): { isDirectory(): boolean };
      readFileSync(path: URL, encoding: 'utf8'): string;
    };
    const sources = function* (folder: URL): Generator<string> {
      for (const name of fs.readdirSync(folder)) {
        const path = new URL(name, folder);
        if (fs.statSync(path).isDirectory()) yield* sources(new URL(name + '/', folder));
        else yield fs.readFileSync(path, 'utf8');
      }
    };
    const src = [...sources(new URL('../src/', import.meta.url))];
    const hasInnerHtmlInSrc = src.some(source => source.includes('innerHTML'));
    expect(hasInnerHtmlInSrc).toBe(false);
    for (const folder of ['examples', 'playground']) {
      src.push(...sources(new URL(`../${folder}/`, import.meta.url)));
    }
    expect(src.some(source => source.includes('Object.hasOwn'))).toBe(false);
  });

  it('accepts the color whitelist and safely falls back for every render mode', () => {
    const safeColors = [
      'currentColor', 'inherit', 'transparent', 'RebeccaPurple', '#abc', '#aBcD', '#abc123',
      '#abc123ff', 'rgb(1 2 3 / 25%)', 'rgba(1, 2, 3, .5)', 'hsl(0 30% 50%)',
      'hsla(0, 30%, 50%, .5)', 'var(--Ink_2)',
    ];
    for (const color of safeColors) {
      expect(renderToString("c'4", { color })).toContain(`fill="${color}"`);
      expect(compileMicroSvgTree('F#', { color }).children[0]).toMatchObject({ attrs: { fill: color } });
    }
    for (const color of unsafeColors) {
      expect(renderToString("c'4", { color })).toContain('fill="#18181b"');
      expect(compileMicroSvgTree('F#', { color }).children[0]).toMatchObject({ attrs: { fill: '#18181b' } });
      const svg = renderToString(String.raw`\hl red { c'4 d'4@custom }`, {
        palette: { red: color, custom: color },
      });
      expect(svg).toContain(`fill="${DEFAULT_PALETTE.red}"`);
      expect(svg).toContain(`fill="${DEFAULT_PALETTE.primary}"`);
    }
  });

  it('keeps DSL labels and highlight tags inert and removes malformed Unicode from engraved output', () => {
    const score = `\\hl "${text}" { c'4^"${text}${strange}"^\\bracket "<script> onload=" \\ch "${text}" d'4@"${strange}<script>"\\bracketEnd }`;
    const root = new MockElement('div', '', 'previous output');
    root.ownerDocument = mockDocument();
    const result = render(score, root as unknown as HTMLElement);
    const svg = root.children[0]!;
    expect(root.children).toHaveLength(1);
    expect(root.textContent).not.toContain('previous output');
    expect(svg).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
    expect(readSvgTree(svg)).toEqual(renderToSvgTree(score));
    expect(svg.querySelectorAll('script')).toHaveLength(0);
    expect(svg.querySelectorAll('.notula-analysisAbove')[0]).toMatchObject({
      namespaceURI: SVG_NS, textContent: text + 'X🎵',
    });
    expect(svg.querySelectorAll('.notula-analysisBracketLabel')[0]?.textContent).toBe('<script> onload=');
    expect(svg.querySelectorAll('.notula-notehead').map(node => node.getAttribute('data-hl')))
      .toEqual([text, 'X🎵<script>']);
    expect(result.diagnostics.some(item => item.code === 'PARSE_INVALID_CHORD')).toBe(true);
    expect(result.svg).toContain('&lt;script&gt; onload=');
    const hast = renderToHast(score);
    expect(JSON.stringify(hast)).toContain(text + 'X🎵');
    expect(result.svg).not.toMatch(/[\0\u202e\u2066\ud800\udc00\uffff]/u);
  });

  it('keeps Markdown attributes, fences, inline code and block directives out of SVG attributes', () => {
    const invalidColor = unsafeColors[0]!;
    const root = new MockElement();
    root.ownerDocument = mockDocument();
    const pre = root.appendChild(new MockElement('pre'));
    const fenced = pre.appendChild(new MockElement('code', 'language-notula', `c'4^"${text}"`));
    const inline = root.appendChild(new MockElement('code', '', `notula:\\rn "${text}${strange}"`));
    for (const code of [fenced, inline]) {
      code.setAttribute('data-notula', text);
      code.setAttribute('onload', 'example');
    }
    renderNotulaInElement(root as unknown as HTMLElement, { color: invalidColor });
    for (const wrapper of root.children) {
      const svg = wrapper.children[0]!;
      expect(svg).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      expect(svg.getAttribute('data-notula')).toBeNull();
      expect(svg.getAttribute('onload')).toBeNull();
      expect(svg.querySelectorAll('g')[0]?.getAttribute('fill')).toBe('currentColor');
      expect(svg.querySelectorAll('text')[0]?.textContent).toContain(text);
    }
    expect(root.children[1]!.textContent).toBe(text + 'X🎵');

    const md: MarkdownItLike = { renderer: { rules: {} } };
    notulaMarkdownItPlugin(md, { color: invalidColor });
    const header = `% notula: zoom=1.25 theme=${text} color=${invalidColor} view=wrap`;
    expect(parseNotulaBlockHeader(header)).toEqual({ zoom: 1.25, view: 'wrap' });
    const output = md.renderer.rules.fence!([{
      info: `notula onload=${text} pxPerSp=Infinity standalone=true`,
      content: `${header}\nc'4^"${text}"`,
    }], 0);
    expect(output).toContain('&lt;script&gt; onload=');
    expect(output).not.toContain('<script>');
    expect(output).toContain('fill="currentColor"');
    expect(md.renderer.rules.code_inline!([{ content: `notula:\\rn "${text}"` }], 0))
      .toContain('&lt;script&gt; onload=');
  });

  it('bounds pathological inputs longer than 10,000 characters', () => {
    parse("c'4");
    compileMicroSvgTree('C');

    for (const ch of ['x', '[', '(', '"', '\\', '%', '{', '\0', '\ud800', '\u202e']) {
      const input = ch.repeat(10_001);
      const start = performance.now();
      const ast = parse(input);
      const micro = compileMicroSvgTree(input);
      const elapsed = performance.now() - start;
      expect(elapsed, JSON.stringify(ch)).toBeLessThan(50);
      expect(ast.diagnostics.length).toBeLessThanOrEqual(input.length);
      expect(micro.tagName).toBe('svg');
    }

    const deep = '\\hl red { '.repeat(1_100);
    const chord = 'C7' + '#9'.repeat(5_001) + 'x';
    const packed = 'c4' + '^"a"'.repeat(2_501);
    const start = performance.now();
    const ast = parse(deep);
    const invalidChord = parse(`c4\\ch "${chord}"`);
    const micro = compileMicroSvgTree(chord);
    const score = compile(packed);
    const header = parseNotulaBlockHeader('% notula: ' + 'x'.repeat(10_001) + ' zoom=1.25');
    const fence = parseFenceParams('notula ' + 'x'.repeat(10_001) + ' compact');
    expect(performance.now() - start).toBeLessThan(50);
    expect(ast.diagnostics.some(item => item.code === 'PARSE_MAX_NESTING_DEPTH')).toBe(true);
    expect(invalidChord.diagnostics.some(item => item.code === 'PARSE_INVALID_CHORD')).toBe(true);
    expect(micro.tagName).toBe('svg');
    expect(score.diagnostics.filter(item => item.code === 'PARSE_ANNOTATION_LIMIT')).toHaveLength(1);
    expect(score.layout.items.filter(item => item.role === 'analysisAbove')).toHaveLength(64);
    expect(header).toEqual({});
    expect(fence.mode).toBe('compact');
  });
});
