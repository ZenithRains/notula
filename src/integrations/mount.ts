import { compile, emitSvg, layoutScore, type ScoreIR } from '../index.js';
import { extractCompletedPrefix } from './streaming.js';

export interface MountNotulaPlayContext {
  readonly source: string;
  readonly isPlaying: boolean;
  readonly setPlaying: (playing: boolean) => void;
}

export interface MountNotulaBlockOptions {
  streaming?: boolean;
  theme?: 'auto' | 'light' | 'dark';
  pxPerSp?: number;
  maxCollapsedHeight?: number;
  notice?: string;
  coalesceMs?: number;
  onPlay?: (ctx: MountNotulaPlayContext) => void | (() => void) | Promise<void | (() => void)>;
}

export interface NotulaBlockHandle {
  update(nextSource: string, options?: Partial<MountNotulaBlockOptions>): void;
  destroy(): void;
}

const mounts = new WeakMap<HTMLElement, () => void>();
const dark = '--paper:#242320;--ink:#eeeae0;--muted:#ada89c;--line:#4a4740;--hover:#34312b';
const css = `.notula-chat{--paper:#fcfbf7;--ink:#292720;--muted:#69655d;--line:#dedbd2;--hover:#f1eee6;position:relative;min-width:0;padding-top:2.45rem;background:var(--paper);color:var(--ink);border:1px solid var(--line);border-radius:.55rem}` +
  `.notula-chat[data-theme=dark]{${dark}}@media(prefers-color-scheme:dark){.notula-chat[data-theme=auto]{${dark}}}` +
  `.notula-chat [hidden]{display:none!important}.notula-chat button{font:inherit;color:inherit;background:var(--paper);border:0;cursor:pointer}` +
  `.notula-chat button:focus-visible{outline:2px solid var(--muted)}.notula-chat-pill{position:absolute;top:.45rem;right:.5rem;display:flex;border:1px solid var(--line);border-radius:1rem;overflow:hidden}` +
  `.notula-chat-pill button{min-width:2.1rem;min-height:1.55rem;font-size:12px}.notula-chat-pill button+button{border-left:1px solid var(--line)}` +
  `.notula-chat-score{position:relative}.notula-chat-viewport{overflow-x:auto;overflow-y:hidden}.notula-chat-viewport>svg{display:block;max-width:none}` +
  `.notula-chat-score[data-collapsed]::after{content:'';position:absolute;inset:auto 0 0;height:2.75rem;background:linear-gradient(transparent,var(--paper));pointer-events:none}` +
  `.notula-chat .notula-chat-expand{display:block;margin:.35rem .55rem .5rem auto;font-size:12px;padding:.23rem .6rem;border:1px solid var(--line);border-radius:.8rem}` +
  `.notula-chat .notula-chat-pill button:hover,.notula-chat .notula-chat-expand:hover{background:var(--hover)}` +
  `.notula-chat-score[data-collapsed] .notula-chat-expand{position:absolute;z-index:1;bottom:.5rem;right:.55rem;margin:0}` +
  `.notula-chat pre{margin:0;padding:.65rem .8rem;background:transparent;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere}` +
  `.notula-chat-placeholder,.notula-chat-notice{margin:0;padding:.6rem .8rem;color:var(--muted)}.notula-chat-placeholder{font-size:13px}.notula-chat-notice{font-size:11px}`;

function createBlock(doc: Document) {
  if (!doc.querySelector('style[data-notula-block-style]')) {
    const style = doc.createElement('style');
    style.setAttribute('data-notula-block-style', '');
    style.textContent = css;
    (doc.head ?? doc.documentElement).append(style);
  }
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, part?: string) => {
    const node = doc.createElement(tag);
    if (part) node.className = `notula-chat-${part}`;
    return node;
  };
  const button = (text: string, label?: string, part?: string) => {
    const node = element('button', part);
    node.type = 'button';
    node.textContent = text;
    if (label) node.setAttribute('aria-label', label);
    return node;
  };
  const root = element('div');
  root.className = 'notula-chat';
  root.setAttribute('data-notula-rendered', '1');
  const pill = element('div', 'pill');
  const play = button('▶', 'Play score');
  const toggle = button('</>', 'Show source');
  const stage = element('div', 'stage');
  const score = element('div', 'score');
  const viewport = element('div', 'viewport');
  const expand = button('Expand score', undefined, 'expand');
  const pre = element('pre');
  const code = element('code');
  const placeholder = element('p', 'placeholder');
  placeholder.setAttribute('role', 'status');
  placeholder.textContent = 'Waiting for score…';
  const notice = element('p', 'notice');
  pill.append(toggle);
  pre.append(code);
  score.append(viewport, expand);
  stage.append(score, placeholder, pre);
  root.append(pill, stage, notice);
  return {
    _root: root, _pill: pill, _play: play, _toggle: toggle, _stage: stage, _score: score,
    _viewport: viewport, _expand: expand, _pre: pre, _code: code, _placeholder: placeholder, _notice: notice,
  };
}

