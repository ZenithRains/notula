import { isSafeCssColor } from '../core/color.js';
import { clampFinite } from '../core/number.js';
import { pushMapArray } from '../shared.js';
import { renderToHast, renderToString, renderToSvgTree, type RenderOptions } from '../render.js';
import { sanitizeFinite, sanitizeXmlChars, type HastNode } from '../svg/emitter.js';
import { mountSvgNode } from '../svg/dom.js';
import { compileMicroHast, renderMicroToString } from '../micro/micro.js';
import { isNotulaInlineCode, isRenderedNotula } from './markdown-dom.js';
import { observeResize } from './resize.js';

export type { HastNode };

export interface MarkdownNotulaOptions {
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

export function normalizeBlockBudget(maxBlocks?: number): number {
  return Math.max(0, Math.floor(maxBlocks ?? 128) || 0);
}

function renderBudget(options: MarkdownNotulaOptions) {
  return { blocks: normalizeBlockBudget(options.maxBlocks), inline: Math.floor(options.maxInline ?? 512) };
}

function resolveEmbedColor(color?: string): string {
  return isSafeCssColor(color) ? color : 'currentColor';
}

interface ParsedFenceConfig {
  readonly mode?: 'display' | 'compact' | 'micro';
  readonly maxWidth?: number;
  readonly pxPerSp?: number;
  readonly standalone?: boolean;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function escapeHtml(str: string): string {
  return sanitizeXmlChars(str).replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);
}

export function parseFenceParams(info: string): ParsedFenceConfig {
  const tokens = info.trim().split(/\s+/).filter(Boolean);
  let mode: 'display' | 'compact' | 'micro' | undefined;
  let maxWidth: number | undefined;
  let pxPerSp: number | undefined;
  let standalone: boolean | undefined;

  for (const tok of tokens.slice(1)) {
    if (tok === 'compact' || tok === 'micro' || tok === 'display') mode = tok;
    else if (tok.startsWith('maxWidth=')) {
      const n = Number(tok.slice(9));
      if (Number.isFinite(n) && n > 0) maxWidth = clampFinite(n, 12, 500);
    } else if (tok.startsWith('pxPerSp=')) {
      const n = Number(tok.slice(8));
      if (Number.isFinite(n) && n > 0) pxPerSp = clampFinite(n, 4, 64);
    } else if (tok === 'standalone=false') standalone = false;
    else if (tok === 'standalone=true') standalone = true;
  }

  return { mode, maxWidth, pxPerSp, standalone };
}

function buildRenderOptions(
  fenceCfg: ParsedFenceConfig,
  pluginOpts: NotulaPluginOptions
): RenderOptions {
  const defaultPxPerSp = sanitizeFinite(pluginOpts.defaultPxPerSp, 12, 4, 64);
  const defaultMaxWidth = clampFinite(pluginOpts.maxWidthSp, 12, 500);
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);
  return {
    mode: fenceCfg.mode ?? 'display',
    pxPerSp: sanitizeFinite(fenceCfg.pxPerSp, defaultPxPerSp, 4, 64),
    maxWidth:
      fenceCfg.maxWidth !== undefined
        ? clampFinite(fenceCfg.maxWidth, 12, 500)
        : defaultMaxWidth,
    standalone: fenceCfg.standalone ?? pluginOpts.standalone ?? true,
    sizeUnit: fenceCfg.mode === 'compact' ? 'em' : 'px',
    emPerSp,
    palette: pluginOpts.palette,
    color: resolveEmbedColor(pluginOpts.color),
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
  let budget: ReturnType<typeof renderBudget> | undefined;
  const ruleBudgets = new WeakMap<object, ReturnType<typeof renderBudget>>();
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
  const standalone = pluginOpts.standalone ?? true;
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);
  const color = resolveEmbedColor(pluginOpts.color);

  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    let isNotula = false;
    if (tok) {
      const info = tok.info.trim();
      isNotula = /^notula(?:\s|$)/.test(info);
      const remaining = getBudget(tokens);
      if (isNotula && remaining.blocks > 0) {
        remaining.blocks--;
        const cfg = parseFenceParams(info);
        if (cfg.mode === 'micro') {
          const svg = renderMicroToString(tok.content.trim(), {
            standalone: cfg.standalone ?? standalone,
            palette: pluginOpts.palette,
            color,
          });
          return `<span class="notula-inline">${svg}</span>`;
        }
        const svg = renderToString(tok.content, buildRenderOptions(cfg, pluginOpts));
        return `<div class="notula-block">${svg}</div>\n`;
      }
    }
    return defaultFence
      ? defaultFence(tokens, idx, ...rest)
      : `<pre><code${isNotula ? ' class="language-notula"' : ''}>${escapeHtml(tok?.content ?? '')}</code></pre>\n`;
  };

  md.renderer.rules.code_inline = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    const remaining = getBudget(tokens);
    if (tok && remaining.inline > 0) {
      const raw = tok.content;
      if (raw.startsWith('notula:')) {
        remaining.inline--;
        const expr = raw.slice('notula:'.length).trim();
        const svg = renderMicroToString(expr, { standalone, palette: pluginOpts.palette, color });
        return `<span class="notula-inline notula-micro-wrap">${svg}</span>`;
      }
      if (raw.startsWith('notula-compact:')) {
        remaining.inline--;
        const dsl = raw.slice('notula-compact:'.length).trim();
        const svg = renderToString(dsl, {
          mode: 'compact',
          sizeUnit: 'em',
          emPerSp,
          standalone,
          palette: pluginOpts.palette,
          color,
        });
        return `<span class="notula-inline notula-compact-wrap">${svg}</span>`;
      }
    }
    return defaultCodeInline
      ? defaultCodeInline(tokens, idx, ...rest)
      : `<code>${escapeHtml(tok?.content ?? '')}</code>`;
  };
}

