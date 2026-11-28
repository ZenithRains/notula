export interface Position {
  readonly line: number;   // 1-based
  readonly column: number; // 1-based
  readonly offset: number; // 0-based
}

export interface Span {
  readonly start: Position;
  readonly end: Position;
}

export interface Diagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  readonly span: Span;
}

export type PitchLetter = 'c' | 'd' | 'e' | 'f' | 'g' | 'a' | 'b';
export type Alteration = -2 | -1 | 0 | 1 | 2;
export type ClefName =
  | 'treble'
  | 'treble_8'
  | 'treble^8'
  | 'bass'
  | 'bass_8'
  | 'bass^8'
  | 'alto'
  | 'tenor';
export type BarlineKind = '|' | '||' | '|.' | '|:' | ':|' | ':|:';
export type BaseDurationDen = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128;
export type FingeringDigit = 0 | 1 | 2 | 3 | 4 | 5;
export type TimeSignatureSymbol = 'numeric' | 'common' | 'cut';
export type ArticulationKind = 'staccato' | 'tenuto' | 'accent' | 'marcato' | 'fermata';
export type OrnamentKind = 'trill' | 'prall' | 'mordent' | 'turn';
export type PedalKind = 'on' | 'off';
export type ArpeggioKind = 'normal' | 'up' | 'down';
export type BreathMarkKind = 'comma' | 'caesura';
export type TremoloDiv = 8 | 16 | 32;
export type OttavaShift = -1 | 0 | 1;
export type MarkPlacement = 'auto' | 'above' | 'below';
export type DynamicKind = 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff' | 'sf' | 'sfz' | 'sffff' | 'fp';
export type HairpinKind = 'cresc' | 'dim' | 'stop';

export interface HairpinMarkAst {
  readonly kind: HairpinKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
}

export interface ArticulationAst {
  readonly kind: ArticulationKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
}

export interface OrnamentAst {
  readonly kind: OrnamentKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
}

export interface PedalMarkAst {
  readonly kind: PedalKind;
  readonly span: Span;
}

export interface ArpeggioAst {
  readonly kind: ArpeggioKind;
  readonly span: Span;
}

export interface BreathMarkAst {
  readonly kind: BreathMarkKind;
  readonly span: Span;
}

export interface TremoloAst {
  readonly kind: TremoloDiv;
  readonly span: Span;
}

export interface DynamicAst {
  readonly kind: DynamicKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
}

export interface FingeringAst {
  readonly digit: FingeringDigit;
  readonly placement: 'above' | 'below';
  readonly span: Span;
}

export interface ScaleDegreeAst {
  readonly degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly accidental?: '#' | 'b' | 'n';
  readonly placement: 'above' | 'below';
  readonly span: Span;
}

export interface LeadSheetChordAst {
  readonly text: string;
  readonly span: Span;
}

export type BracketMarkAst =
  | {
      readonly kind: 'start';
      readonly placement: 'above' | 'below';
      readonly label: string;
      readonly span: Span;
    }
  | {
      readonly kind: 'end';
      readonly span: Span;
    };

export interface ParsedLeadSheetChord {
  readonly root: string;
  readonly rootAccidental?: string;
  readonly quality: string;
  readonly bass?: string;
  readonly bassAccidental?: string;
}

