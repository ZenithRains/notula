import { fromLilypond } from '../lilypond/index.js';
import { mountNotulaBlock, type MountNotulaBlockOptions, type NotulaBlockHandle } from './mount.js';

const defaultTag = 'notula-score';
const HTMLElementBase = typeof HTMLElement === 'undefined' ? class {} as typeof HTMLElement : HTMLElement;

function readInitialSource(element: HTMLElement): string {
  const script = Array.from(element.children).find(child =>
    child.localName === 'script' && child.getAttribute('type')?.toLowerCase() === 'text/plain',
  );
  if (script) return script.textContent ?? '';
  return Array.from(element.childNodes, node => node.nodeType === 3 ? node.textContent ?? '' : '').join('');
}

export class NotulaScoreElement extends HTMLElementBase {
  static readonly observedAttributes = ['lang', 'theme', 'streaming', 'source', 'px-per-sp'];

  private initialSource = '';
  private container?: HTMLDivElement;
  private handle?: NotulaBlockHandle;

  connectedCallback(): void {
    const doc = this.ownerDocument;
    // A parser-created element can connect before its source or fallback children arrive.
    if (!this.container && !this.hasChildNodes() && doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', this.initialize, { once: true });
    } else {
      this.initialize();
    }
  }

  disconnectedCallback(): void {
    this.ownerDocument.removeEventListener('DOMContentLoaded', this.initialize);
    this.handle?.destroy();
    this.handle = undefined;
  }

  attributeChangedCallback(_name: string, previous: string | null, next: string | null): void {
    if (previous !== next && this.isConnected && this.container) this.render(this.container);
  }

  private initialize = () => {
    if (!this.isConnected) return;
    if (!this.container) {
      this.initialSource = readInitialSource(this);
      this.container = this.ownerDocument.createElement('div');
      this.replaceChildren(this.container);
    }
    this.render(this.container);
  };

  private render(container: HTMLDivElement): void {
    const rawSource = this.getAttribute('source') ?? this.initialSource;
    const lang = this.getAttribute('lang')?.toLowerCase();
    const theme = this.getAttribute('theme');
    const scale = this.getAttribute('px-per-sp')?.trim();
    const options: MountNotulaBlockOptions = {
      theme: theme === 'light' || theme === 'dark' ? theme : 'auto',
      streaming: this.hasAttribute('streaming'),
      pxPerSp: scale ? Number(scale) : undefined,
      notice: undefined,
    };
    let source = rawSource;
    if (lang === 'lilypond' || lang === 'ly') {
      const imported = fromLilypond(rawSource);
      if (!imported.ok) {
        this.handle?.destroy();
        this.handle = undefined;
        const pre = this.ownerDocument.createElement('pre');
        pre.style.whiteSpace = 'pre-wrap';
        pre.style.overflowWrap = 'anywhere';
        const code = this.ownerDocument.createElement('code');
        code.textContent = rawSource;
        pre.append(code);
        container.replaceChildren(pre);
        return;
      }
      source = imported.source;
      if (imported.omitted.length) options.notice = `Omitted: ${imported.omitted.join(', ')}`;
    }
    if (this.handle) {
      this.handle.update(source, options);
    } else {
      container.replaceChildren();
      this.handle = mountNotulaBlock(container, source, options);
    }
  }
}

export function defineNotulaScoreElement(tagName = defaultTag): typeof NotulaScoreElement {
  if (typeof customElements === 'undefined' || typeof HTMLElement === 'undefined') return NotulaScoreElement;
  const existing = customElements.get(tagName);
  if (existing) return existing as typeof NotulaScoreElement;
  const constructor = tagName === defaultTag ? NotulaScoreElement : class extends NotulaScoreElement {};
  customElements.define(tagName, constructor);
  return constructor;
}

if (typeof customElements !== 'undefined' && typeof HTMLElement !== 'undefined') defineNotulaScoreElement();
