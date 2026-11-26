import type { Rational } from '../core/rational.js';
import type {
  Alteration,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  PitchLetter,
  Span,
} from '../dsl/ast.js';

export interface TimeSignatureIR {
  readonly numerator: number;
  readonly denominator: number;
  readonly measureCapacity: Rational;
}

export interface KeySignatureIR {
  readonly fifths: number; // -7 .. +7
  readonly mode: 'major' | 'minor';
}

export interface PitchIR {
  readonly letter: PitchLetter;
  readonly alter: Alteration;
  readonly octave: number;
  readonly diatonicPitch: number; // octave * 7 + letterIndex
  readonly midi: number;
  readonly displayedAccidental: Alteration | null; // null = no accidental glyph drawn
}

export interface NoteOrChordEventIR {
  readonly kind: 'notes';
  readonly id: string;
  readonly notes: readonly PitchIR[];
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly duration: Rational;
  readonly beatStart: Rational;
  readonly beamCount: 0 | 1 | 2 | 3;
  readonly voiceId?: string;
  readonly staffId?: string;
  readonly span: Span;
}

export interface RestEventIR {
  readonly kind: 'rest';
  readonly id: string;
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly duration: Rational;
  readonly beatStart: Rational;
  readonly beamCount: 0;
  readonly voiceId?: string;
  readonly staffId?: string;
  readonly span: Span;
}

export type MeasureEventIR = NoteOrChordEventIR | RestEventIR;

export interface BeamGroupIR {
  readonly eventIds: readonly string[];
  readonly manual: boolean;
}

export interface MeasureIR {
  readonly index: number;
  readonly clef: ClefName;
  readonly key: KeySignatureIR;
  readonly time: TimeSignatureIR;
  readonly showClef: boolean;
  readonly showKey: boolean;
  readonly showTime: boolean;
  readonly events: readonly MeasureEventIR[];
  readonly beamGroups: readonly BeamGroupIR[];
  readonly barline: BarlineKind;
  readonly capacityReached: boolean;
}

export interface ScoreIR {
  readonly measures: readonly MeasureIR[];
  readonly minEventDuration: Rational;
  readonly diagnostics: readonly Diagnostic[];
}
