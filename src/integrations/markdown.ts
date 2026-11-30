import { isSafeCssColor } from '../core/color.js';
import { clamp, clampFinite } from '../core/number.js';
import { compileTree, type RenderOptions } from '../render.js';
import { escapeXml, sanitizeFinite, serializeSvgNode, svgNodeToHast, type HastNode, type SvgElementNode } from '../svg/emitter.js';
import { mountSvgNode } from '../svg/dom.js';
import { parseNotulaInline, isRenderedNotula } from './markdown-dom.js';
import { observeResize } from './resize.js';

export type { HastNode };

export interface PreprocessResult {
  readonly source: string;
  readonly notice?: string;
  readonly reject?: boolean;
}

export interface MarkdownNotulaOptions {
  readonly language?: string;
  readonly languages?: readonly string[]; // default ['notula']
  readonly preprocess?: (source: string, lang: string) => PreprocessResult | string;
  readonly standalone?: boolean; // default true
  readonly defaultPxPerSp?: number; // default 12
  readonly maxWidthSp?: number;
  readonly emPerSp?: number;
  readonly palette?: Readonly<Record<string, string>>;
  readonly color?: string; // default 'currentColor'
  readonly maxBlocks?: number; // default 128, Infinity disables the limit
  readonly maxInline?: number; // default 512, Infinity disables the limit
}

export type NotulaPluginOptions = MarkdownNotulaOptions;

const noticeAttrs = { class: 'notula-notice', style: 'margin:0.35rem 0 0;font-size:11px;color:#69655d' };

function blockLanguages(options: MarkdownNotulaOptions): ReadonlySet<string> {
  return new Set((options.languages ?? [options.language ?? 'notula']).map(lang => lang.trim().toLowerCase()));
}

function classLanguage(classes: unknown, languages: ReadonlySet<string>): string | undefined {
  const tokens = typeof classes === 'string' ? classes.split(/\s+/) : classes;
  if (!Array.isArray(tokens)) return;
  for (const token of tokens) {
    if (typeof token !== 'string') continue;
    const name = token.toLowerCase();
    if (name.startsWith('language-') && languages.has(name.slice(9))) return name.slice(9);
  }
}

function wrapSvg(tagName: string, className: string, svg: SvgElementNode, notice?: string): SvgElementNode {
  const children = [svg];
  if (notice) children.push(noticeNode(notice));
  return { tagName, attrs: { class: className }, children };
}

function noticeNode(notice: string): SvgElementNode {
  return { tagName: 'p', attrs: noticeAttrs, children: [notice] };
}

function renderBlock(
  raw: string, lang: string, options: MarkdownNotulaOptions, settings: RenderOptions, budget: RenderBudget,
) {
  if (!(budget.blocks > 0)) return;
  budget.blocks--;
  try {
    const result = options.preprocess?.(raw, lang) ?? raw;
    const { source, notice, reject } = typeof result === 'string' ? { source: result } : result;
    if (reject === true) return;
    const svg = renderCheckedSvg(source, settings);
    if (svg) return { source, svg, notice: typeof notice === 'string' ? notice : undefined };
  } catch { /* Rejected preprocessing falls back to the source block. */ }
}

function renderCheckedSvg(source: string, settings: RenderOptions) {
  try {
    const trimmed = source.trim();
    if (!trimmed) return;
    const { diagnostics, ir, layout, svgNode } = compileTree(settings.mode === 'micro' ? trimmed : source, settings);
    if (layout.items.length && (settings.mode === 'micro' || ir.staves.some(s => s.measures.some(m => m.events.length > 0))) &&
        !diagnostics.some(d => d.severity === 'error')) return svgNode;
  } catch {
    return undefined;
  }
}

export function normalizeBlockBudget(maxBlocks?: number): number {
  return Math.max(0, Math.floor(maxBlocks ?? 128) || 0);
}

function renderBudget(options: MarkdownNotulaOptions) {
  return { blocks: normalizeBlockBudget(options.maxBlocks), inline: Math.floor(options.maxInline ?? 512) };
}

type RenderBudget = ReturnType<typeof renderBudget>;

