import { describe, expect, it } from 'vitest';
import { rational } from '../src/core/rational.js';
import { analyze, BRAVURA_METRICS, compile, layoutScore, parse } from '../src/index.js';
import { buildVariableBezier, computeSlurDirection } from '../src/layout/ties-slurs.js';
import type {
  BBox,
  BezierCurveShape,
  ColumnLayout,
  GlyphBox,
  LineShape,
  Point,
  PolygonShape,
} from '../src/layout/types.js';

function cubic(pts: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  return {
    x: u ** 3 * pts[0].x + 3 * u ** 2 * t * pts[1].x + 3 * u * t ** 2 * pts[2].x + t ** 3 * pts[3].x,
    y: u ** 3 * pts[0].y + 3 * u ** 2 * t * pts[1].y + 3 * u * t ** 2 * pts[2].y + t ** 3 * pts[3].y,
  };
}

function slurClearsBox(slur: BezierCurveShape, box: BBox, pad = 0.05): boolean {
  const isUp = slur.outer[1].y >= slur.inner[1].y;
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const pOut = cubic(slur.outer, t);
    const pIn = cubic(slur.inner, t);
    const minX = Math.min(pOut.x, pIn.x);
    const maxX = Math.max(pOut.x, pIn.x);
    if (maxX < box.minX - 0.02 || minX > box.maxX + 0.02) continue;
    const minY = Math.min(pOut.y, pIn.y);
    const maxY = Math.max(pOut.y, pIn.y);
    if (isUp) {
      if (minY < box.maxY + pad && maxY > box.minY - pad) return false;
    } else {
      if (maxY > box.minY - pad && minY < box.maxY + pad) return false;
    }
  }
  return true;
}

function polygonBBox(poly: PolygonShape): BBox {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of poly.points) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }
  return { minX, maxX, minY, maxY };
}

