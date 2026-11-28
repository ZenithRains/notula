import type { Rational } from '../core/rational.js';
import type {
  Alteration,
  ArpeggioKind,
  ArticulationKind,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  DynamicKind,
  FingeringDigit,
  HairpinKind,
  MarkPlacement,
  OrnamentKind,
  OttavaShift,
  ParsedLeadSheetChord,
  PedalKind,
  PitchLetter,
  BreathMarkKind,
  Span,
  TimeSignatureSymbol,
  TremoloDiv,
} from '../dsl/ast.js';

export type {
  ArpeggioKind,
  ArticulationKind,
  BreathMarkKind,
  DynamicKind,
  HairpinKind,
  MarkPlacement,
  OrnamentKind,
  OttavaShift,
  PedalKind,
  TimeSignatureSymbol,
  TremoloDiv,
} from '../dsl/ast.js';

export interface ArticulationIR {
  readonly kind: ArticulationKind;
  readonly placement: MarkPlacement;
}

export interface OrnamentIR {
  readonly kind: OrnamentKind;
  readonly placement: MarkPlacement;
}

export interface DynamicIR {
  readonly kind: DynamicKind;
  readonly placement: MarkPlacement;
}

export interface TimeSignatureIR {
  readonly numerator: number;
  readonly denominator: number;
  readonly measureCapacity: Rational;
  readonly symbol?: TimeSignatureSymbol;
}

export interface KeySignatureIR {
  readonly fifths: number; // -7 .. +7
  readonly mode: 'major' | 'minor';
}

export interface FingeringIR {
  readonly digit: FingeringDigit;
  readonly placement: 'above' | 'below';
}

export interface ScaleDegreeIR {
  readonly degree: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  readonly accidental?: '#' | 'b' | 'n';
  readonly placement: 'above' | 'below';
}

export interface LeadSheetChordIR extends ParsedLeadSheetChord {
  readonly raw: string;
}

export interface AnnotationIR {
  readonly above: readonly string[];
  readonly below: readonly string[];
  readonly fingerings: readonly FingeringIR[];
  readonly scaleDegrees?: readonly ScaleDegreeIR[];
  readonly chordSymbol?: LeadSheetChordIR;
}

export interface PitchIR {
  readonly letter: PitchLetter;
  readonly alter: Alteration;
  readonly octave: number;
  readonly diatonicPitch: number; // octave * 7 + letterIndex
  readonly midi: number;
  readonly displayedAccidental: Alteration | null; // null = no accidental glyph drawn
  readonly cautionary?: boolean;
  readonly parenthesized?: true;
  readonly highlight?: string;
}

export interface GraceEventIR {
  readonly kind: 'grace';
  readonly id: string;
  readonly acciaccatura: boolean;
  readonly notes: readonly PitchIR[];
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly beamCount: 0 | 1 | 2 | 3 | 4 | 5;
  readonly graceBlockId?: number;
  readonly graceBeamGroup?: number;
  readonly ottavaShift?: -1 | 1;
  readonly highlight?: string;
  readonly span: Span;
}

export type VoiceStemRole = 'neutral' | 'up' | 'down';

export interface NoteOrChordEventIR {
  readonly visualStaffIndex?: 0 | 1;
  readonly kind: 'notes';
  readonly id: string;
  readonly notes: readonly PitchIR[];
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly duration: Rational;
  readonly beatStart: Rational;
  readonly beamCount: 0 | 1 | 2 | 3 | 4 | 5;
  readonly ottavaShift?: -1 | 1;
  readonly highlight?: string;
  readonly annotations?: AnnotationIR;
  readonly articulations?: readonly ArticulationIR[];
  readonly ornament?: OrnamentIR;
  readonly arpeggio?: ArpeggioKind;
  readonly breathMark?: BreathMarkKind;
  readonly tremolo?: TremoloDiv;
  readonly dynamic?: DynamicIR;
  readonly gracePrefix?: readonly GraceEventIR[];
  readonly tupletIds?: readonly string[];
  readonly voiceId?: string;
  readonly staffId?: string;
  readonly stemRole?: VoiceStemRole;
  readonly span: Span;
}

export interface RestEventIR {
  readonly kind: 'rest';
  readonly id: string;
  readonly fullMeasure?: boolean;
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly duration: Rational;
  readonly beatStart: Rational;
  readonly beamCount: 0;
  readonly annotations?: AnnotationIR;
  readonly articulations?: readonly ArticulationIR[];
  readonly breathMark?: BreathMarkKind;
  readonly dynamic?: DynamicIR;
  readonly tupletIds?: readonly string[];
  readonly voiceId?: string;
  readonly staffId?: string;
  readonly stemRole?: VoiceStemRole;
  readonly span: Span;
}

