import type { AstDocument, Diagnostic } from './dsl/ast.js';
import { parse } from './dsl/parser.js';
import { analyze } from './ir/analyze.js';
import type { ScoreIR } from './ir/types.js';
import { layoutScore } from './layout/layout.js';
import type { EmbedMode, LayoutOptions, LayoutTree } from './layout/types.js';
import {
  compileMicro,
  compileMicroHast,
  renderMicroToString,
  type MicroRenderOptions,
} from './micro/micro.js';
import {
  emitSvg,
  emitSvgHast,
  type HastElementNode,
  type SvgEmitOptions,
} from './svg/emitter.js';

export interface CompileResult {
  readonly ast: AstDocument;
  readonly ir: ScoreIR;
  readonly layout: LayoutTree;
  readonly svg: string;
  readonly diagnostics: readonly Diagnostic[];
}

export interface RenderOptions extends LayoutOptions, SvgEmitOptions, MicroRenderOptions {
  readonly mode?: EmbedMode;
}

export function compile(source: string, options: RenderOptions = {}): CompileResult {
  if (options.mode === 'micro') {
    const micro = compileMicro(source, options);
    const emptyAst: AstDocument = { statements: [], diagnostics: [] };
    const emptyIr: ScoreIR = {
      groupKind: 'single',
      staves: [],
      measures: [],
      ties: [],
      slurs: [],
      tuplets: [],
      minEventDuration: { num: 1, den: 8 },
      diagnostics: [],
    };
    return {
      ast: emptyAst,
      ir: emptyIr,
      layout: micro.tree,
      svg: micro.svg,
      diagnostics: [],
    };
  }

  const ast = parse(source);
  const ir = analyze(ast);
  const layout = layoutScore(ir, options);
  const svg = emitSvg(layout, options);
  return {
    ast,
    ir,
    layout,
    svg,
    diagnostics: ir.diagnostics,
  };
}

export function renderToString(source: string, options: RenderOptions = {}): string {
  if (options.mode === 'micro') {
    return renderMicroToString(source, options);
  }
  return compile(source, options).svg;
}

export function renderToHast(source: string, options: RenderOptions = {}): HastElementNode {
  if (options.mode === 'micro') {
    return compileMicroHast(source, options);
  }
  const ast = parse(source);
  const ir = analyze(ast);
  const layout = layoutScore(ir, options);
  return emitSvgHast(layout, options);
}

export function render(source: string, element: HTMLElement, options: RenderOptions = {}): CompileResult {
  const res = compile(source, options);
  element.innerHTML = res.svg;
  return res;
}