describe('Ties and Variable-Width Slurs (TIE-01..04, SLUR-01..03)', () => {
  it('constructs exact 0.10 sp endpoint and 0.22 sp midpoint thickness with monotonic chord projections (TIE-04)', () => {
    const curve = buildVariableBezier(
      { x: 0, y: 0 },
      { x: 2, y: 1.5 },
      { x: 6, y: 1.5 },
      { x: 8, y: 0 },
      1,
      0.1,
      0.22
    );
    expect(curve).not.toBeNull();
    const c = curve!;
    expect(Math.hypot(c.outer[0].x - c.inner[0].x, c.outer[0].y - c.inner[0].y)).toBeCloseTo(0.1, 4);
    expect(Math.hypot(c.outer[3].x - c.inner[3].x, c.outer[3].y - c.inner[3].y)).toBeCloseTo(0.1, 4);

    const midOut = cubic(c.outer, 0.5);
    const midIn = cubic(c.inner, 0.5);
    expect(Math.hypot(midOut.x - midIn.x, midOut.y - midIn.y)).toBeCloseTo(0.22, 4);

    // Reject self-intersecting non-monotonic control points
    const bad = buildVariableBezier(
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: -1, y: 0 },
      { x: 1, y: 0 },
      1,
      0.1,
      0.22
    );
    expect(bad).toBeNull();
  });

  it('implements deterministic cross-bar tie accidental exemption without skipping barState reset (TIE-01)', () => {
    for (const src of ["cis'1 ~ cis'2 cis'2", "cis'1 ~ | cis'2 cis'2"]) {
      const ir = analyze(parse(src));
      expect(ir.diagnostics).toHaveLength(0);
      expect(ir.measures).toHaveLength(2);
      expect(ir.ties).toHaveLength(1);
      const displayed = ir.measures.flatMap((m) =>
        m.events.flatMap((e) => (e.kind === 'notes' ? e.notes.map((n) => n.displayedAccidental) : []))
      );
      expect(displayed).toEqual([1, null, 1]);
    }
  });

  it('preserves tie across intervening grace note group and assigns host beatStart accurately (TIE-01, GRC-01)', () => {
    const ir = analyze(parse("c'4 ~ \\grace { d'8 } c'4 r2"));
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.ties).toHaveLength(1);
    const secondHost = ir.measures[0]!.events[1]!;
    expect(secondHost.kind).toBe('notes');
    expect(secondHost.beatStart).toEqual(rational(1, 4));
    expect(secondHost.kind === 'notes' && secondHost.gracePrefix?.length).toBe(1);
  });

  it('lifts phrasing slur clear of tall intermediate note stems (SLUR-03)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble \\time 4/4 c'4( c''4 e'4) r4")), {
      metrics: BRAVURA_METRICS,
    });
    const slurs = tree.items.filter((i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur');
    const stems = tree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem');
    const heads = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead');
    expect(slurs).toHaveLength(1);
    expect(heads).toHaveLength(3);
    expect(stems).toHaveLength(3);

    // Middle note c''4 (all stems? c'=up, c''=down, e'=up -> mixed -> slur above +1)
    const c5Head = heads[1]!;
    const slur = slurs[0]!;
    const samples = Array.from({ length: 24 }, (_, k) => cubic(slur.inner, (k + 1) / 25));
    const overC5 = samples.filter((pt) => pt.x >= c5Head.bbox.minX - 0.1 && pt.x <= c5Head.bbox.maxX + 0.1);
    expect(overC5.length).toBeGreaterThan(0);
    for (const pt of overC5) {
      expect(pt.y).toBeGreaterThanOrEqual(c5Head.bbox.maxY + 0.27);
    }
  });

  it('clears tuplet brackets, tuplet digits, and beam polygons across system breaks (SLUR-05)', () => {
    const snippets = [
      '\\clef treble \\time 4/4 \\tuplet 3/2 { g\'4( a\' b\' } r2 | \\break \\tuplet 3/2 { c\'\'4 b\' a\' } g\'2) |.',
      '\\clef treble \\time 4/4 \\tuplet 3/2 { g\'8( a\' b\' } c\'\'8 d\'\'8 e\'\'2 | \\break \\tuplet 3/2 { c\'\'8 b\' a\' } g\'2.) |.',
    ];

    for (const dsl of snippets) {
      const res = compile(dsl, {});
      expect(res.diagnostics).toHaveLength(0);
      expect(res.layout.systems).toHaveLength(2);

      const slurs = res.layout.items.filter(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
      );
      expect(slurs).toHaveLength(2);

      const tupDigits = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tupletDigit'
      );
      const tupLines = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'tupletBracket'
      );
      const beams = res.layout.items.filter(
        (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam'
      );
      expect(tupDigits.length).toBeGreaterThanOrEqual(2);

      const obstacles: BBox[] = [
        ...tupDigits.map((g) => g.bbox),
        ...tupLines.map((l) => ({
          minX: Math.min(l.x1, l.x2),
          maxX: Math.max(l.x1, l.x2),
          minY: Math.min(l.y1, l.y2) - l.thickness / 2,
          maxY: Math.max(l.y1, l.y2) + l.thickness / 2,
        })),
        ...beams.map(polygonBBox),
      ];

      // Compare within each system (systems are vertically offset)
      const sys0Y = res.layout.systems![0]!.staffCenterYs[0]!;
      const sys1Y = res.layout.systems![1]!.staffCenterYs[0]!;
      const midSysY = (sys0Y + sys1Y) / 2;

      for (const slur of slurs) {
        const slurInSys0 = slur.outer[0].y > midSysY;
        const sysObstacles = obstacles.filter((ob) =>
          slurInSys0 ? ob.maxY > midSysY : ob.minY < midSysY
        );
        for (const ob of sysObstacles) {
          expect(slurClearsBox(slur, ob, 0.05)).toBe(true);
        }
      }
    }
  });

  it('preserves voice-aware directions and clears opposite-voice obstacles in polyphonic mixed-direction slurs (SLUR-05)', () => {
    // 1. Direct unit check on computeSlurDirection with interleaved opposite-voice columns
    const makeMockCol = (voiceId: string, stemRole: 'up' | 'down', stemDir: 'up' | 'down'): ColumnLayout =>
      ({
        event: {
          kind: 'notes',
          id: `${voiceId}-${stemRole}`,
          voiceId,
        },
        stemRole,
        stemDir,
      }) as unknown as ColumnLayout;

    const v2Start = makeMockCol('v2', 'down', 'down');
    const v1Mid = makeMockCol('v1', 'up', 'up');
    const v2End = makeMockCol('v2', 'down', 'down');
    expect(computeSlurDirection([v2Start, v1Mid, v2End])).toBe(-1);
    expect(computeSlurDirection([v1Mid, v2Start, makeMockCol('v1', 'up', 'up')])).toBe(1);

    // 2. Single-system and cross-system interleaved polyphonic slurs
    for (const dsl of [
      '\\clef treble \\time 4/4 << { c\'\'4 d\'\' e\'\'4( g\'\' | a\'\'4) b\'\' c\'\'\' d\'\'\' } \\\\ { e\'2 g\'4( c\'\' | d\'4) e\' f\' g\' } >> |.',
      '\\clef treble \\time 4/4 << { c\'\'4 d\'\' e\'\'4( g\'\' | \\break a\'\'4) b\'\' c\'\'\' d\'\'\' } \\\\ { e\'2 g\'4( c\'\' | d\'4) e\' f\' g\' } >> |.',
    ]) {
      const res = compile(dsl, {});
      expect(res.diagnostics).toHaveLength(0);

      const slurs = res.layout.items.filter(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
      );
      const isCrossSystem = (res.layout.systems?.length ?? 1) === 2;
      expect(slurs).toHaveLength(isCrossSystem ? 4 : 2);

      // Every system has 1 upward slur (Voice 1: outer arch above inner arch) and 1 downward slur (Voice 2: outer arch below inner arch)
      if (!isCrossSystem) {
        const upSlurs = slurs.filter((s) => s.outer[1].y > s.inner[1].y);
        const downSlurs = slurs.filter((s) => s.outer[1].y < s.inner[1].y);
        expect(upSlurs).toHaveLength(1);
        expect(downSlurs).toHaveLength(1);
      } else {
        const sys0Y = res.layout.systems![0]!.staffCenterYs[0]!;
        const sys1Y = res.layout.systems![1]!.staffCenterYs[0]!;
        const midY = (sys0Y + sys1Y) / 2;
        for (const inSys0 of [true, false]) {
          const sysSlurs = slurs.filter((s) => (inSys0 ? s.outer[0].y > midY : s.outer[0].y < midY));
          expect(sysSlurs.filter((s) => s.outer[1].y > s.inner[1].y)).toHaveLength(1);
          expect(sysSlurs.filter((s) => s.outer[1].y < s.inner[1].y)).toHaveLength(1);
        }
      }
    }

    // 3. Voice 2 downward slur clears opposite-voice rests, accidentals, and beamed stems
    const obsDsl =
      '\\clef treble \\time 4/4 << { r4 fis\'\'8 g\'\'8 r4 a\'\'4 } \\\\ { c\'4( dis\'4 e\'4 f\'4) } >> |.';
    const obsRes = compile(obsDsl, {});
    expect(obsRes.diagnostics).toHaveLength(0);
    const slurs = obsRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(1);
    const v2Slur = slurs[0]!;
    expect(v2Slur.outer[1].y).toBeLessThan(v2Slur.inner[1].y);

    const accs = obsRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
    );
    const rests = obsRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
    );
    const beams = obsRes.layout.items.filter(
      (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam'
    );
    for (const g of [...accs, ...rests]) {
      expect(slurClearsBox(v2Slur, g.bbox, 0.05)).toBe(true);
    }
    for (const b of beams) {
      expect(slurClearsBox(v2Slur, polygonBBox(b), 0.05)).toBe(true);
    }
  });

  it('orients single-note chord ties by chord rank, clears 2nd clusters, and splits across systems (TIE-05)', () => {
    // 1. Top note of stem-up chord curves upward away from chord interior
    const topRes = compile("\\clef treble \\time 4/4 <c' e' g'~>2 <d' f' g'>2 |.", {});
    expect(topRes.diagnostics).toHaveLength(0);
    const topTies = topRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(topTies).toHaveLength(1);
    expect(topTies[0]!.outer[1].y).toBeGreaterThan(topTies[0]!.outer[0].y);

    // 2. Bottom note of chord curves downward
    const botRes = compile("\\clef treble \\time 4/4 <c'~ e' g'>2 <c' f' a'>2 |.", {});
    expect(botRes.diagnostics).toHaveLength(0);
    const botTies = botRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(botTies).toHaveLength(1);
    expect(botTies[0]!.outer[1].y).toBeLessThan(botTies[0]!.outer[0].y);

    // 3. 2nd-cluster chord clears displaced adjacent notehead on the right
    const secRes = compile("\\clef treble \\time 4/4 <b~ c'>2 <b d'>2 |.", {});
    expect(secRes.diagnostics).toHaveLength(0);
    const secHeads = secRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    const secTies = secRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(secHeads).toHaveLength(4);
    expect(secTies).toHaveLength(1);
    const cPrimeHead = secHeads[1]!;
    expect(cPrimeHead.bbox.maxX).toBeGreaterThan(secHeads[0]!.bbox.maxX);
    expect(secTies[0]!.outer[0].x).toBeGreaterThanOrEqual(cPrimeHead.bbox.maxX + 0.25 - 1e-3);

    // 4. Cross-system partial chord tie preserves upward arch on both outgoing and incoming halves
    const crossRes = compile("\\clef treble \\time 2/4 <c' e' g'~>2 | \\break <d' f' g'>2 |.", {});
    expect(crossRes.diagnostics).toHaveLength(0);
    expect(crossRes.layout.systems).toHaveLength(2);
    const crossTies = crossRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(crossTies).toHaveLength(2);
    for (const half of crossTies) {
      expect(half.outer[1].y).toBeGreaterThan(half.outer[0].y);
    }
  });
});
