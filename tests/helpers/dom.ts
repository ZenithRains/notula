import type { SvgElementNode } from '../../src/svg/emitter.js';

export const SVG_NS = 'http://www.w3.org/2000/svg';
const HTML_NS = 'http://www.w3.org/1999/xhtml';
type Listener = (event?: Record<string, unknown>) => unknown;

export class MockElement {
  readonly attrs = new Map<string, string>();
  readonly children: MockElement[] = [];
  readonly listeners: Record<string, Listener[]> = {};
  parentElement: MockElement | null = null;
  ownerDocument?: unknown;
  hidden = false;
  disabled = false;
  value = '';
  type = '';
  private text: string;

  constructor(
    readonly tagName = 'div',
    public className = '',
    text = '',
    public clientWidth = 600,
    readonly namespaceURI: string | null = HTML_NS,
  ) {
    this.text = text;
  }

  readonly classList = {
    add: (token: string) => {
      if (!this.classList.contains(token)) this.className = (this.className + ' ' + token).trim();
    },
    remove: (token: string) => {
      this.className = this.className.split(/\s+/).filter(part => part !== token).join(' ');
    },
    contains: (token: string) => this.className.split(/\s+/).includes(token),
  };

  get textContent(): string {
    return this.text + this.children.map(child => child.textContent).join('');
  }

  set textContent(value: string) {
    this.replaceChildren();
    this.text = value;
  }

  appendChild(child: MockElement): MockElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  replaceChildren(): void {
    for (const child of this.children) child.parentElement = null;
    this.children.length = 0;
    this.text = '';
  }

  replaceWith(next: MockElement): void {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings[siblings.indexOf(this)] = next;
    next.parentElement = this.parentElement;
    this.parentElement = null;
  }

  remove(): void {
    if (!this.parentElement) return;
    const siblings = this.parentElement.children;
    siblings.splice(siblings.indexOf(this), 1);
    this.parentElement = null;
  }

  empty(): void { this.replaceChildren(); }
  setAttribute(key: string, value: string): void {
    this.attrs.set(key, value);
    if (key === 'class') this.className = value;
  }
  getAttribute(key: string): string | null { return this.attrs.get(key) ?? null; }

  addEventListener(type: string, listener: Listener): void {
    (this.listeners[type] ??= []).push(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners[type] = this.listeners[type]?.filter(fn => fn !== listener) ?? [];
  }
  fire(type: string, event: Record<string, unknown> = {}): unknown {
    return this.listeners[type]?.[0]?.(event);
  }

  matches(selector: string): boolean {
    switch (selector) {
      case 'pre > code.language-notula':
        return this.tagName === 'code' && this.classList.contains('language-notula') && this.parentElement?.tagName === 'pre';
      case '[data-notula-rendered="1"]': return this.attrs.get('data-notula-rendered') === '1';
      case '[data-event-id]': return this.attrs.has('data-event-id');
      case '.notula-notehead[data-event-id]':
        return this.classList.contains('notula-notehead') && this.attrs.has('data-event-id');
      default: return selector.startsWith('.') ? this.classList.contains(selector.slice(1)) : this.tagName === selector;
    }
  }

  closest(selectors: string): MockElement | null {
    return selectors.split(', ').some(selector => this.matches(selector))
      ? this : this.parentElement?.closest(selectors) ?? null;
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.children.flatMap(child => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
}

export function mockDocument() {
  return {
    createElement: (tag: string) => new MockElement(tag),
    createElementNS: (namespace: string, tag: string) => new MockElement(tag, '', '', 0, namespace),
    createTextNode: (text: string) => new MockElement('#text', '', text, 0, null),
  };
}

export function mockResizeObserver() {
  const instances: Observer[] = [];
  class Observer {
    readonly observed = new Set<MockElement>();
    readonly unobserved: MockElement[] = [];

    constructor(private readonly callback: (entries: { target: MockElement; contentRect: { width: number } }[]) => void) {
      instances.push(this);
    }

    observe(target: MockElement): void { this.observed.add(target); }

    unobserve(target: MockElement): void {
      this.observed.delete(target);
      this.unobserved.push(target);
    }

    notify(targets: Iterable<MockElement>, reportedWidth?: number): void {
      this.callback(Array.from(targets, target => ({ target, contentRect: { width: reportedWidth ?? target.clientWidth } })));
    }
  }
  return { Observer, instances };
}

export function readSvgTree(el: MockElement): SvgElementNode {
  return {
    tagName: el.tagName,
    attrs: Object.fromEntries(el.attrs),
    children: el.children.map(child => child.tagName === '#text' ? child.textContent : readSvgTree(child)),
  };
}
