export * from './core/rational.js';
export * from './dsl/ast.js';
export { tokenize } from './dsl/lexer.js';
export { parse } from './dsl/parser.js';
export * from './ir/types.js';
export { analyze } from './ir/analyze.js';
export * from './layout/types.js';
export { layoutScore } from './layout/layout.js';
export {
  DEFAULT_PALETTE,
  estimateTextWidthSp,
  parseRomanNumeral,
  resolveHighlightColor,
} from './layout/annotations.js';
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
export * from './integrations/index.js';
export {
  compile,
  render,
  renderToHast,
  renderToString,
  renderToSvgTree,
  type CompileResult,
  type RenderOptions,
} from './render.js';