export function renderInline(text: string, budget: Pick<RenderBudget, 'inline'>, settings: RenderOptions, code?: Element) {
  if (!(budget.inline > 0)) return;
  const inline = parseNotulaInline(text, code);
  if (!inline) return;
  budget.inline--;
  const { source, mode } = inline;
  const svg = renderCheckedSvg(source, { ...settings, mode });
  if (svg) return { mode, svg };
}

function resolveEmbedColor(color?: string): string {
  return isSafeCssColor(color) ? color : 'currentColor';
}

function inkOptions(options: MarkdownNotulaOptions) {
  return { standalone: options.standalone ?? true, palette: options.palette, color: resolveEmbedColor(options.color) };
}

export function compactInlineOptions(options: MarkdownNotulaOptions): RenderOptions {
  return { ...inkOptions(options), sizeUnit: 'em', emPerSp: clampFinite(options.emPerSp, 0.05, 2) };
}

interface ParsedFenceConfig {
  mode?: 'display' | 'compact' | 'micro';
  maxWidth?: number;
  pxPerSp?: number;
  standalone?: boolean;
}

function escapeHtml(str: string): string {
  return escapeXml(str).replaceAll('&apos;', '&#39;');
}

export function parseFenceParams(info: string): ParsedFenceConfig {
  const config: ParsedFenceConfig = {};
  for (const token of info.trim().split(/\s+/).slice(1)) {
    if (token === 'compact' || token === 'micro' || token === 'display') config.mode = token;
    else if (token === 'standalone=true' || token === 'standalone=false') config.standalone = token === 'standalone=true';
    else {
      const match = /^(maxWidth|pxPerSp)=(.+)$/.exec(token);
      if (!match) continue;
      const value = Number(match[2]);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (match[1] === 'maxWidth') config.maxWidth = clamp(value, 12, 500);
      else config.pxPerSp = clamp(value, 4, 64);
    }
  }
  return config;
}

function buildRenderOptions(fence: ParsedFenceConfig, options: MarkdownNotulaOptions): RenderOptions {
  const inline = compactInlineOptions(options);
  return {
    ...inline,
    emPerSp: inline.emPerSp ?? 0.25,
    mode: fence.mode,
    pxPerSp: fence.pxPerSp ?? sanitizeFinite(options.defaultPxPerSp, 12, 4, 64),
    maxWidth: fence.maxWidth ?? clampFinite(options.maxWidthSp, 12, 500),
    standalone: fence.standalone ?? inline.standalone,
    sizeUnit: fence.mode === 'compact' ? 'em' : 'px',
  };
}

export interface MarkdownItTokenLike {
  readonly content: string;
}

export interface MarkdownItFenceTokenLike extends MarkdownItTokenLike {
  readonly info: string;
}

export type MarkdownItRenderRule<
  TToken extends MarkdownItTokenLike = MarkdownItTokenLike,
  TRest extends readonly unknown[] = readonly any[],
> = (tokens: TToken[], idx: number, ...rest: TRest) => string;

export interface MarkdownItLike<
  TFenceToken extends MarkdownItFenceTokenLike = MarkdownItFenceTokenLike,
  TInlineToken extends MarkdownItTokenLike = MarkdownItTokenLike,
  TFenceRest extends readonly unknown[] = readonly any[],
  TInlineRest extends readonly unknown[] = readonly any[],
> {
  renderer: {
    render?(tokens: any[], ...rest: any[]): string;
    rules: {
      fence?: MarkdownItRenderRule<TFenceToken, TFenceRest>;
      code_inline?: MarkdownItRenderRule<TInlineToken, TInlineRest>;
    };
  };
}

export function notulaMarkdownItPlugin<
  TFenceToken extends MarkdownItFenceTokenLike = MarkdownItFenceTokenLike,
  TInlineToken extends MarkdownItTokenLike = MarkdownItTokenLike,
  TFenceRest extends readonly unknown[] = readonly any[],
  TInlineRest extends readonly unknown[] = readonly any[],