function getTextContent(root: HastNode): string {
  const parts: string[] = [];
  const stack: HastNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 'text') {
      if (node.value) parts.push(node.value);
    } else if (node.children) {
      for (let i = node.children.length - 1; i >= 0; i -= 1) {
        stack.push(node.children[i]!);
      }
    }
  }
  return parts.join('');
}

function transformHastNode(root: HastNode, pluginOpts: NotulaPluginOptions): HastNode {
  if (!root.children) return root;
  const budget = renderBudget(pluginOpts);
  const standalone = pluginOpts.standalone ?? true;
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);
  const color = resolveEmbedColor(pluginOpts.color);

  interface Frame {
    readonly source: HastNode;
    readonly outChildren: HastNode[];
    readonly inPre: boolean;
    cursor: number;
  }

  const rootOutChildren: HastNode[] = [];
  const stack: Frame[] = [{ source: root, outChildren: rootOutChildren, cursor: 0, inPre: root.tagName === 'pre' }];

  while (stack.length > 0) {
    const top = stack[stack.length - 1]!;
    const srcChildren = top.source.children ?? [];
    if (top.cursor >= srcChildren.length) {
      stack.pop();
      const finished: HastNode = { ...top.source, children: top.outChildren };
      if (stack.length === 0) return finished;
      stack[stack.length - 1]!.outChildren.push(finished);
      continue;
    }

    const child = srcChildren[top.cursor]!;
    top.cursor += 1;

    if (child.type === 'element' && child.tagName === 'pre' && child.children?.length === 1) {
      const code = child.children[0]!;
      const classes = Array.isArray(code.properties?.className)
        ? (code.properties!.className as string[])
        : [];
      if (code.type === 'element' && code.tagName === 'code' && classes.includes('language-notula')) {
        if (!(budget.blocks > 0)) {
          top.outChildren.push(child);
          continue;
        }
        budget.blocks--;
        const text = getTextContent(code);
        const meta = typeof code.data?.meta === 'string' ? code.data.meta : '';
        const cfg = meta.trim().length > 0 ? parseFenceParams(`notula ${meta}`) : {};
        if (cfg.mode === 'micro') {
          const svgHast = compileMicroHast(text.trim(), {
            standalone: cfg.standalone ?? standalone,
            palette: pluginOpts.palette,
            color,
          });
          top.outChildren.push({
            type: 'element',
            tagName: 'span',
            properties: { className: ['notula-inline', 'notula-micro-wrap'] },
            children: [svgHast],
          });
          continue;
        }
        const svgHast = renderToHast(text, buildRenderOptions(cfg, pluginOpts));
        top.outChildren.push({
          type: 'element',
          tagName: 'div',
          properties: { className: ['notula-block'] },
          children: [svgHast],
        });
        continue;
      }
    }

    if (child.type === 'element' && child.tagName === 'code' && !top.inPre) {
      if (!(budget.inline > 0)) {
        top.outChildren.push(child);
        continue;
      }
      const text = getTextContent(child);
      if (text.startsWith('notula:')) {
        budget.inline--;
        const svgHast = compileMicroHast(text.slice('notula:'.length).trim(), {
          standalone,
          palette: pluginOpts.palette,
          color,
        });
        top.outChildren.push({
          type: 'element',
          tagName: 'span',
          properties: { className: ['notula-inline', 'notula-micro-wrap'] },
          children: [svgHast],
        });
        continue;
      }
      if (text.startsWith('notula-compact:')) {
        budget.inline--;
        const svgHast = renderToHast(text.slice('notula-compact:'.length).trim(), {
          mode: 'compact',
          sizeUnit: 'em',
          emPerSp,
          standalone,
          palette: pluginOpts.palette,
          color,
        });
        top.outChildren.push({
          type: 'element',
          tagName: 'span',
          properties: { className: ['notula-inline', 'notula-compact-wrap'] },
          children: [svgHast],
        });
        continue;
      }
    }

    if (!child.children) {
      top.outChildren.push(child);
    } else {
      stack.push({ source: child, outChildren: [], cursor: 0, inPre: top.inPre || child.tagName === 'pre' });
    }
  }

  return root;
}

