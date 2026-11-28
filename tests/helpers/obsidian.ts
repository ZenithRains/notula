import { expect } from 'vitest';
import type { ObsidianChildLike, ObsidianMarkdownContextLike } from '../../src/integrations/obsidian.js';

export class MockMarkdownRenderChild implements ObsidianChildLike {
  private loaded = false;
  private readonly callbacks: Array<() => void> = [];
  private readonly children = new Set<ObsidianChildLike>();
  unloadCount = 0;

  constructor(readonly containerEl: HTMLElement) {}

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.onload();
    for (const child of this.children) child.load();
  }

  onload(): void {}

  unload(): void {
    if (!this.loaded) return;
    this.loaded = false;
    this.onunload();
    for (const cb of this.callbacks.splice(0)) cb();
    for (const child of this.children) child.unload();
    this.children.clear();
  }

  onunload(): void {
    this.unloadCount += 1;
  }

  register(cb: () => void): void {
    this.callbacks.push(cb);
  }

  addChild<C>(child: C): C {
    const component = child as ObsidianChildLike;
    this.children.add(component);
    if (this.loaded) component.load();
    return child;
  }

  removeChild<C>(child: C): C {
    const component = child as ObsidianChildLike;
    if (this.children.delete(component) && this.loaded) component.unload();
    return child;
  }
}

export function mockMarkdownContext(
  containerEl: unknown,
  children: ObsidianChildLike[]
): ObsidianMarkdownContextLike {
  return {
    addChild(child) {
      expect(typeof child.load).toBe('function');
      expect(typeof child.unload).toBe('function');
      expect(child.containerEl).toBe(containerEl);
      child.load();
      children.push(child);
    },
  };
}
