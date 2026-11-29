export type { Rational } from './core/rational.js';
export type {
  Alteration,
  ArpeggioAst,
  ArpeggioKind,
  ArticulationAst,
  ArticulationKind,
  AstDocument,
  AstDuration,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  BracketMarkAst,
  BreathMarkAst,
  BreathMarkKind,
  ClefName,
  Diagnostic,
  DurationAst,
  DynamicAst,
  DynamicKind,
  FingeringAst,
  FingeringDigit,
  HairpinKind,
  HairpinMarkAst,
  LeadSheetChordAst,
  MarkPlacement,
  OrnamentAst,
  OrnamentKind,
  OttavaShift,
  ParsedLeadSheetChord,
  PartialStatement,
  PedalKind,
  PedalMarkAst,
  PitchLetter,
  Position,
  ScaleDegreeAst,
  Span,
  TimeSignatureSymbol,
  TimeStatement,
  TremoloAst,
  TremoloDiv,
} from './dsl/ast.js';
export { tokenize } from './dsl/lexer.js';
export { parse } from './dsl/parser.js';
export * from './ir/types.js';
export { analyze } from './ir/analyze.js';
export type {
  BBox,
  BezierCurveShape,
  BraceShape,
  DebugColumnInfo,
  EmbedMode,
  GlyphBox,
  GlyphRole,
  LayoutItem,
  LayoutOptions,
  LayoutTree,
  LineShape,
  Point,
  PolygonShape,
  SystemBounds,
  TextBox,
} from './layout/types.js';
export { layoutScore } from './layout/layout.js';
export { DEFAULT_PALETTE } from './layout/annotations.js';
export {
  emitSvg,
  emitSvgHast,
  emitSvgTree,
  type HastElementNode,
  type HastNode,
  type HastPropertyValue,
  type HastTextNode,
  type SvgEmitOptions,
  type SvgElementNode,
} from './svg/emitter.js';
export {
  compileMicro,
  compileMicroHast,
  compileMicroSvgTree,
  renderMicroToString,
  type MicroLayoutResult,
  type MicroRenderOptions,
} from './micro/micro.js';
export {
  BRAVURA_GLYPH_PATHS,
  type GlyphPathMap,
} from './metrics/bravura-glyph-paths.js';
export { BRAVURA_METRICS, type SmuflMetrics, type SmuflGlyphName } from './metrics/bravura-metrics.js';
export * from './audio/index.js';
export {
  createRehypeNotulaPlugin,
  notulaMarkdownItPlugin,
  renderNotulaInElement,
  type AutoRenderOptions,
  type MarkdownItFenceTokenLike,
  type MarkdownItLike,
  type MarkdownItRenderRule,
  type MarkdownItTokenLike,
  type MarkdownNotulaOptions,
  type NotulaPluginOptions,
} from './integrations/markdown.js';
export {
  compile,
  render,
  renderToHast,
  renderToString,
  renderToSvgTree,
  type CompileResult,
  type RenderOptions,
} from './render.js';
