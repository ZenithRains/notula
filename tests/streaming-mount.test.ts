// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as core from '../src/index.js';
import {
  extractCompletedPrefix, mountNotulaBlock, type MountNotulaBlockOptions, type MountNotulaPlayContext, type NotulaBlockHandle,
} from '../src/integrations/index.js';

describe('extractCompletedPrefix', () => {
  it.each([
    ['c1 | d1 :| e1 |.', 3],
    [String.raw`\relative c' { |: c1 | d1 :| e1 || f1 |. }`, 4],
    ['{ { c1 | } d1 || e1 |. }', 3],
  ] as const)('replays single staff prefixes of %s', (source, measures) => {
    let renderedMeasures = 0;
    for (let i = 0; i <= source.length; i++) {
      const result = extractCompletedPrefix(source.slice(0, i));
      expect(result.holdWholeBlock).toBe(false);
      expect(result.completedMeasures).toBeGreaterThanOrEqual(renderedMeasures);
      renderedMeasures = result.completedMeasures;
      if (result.renderable) {
        const compiled = core.compile(result.renderable);
        expect(compiled.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(compiled.ir.measures).toHaveLength(renderedMeasures);
      }
    }
    expect(extractCompletedPrefix(source)).toMatchObject({ completedMeasures: measures, hasPendingTail: false });
  });

  it.each([
    '<d f |',
    String.raw`\tuplet 3/2 { d8 e f |`,
    String.raw`\grace { d16 |`,
    '%{ fake | } \\grandStaff',
    String.raw`d4^"escaped \" | }`,
    '<< { d1 | }',
  ])('keeps the last measure while scanning a pending %s', tail => {
    const head = String.raw`\relative { c1 |`;
    for (let i = 0; i <= tail.length; i++) {
      expect(extractCompletedPrefix(`${head} ${tail.slice(0, i)}`)).toEqual({
        renderable: `${head} }`, completedMeasures: 1, hasPendingTail: true, holdWholeBlock: false,
      });
    }
  });

  it('skips false barlines and group markers and keeps native relative wrappers', () => {
    const source = String.raw`\relative c' { %{ \grandStaff { | %} c1^"text \" | }" | % << | \staff
      \grace { d16 } <c e g>1 || d`;
    const result = extractCompletedPrefix(source);
    expect(result).toMatchObject({ completedMeasures: 2, hasPendingTail: true, holdWholeBlock: false });
    expect(result.renderable.endsWith('<c e g>1 || }')).toBe(true);
    expect(core.compile(result.renderable).diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    expect(extractCompletedPrefix(String.raw`c1 | \tuplet 3/2 { d8 e f | } g`)).toMatchObject({
      renderable: 'c1 |', completedMeasures: 1,
    });
  });

  it.each(['|', '||', '|.', ':|', '|:', ':|:'])('recognizes the quoted barline %s only after its closing quote', bar => {
    const boundary = `c1 \\bar "${bar}"`;
    const prefix = String.raw`\relative { ` + boundary;
    expect(extractCompletedPrefix(prefix.slice(0, -1))).toMatchObject({ renderable: '', completedMeasures: 0 });
    const result = extractCompletedPrefix(`${prefix} d`);
    expect(result).toMatchObject({ renderable: `${prefix} }`, completedMeasures: 1, hasPendingTail: true });
    expect(core.compile(result.renderable).diagnostics.filter(d => d.severity === 'error')).toEqual([]);
  });

  it.each(['^', '_', '-'])('skips a barline after a dangling %s across whitespace and comments', op => {
    for (const bar of ['|', String.raw`\bar "|"`]) {
      expect(extractCompletedPrefix(`c1 | d1${op} % comment\n ${bar}`)).toEqual({
        renderable: 'c1 |', completedMeasures: 1, hasPendingTail: true, holdWholeBlock: false,
      });
    }
  });

  it('checkpoints complete tenuto and marcato postfixes', () => {
    const source = String.raw`c1-- | d1_^ \bar "||"`;
    expect(extractCompletedPrefix(source)).toMatchObject({ renderable: source, completedMeasures: 2 });
    expect(extractCompletedPrefix(String.raw`c1 \bar "unsupported"`)).toMatchObject({ renderable: '', completedMeasures: 0 });
  });

  it('accepts a closed outer block and waits for an ordinary trailing measure', () => {
    expect(extractCompletedPrefix('   ')).toEqual({
      renderable: '', completedMeasures: 0, hasPendingTail: false, holdWholeBlock: false,
    });
    for (const source of [
      'c1', '|: c1', String.raw`\relative { c1`, String.raw`\tuplet 3/2 { c8 d e }`,
      String.raw`\key d \major |:`, String.raw`c4 \time C|`,
    ]) {
      expect(extractCompletedPrefix(source)).toEqual({
        renderable: '', completedMeasures: 0, hasPendingTail: true, holdWholeBlock: false,
      });
    }
    expect(extractCompletedPrefix(String.raw`\relative { c1 }`)).toEqual({
      renderable: String.raw`\relative { c1 }`, completedMeasures: 1, hasPendingTail: false, holdWholeBlock: false,
    });
  });

  it.each([
    [String.raw`\grandStaff { \staff { c1 | d1 |. } \staff { e1 | f1 |. } }`, '\\grandStaff'],
    [String.raw`\grandStaff << \staff { c1 | d1 |. } \staff { e1 | f1 |. } >>`, '\\grandStaff'],
    [String.raw`\staff { c1 | d1 |. } \staff { e1 | f1 |. }`, String.raw`\staff { c1 | d1 |. } \staff`],
  ])('holds an incomplete multi-staff score %s', (source, recognized) => {
    for (let i = recognized.length; i < source.length; i++) {
      expect(extractCompletedPrefix(source.slice(0, i))).toEqual({
        renderable: '', completedMeasures: 0, hasPendingTail: true, holdWholeBlock: true,
      });
    }
    expect(extractCompletedPrefix(source)).toEqual({
      renderable: source, completedMeasures: 2, hasPendingTail: false, holdWholeBlock: false,
    });
    expect(core.compile(source).diagnostics.filter(d => d.severity === 'error')).toEqual([]);
  });

  it.each(['PianoStaff', 'GrandStaff'])('recognizes a pending new %s group', name => {
    const source = `\\new %{ instruction %} ${name} << { c1 | }`;
    expect(extractCompletedPrefix(source)).toMatchObject({ renderable: '', holdWholeBlock: true });
    expect(extractCompletedPrefix(`${source} >>`)).toMatchObject({ holdWholeBlock: false, hasPendingTail: false });
  });
});

class Observer {
  static instances: Observer[] = [];
  target?: Element;
  observe = vi.fn((target: Element) => { this.target = target; });
  disconnect = vi.fn();

  constructor(private readonly callback: ResizeObserverCallback) {
    Observer.instances.push(this);
  }

  resize(width: number) {
    const entry = { target: this.target, contentRect: { width } } as ResizeObserverEntry;
    this.callback([entry], this as unknown as ResizeObserver);
  }
}

const tallScore = `${'c1 | \\break\n'.repeat(12)}d1 |.`;
const handles: NotulaBlockHandle[] = [];
const mount: typeof mountNotulaBlock = (...args) => {
  const handle = mountNotulaBlock(...args);
  handles.push(handle);
  return handle;
};

function fixture(width = 600, connected = true, doc = document) {
  const element = doc.createElement('div');
  Object.defineProperty(element, 'clientWidth', { value: width });
  if (connected) doc.body.append(element);
  return element;
}

function button(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).find(
    control => (control.getAttribute('aria-label') ?? control.textContent) === label,
  )!;
}

afterEach(() => {
  for (const handle of handles.splice(0)) handle.destroy();
  Observer.instances.length = 0;
  document.body.replaceChildren();
  document.querySelector('style[data-notula-block-style]')?.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('mountNotulaBlock', () => {
  it('cleans up StrictMode remounts and detached or already destroyed blocks', () => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', Observer);
    const container = fixture(0, false);
    const sibling = document.createElement('p');
    container.append(sibling);
    const cleanup = vi.fn();
    const onPlay = vi.fn(() => cleanup);
    const first = mount(container, 'c1 |', { streaming: true, onPlay });
    const oldPlay = button(container, 'Play score');
    oldPlay.click();
    first.update('c1 | d1 |');
    expect(vi.getTimerCount()).toBe(1);

    const second = mount(container, 'e1 |.');
    expect(cleanup).toHaveBeenCalledOnce();
    expect(container.children).toHaveLength(2);
    expect(container.querySelectorAll('.notula-chat')).toHaveLength(1);
    expect(container.querySelector('svg')?.ownerDocument).toBe(document);
    expect(document.querySelectorAll('style[data-notula-block-style]')).toHaveLength(1);
    expect(Observer.instances[0]!.disconnect).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    oldPlay.click();
    first.update('f1 |.', { streaming: true });
    first.destroy();
    Observer.instances[0]!.resize(320);
    expect(onPlay).toHaveBeenCalledOnce();
    expect(container.querySelectorAll('.notula-chat')).toHaveLength(1);
    second.destroy();
    second.destroy();
    expect(Observer.instances[1]!.disconnect).toHaveBeenCalledOnce();
    expect(Array.from(container.children)).toEqual([sibling]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drains mounts created re-entrantly by playback cleanup before attaching the replacement', () => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', Observer);
    const container = fixture();
    const nestedCleanup = vi.fn(() => { mount(container, 'e1 |'); });
    mount(container, 'c1 |', { onPlay: () => () => {
      const nested = mount(container, 'd1 |', { streaming: true, onPlay: () => nestedCleanup });
      button(container, 'Play score').click();
      nested.update('d1 | e1 |');
    } });
    button(container, 'Play score').click();

    const replacement = mount(container, 'f1 |');
    expect(nestedCleanup).toHaveBeenCalledOnce();
    expect(container.querySelectorAll('.notula-chat')).toHaveLength(1);
    expect(container.querySelectorAll('svg')).toHaveLength(1);
    expect(Observer.instances.map(observer => observer.disconnect.mock.calls.length)).toEqual([1, 1, 1, 0]);
    expect(vi.getTimerCount()).toBe(0);
    button(container, 'Show source').click();
    expect(container.querySelector('code')?.textContent).toBe('f1 |');
    replacement.destroy();
    expect(container.children).toHaveLength(0);
    expect(Observer.instances[3]!.disconnect).toHaveBeenCalledOnce();
  });

  it('coalesces updates, waits quietly for completed measures, and releases the streaming height', () => {
    vi.useFakeTimers();
    const compile = vi.spyOn(core, 'compile');
    const container = fixture();
    const handle = mount(container, String.raw`\grandStaff { \staff { c1 | }`, { streaming: true });
    const stage = container.querySelector<HTMLElement>('.notula-chat-stage')!;
    const placeholder = stage.querySelector<HTMLElement>('[role=status]')!;
    expect(placeholder.hidden).toBe(false);
    expect(compile).not.toHaveBeenCalled();
    handle.update('c1 |');
    vi.advanceTimersByTime(100);
    handle.update(tallScore);
    vi.advanceTimersByTime(49);
    expect(stage.querySelector('svg')).toBeNull();
    vi.advanceTimersByTime(1);
    expect(compile).toHaveBeenCalledOnce();
    expect(placeholder.hidden).toBe(true);
    expect(Number(stage.querySelector('svg')?.getAttribute('height'))).toBeGreaterThan(420);
    expect(stage.style.minHeight).toBe('420px');

    handle.update('c1 | d');
    vi.advanceTimersByTime(150);
    expect(Number(stage.querySelector('svg')?.getAttribute('height'))).toBeLessThan(420);
    expect(stage.style.minHeight).toBe('420px');
    handle.update('<c e');
    vi.advanceTimersByTime(150);
    expect(placeholder.hidden).toBe(false);
    expect(stage.style.minHeight).toBe('420px');
    handle.update('c1 |', { streaming: false });
    expect(stage.style.minHeight).toBe('');
    expect(placeholder.hidden).toBe(true);
    expect(compile).toHaveBeenCalledTimes(2);
  });

  it('keeps the visible SVG while a second staff is incomplete', () => {
    vi.useFakeTimers();
    const container = fixture();
    const firstStaff = String.raw`\staff { c4 d e f | }`;
    const pending = String.raw`${firstStaff} \staff {`;
    expect(extractCompletedPrefix(pending).holdWholeBlock).toBe(true);
    const handle = mount(container, firstStaff, { streaming: true });
    const score = container.querySelector<HTMLElement>('.notula-chat-score')!;
    const previous = score.querySelector('svg');
    expect(Number(previous?.getAttribute('height'))).toBeGreaterThan(0);

    handle.update(pending);
    vi.advanceTimersByTime(150);

    expect(score.querySelector('svg')).toBe(previous);
    expect(score.hidden).toBe(false);
    expect(container.querySelector<HTMLElement>('[role=status]')?.hidden).toBe(true);

    handle.update(`${pending} g4 a b c | }`);
    vi.advanceTimersByTime(150);
    expect(score.querySelectorAll('.notula-notehead')).toHaveLength(8);
  });

  it('keeps the previous SVG when a streaming prefix fails to compile and recovers on the next valid prefix', () => {
    vi.useFakeTimers();
    const container = fixture();
    const invalid = String.raw`c1 | \unknown d1 |`;
    expect(extractCompletedPrefix(invalid).renderable).toBe(invalid);
    expect(core.compile(invalid).diagnostics.some(d => d.severity === 'error')).toBe(true);
    const handle = mount(container, invalid, { streaming: true });
    const placeholder = container.querySelector<HTMLElement>('[role=status]')!;
    expect(placeholder.hidden).toBe(false);

    handle.update('c1 |');
    vi.advanceTimersByTime(150);
    const previous = container.querySelector('svg');
    expect(previous).not.toBeNull();
    handle.update(invalid);
    vi.advanceTimersByTime(150);
    expect(container.querySelector('svg')).toBe(previous);
    expect(placeholder.hidden).toBe(true);

    handle.update('c1 | d1 |');
    vi.advanceTimersByTime(150);
    expect(container.querySelector('svg')).not.toBe(previous);
    expect(placeholder.hidden).toBe(true);
    handle.update(invalid);
    vi.advanceTimersByTime(150);
    handle.update(invalid, { streaming: false });
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('pre')?.hidden).toBe(false);
  });

  it('reflows from cached IR and uses the same scale throughout each width bucket', () => {
    vi.stubGlobal('ResizeObserver', Observer);
    const compile = vi.spyOn(core, 'compile');
    const layout = vi.spyOn(core, 'layoutScore');
    const container = fixture(432);
    const handle = mount(container, 'c1 |.');
    const observer = Observer.instances[0]!;
    const first = container.querySelector('svg');
    const height = () => Number(container.querySelector('svg')?.getAttribute('height'));
    const initialHeight = height();
    observer.resize(439.9);
    expect(container.querySelector('svg')).toBe(first);
    expect(layout).not.toHaveBeenCalled();
    observer.resize(440);
    expect(container.querySelector('svg')).toBe(first);
    observer.resize(448);
    expect(height() / initialHeight).toBeCloseTo(9.2 / 8);
    observer.resize(720);
    expect(height() / initialHeight).toBeCloseTo(9.2 / 8);
    const atThreshold = container.querySelector('svg');
    layout.mockClear();
    for (const width of [720.01, 720, 720.01, 735.99, 720]) observer.resize(width);
    expect(container.querySelector('svg')).toBe(atThreshold);
    expect(layout).not.toHaveBeenCalled();
    observer.resize(736);
    expect(height() / initialHeight).toBeCloseTo(10 / 8);
    handle.update('c1 |.', { pxPerSp: 3 });
    expect(height() / initialHeight).toBeCloseTo(7 / 8);
    expect(layout).toHaveBeenCalledTimes(2);
    expect(compile).toHaveBeenCalledOnce();
  });

  it('caches only the latest IR across source changes', () => {
    const compile = vi.spyOn(core, 'compile');
    const handle = mount(fixture(), 'c1 |');
    handle.update('d1 |');
    handle.update('e1 |');
    handle.update('e1 |', { pxPerSp: 12 });
    handle.update('c1 |');
    expect(compile.mock.calls.map(([source]) => source)).toEqual(['c1 |', 'd1 |', 'e1 |', 'c1 |']);
  });

  it('uses the owner document, toggles source and collapse, and displays a quiet notice', () => {
    const html = vi.spyOn(Element.prototype, 'innerHTML', 'set');
    const doc = document.implementation.createHTMLDocument('Chat');
    const container = fixture(280, true, doc);
    const handle = mount(container, tallScore, { theme: 'dark', notice: 'Imported notation has limited playback.' });
    const root = container.firstElementChild!;
    const viewport = root.querySelector<HTMLElement>('.notula-chat-viewport')!;
    const pre = root.querySelector('pre')!;
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.querySelector('svg')?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(root.querySelector('svg')?.ownerDocument).toBe(doc);
    expect(doc.querySelectorAll('style[data-notula-block-style]')).toHaveLength(1);
    expect(doc.querySelector('style')?.textContent).toMatch(/\.notula-chat-notice\{font-size:11px\}/);
    expect(doc.querySelector('style')?.textContent).toContain('overflow-x:auto');
    expect(viewport.style.maxHeight).toBe('420px');
    expect(root.querySelector('.notula-chat-notice')?.textContent).toBe('Imported notation has limited playback.');
    expect(button(container, 'Play score')).toBeUndefined();
    button(container, 'Expand score').click();
    expect(viewport.style.maxHeight).toBe('');
    button(container, 'Collapse score').click();
    expect(viewport.style.maxHeight).toBe('420px');

    const toggle = button(container, 'Show source');
    expect(toggle.textContent).toBe('</>');
    expect(pre.hidden).toBe(true);
    toggle.click();
    expect(pre.hidden).toBe(false);
    expect(pre.querySelector('code')?.textContent).toBe(tallScore);
    expect(viewport.parentElement?.hidden).toBe(true);
    button(container, 'Show score').click();
    expect(pre.hidden).toBe(true);
    expect(viewport.parentElement?.hidden).toBe(false);

    const raw = 'c1 |\n<img src="x" onerror="alert(1)">\n';
    handle.update(raw, { notice: '' });
    expect(pre.hidden).toBe(false);
    expect(pre.querySelector('code')?.textContent).toBe(raw);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('svg')).toBeNull();
    handle.update(String.raw`\time 2/4`);
    expect(pre.querySelector('code')?.textContent).toBe(String.raw`\time 2/4`);
    expect(html).not.toHaveBeenCalled();
  });

  it.each(['pointerup', 'pointercancel', 'destroy'])('removes temporary document pointer listeners on %s', end => {
    const container = fixture();
    const outside = fixture();
    const handle = mount(container, 'c1 |');
    const toggle = button(container, 'Show source');
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const pointer = (target: Element, type: string, clientX = 10, pointerId = 1) => {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId, clientX, detail: 1 }));
    };
    pointer(toggle, 'pointerdown');
    expect(add.mock.calls.map(([type]) => type)).toEqual(['pointermove', 'pointerup', 'pointercancel']);
    pointer(outside, 'pointerup', 10, 2);
    expect(remove).not.toHaveBeenCalled();
    if (end === 'destroy') handle.destroy();
    else {
      if (end === 'pointerup') {
        pointer(outside, 'pointermove', 19);
        pointer(toggle, 'pointermove');
      }
      pointer(toggle, end);
      pointer(toggle, 'click');
      expect(container.querySelector('pre')?.hidden).toBe(true);
      pointer(toggle, 'pointerdown');
      pointer(toggle, 'pointerup');
      pointer(toggle, 'click');
      expect(container.querySelector('pre')?.hidden).toBe(false);
    }
    expect(remove.mock.calls).toEqual(add.mock.calls);
  });

  it('toggles play through the hook and disposes late async cleanup after destroy', async () => {
    const container = fixture();
    const cleanup = vi.fn();
    const onPlay = vi.fn(({ isPlaying }: MountNotulaPlayContext) => isPlaying ? undefined : cleanup);
    const handle = mount(container, 'c1 |.', { onPlay });
    expect(button(container, 'Play score').textContent).toBe('▶');
    button(container, 'Play score').click();
    expect(onPlay).toHaveBeenLastCalledWith({ source: 'c1 |.', isPlaying: false, setPlaying: expect.any(Function) });
    expect(button(container, 'Stop score').textContent).toBe('■');
    button(container, 'Stop score').click();
    expect(onPlay).toHaveBeenLastCalledWith({ source: 'c1 |.', isPlaying: true, setPlaying: expect.any(Function) });
    expect(cleanup).toHaveBeenCalledOnce();
    expect(button(container, 'Play score').textContent).toBe('▶');

    let resolve!: (fn: () => void) => void;
    const lateCleanup = vi.fn();
    handle.update('c1 |.', { onPlay: () => new Promise(done => { resolve = done; }) });
    button(container, 'Play score').click();
    handle.destroy();
    resolve(lateCleanup);
    await Promise.resolve();
    expect(lateCleanup).toHaveBeenCalledOnce();
  });

  it('disposes a stale async cleanup without changing the newer playback session', async () => {
    const container = fixture();
    const lateCleanup = vi.fn(() => { throw new Error('Host cleanup failed'); });
    const currentCleanup = vi.fn();
    let resolve!: (cleanup: () => void) => void;
    const onPlay = vi.fn<NonNullable<MountNotulaBlockOptions['onPlay']>>()
      .mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce(currentCleanup);
    mount(container, 'c1 |', { onPlay });
    button(container, 'Play score').click();
    button(container, 'Stop score').click();
    button(container, 'Play score').click();

    resolve(lateCleanup);
    await Promise.resolve();
    expect(lateCleanup).toHaveBeenCalledOnce();
    expect(currentCleanup).not.toHaveBeenCalled();
    expect(button(container, 'Stop score').textContent).toBe('■');
    button(container, 'Stop score').click();
    expect(currentCleanup).toHaveBeenCalledOnce();
  });

  it.each(['stop', 'destroy'])('ignores late async playback updates and void resolution after %s', async end => {
    const container = fixture();
    let finish!: () => void;
    const handle = mount(container, 'c1 |', { onPlay: ({ isPlaying, setPlaying }) => {
      if (!isPlaying) return new Promise<void>(resolve => {
        finish = () => { setPlaying(true); resolve(); };
      });
    } });
    const play = button(container, 'Play score');
    play.click();
    if (end === 'stop') play.click();
    else handle.destroy();
    finish();
    await Promise.resolve();
    expect(play.getAttribute('aria-label')).toBe('Play score');
    expect(play.textContent).toBe('▶');
  });
});