>(
  md: MarkdownItLike<TFenceToken, TInlineToken, TFenceRest, TInlineRest>,
  pluginOpts: NotulaPluginOptions = {}
): void {
  const defaultFence = md.renderer.rules.fence;
  const defaultCodeInline = md.renderer.rules.code_inline;
  const render = md.renderer.render;
  let budget: RenderBudget | undefined;
  const ruleBudgets = new WeakMap<object, RenderBudget>();
  const getBudget = (tokens: object) => {
    if (budget) return budget;
    let current = ruleBudgets.get(tokens);
    if (!current) ruleBudgets.set(tokens, current = renderBudget(pluginOpts));
    return current;
  };
  if (render) md.renderer.render = function (tokens, ...rest) {
    const previous = budget;
    budget = renderBudget(pluginOpts);
    try {
      return render.call(this, tokens, ...rest);
    } finally {
      budget = previous;
    }
  };
  const compact = compactInlineOptions(pluginOpts);
  const languages = blockLanguages(pluginOpts);

  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    const lang = tok?.info.trim().split(/\s+/, 1)[0]?.toLowerCase();
    const matched = !!lang && languages.has(lang);
    if (tok && matched) {
      const cfg = parseFenceParams(tok.info);
      const block = renderBlock(tok.content, lang, pluginOpts, buildRenderOptions(cfg, pluginOpts), getBudget(tokens));
      if (block) {
        const markup = serializeSvgNode(block.svg);
        if (cfg.mode === 'micro' && !block.notice) return `<span class="notula-inline">${markup}</span>`;
        const footnote = block.notice ? serializeSvgNode(noticeNode(block.notice)) : '';
        return `<div class="notula-block">${markup}${footnote}</div>\n`;
      }
    }
    return defaultFence
      ? defaultFence(tokens, idx, ...rest)
      : `<pre><code${matched ? ` class="language-${escapeHtml(lang)}"` : ''}>${escapeHtml(tok?.content ?? '')}</code></pre>\n`;
  };

  md.renderer.rules.code_inline = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    const inline = tok && renderInline(tok.content, getBudget(tokens), compact);
    if (inline) return `<span class="notula-inline notula-${inline.mode}-wrap">${serializeSvgNode(inline.svg)}</span>`;
    return defaultCodeInline
      ? defaultCodeInline(tokens, idx, ...rest)
      : `<code>${escapeHtml(tok?.content ?? '')}</code>`;
  };
}

function getTextContent(root: HastNode): string {
  let text = '';
  const stack: HastNode[] = [root];
  for (let node; (node = stack.pop());) {
    if (node.type === 'text') text += node.value ?? '';
    else for (let i = node.children?.length ?? 0; i > 0; i--) stack.push(node.children![i - 1]!);
  }
  return text;
}

function transformHastBlock(
  pre: HastNode, options: MarkdownNotulaOptions, languages: ReadonlySet<string>, budget: RenderBudget,
): HastNode {
  const code = pre.children?.[0];
  if (pre.children?.length !== 1 || code?.type !== 'element' || code.tagName !== 'code' || !(budget.blocks > 0)) return pre;
  const lang = classLanguage(code.properties?.className, languages);
  if (!lang) return pre;
  const meta = typeof code.data?.meta === 'string' ? code.data.meta : '';
  const cfg = parseFenceParams(`${lang} ${meta}`);
  const block = renderBlock(getTextContent(code), lang, options, buildRenderOptions(cfg, options), budget);
  if (!block) return pre;
  return svgNodeToHast(cfg.mode === 'micro' && !block.notice
    ? wrapSvg('span', 'notula-inline notula-micro-wrap', block.svg)
    : wrapSvg('div', 'notula-block', block.svg, block.notice));
}

function transformHastNode(root: HastNode, pluginOpts: NotulaPluginOptions): HastNode {
  if (!root.children || root.tagName === 'pre') return root;
  const budget = renderBudget(pluginOpts);
  const compact = compactInlineOptions(pluginOpts);
  const languages = blockLanguages(pluginOpts);

  const output = { ...root, children: [] as HastNode[] };
  const stack = [{ remaining: root.children.values(), children: output.children }];
  while (stack.length > 0) {
    const { remaining, children } = stack[stack.length - 1]!;
    const { value: child, done } = remaining.next();
    if (done) {
      stack.pop();
      continue;
    }

    const tag = child.type === 'element' && child.tagName;
    if (tag === 'pre') {
      children.push(transformHastBlock(child, pluginOpts, languages, budget));
      continue;
    }

    if (tag === 'code') {
      if (!(budget.inline > 0)) {
        children.push(child);
        continue;
      }
      const inline = renderInline(getTextContent(child), budget, compact);
      if (inline) {
        children.push(svgNodeToHast(wrapSvg('span', `notula-inline notula-${inline.mode}-wrap`, inline.svg)));
      } else {
        children.push(child);
      }
      continue;
    }

    if (!child.children) children.push(child);
    else {
      const copy = { ...child, children: [] as HastNode[] };
      children.push(copy);
      stack.push({ remaining: child.children.values(), children: copy.children });
    }
  }
  return output;
}

