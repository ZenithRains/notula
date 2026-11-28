import { expect, vi } from 'vitest';
import type {
  NotulaObsidianSettings,
  ObsidianChildLike,
  ObsidianMarkdownContextLike,
  ObsidianPluginLike,
} from '../../src/integrations/obsidian.js';

export class MockSettingsTab {
  readonly containerEl = document.createElement('div');
  display(): void {}
}

export class MockSetting {
  readonly options = new Map<string, string>();
  name = '';
  description = '';
  value = '';
  change?: (value: string) => void | Promise<void>;

  constructor(readonly containerEl: HTMLElement) {
    const rows = settingsRows.get(containerEl) ?? [];
    rows.push(this);
    settingsRows.set(containerEl, rows);
  }

  setName(name: string): this {
    this.name = name;
    return this;
  }

  setDesc(description: string): this {
    this.description = description;
    return this;
  }

  addDropdown(cb: (dropdown: MockSetting) => void): this {
    cb(this);
    return this;
  }

  addOption(value: string, label: string): void {
    this.options.set(value, label);
  }

  setValue(value: string): void {
    this.value = value;
  }

  onChange(cb: (value: string) => void | Promise<void>): void {
    this.change = cb;
  }
}

export const settingsRows = new WeakMap<HTMLElement, MockSetting[]>();

export class MockObsidianPlugin implements ObsidianPluginLike {
  readonly app = {};
  readonly codeProcessors = new Map<string, Parameters<ObsidianPluginLike['registerMarkdownCodeBlockProcessor']>[1]>();
  readonly postProcessors: Array<Parameters<ObsidianPluginLike['registerMarkdownPostProcessor']>[0]> = [];
  readonly postProcessorOrders: number[] = [];
  readonly settingsTabs: MockSettingsTab[] = [];
  readonly savedData: NotulaObsidianSettings[] = [];
  data: unknown;

  registerMarkdownCodeBlockProcessor(
    language: string, handler: Parameters<ObsidianPluginLike['registerMarkdownCodeBlockProcessor']>[1]
  ): void {
    this.codeProcessors.set(language, handler);
  }

  registerMarkdownPostProcessor(
    handler: Parameters<ObsidianPluginLike['registerMarkdownPostProcessor']>[0],
    sortOrder = 0,
  ): void {
    this.postProcessors.push(handler);
    this.postProcessorOrders.push(sortOrder);
  }

  addSettingTab(tab: MockSettingsTab): void {
    this.settingsTabs.push(tab);
  }

  async loadData(): Promise<unknown> {
    return this.data;
  }

  async saveData(settings: NotulaObsidianSettings): Promise<void> {
    this.savedData.push(settings);
  }

  register(_cb: () => void): void {}
  onload(): void | Promise<void> {}
  onunload(): void {}
}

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

export const mockObsidianModule = {
  Plugin: MockObsidianPlugin,
  MarkdownRenderChild: MockMarkdownRenderChild,
  PluginSettingTab: MockSettingsTab,
  Setting: MockSetting,
};

export function mockObsidianAudio(initialState: AudioContextState = 'running') {
  const param = () => ({
    value: 0,
    cancelScheduledValues() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
    setTargetAtTime() {},
    setValueAtTime() {},
  });
  const node = () => ({ connect() {}, disconnect() {} });
  const contexts: MockAudioContext[] = [];
  const synth = vi.fn(() => ({ ...node(), frequency: param(), start() {}, stop() {} }));
  class MockAudioContext {
    state: AudioContextState = initialState;
    currentTime = 1;
    destination = node();
    createGain = () => ({ ...node(), gain: param() });
    createBiquadFilter = () => ({ ...node(), frequency: param() });
    createDynamicsCompressor = () => ({ ...node(), threshold: param(), ratio: param() });
    createStereoPanner = () => ({ ...node(), pan: param() });
    createOscillator = synth;
    resume = vi.fn(async () => { this.state = 'running'; });
    close = vi.fn(async () => { this.state = 'closed'; });

    constructor() { contexts.push(this); }
  }
  vi.stubGlobal('window', { AudioContext: MockAudioContext });
  return { contexts, synth };
}