function guardedClick(button: HTMLButtonElement, action: () => void): () => void {
  const doc = button.ownerDocument;
  let origin: PointerEvent | undefined;
  let dragged = false;
  const down = (event: PointerEvent) => {
    if (origin) return;
    origin = event;
    dragged = false;
    doc.addEventListener('pointermove', move, true);
    doc.addEventListener('pointerup', up, true);
    doc.addEventListener('pointercancel', cancel, true);
  };
  const move = (event: PointerEvent) => {
    if (origin?.pointerId === event.pointerId && Math.hypot(event.clientX - origin.clientX, event.clientY - origin.clientY) > 8) {
      dragged = true;
    }
  };
  const release = () => {
    if (!origin) return;
    origin = undefined;
    doc.removeEventListener('pointermove', move, true);
    doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('pointercancel', cancel, true);
  };
  const up = (event: PointerEvent) => {
    if (origin?.pointerId !== event.pointerId) return;
    move(event);
    release();
  };
  const cancel = (event: PointerEvent) => {
    if (origin?.pointerId !== event.pointerId) return;
    dragged = true;
    release();
  };
  const click = (event: MouseEvent) => {
    if (!dragged || event.detail === 0) action();
    dragged = false;
  };
  button.addEventListener('pointerdown', down);
  button.addEventListener('click', click);
  return () => {
    release();
    button.removeEventListener('pointerdown', down);
    button.removeEventListener('click', click);
  };
}

function playback(button: HTMLButtonElement) {
  let playing = false;
  let sessionId = 0;
  let cleanup: (() => void) | undefined;
  const show = (active: boolean) => {
    playing = active;
    button.textContent = active ? '■' : '▶';
    button.setAttribute('aria-label', active ? 'Stop score' : 'Play score');
  };
  const dispose = (fn: (() => void) | undefined) => {
    try { fn?.(); } catch { /* Host cleanup must leave the mount usable. */ }
  };
  const stop = () => {
    const session = ++sessionId;
    const previous = cleanup;
    cleanup = undefined;
    show(false);
    dispose(previous);
    return session;
  };
  const toggle = (source: string, hook: NonNullable<MountNotulaBlockOptions['onPlay']>) => {
    const isPlaying = playing;
    const session = stop();
    if (session !== sessionId) return;
    show(!isPlaying);
    const setPlaying = (active: boolean) => {
      if (session !== sessionId) return;
      if (active) show(true);
      else stop();
    };
    const accept = (result: void | (() => void)) => {
      if (typeof result !== 'function') return;
      if (session === sessionId && playing) cleanup = result;
      else dispose(result);
    };
    try {
      const result = hook({ source, isPlaying, setPlaying });
      if (typeof result === 'function') accept(result);
      else void result?.then(accept, () => setPlaying(false));
    } catch {
      setPlaying(false);
    }
  };
  return { stop, toggle };
}

function renderSize(width: number, override?: number) {
  const widthBucket = Math.max(16, Math.floor(width / 16) * 16);
  const responsive = widthBucket < 440 ? 8 : widthBucket <= 720 ? 9.2 : 10;
  const pxPerSp = override !== undefined && Number.isFinite(override) ? Math.min(200, Math.max(7, override)) : responsive;
  return { pxPerSp, maxWidth: Math.max(16, widthBucket / pxPerSp - 3) };
}

function scoreRenderer(doc: Document, viewport: HTMLElement) {
  let cachedSource: string | undefined;
  let ir: ScoreIR | undefined;
  let attempted: { source: string; pxPerSp: number; maxWidth: number; streaming: boolean } | undefined;
  let height = 0;
  const paint = (source: string, width: number, override?: number, streaming = false): number => {
    const { pxPerSp, maxWidth } = renderSize(width, override);
    if (attempted?.source === source && attempted.pxPerSp === pxPerSp && attempted.maxWidth === maxWidth &&
        attempted.streaming === streaming) return height;
    let nextHeight = 0;
    let svg: Element | undefined;
    if (source) {
      try {
        const settings = { pxPerSp, maxWidth, color: 'currentColor' };
        let markup: string | undefined;
        if (cachedSource !== source) {
          cachedSource = source;
          ir = undefined;
          const compiled = compile(source, settings);
          if (!compiled.diagnostics.some(d => d.severity === 'error') && compiled.ir.staves.some(
            staff => staff.measures.some(measure => measure.events.length > 0),
          )) {
            ir = compiled.ir;
            markup = compiled.svg;
          }
        }
        if (ir) {
          markup ??= emitSvg(layoutScore(ir, settings), settings);
          const Parser = doc.defaultView?.DOMParser ?? DOMParser;
          const parsed = new Parser().parseFromString(markup, 'image/svg+xml').documentElement;
          if (parsed?.localName === 'svg' && parsed.namespaceURI === 'http://www.w3.org/2000/svg') {
            nextHeight = Number(parsed.getAttribute('height'));
            if (nextHeight > 0) svg = doc.importNode(parsed, true);
          }
        }
      } catch { /* The stage can show the original source when rendering fails. */ }
    }
    // A rejected streaming prefix leaves the displayed score and its height intact.
    if (svg || !source || !streaming) {
      viewport.replaceChildren(...(svg ? [svg] : []));
      height = svg ? nextHeight : 0;
    }
    attempted = { source, pxPerSp, maxWidth, streaming };
    return height;
  };
  return { paint, clear: () => { cachedSource = ir = attempted = undefined; } };
}

