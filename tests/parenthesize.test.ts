import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  compile,
  emitSvg,
  emitSvgHast,
  layoutScore,
  parse,
  renderToHast,
  renderToString,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type HastElementNode,
  type LayoutItem,
  type LineShape,
} from '../src/index.js';
import { collectObstacleBoxes, getItemBBox } from '../src/layout/annotations.js';
import { layoutNoteColumn } from '../src/layout/stems-chords.js';

const PRESET_30_DSL = `% Editorial / implied parenthesized noteheads across break, chord, cautionary & arpeggio (PAR-01)
\\clef treble \\key c \\major \\time 4/4
\\parenthesize c''4( \\parenthesize des''?4.
<e'' \\parenthesize f''@primary>8\\arpeggioUp) g''4~ | \\break
\\parenthesize g''4 a''8 gis''!8 <cis'' \\parenthesize c'''>4. r8 |.`;

function boxOverlaps(a: BBox, b: BBox, pad = 0): boolean {
  return (
    a.maxX > b.minX + pad &&
    a.minX < b.maxX - pad &&
    a.maxY > b.minY + pad &&
    a.minY < b.maxY - pad
  );
}

function collectHastElements(node: HastElementNode): HastElementNode[] {
  const out: HastElementNode[] = [node];
  for (const c of node.children) {
    if (c.type === 'element') out.push(...collectHastElements(c));
  }
  return out;
}

function glyphsByRole(items: readonly LayoutItem[], role: GlyphBox['role']): GlyphBox[] {
  return items.filter((it): it is GlyphBox => it.kind === 'glyph' && it.role === role);
}