export function createRehypeNotulaPlugin(pluginOpts: NotulaPluginOptions = {}) {
  return function rehypeNotulaTransformer() {
    return (tree: HastNode): HastNode => transformHastNode(tree, pluginOpts);
  };
}

export interface AutoRenderOptions extends NotulaPluginOptions {
  readonly autoResize?: boolean;
}

interface BlockRecord {
  readonly target: HTMLElement;
  readonly dsl: string;
  lastMaxWidthSp: number | undefined;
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
  const emPerSp = sanitizeFinite(options.emPerSp, 0.25, 0.05, 2);
  const ink = {
    standalone: options.standalone ?? true,
    palette: options.palette,
    color: resolveEmbedColor(options.color),
  };
  const mount = (target: Element, dsl: string, settings: RenderOptions): void => {
    mountSvgNode(doc, target, renderToSvgTree(dsl, { ...ink, ...settings }));
  };

  const budget = renderBudget(options);
  const hostMap = new Map<HTMLElement, BlockRecord[]>();

  // Block elements: <pre><code class="language-notula">
  const blockCodes = Array.from(root.querySelectorAll('pre > code.language-notula'));
  for (const codeEl of blockCodes) {
    if (!(budget.blocks > 0)) break;
    const pre = codeEl.parentElement;
    if (!pre || isRenderedNotula(codeEl)) continue;
    budget.blocks--;
    const dsl = codeEl.textContent ?? '';
    const wrapper = doc.createElement('div');
    wrapper.className = 'notula-block';
    wrapper.setAttribute?.('data-notula-rendered', '1');
    pre.replaceWith(wrapper);

    const host = wrapper.parentElement ?? root;
    const rawW = host.clientWidth;
    const initialMaxW =
      maxWidthSp ??
      (Number.isFinite(rawW) && rawW > 0 ? quantizeBlockWidthSp(rawW, pxPerSp) : undefined);

    if (options.autoResize && options.maxWidthSp === undefined) {
      pushMapArray(hostMap, host, { target: wrapper, dsl, lastMaxWidthSp: initialMaxW });
    }

    mount(wrapper, dsl, { pxPerSp, maxWidth: initialMaxW });
  }

  // Inline elements: <code>notula:...</code> / <code>notula-compact:...</code>
  const inlineCodes = Array.from(root.querySelectorAll('code'));
  for (const codeEl of inlineCodes) {
    if (!(budget.inline > 0)) break;
    const raw = codeEl.textContent ?? '';
    if (!isNotulaInlineCode(codeEl, raw)) continue;
    budget.inline--;
    const span = doc.createElement('span');
    span.className = 'notula-inline';
    const micro = raw.startsWith('notula:');
    mount(span, raw.slice(micro ? 'notula:'.length : 'notula-compact:'.length).trim(),
      micro ? { mode: 'micro' } : { mode: 'compact', sizeUnit: 'em', emPerSp });
    codeEl.replaceWith(span);
  }

  const cleanups: Array<() => void> = [];
  for (const [host, records] of hostMap) {
    cleanups.push(observeResize(host, width => {
      const nextMaxW = quantizeBlockWidthSp(width, pxPerSp);
      for (const rec of records) {
        if (rec.lastMaxWidthSp === nextMaxW) continue;
        rec.lastMaxWidthSp = nextMaxW;
        mount(rec.target, rec.dsl, { pxPerSp, maxWidth: nextMaxW });
      }
    }, doc.defaultView?.ResizeObserver));
  }

  return {
    destroy(): void {
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
  };
}