function stagePresentation(view: ReturnType<typeof createBlock>) {
  let maximumHeight = 0;
  return (height: number, source: string, options: MountNotulaBlockOptions, showSource: boolean, expanded: boolean) => {
    const limit = Math.max(0, options.maxCollapsedHeight ?? 420);
    const collapsible = height > limit;
    const collapsed = collapsible && !expanded;
    view._score.hidden = showSource || !height;
    view._score.toggleAttribute('data-collapsed', collapsed);
    view._viewport.style.maxHeight = collapsed ? `${limit}px` : '';
    view._expand.hidden = !collapsible;
    view._expand.textContent = expanded ? 'Collapse score' : 'Expand score';
    view._expand.setAttribute('aria-expanded', String(expanded));
    view._pre.hidden = !showSource && (!!height || !!options.streaming);
    if (!view._pre.hidden) view._code.textContent = source;
    view._placeholder.hidden = showSource || !!height || !options.streaming;
    view._toggle.setAttribute('aria-label', showSource ? 'Show score' : 'Show source');
    view._toggle.setAttribute('aria-pressed', String(showSource));
    maximumHeight = options.streaming ? Math.max(maximumHeight, collapsed ? limit : height, view._stage.offsetHeight) : 0;
    view._stage.style.minHeight = maximumHeight ? `${maximumHeight}px` : '';
  };
}

export function mountNotulaBlock(
  container: HTMLElement,
  initialSource: string,
  options: MountNotulaBlockOptions = {},
): NotulaBlockHandle {
  while (mounts.has(container)) {
    const previous = mounts.get(container);
    mounts.delete(container);
    previous?.();
  }
  const doc = container.ownerDocument;
  const view = createBlock(doc);
  const renderer = scoreRenderer(doc, view._viewport);
  const showStage = stagePresentation(view);
  const player = playback(view._play);
  let source = initialSource;
  let renderable = '';
  let width = container.clientWidth || 600;
  let expanded = false;
  let showSource = false;
  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const present = () => {
    showStage(renderer.paint(renderable, width, options.pxPerSp, options.streaming), source, options, showSource, expanded);
  };
  const configure = () => {
    view._root.dataset.theme = options.theme ?? 'auto';
    view._notice.textContent = options.notice ?? '';
    view._notice.hidden = !options.notice?.trim();
    if (options.onPlay) view._pill.prepend(view._play);
    else view._play.remove();
  };
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (options.streaming) {
      const prefix = extractCompletedPrefix(source);
      if (!prefix.holdWholeBlock) renderable = prefix.renderable;
    } else {
      renderable = source;
    }
    present();
  };
  const listeners = [
    guardedClick(view._play, () => { if (options.onPlay) player.toggle(source, options.onPlay); }),
    guardedClick(view._toggle, () => { showSource = !showSource; present(); }),
    guardedClick(view._expand, () => { expanded = !expanded; present(); }),
  ];
  const Observer = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
  const observer = Observer && new Observer(entries => {
    const nextWidth = entries.find(entry => entry.target === container)?.contentRect.width;
    if (destroyed || !nextWidth || !(nextWidth > 0)) return;
    const previous = renderSize(width, options.pxPerSp);
    const next = renderSize(nextWidth, options.pxPerSp);
    width = nextWidth;
    if (previous.maxWidth !== next.maxWidth || previous.pxPerSp !== next.pxPerSp) present();
  });
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    observer?.disconnect();
    clearTimeout(timer);
    renderer.clear();
    mounts.delete(container);
    for (const remove of listeners) remove();
    view._root.remove();
    player.stop();
  };
  const update: NotulaBlockHandle['update'] = (nextSource, changes) => {
    if (destroyed) return;
    if (changes) {
      const previousHook = options.onPlay;
      options = { ...options, ...changes };
      if (options.onPlay !== previousHook) player.stop();
      if (destroyed) return;
      configure();
    }
    source = nextSource;
    if (!options.streaming) flush();
    else {
      if (showSource) view._code.textContent = source;
      timer ??= setTimeout(flush, options.coalesceMs ?? 150);
    }
  };
  mounts.set(container, destroy);
  container.append(view._root);
  configure();
  flush();
  observer?.observe(container);
  return { update, destroy };
}