describe('PAR-01: Parenthesized / Editorial Noteheads (\\parenthesize)', () => {
  it('verifies exact isolated black notehead parenthesis X intervals [-0.556, -0.120] and [1.300, 1.736] sp', () => {
    for (const dsl of ['\\clef treble \\time 4/4 \\parenthesize b\'4', '\\clef treble \\time 4/4 \\parenthesize a\'4']) {
      const ir = analyze(parse(dsl));
      const ev = ir.staves[0]!.measures[0]!.events[0]!;
      expect(ev.kind).toBe('notes');
      if (ev.kind !== 'notes') continue;

      const col = layoutNoteColumn(ev, 0, 'treble', BRAVURA_METRICS, false);
      expect(col.heads).toHaveLength(1);
      const parens = col.heads[0]!.parentheses!;
      expect(parens).toHaveLength(2);
      const [left, right] = parens;
      expect(left.glyphName).toBe('noteheadParenthesisLeft');
      expect(right.glyphName).toBe('noteheadParenthesisRight');
      expect(left.role).toBe('noteheadParenthesis');
      expect(right.role).toBe('noteheadParenthesis');
      expect(left.bbox.minX).toBeCloseTo(-0.556, 3);
      expect(left.bbox.maxX).toBeCloseTo(-0.120, 3);
      expect(right.bbox.minX).toBeCloseTo(1.300, 3);
      expect(right.bbox.maxX).toBeCloseTo(1.736, 3);

      const tree = layoutScore(ir);
      const treeParens = glyphsByRole(tree.items, 'noteheadParenthesis');
      const head = glyphsByRole(tree.items, 'notehead')[0]!;
      expect(treeParens).toHaveLength(2);
      expect(treeParens[0]!.bbox.minX - head.x).toBeCloseTo(-0.556, 3);
      expect(treeParens[0]!.bbox.maxX - head.x).toBeCloseTo(-0.120, 3);
      expect(treeParens[1]!.bbox.minX - head.x).toBeCloseTo(1.300, 3);
      expect(treeParens[1]!.bbox.maxX - head.x).toBeCloseTo(1.736, 3);
    }
  });

  it('renders Preset 30 in Display & Compact with 5 paren pairs, 0 diagnostics, 2 systems at 52 sp, and full clearance', () => {
    const ast = parse(PRESET_30_DSL);
    expect(ast.diagnostics).toHaveLength(0);
    const ir = analyze(ast);
    expect(ir.diagnostics).toHaveLength(0);

    for (const mode of ['display', 'compact'] as const) {
      const tree = layoutScore(ir, { mode, maxWidth: 52 });
      expect(tree.systems).toHaveLength(2);
      expect(tree.overflowed).toBe(false);

      const parens = glyphsByRole(tree.items, 'noteheadParenthesis');
      expect(parens).toHaveLength(10); // 5 pairs
      expect(parens.filter((p) => p.glyphName === 'noteheadParenthesisLeft')).toHaveLength(5);
      expect(parens.filter((p) => p.glyphName === 'noteheadParenthesisRight')).toHaveLength(5);

      // Highlighted pitch inside chord propagates to its parenthesis pair
      const primaryParens = parens.filter((p) => p.highlightTag === 'primary');
      expect(primaryParens).toHaveLength(2);
      expect(primaryParens[0]!.color).toBe('#2563eb');

      // Ties across break (outgoing + incoming) clear parenthesized g''4
      const ties = tree.items.filter((it): it is BezierCurveShape => it.kind === 'bezierPath' && it.role === 'tie');
      expect(ties).toHaveLength(2);
      const sys2LeftParen = parens
        .filter((p) => p.glyphName === 'noteheadParenthesisLeft')
        .find((p) => p.sourceId === 'ev-5')!;
      expect(sys2LeftParen).toBeDefined();
      const incomingTie = ties[1]!;
      expect(incomingTie.outer[3].x).toBeLessThanOrEqual(sys2LeftParen.bbox.minX - 0.24);

      // Slur clears parenthesized endpoints & intermediate cautionary dotted note
      const slurs = tree.items.filter((it): it is BezierCurveShape => it.kind === 'bezierPath' && it.role === 'slur');
      expect(slurs).toHaveLength(1);
      const slurSegs = collectObstacleBoxes([slurs[0]!]);
      for (const p of parens) {
        if (p.sourceId === 'ev-1' || p.sourceId === 'ev-2' || p.sourceId === 'ev-3') {
          expect(slurSegs.some((seg) => boxOverlaps(seg, p.bbox, 0.01))).toBe(false);
        }
      }

      // Arpeggio clears parenthesized f'' in <e'' \parenthesize f''@primary>8\arpeggioUp
      const arps = glyphsByRole(tree.items, 'arpeggio');
      expect(arps.length).toBeGreaterThan(0);
      for (const arp of arps) {
        for (const pp of primaryParens) {
          expect(arp.bbox.maxX).toBeLessThanOrEqual(pp.bbox.minX - 0.34);
        }
      }

      // Dotted cautionary note \parenthesize des''?4. clears both cautionary accidental and augmentation dot
      const ev2Parens = parens.filter((p) => p.sourceId === 'ev-2');
      const ev2Accs = glyphsByRole(tree.items, 'accidental').filter((a) => a.sourceId === 'ev-2');
      const ev2Dots = glyphsByRole(tree.items, 'dot').filter((d) => d.sourceId === 'ev-2');
      expect(ev2Accs).toHaveLength(3); // (, flat, )
      expect(ev2Dots).toHaveLength(1);
      const maxAccX = Math.max(...ev2Accs.map((a) => a.bbox.maxX));
      expect(maxAccX).toBeLessThanOrEqual(ev2Parens[0]!.bbox.minX - 0.27);
      expect(ev2Dots[0]!.bbox.minX).toBeGreaterThanOrEqual(ev2Parens[1]!.bbox.maxX + 0.44);
    }
  });

  it('clears displaced chord seconds, ledger lines, beams/flags, and scaled grace notes', () => {
    // Displaced chord second (both marked, bottom marked, top marked, stem down)
    for (const dsl of [
      '\\clef treble <\\parenthesize c\' \\parenthesize d\'>4',
      '\\clef treble <\\parenthesize c\' d\'>4',
      '\\clef treble <c\'\' \\parenthesize d\'\'>4',
    ]) {
      const tree = compile(dsl).layout;
      const heads = glyphsByRole(tree.items, 'notehead');
      const parens = glyphsByRole(tree.items, 'noteheadParenthesis');
      expect(heads).toHaveLength(2);
      expect(parens.length).toBeGreaterThanOrEqual(2);
      for (let i = 0; i < parens.length; i++) {
        for (const h of heads) {
          expect(boxOverlaps(parens[i]!.bbox, h.bbox, -0.05)).toBe(false);
        }
        for (let j = i + 1; j < parens.length; j++) {
          expect(boxOverlaps(parens[i]!.bbox, parens[j]!.bbox, -0.05)).toBe(false);
        }
      }
    }

    // Ledger line clearance (below & above staff)
    for (const dsl of ['\\clef treble \\parenthesize c\'4', '\\clef treble \\parenthesize a\'\'4']) {
      const tree = compile(dsl).layout;
      const ledgers = tree.items.filter((it): it is LineShape => it.kind === 'line' && it.role === 'ledgerLine');
      const parens = glyphsByRole(tree.items, 'noteheadParenthesis');
      expect(ledgers.length).toBeGreaterThan(0);
      expect(parens).toHaveLength(2);
      const llMinX = Math.min(...ledgers.map((l) => Math.min(l.x1, l.x2)));
      const llMaxX = Math.max(...ledgers.map((l) => Math.max(l.x1, l.x2)));
      expect(parens[0]!.bbox.maxX).toBeLessThanOrEqual(llMinX - 0.119);
      expect(parens[1]!.bbox.minX).toBeGreaterThanOrEqual(llMaxX + 0.119);
    }

    // Grace note & acciaccatura scaling (scale = 0.65) and slur clearance
    const graceTree = compile('\\clef treble \\acciaccatura { \\parenthesize f\'8 } \\parenthesize g\'4').layout;
    const graceParens = glyphsByRole(graceTree.items, 'noteheadParenthesis').filter((p) => p.scale < 1);
    const hostParens = glyphsByRole(graceTree.items, 'noteheadParenthesis').filter((p) => p.scale === 1);
    expect(graceParens).toHaveLength(2);
    expect(hostParens).toHaveLength(2);
    expect(graceParens[0]!.scale).toBeCloseTo(0.65, 6);
    const accSlur = graceTree.items.find((it): it is BezierCurveShape => it.kind === 'bezierPath' && it.role === 'slur');
    expect(accSlur).toBeDefined();
    const accSlurSegs = collectObstacleBoxes([accSlur!]);
    for (const p of [...graceParens, ...hostParens]) {
      expect(accSlurSegs.some((seg) => boxOverlaps(seg, p.bbox, 0.01))).toBe(false);
    }

    // Short same-measure tie between decorated notes never collides through parens
    const shortTieTree = compile('\\clef treble \\time 4/4 \\parenthesize g\'16~ \\parenthesize g\'16 r8 r2. |.').layout;
    const shortTie = shortTieTree.items.find((it): it is BezierCurveShape => it.kind === 'bezierPath' && it.role === 'tie')!;
    const shortParens = glyphsByRole(shortTieTree.items, 'noteheadParenthesis');
    expect(shortTie).toBeDefined();
    expect(shortParens).toHaveLength(4);
    expect(shortTie.outer[0].x).toBeGreaterThanOrEqual(shortParens[1]!.bbox.maxX + 0.24);
    expect(shortTie.outer[3].x).toBeLessThanOrEqual(shortParens[2]!.bbox.minX - 0.24);
  });

  it('handles polyphony merged marked unisons, mixed unisons, cross-voice seconds, and both stem directions', () => {
    // Merged marked unison: shared head + 1 shared paren pair with merged sourceIds + both stems
    const mergedTree = compile('\\clef treble << { \\parenthesize b\'4 } \\\\ { \\parenthesize b\'8 } >>').layout;
    const mergedHeads = glyphsByRole(mergedTree.items, 'notehead');
    const mergedParens = glyphsByRole(mergedTree.items, 'noteheadParenthesis');
    const mergedStems = mergedTree.items.filter((it): it is LineShape => it.kind === 'line' && it.role === 'stem');
    const mergedFlags = glyphsByRole(mergedTree.items, 'flag');
    expect(mergedHeads).toHaveLength(1);
    expect(mergedParens).toHaveLength(2);
    expect(mergedStems).toHaveLength(2);
    expect(mergedFlags).toHaveLength(1);
    expect(mergedParens[0]!.sourceIds).toEqual(['ev-1', 'ev-2']);
    expect(mergedParens[1]!.sourceIds).toEqual(['ev-1', 'ev-2']);
    // Right paren clears v2 downward flag
    expect(mergedParens[1]!.bbox.minX).toBeGreaterThanOrEqual(mergedFlags[0]!.bbox.maxX + 0.119);

    // Mixed unison: stays separate (2 heads, 1 paren pair, non-overlapping)
    const mixedTree = compile('\\clef treble << { \\parenthesize b\'4 } \\\\ { b\'4 } >>').layout;
    const mixedHeads = glyphsByRole(mixedTree.items, 'notehead');
    const mixedParens = glyphsByRole(mixedTree.items, 'noteheadParenthesis');
    expect(mixedHeads).toHaveLength(2);
    expect(mixedParens).toHaveLength(2);
    for (const p of mixedParens) {
      for (const h of mixedHeads) {
        expect(boxOverlaps(p.bbox, h.bbox, -0.05)).toBe(false);
      }
    }

    // Cross-voice 2nd collision clears parenthesized right/left edges cleanly
    const secTree = compile('\\clef treble << { \\parenthesize d\'\'4 } \\\\ { \\parenthesize c\'\'4 } >>').layout;
    const secHeads = glyphsByRole(secTree.items, 'notehead');
    const secParens = glyphsByRole(secTree.items, 'noteheadParenthesis');
    expect(secHeads).toHaveLength(2);
    expect(secParens).toHaveLength(4);
    for (const p of secParens) {
      for (const h of secHeads) {
        expect(boxOverlaps(p.bbox, h.bbox, -0.05)).toBe(false);
      }
    }
  });

  it('emits accurate parser diagnostics, spans, and chord duplicate OR semantics without consuming recovery tokens', () => {
    // Duplicate prefix warning + span starts at first prefix
    const dupAst = parse('\\parenthesize \\parenthesize c\'4');
    expect(dupAst.diagnostics.map((d) => d.code)).toEqual(['PARSE_DUPLICATE_PARENTHESIZE']);
    expect(dupAst.diagnostics[0]!.severity).toBe('warning');
    expect(dupAst.statements).toHaveLength(1);
    const noteStmt = dupAst.statements[0]!;
    expect(noteStmt.kind).toBe('note');
    if (noteStmt.kind === 'note') {
      expect(noteStmt.pitch.parenthesized).toBe(true);
      expect(noteStmt.pitch.span.start.offset).toBe(0);
      expect(noteStmt.span.start.offset).toBe(0);
    }

    // Postfix position does NOT parenthesize preceding note; applies to following pitch or errors at EOF
    const orderAst = parse('c\'4 \\parenthesize d\'4');
    expect(orderAst.diagnostics).toHaveLength(0);
    expect(orderAst.statements[0]!.kind === 'note' && orderAst.statements[0]!.pitch.parenthesized).toBeUndefined();
    expect(orderAst.statements[1]!.kind === 'note' && orderAst.statements[1]!.pitch.parenthesized).toBe(true);

    // Non-pitch followers: rest, spacer, EOF, >, }, \\, command
    const cases: Array<[string, number]> = [
      ['\\parenthesize r4', 1],
      ['\\parenthesize s4', 1],
      ['\\parenthesize', 0],
      ['<\\parenthesize >4', 0],
      ['{\\parenthesize }', 0],
      ['<< { \\parenthesize \\\\ c\'4 } >>', 1],
      ['\\parenthesize \\clef treble c\'4', 2],
      ['\\parenthesize \\parenthesize r4', 1],
    ];
    for (const [src, minStmts] of cases) {
      const a = parse(src);
      const errs = a.diagnostics.filter((d) => d.code === 'PARSE_EXPECTED_PARENTHESIZED_PITCH');
      expect(errs).toHaveLength(1);
      expect(errs[0]!.severity).toBe('error');
      expect(a.statements.length).toBeGreaterThanOrEqual(minStmts);
    }

    // Chord duplicate pitch ORs parenthesized flag in IR
    const dupChordIr = analyze(parse('<c\' \\parenthesize c\'>4'));
    expect(dupChordIr.diagnostics.map((d) => d.code)).toEqual(['IR_DUPLICATE_CHORD_NOTE']);
    const ev = dupChordIr.staves[0]!.measures[0]!.events[0]!;
    expect(ev.kind === 'notes' && ev.notes).toHaveLength(1);
    expect(ev.kind === 'notes' && ev.notes[0]!.parenthesized).toBe(true);
  });

  it('emits Standalone <path> and Font glyphs with data-glyph & data-event-id, HAST props, and works under Safari 14', () => {
    const standalone = renderToString('\\clef treble \\parenthesize c\'\'4', { standalone: true });
    expect(standalone).toContain('<path class="notula-glyph notula-noteheadParenthesis" data-glyph="noteheadParenthesisLeft"');
    expect(standalone).toContain('<path class="notula-glyph notula-noteheadParenthesis" data-glyph="noteheadParenthesisRight"');
    expect(standalone).toContain('data-event-id="ev-1"');

    const mergedSvg = emitSvg(compile('\\clef treble << { \\parenthesize b\'4 } \\\\ { \\parenthesize b\'4 } >>').layout, { standalone: true });
    expect(mergedSvg).toContain('data-glyph="noteheadParenthesisLeft"');
    expect(mergedSvg).toContain('data-event-id="ev-1 ev-2"');

    const fontSvg = renderToString('\\clef treble \\parenthesize c\'\'4', { standalone: false });
    expect(fontSvg).toContain('data-glyph="noteheadParenthesisLeft"');
    expect(fontSvg).toContain('data-event-id="ev-1"');

    const hast = renderToHast('\\clef treble \\parenthesize c\'\'4', { standalone: true });
    const paths = collectHastElements(hast).filter((el) => el.tagName === 'path');
    expect(paths.some((el) => el.properties.dataGlyph === 'noteheadParenthesisLeft' && el.properties.dataEventId === 'ev-1')).toBe(true);
    expect(paths.some((el) => el.properties.dataGlyph === 'noteheadParenthesisRight' && el.properties.dataEventId === 'ev-1')).toBe(true);
    expect(emitSvgHast(compile('\\clef treble \\parenthesize c\'\'4').layout).tagName).toBe('svg');

    // Safari 14 check: temporarily poison Object.hasOwn
    const origHasOwn = Object.getOwnPropertyDescriptor(Object, 'hasOwn');
    Object.defineProperty(Object, 'hasOwn', {
      configurable: true,
      writable: true,
      value: () => {
        throw new TypeError('Object.hasOwn unavailable on Safari 14');
      },
    });
    try {
      const s14 = renderToString(PRESET_30_DSL, { standalone: true, maxWidth: 52 });
      expect(s14).toContain('noteheadParenthesisLeft');
      expect(s14).toContain('noteheadParenthesisRight');
    } finally {
      if (origHasOwn) Object.defineProperty(Object, 'hasOwn', origHasOwn);
      else Reflect.deleteProperty(Object, 'hasOwn');
    }
  });

  it('clears shared unison parens for lower-voice ties and destination chord non-adjacent parens', () => {
    const unisonTie = compile('\\clef treble << { \\parenthesize b\'4 \\parenthesize b\'4 r2 } \\\\ { \\parenthesize b\'4~ \\parenthesize b\'4 r2 } >> |.');
    expect(unisonTie.ir.diagnostics).toHaveLength(0);
    const uParens = unisonTie.layout.items.filter(
      (it) => it.kind === 'glyph' && it.role === 'noteheadParenthesis'
    );
    expect(uParens).toHaveLength(4); // 2 merged pairs, zero duplicates
    const uTies = unisonTie.layout.items.filter(
      (it) => it.kind === 'bezierPath' && it.role === 'tie'
    );
    expect(uTies).toHaveLength(1);
    const uTie = uTies[0]!;
    if (uTie.kind === 'bezierPath' && uParens[1]!.kind === 'glyph' && uParens[2]!.kind === 'glyph') {
      const tieX0 = Math.min(uTie.outer[0].x, uTie.inner[0].x);
      const tieX3 = Math.max(uTie.outer[3].x, uTie.inner[3].x);
      expect(tieX0).toBeGreaterThanOrEqual(uParens[1]!.bbox.maxX + 0.25 - 1e-6);
      expect(tieX3).toBeLessThanOrEqual(uParens[2]!.bbox.minX - 0.25 + 1e-6);
    }

    const chordParen = compile('\\clef treble <d\'\'~ \\parenthesize c\'\'>8 <d\'\' \\parenthesize f\'\'>8 r2. |.');
    expect(chordParen.ir.diagnostics).toHaveLength(0);
    const cTies = chordParen.layout.items.filter(
      (it) => it.kind === 'bezierPath' && it.role === 'tie'
    );
    const cParens = chordParen.layout.items.filter(
      (it) => it.kind === 'glyph' && it.role === 'noteheadParenthesis'
    );
    expect(cTies).toHaveLength(1);
    expect(cParens).toHaveLength(4);
    const destLeftParen = cParens[2]!;
    if (cTies[0]!.kind === 'bezierPath' && destLeftParen.kind === 'glyph') {
      const tieX3 = Math.max(cTies[0]!.outer[3].x, cTies[0]!.inner[3].x);
      expect(tieX3).toBeLessThanOrEqual(destLeftParen.bbox.minX - 0.25 + 1e-6);
    }
  });
});
