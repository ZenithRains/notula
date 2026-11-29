import type { AstDocument, Diagnostic } from './dsl/ast.js';
import { parse } from './dsl/parser.js';
import { analyze } from './ir/analyze.js';
import type { ScoreIR } from './ir/types.js';
import { layoutScore } from './layout/layout.js';
import type { EmbedMode, LayoutOptions, LayoutTree } from './layout/types.js';
import { compileMicroCore, compileMicroSvgTree, type MicroRenderOptions } from './micro/micro.js';
import {
  emitSvgTree,
  serializeSvgNode,
  svgNodeToHast,
  type HastElementNode,
  type SvgElementNode,
  type SvgEmitOptions,
} from './svg/emitter.js';
import { mountSvgNode } from './svg/dom.js';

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

export function compileTree(source: string, options: RenderOptions): Omit<CompileResult, 'svg'> & { svgNode: SvgElementNode } {
  if (options.mode === 'micro') {
    const { tree, svgNode } = compileMicroCore(source, options);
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
      layout: tree,
      svgNode,
      diagnostics: [],
    };
  }

  const ast = parse(source);
  const ir = analyze(ast);
  const layout = layoutScore(ir, options);
  return {
    ast,
    ir,
    layout,
    svgNode: emitSvgTree(layout, options),
    diagnostics: ir.diagnostics,
  };
}

function serializeResult({ svgNode, ...result }: ReturnType<typeof compileTree>): CompileResult {
  return { ...result, svg: serializeSvgNode(svgNode) };
}

export function compile(source: string, options: RenderOptions = {}): CompileResult {
  return serializeResult(compileTree(source, options));
}

export function renderToSvgTree(source: string, options: RenderOptions = {}): SvgElementNode {
  return options.mode === 'micro' ? compileMicroSvgTree(source, options) : compileTree(source, options).svgNode;
}

export function renderToString(source: string, options: RenderOptions = {}): string {
  return serializeSvgNode(renderToSvgTree(source, options));
}

export function renderToHast(source: string, options: RenderOptions = {}): HastElementNode {
  return svgNodeToHast(renderToSvgTree(source, options));
}

export function render(source: string, element: HTMLElement, options: RenderOptions = {}): CompileResult {
  const result = compileTree(source, options);
  mountSvgNode(element.ownerDocument ?? document, element, result.svgNode);
  return serializeResult(result);
}