export function createRehypeNotulaPlugin(pluginOpts: NotulaPluginOptions = {}) {
  return function rehypeNotulaTransformer() {
    return (tree: HastNode): HastNode => transformHastNode(tree, pluginOpts);
  };
}

export interface AutoRenderOptions extends NotulaPluginOptions {
  readonly autoResize?: boolean;
}

function quantizeBlockWidthSp(rawWidthPx: number, pxPerSp: number): number {
  return Math.floor(Math.max(24, rawWidthPx / pxPerSp - 2) * 2) / 2;
}

export function renderNotulaInElement(
  root: HTMLElement,
  options: AutoRenderOptions = {}
): { destroy(): void } {
  const doc = root.ownerDocument ?? document;
  const pxPerSp = sanitizeFinite(options.defaultPxPerSp, 12, 4, 64);
  const maxWidthSp = clampFinite(options.maxWidthSp, 12, 500);
  const compact = compactInlineOptions(options);
  const ink = { ...inkOptions(options), pxPerSp };
  const budget = renderBudget(options);
  const languages = blockLanguages(options);
  const cleanups: Array<() => void> = [];

  const codes = Array.from(root.querySelectorAll('code'));
  for (const codeEl of codes) {
    if (!(budget.blocks > 0)) break;
    const pre = codeEl.parentElement;
    if (!pre || pre.tagName.toLowerCase() !== 'pre' || pre.children.length !== 1 || isRenderedNotula(codeEl)) continue;
    const lang = classLanguage(codeEl.className, languages);
    if (!lang) continue;
    const host = pre.parentElement ?? root;
    const rawW = host.clientWidth;
    const settings = { ...ink, maxWidth: maxWidthSp ??
      (Number.isFinite(rawW) && rawW > 0 ? quantizeBlockWidthSp(rawW, pxPerSp) : undefined) };
    const block = renderBlock(codeEl.textContent ?? '', lang, options, settings, budget);
    if (!block) continue;
    const wrapper = doc.createElement('div');
    wrapper.className = 'notula-block';
    wrapper.setAttribute('data-notula-rendered', '1');
    let footnote: HTMLElement | undefined;
    if (block.notice) {
      footnote = doc.createElement('p');
      footnote.className = noticeAttrs.class;
      footnote.setAttribute('style', noticeAttrs.style);
      footnote.textContent = block.notice;
    }
    const paint = (svg: SvgElementNode) => {
      mountSvgNode(doc, wrapper, svg);
      if (footnote) wrapper.appendChild(footnote);
    };
    paint(block.svg);
    pre.replaceWith(wrapper);
    if (options.autoResize && options.maxWidthSp === undefined) {
      cleanups.push(observeResize(host, width => {
        const maxWidth = quantizeBlockWidthSp(width, pxPerSp);
        if (maxWidth === settings.maxWidth) return;
        settings.maxWidth = maxWidth;
        const svg = renderCheckedSvg(block.source, settings);
        if (svg) paint(svg);
      }, doc.defaultView?.ResizeObserver));
    }
  }

  // Inline elements: <code>notula:...</code> / <code>notula-compact:...</code>
  for (const codeEl of codes) {
    if (!(budget.inline > 0)) break;
    const inline = renderInline(codeEl.textContent ?? '', budget, compact, codeEl);
    if (!inline) continue;
    const span = doc.createElement('span');
    span.className = `notula-inline notula-${inline.mode}-wrap`;
    mountSvgNode(doc, span, inline.svg);
    codeEl.replaceWith(span);
  }

  return {
    destroy(): void {
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
  };
}
