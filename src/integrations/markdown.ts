import { renderMicroToString, renderToString, type RenderOptions } from '../index.js';

export interface NotulaPluginOptions {
  readonly standalone?: boolean; // default true
  readonly defaultPxPerSp?: number; // default 12
  readonly maxWidthSp?: number;
  readonly emPerSp?: number;
  readonly palette?: Readonly<Record<string, string>>;
}

interface ParsedFenceConfig {
  readonly mode?: 'display' | 'compact' | 'micro';
  readonly maxWidth?: number;
  readonly pxPerSp?: number;
  readonly standalone?: boolean;
}

function sanitizeFinite(val: number | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function sanitizeOptionalFinite(val: number | undefined, min: number, max: number): number | undefined {
  if (val === undefined || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function parseFenceParams(info: string): ParsedFenceConfig {
  const tokens = info.trim().split(/\s+/).filter(Boolean);
  let mode: 'display' | 'compact' | 'micro' | undefined;
  let maxWidth: number | undefined;
  let pxPerSp: number | undefined;
  let standalone: boolean | undefined;

  for (const tok of tokens.slice(1)) {
    if (tok === 'compact') mode = 'compact';
    else if (tok === 'micro') mode = 'micro';
    else if (tok === 'display') mode = 'display';
    else if (tok.startsWith('maxWidth=')) {
      const n = Number(tok.slice('maxWidth='.length));
      if (Number.isFinite(n) && n > 0) maxWidth = sanitizeOptionalFinite(n, 12, 500);
    } else if (tok.startsWith('pxPerSp=')) {
      const n = Number(tok.slice('pxPerSp='.length));
      if (Number.isFinite(n) && n > 0) pxPerSp = sanitizeFinite(n, 12, 4, 64);
    } else if (tok === 'standalone=false') {
      standalone = false;
    } else if (tok === 'standalone=true') {
      standalone = true;
    }
  }

  return { mode, maxWidth, pxPerSp, standalone };
}

function buildRenderOptions(
  fenceCfg: ParsedFenceConfig,
  pluginOpts: NotulaPluginOptions
): RenderOptions {
  const defaultPxPerSp = sanitizeFinite(pluginOpts.defaultPxPerSp, 12, 4, 64);
  const defaultMaxWidth = sanitizeOptionalFinite(pluginOpts.maxWidthSp, 12, 500);
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);
  return {
    mode: fenceCfg.mode ?? 'display',
    pxPerSp: sanitizeFinite(fenceCfg.pxPerSp, defaultPxPerSp, 4, 64),
    maxWidth:
      fenceCfg.maxWidth !== undefined
        ? sanitizeOptionalFinite(fenceCfg.maxWidth, 12, 500)
        : defaultMaxWidth,
    standalone: fenceCfg.standalone ?? pluginOpts.standalone ?? true,
    sizeUnit: fenceCfg.mode === 'compact' ? 'em' : 'px',
    emPerSp,
    palette: pluginOpts.palette,
  };
}

export interface MarkdownItLike {
  renderer: {
    rules: {
      fence?: (tokens: Array<{ info: string; content: string }>, idx: number, ...rest: unknown[]) => string;
      code_inline?: (tokens: Array<{ content: string }>, idx: number, ...rest: unknown[]) => string;
    };
  };
}

export function notulaMarkdownItPlugin(
  md: MarkdownItLike,
  pluginOpts: NotulaPluginOptions = {}
): void {
  const defaultFence = md.renderer.rules.fence;
  const defaultCodeInline = md.renderer.rules.code_inline;
  const standalone = pluginOpts.standalone ?? true;
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);

  md.renderer.rules.fence = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    if (tok) {
      const info = tok.info.trim();
      const lang = info.split(/\s+/)[0] ?? '';
      if (lang === 'notula') {
        const cfg = parseFenceParams(info);
        if (cfg.mode === 'micro') {
          const svg = renderMicroToString(tok.content.trim(), { standalone, palette: pluginOpts.palette });
          return `<span class="notula-inline">${svg}</span>`;
        }
        const svg = renderToString(tok.content, buildRenderOptions(cfg, pluginOpts));
        return `<div class="notula-block">${svg}</div>\n`;
      }
    }
    return defaultFence
      ? defaultFence(tokens, idx, ...rest)
      : `<pre><code>${escapeHtml(tok?.content ?? '')}</code></pre>\n`;
  };

  md.renderer.rules.code_inline = (tokens, idx, ...rest) => {
    const tok = tokens[idx];
    if (tok) {
      const raw = tok.content;
      if (raw.startsWith('notula:')) {
        const expr = raw.slice('notula:'.length).trim();
        const svg = renderMicroToString(expr, { standalone, palette: pluginOpts.palette });
        return `<span class="notula-inline notula-micro-wrap">${svg}</span>`;
      }
      if (raw.startsWith('notula-compact:')) {
        const dsl = raw.slice('notula-compact:'.length).trim();
        const svg = renderToString(dsl, {
          mode: 'compact',
          sizeUnit: 'em',
          emPerSp,
          standalone,
          palette: pluginOpts.palette,
        });
        return `<span class="notula-inline notula-compact-wrap">${svg}</span>`;
      }
    }
    return defaultCodeInline
      ? defaultCodeInline(tokens, idx, ...rest)
      : `<code>${escapeHtml(tok?.content ?? '')}</code>`;
  };
}