export interface SpacerEventIR {
  readonly kind: 'spacer';
  readonly id: string;
  readonly baseDen: BaseDurationDen;
  readonly dots: 0 | 1 | 2;
  readonly duration: Rational;
  readonly beatStart: Rational;
  readonly beamCount: 0;
  readonly dynamic?: DynamicIR;
  readonly tupletIds?: readonly string[];
  readonly voiceId?: string;
  readonly staffId?: string;
  readonly span: Span;
}

export type MeasureEventIR = NoteOrChordEventIR | RestEventIR | SpacerEventIR;

export interface BeamGroupIR {
  readonly crossStaff?: boolean;
  readonly eventIds: readonly string[];
  readonly manual: boolean;
}

export interface TieLinkIR {
  readonly fromEventId: string;
  readonly toEventId: string;
  readonly diatonicPitch: number;
  readonly alter: Alteration;
}

export interface SlurLinkIR {
  readonly fromEventId: string;
  readonly toEventId: string;
}

export interface TupletIR {
  readonly id: string;
  readonly num: number;
  readonly den: number;
  readonly eventIds: readonly string[];
}

export interface VoiceIR {
  readonly voiceId: string;
  readonly voiceIndex: number;
  readonly stemRole: VoiceStemRole;
  readonly events: readonly MeasureEventIR[];
  readonly beamGroups: readonly BeamGroupIR[];
}

export interface HairpinIR {
  readonly id: string;
  readonly kind: 'cresc' | 'dim';
  readonly placement: 'above' | 'below';
  readonly startMeasure: number;
  readonly startEventId: string;
  readonly startBeat: Rational;
  readonly endMeasure: number;
  readonly endEventId: string;
  readonly endBeat: Rational;
  readonly startDynamic?: DynamicKind;
  readonly endDynamic?: DynamicKind;
  readonly endReason: 'stop' | 'dynamic';
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface MeasureIR {
  readonly index: number;
  readonly clef: ClefName;
  readonly key: KeySignatureIR;
  readonly previousKey?: KeySignatureIR;
  readonly time: TimeSignatureIR;
  readonly showClef: boolean;
  readonly showKey: boolean;
  readonly showTime: boolean;
  readonly openingBarline?: '|:';
  readonly voices: readonly VoiceIR[];
  readonly events: readonly MeasureEventIR[];
  readonly beamGroups: readonly BeamGroupIR[];
  readonly barline: BarlineKind;
  readonly explicitBarline: boolean;
  readonly capacityReached: boolean;
  readonly isPartial?: boolean;
  readonly capacityOverride?: Rational;
  readonly breakAfter?: boolean;
}

export interface OttavaSpanIR {
  readonly id: string;
  readonly shift: -1 | 1;
  readonly startMeasure: number;
  readonly startEventId: string;
  readonly endMeasure: number;
  readonly endEventId: string;
}

export interface PedalMarkIR {
  readonly id: string;
  readonly kind: PedalKind;
  readonly measureIndex: number;
  readonly eventId: string;
  readonly beatStart: Rational;
}

export interface AnalysisBracketIR {
  readonly id: string;
  readonly voiceId: string;
  readonly placement: 'above' | 'below';
  readonly label: string;
  readonly startEventId: string;
  readonly endEventId: string;
}

export interface StaffIR {
  readonly id: string;
  readonly index: number;
  readonly measures: readonly MeasureIR[];
  readonly ties: readonly TieLinkIR[];
  readonly slurs: readonly SlurLinkIR[];
  readonly tuplets: readonly TupletIR[];
  readonly hairpins?: readonly HairpinIR[];
  readonly ottavas?: readonly OttavaSpanIR[];
  readonly pedals?: readonly PedalMarkIR[];
  readonly analysisBrackets?: readonly AnalysisBracketIR[];
}

export interface TempoMarkIR {
  readonly id: string;
  readonly measureIndex: number;
  readonly beatStart: Rational;
  readonly text?: string;
  readonly beatUnit?: BaseDurationDen;
  readonly beatDots?: 0 | 1;
  readonly bpm?: number;
  readonly quarterBpm?: number;
  readonly span: Span;
}

export interface VoltaRegionIR {
  readonly id: string;
  readonly repeatStartMeasure: number;
  readonly ending1Start: number;
  readonly ending1End: number;
  readonly ending2Start: number;
  readonly ending2End: number;
  readonly ending2Closed: boolean;
}

export type StaffGroupKind = 'single' | 'grandStaff' | 'stacked';

export interface ScoreIR {
  readonly groupKind: StaffGroupKind;
  readonly staves: readonly StaffIR[];
  readonly measures: readonly MeasureIR[];
  readonly ties: readonly TieLinkIR[];
  readonly slurs: readonly SlurLinkIR[];
  readonly tuplets: readonly TupletIR[];
  readonly tempos?: readonly TempoMarkIR[];
  readonly voltas?: readonly VoltaRegionIR[];
  readonly hasInvalidRepeats?: boolean;
  readonly minEventDuration: Rational;
  readonly diagnostics: readonly Diagnostic[];
}
