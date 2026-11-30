// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { defineNotulaScoreElement, NotulaScoreElement } from '../src/integrations/element.js';

function mountScore(source: string, attributes: Record<string, string> = {}): HTMLElement {
  const score = document.createElement('notula-score');
  score.textContent = source;
  for (const [name, value] of Object.entries(attributes)) score.setAttribute(name, value);
  document.body.append(score);
  return score;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('auto-registers and renders Notula text with no configuration', () => {
  const score = mountScore("c'4 e' g' c'' |.");
  expect(score).toBeInstanceOf(NotulaScoreElement);
  expect(score.querySelector('svg')?.namespaceURI).toBe('http://www.w3.org/2000/svg');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(4);
  expect(score.querySelector('.notula-chat')?.getAttribute('data-theme')).toBe('auto');
  expect(score.shadowRoot).toBeNull();
});

it('renders a Tier A LilyPond snippet with case-insensitive language matching', () => {
  const score = mountScore(String.raw`\relative c' { c4 d e f \bar "|." }`, { lang: 'LiLyPoNd' });
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(4);
  expect(score.querySelector<HTMLElement>('.notula-chat-notice')?.hidden).toBe(true);
});

it('shows Tier B omissions and clears the notice after an update', () => {
  const score = mountScore(String.raw`{ c'2\glissando d'2 }`, { lang: 'LY' });
  const notice = score.querySelector<HTMLElement>('.notula-chat-notice')!;
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(2);
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toBe('Omitted: glissando');

  score.setAttribute('source', "{ e'1 }");
  expect(notice.hidden).toBe(true);
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(1);
});

it('shows a Tier C rejection as lossless text and recovers without using innerHTML', () => {
  const html = vi.spyOn(Element.prototype, 'innerHTML', 'set');
  const raw = '  \\include "external.ly"\n% <img src="x" onerror="alert(1)"> & c\'1\n ';
  const score = mountScore("{ c'1 }", { lang: 'lilypond' });
  expect(score.querySelector('svg')).not.toBeNull();

  score.setAttribute('streaming', '');
  score.setAttribute('source', raw);
  expect(score.querySelector('pre code')?.textContent).toBe(raw);
  expect(score.querySelector('pre')?.hidden).toBe(false);
  expect(score.querySelector('svg, img, [role=status]')).toBeNull();

  score.removeAttribute('streaming');
  score.removeAttribute('source');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(1);
  expect(html).not.toHaveBeenCalled();
});

it('uses an attribute override, then restores the original script source on removal', () => {
  const score = document.createElement('notula-score');
  const script = document.createElement('script');
  script.type = 'text/plain';
  script.textContent = "<c' e' g'>1 |.";
  score.append('ignored direct text', script);
  score.setAttribute('source', 'd1 |.');
  document.body.append(score);
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(1);
  expect(score.contains(script)).toBe(false);

  score.setAttribute('source', 'e2 f2 |.');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(2);
  score.removeAttribute('source');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(3);
});

it('leaves a pre-rendered SVG visible until registered and ignores its text on upgrade', () => {
  const tag = 'notula-score-fallback';
  const score = document.createElement(tag);
  const fallback = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const title = document.createElementNS(fallback.namespaceURI, 'title');
  title.textContent = 'Pre-rendered score';
  fallback.append(title);
  score.append("c'2 ", fallback, "d'2 |.");
  document.body.append(score);
  expect(score.querySelector('svg')).toBe(fallback);

  defineNotulaScoreElement(tag);
  const upgraded = document.querySelector(tag)!;
  expect(upgraded).toBeInstanceOf(NotulaScoreElement);
  expect(upgraded.contains(fallback)).toBe(false);
  expect(upgraded.querySelectorAll('.notula-notehead')).toHaveLength(2);
});

it('captures source children that arrive after connection during document parsing', () => {
  const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
  const score = document.createElement('notula-score');
  document.body.append(score);
  expect(score.hasChildNodes()).toBe(false);
  score.append("c'1 |.");

  readyState.mockReturnValue('interactive');
  document.dispatchEvent(new Event('DOMContentLoaded'));
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(1);
});

it('reacts to theme, scale, and streaming changes', () => {
  vi.useFakeTimers();
  const score = mountScore('c1 |.');
  const root = score.querySelector('.notula-chat')!;
  score.setAttribute('theme', 'dark');
  expect(root.getAttribute('data-theme')).toBe('dark');
  score.setAttribute('theme', 'light');
  expect(root.getAttribute('data-theme')).toBe('light');
  score.removeAttribute('theme');
  expect(root.getAttribute('data-theme')).toBe('auto');

  const height = () => Number(score.querySelector('svg')?.getAttribute('height'));
  const initialHeight = height();
  score.setAttribute('px-per-sp', '20');
  expect(height()).toBeGreaterThan(initialHeight);
  score.removeAttribute('px-per-sp');
  expect(height()).toBe(initialHeight);

  score.setAttribute('streaming', 'false');
  score.setAttribute('source', 'c1 | d1');
  vi.advanceTimersByTime(150);
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(1);
  score.removeAttribute('streaming');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(2);
});

it('cancels pending work on disconnect and remounts with the preserved source', () => {
  vi.useFakeTimers();
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    observe = observe;
    disconnect = disconnect;
  });
  const score = mountScore('c2 d2 |.', { streaming: '' });
  const oldRoot = score.querySelector('.notula-chat');
  score.setAttribute('source', 'e1 |.');
  expect(vi.getTimerCount()).toBe(1);

  score.remove();
  expect(score.contains(oldRoot)).toBe(false);
  expect(disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  score.removeAttribute('source');
  score.setAttribute('theme', 'dark');

  document.body.append(score);
  expect(observe).toHaveBeenCalledTimes(2);
  expect(score.querySelectorAll('.notula-chat')).toHaveLength(1);
  expect(score.querySelector('.notula-chat')?.getAttribute('data-theme')).toBe('dark');
  expect(score.querySelectorAll('.notula-notehead')).toHaveLength(2);
});

it('defines the default and custom tags idempotently', () => {
  const define = vi.spyOn(customElements, 'define');
  expect(defineNotulaScoreElement()).toBe(NotulaScoreElement);
  expect(define).not.toHaveBeenCalled();
  const tag = 'notula-score-alias';
  const alias = defineNotulaScoreElement(tag);
  expect(defineNotulaScoreElement(tag)).toBe(alias);
  expect(customElements.get(tag)).toBe(alias);
  expect(document.createElement(tag)).toBeInstanceOf(NotulaScoreElement);
  expect(define).toHaveBeenCalledOnce();
});