export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function getTextContent(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  if (!node.children) return '';
  return node.children.map(getTextContent).join('');
}

function transformHastNode(node: HastNode, pluginOpts: NotulaPluginOptions): HastNode {
  if (!node.children) return node;
  const standalone = pluginOpts.standalone ?? true;
  const pxPerSp = sanitizeFinite(pluginOpts.defaultPxPerSp, 12, 4, 64);
  const maxWidth = sanitizeOptionalFinite(pluginOpts.maxWidthSp, 12, 500);
  const emPerSp = sanitizeFinite(pluginOpts.emPerSp, 0.25, 0.05, 2);
  const nextChildren: HastNode[] = [];

  for (const child of node.children) {
    if (child.type === 'element' && child.tagName === 'pre' && child.children?.length === 1) {
      const code = child.children[0]!;
      const classes = Array.isArray(code.properties?.className)
        ? (code.properties!.className as string[])
        : [];
      if (code.type === 'element' && code.tagName === 'code' && classes.includes('language-notula')) {
        const text = getTextContent(code);
        const svg = renderToString(text, {
          pxPerSp,
          maxWidth,
          standalone,
          palette: pluginOpts.palette,
        });
        nextChildren.push({ type: 'raw', value: `<div class="notula-block">${svg}</div>` });
        continue;
      }
    }

    if (child.type === 'element' && child.tagName === 'code') {
      const text = getTextContent(child);
      if (text.startsWith('notula:')) {
        const svg = renderMicroToString(text.slice('notula:'.length).trim(), {
          standalone,
          palette: pluginOpts.palette,
        });
        nextChildren.push({ type: 'raw', value: `<span class="notula-inline">${svg}</span>` });
        continue;
      }
      if (text.startsWith('notula-compact:')) {
        const svg = renderToString(text.slice('notula-compact:'.length).trim(), {
          mode: 'compact',
          sizeUnit: 'em',
          emPerSp,
          standalone,
          palette: pluginOpts.palette,
        });
        nextChildren.push({ type: 'raw', value: `<span class="notula-inline">${svg}</span>` });
        continue;
      }
    }

    nextChildren.push(transformHastNode(child, pluginOpts));
  }

  return { ...node, children: nextChildren };
}

export function createRehypeNotulaPlugin(pluginOpts: NotulaPluginOptions = {}) {
  return function rehypeNotulaTransformer() {
    return (tree: HastNode): HastNode => transformHastNode(tree, pluginOpts);
  };
}

export interface AutoRenderOptions extends NotulaPluginOptions {
  readonly autoResize?: boolean;
}

export function renderNotulaInElement(
  root: HTMLElement,
  options: AutoRenderOptions = {}
): { destroy(): void } {
  const pxPerSp = sanitizeFinite(options.defaultPxPerSp, 12, 4, 64);
  const maxWidthSp = sanitizeOptionalFinite(options.maxWidthSp, 12, 500);
  const emPerSp = sanitizeFinite(options.emPerSp, 0.25, 0.05, 2);
  const standalone = options.standalone ?? true;

  const sources = new Map<HTMLElement, string>();

  const renderBlockTarget = (target: HTMLElement, code: string): void => {
    const parentW = target.parentElement?.clientWidth ?? root.clientWidth ?? 720;
    const maxW =
      maxWidthSp ??
      (Number.isFinite(parentW) && parentW > 0 ? Math.max(24, parentW / pxPerSp - 2) : undefined);
    target.innerHTML = renderToString(code, {
      pxPerSp,
      maxWidth: maxW,
      standalone,
      palette: options.palette,
    });
  };

  // Block elements: <pre><code class="language-notula">
  const blockCodes = Array.from(root.querySelectorAll('pre > code.language-notula'));
  for (const codeEl of blockCodes) {
    const pre = codeEl.parentElement;
    if (!pre) continue;
    const dsl = codeEl.textContent ?? '';
    const wrapper = document.createElement('div');
    wrapper.className = 'notula-block';
    pre.replaceWith(wrapper);
    sources.set(wrapper, dsl);
    renderBlockTarget(wrapper, dsl);
  }

  // Inline elements: <code>notula:...</code> / <code>notula-compact:...</code>
  const inlineCodes = Array.from(root.querySelectorAll('code'));
  for (const codeEl of inlineCodes) {
    const raw = codeEl.textContent ?? '';
    if (raw.startsWith('notula:')) {
      const span = document.createElement('span');
      span.className = 'notula-inline';
      span.innerHTML = renderMicroToString(raw.slice('notula:'.length).trim(), {
        standalone,
        palette: options.palette,
      });
      codeEl.replaceWith(span);
    } else if (raw.startsWith('notula-compact:')) {
      const span = document.createElement('span');
      span.className = 'notula-inline';
      span.innerHTML = renderToString(raw.slice('notula-compact:'.length).trim(), {
        mode: 'compact',
        sizeUnit: 'em',
        emPerSp,
        standalone,
        palette: options.palette,
      });
      codeEl.replaceWith(span);
    }
  }

  let observer: ResizeObserver | null = null;
  if (options.autoResize && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      for (const [el, dsl] of sources.entries()) {
        renderBlockTarget(el, dsl);
      }
    });
    observer.observe(root);
  }

  return {
    destroy(): void {
      observer?.disconnect();
      observer = null;
    },
  };
}