export function hasOwn(obj: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const CHORD_ROOT_RE =
  /^([A-G])(##|x|#|bb|b|n)?((?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|-)?(?:\d+(?:(?:##|x|#|bb|b)\d+)*)?(?:(?:sus[24]?|add\d+|alt|\((?:##|x|#|bb|b)(?:5|9|11|13)\)|(?:##|x|#|bb|b)(?:5|9|11|13)))*)?$/;
const SLASH_BASS_RE = /^([A-G])(##|x|#|bb|b|n)?$/;

export function parseLeadSheetChordText(raw: string): ParsedLeadSheetChord | null {
  const trimmed = raw.trim();
  // Bound the ambiguous splits between chord quality and alteration groups.
  if (trimmed.length === 0 || trimmed.length > 64) return null;
  const slashParts = trimmed.split('/');
  if (slashParts.length > 2) return null;
  const rootMatch = CHORD_ROOT_RE.exec(slashParts[0]!);
  if (!rootMatch) return null;
  const bassMatch = slashParts.length === 2 ? SLASH_BASS_RE.exec(slashParts[1]!) : null;
  if (slashParts.length === 2 && !bassMatch) return null;
  const root = rootMatch[1]!;
  const rootAccidental = rootMatch[2];
  const quality = rootMatch[3] ?? '';
  const bass = bassMatch ? bassMatch[1]! : undefined;
  const bassAccidental = bassMatch?.[2];
  return {
    root,
    ...(rootAccidental ? { rootAccidental } : {}),
    quality,
    ...(bass ? { bass } : {}),
    ...(bassAccidental ? { bassAccidental } : {}),
  };
}

export interface AstPitch {
  readonly letter: PitchLetter;
  readonly alter: Alteration;
  readonly octave: number; // c = 3, c' = 4, c, = 2
  readonly forcedAccidental?: '!' | '?';
  readonly parenthesized?: true;
  readonly highlight?: string;
  readonly tie?: boolean;
  readonly span: Span;
}

export interface AstDuration {
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly span: Span;
}

export type DurationAst = AstDuration;

export interface TimeStatement {
  readonly kind: 'time';
  readonly numerator: number;
  readonly denominator: number;
  readonly symbol?: TimeSignatureSymbol;
  readonly span: Span;
}

export interface PartialStatement {
  readonly kind: 'partial';
  readonly duration: DurationAst;
  readonly span: Span;
}

export type AstStatement =
  | {
      readonly kind: 'clef';
      readonly clef: ClefName;
      readonly span: Span;
    }
  | {
      readonly kind: 'key';
      readonly tonicLetter: PitchLetter;
      readonly tonicAlter: Alteration;
      readonly mode: 'major' | 'minor';
      readonly span: Span;
    }
  | TimeStatement
  | PartialStatement
  | {
      readonly kind: 'tempo';
      readonly text?: string;
      readonly beatUnit?: BaseDurationDen;
      readonly beatDots?: 0 | 1;
      readonly bpm?: number;
      readonly span: Span;
    }
  | {
      readonly kind: 'bar';
      readonly barline: BarlineKind;
      readonly explicit: boolean;
      readonly span: Span;
    }
  | {
      readonly kind: 'note';
      readonly pitch: AstPitch;
      readonly duration: AstDuration | null;
      readonly tie?: boolean;
      readonly slurStart?: boolean;
      readonly slurEnd?: boolean;
      readonly highlight?: string;
      readonly aboveLabels?: readonly string[];
      readonly belowLabels?: readonly string[];
      readonly fingerings?: readonly FingeringAst[];
      readonly scaleDegrees?: readonly ScaleDegreeAst[];
      readonly chordSymbol?: LeadSheetChordAst;
      readonly articulations?: readonly ArticulationAst[];
      readonly ornaments?: readonly OrnamentAst[];
      readonly dynamics?: readonly DynamicAst[];
      readonly hairpins?: readonly HairpinMarkAst[];
      readonly pedals?: readonly PedalMarkAst[];
      readonly arpeggios?: readonly ArpeggioAst[];
      readonly breathMarks?: readonly BreathMarkAst[];
      readonly tremolos?: readonly TremoloAst[];
      readonly bracketMarks?: readonly BracketMarkAst[];
      readonly span: Span;
    }
  | {
      readonly kind: 'rest';
      readonly duration: AstDuration | null;
      readonly aboveLabels?: readonly string[];
      readonly belowLabels?: readonly string[];
      readonly articulations?: readonly ArticulationAst[];
      readonly dynamics?: readonly DynamicAst[];
      readonly hairpins?: readonly HairpinMarkAst[];
      readonly pedals?: readonly PedalMarkAst[];
      readonly breathMarks?: readonly BreathMarkAst[];
      readonly span: Span;
    }
  | {
      readonly kind: 'measureRest';
      readonly aboveLabels?: readonly string[];
      readonly belowLabels?: readonly string[];
      readonly articulations?: readonly ArticulationAst[];
      readonly dynamics?: readonly DynamicAst[];
      readonly hairpins?: readonly HairpinMarkAst[];
      readonly pedals?: readonly PedalMarkAst[];
      readonly breathMarks?: readonly BreathMarkAst[];
      readonly span: Span;
    }
  | {
      readonly kind: 'chord';
      readonly pitches: readonly AstPitch[];
      readonly duration: AstDuration | null;
      readonly tie?: boolean;
      readonly slurStart?: boolean;
      readonly slurEnd?: boolean;
      readonly highlight?: string;
      readonly aboveLabels?: readonly string[];
      readonly belowLabels?: readonly string[];
      readonly fingerings?: readonly FingeringAst[];
      readonly scaleDegrees?: readonly ScaleDegreeAst[];
      readonly chordSymbol?: LeadSheetChordAst;
      readonly articulations?: readonly ArticulationAst[];
      readonly ornaments?: readonly OrnamentAst[];
      readonly dynamics?: readonly DynamicAst[];
      readonly hairpins?: readonly HairpinMarkAst[];
      readonly pedals?: readonly PedalMarkAst[];
      readonly arpeggios?: readonly ArpeggioAst[];
      readonly breathMarks?: readonly BreathMarkAst[];
      readonly tremolos?: readonly TremoloAst[];
      readonly bracketMarks?: readonly BracketMarkAst[];
      readonly span: Span;
    }
  | { readonly kind: 'staffSwitch'; readonly visualStaffIndex: 0 | 1; readonly span: Span }
  | {
      readonly kind: 'beamOpen';
      readonly span: Span;
    }
  | {
      readonly kind: 'beamClose';
      readonly span: Span;
    }
  | {
      readonly kind: 'tuplet';
      readonly num: number;
      readonly den: number;
      readonly body: readonly AstStatement[];
      readonly span: Span;
    }
  | {
      readonly kind: 'relative';
      readonly refPitch: AstPitch | null;
      readonly body: readonly AstStatement[];
      readonly span: Span;
    }
  | {
      readonly kind: 'grace';
      readonly acciaccatura: boolean;
      readonly body: readonly AstStatement[];
      readonly span: Span;
    }
  | {
      readonly kind: 'cadenza';
      readonly on: boolean;
      readonly span: Span;
    }
  | {
      readonly kind: 'highlight';
      readonly colorOrRole: string;
      readonly body: readonly AstStatement[];
      readonly span: Span;
    }
  | {
      readonly kind: 'spacer';
      readonly duration: AstDuration | null;
      readonly dynamics?: readonly DynamicAst[];
      readonly hairpins?: readonly HairpinMarkAst[];
      readonly pedals?: readonly PedalMarkAst[];
      readonly span: Span;
    }
  | {
      readonly kind: 'break';
      readonly span: Span;
    }
  | {
      readonly kind: 'volta';
      readonly ending: 0 | 1 | 2;
      readonly span: Span;
    }
  | {
      readonly kind: 'ottava';
      readonly shift: OttavaShift;
      readonly span: Span;
    }
  | {
      readonly kind: 'voiceDir';
      readonly dir: 'up' | 'down' | 'neutral';
      readonly span: Span;
    }
  | {
      readonly kind: 'polyphony';
      readonly voices: readonly (readonly AstStatement[])[];
      readonly span: Span;
    }
  | {
      readonly kind: 'staff';
      readonly id?: string;
      readonly body: readonly AstStatement[];
      readonly span: Span;
    }
  | {
      readonly kind: 'grandStaff';
      readonly staves: readonly Extract<AstStatement, { kind: 'staff' }>[];
      readonly span: Span;
    };

export interface AstDocument {
  readonly statements: readonly AstStatement[];
  readonly diagnostics: readonly Diagnostic[];
}
