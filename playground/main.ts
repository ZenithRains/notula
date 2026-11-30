import {
  NotulaPlayer,
  analyze,
  attachPlaybackHighlight,
  emitSvg,
  emitSvgTree,
  layoutScore,
  parse,
  render,
  type AudioVoiceBackend,
  type CompileResult,
  type LayoutTree,
  type PlaybackHighlightController,
  type PlaybackTimeline,
  type RenderOptions,
} from '../src/index.js';
import { extractCompletedPrefix, mountNotulaBlock, type MountNotulaPlayContext } from '../src/integrations/index.js';
import { fromLilypond } from '../src/lilypond/index.js';
import { clearElementSafe, mountSvgNode } from '../src/svg/dom.js';
import { createPanoramaScroll } from '../src/integrations/panorama-scroll.js';
import { fantaisieImpromptu, laCampanella, rachmaninoffPrelude } from './classical-presets.js';
import {
  PIANO_SPRITE_TIMEOUT_MS,
  getCachedPianoSpriteBackend,
  loadPianoSpriteBackend,
  prefetchPianoSprite,
} from './piano-sprite.js';

const en = {
  tagline: 'I want my AI to write real sheet music!',
  obsidianPlugin: 'Obsidian Plugin',
  syntax: 'Syntax',
  editorLabel: 'Type a score:',
  presetLabel: 'Score preset',
  scoreLabel: 'Rendered with Notula:',
  speedLabel: 'Playback speed',
  soundLabel: 'Sound engine',
  custom: 'Custom score',
  chopin: 'Chopin Fantaisie-Impromptu',
  liszt: 'Liszt La Campanella',
  rachmaninoff: 'Rachmaninoff Op. 3 No. 2',
  paste: 'Paste',
  play: '▶ Play',
  stop: '■ Stop',
  sampled: 'Grand piano',
  builtin: 'Built-in piano',
  loading: 'Loading piano…',
  fallback: 'Offline fallback',
  layoutLabel: 'Score layout',
  layoutWrap: 'Wrap',
  layoutPanorama: 'Panorama',
  resumeFollow: 'Follow',
  savePng: 'Save PNG',
  chatDemoHeading: 'AI chat streaming preview',
  chatDemoPrompt: 'Write a 4-bar C minor melody with expressive dynamics',
  chatDemoReply: 'Assistant reply',
  chatDemoScore: 'Sheet music',
  chatReplay: '▶ Replay stream',
  chatStopStream: '■ Stop stream',
  chatWaiting: 'Waiting for the first bar…',
  chatPlay: 'Play score',
  chatStop: 'Stop score',
  inlineHeading: 'Sheet music right in your notes, just like math!',
  inlineStart: 'For example: in G major,',
  inlineBetween: 'resolves to tonic, with',
  inlineNoteSep: ',',
  inlineAnd: ', or a motif',
  inlineEnd: '.',
  motifLabel: 'Four notes: C, D, E, G',
  aiLabel: 'Send this to any LLM',
  aiPrompt: 'Write a short Classical or Romantic piano piece in Notula (includes built-in syntax cheat sheet — no web search needed).',
  aiPromptClipboard: [
    'Write a short (4-8 bar) Classical or Romantic piano piece in Notula syntax inside a ```notula code block.',
    'Follow these exact Notula rules (no web search needed):',
    '- Use absolute pitch (do NOT use \\relative): c d e f g a b; sharps end in "is" (fis, cis), flats end in "es" (bes, ees). Always spell accidentals explicitly regardless of \\key.',
    '- Octaves: c\' = C4 (middle C), c\'\' = C5, c = C3, c, = C2.',
    '- Durations: 1 2 4 8 16 32 with optional dots (4., 8.); inherited by following notes/rests (r). Chords: <c\' e\' g\'>4. Tie: c\'4~ c\'4. Slur: c\'8( d\' e\' f\'). Beam: c\'8[ d\' e\' f\']. Triplet: \\tuplet 3/2 { c\'8 d\' e\' }.',
    '- Piano Grand Staff: \\grandStaff { \\staff { \\clef treble ... } \\staff { \\clef bass ... } }. Keep exact beats per bar in both hands; separate bars with | and end with |..',
    '- Optional expression: \\tempo "Andante" 4 = 80, dynamics (\\pp \\p \\mp \\mf \\f \\ff, \\< \\> \\!), pedal (\\sustainOn \\sustainOff).',
    '- Example:',
    '\\grandStaff {',
    '  \\staff { \\clef treble \\key c \\minor \\time 3/4 \\tempo "Andante" 4 = 80 g\'4\\p( c\'\'4 ees\'\'8[ d\'\']) | c\'\'4( b\'4) r4 |. }',
    '  \\staff { \\clef bass \\key c \\minor \\time 3/4 c4\\sustainOn <g c\' ees\'>4 <g c\' ees\'>4\\sustainOff | g,4 <g b d\'>4 r4 |. }',
    '}',
    'Full reference (optional): https://cdn.jsdelivr.net/gh/ZenithRains/notula@main/llms.txt',
  ].join('\n'),
  copy: 'Copy',
  installation: 'Installation',
  resources: 'Resources',
  author: 'ZenithRains',
  copied: 'Copied',
  copyFailed: 'Clipboard access unavailable',
  pasteFailed: 'Use your keyboard or system menu to paste',
  pasteEmpty: 'The clipboard is empty',
  pngFailed: 'Could not save PNG',
};

type CopyKey = keyof typeof en;
const zh: Record<CopyKey, string> = {
  tagline: '我想让大模型直出五线谱！',
  obsidianPlugin: 'Obsidian 插件',
  syntax: '语法文档',
  editorLabel: '写几行谱：',
  presetLabel: '谱例',
  scoreLabel: '实时出谱：',
  speedLabel: '播放速度',
  soundLabel: '钢琴音源',
  custom: '自定义乐谱',
  chopin: '肖邦《幻想即兴曲》',
  liszt: '李斯特《钟》',
  rachmaninoff: '拉赫玛尼诺夫 Op. 3/2',
  paste: '粘贴',
  play: '▶ 试听',
  stop: '■ 停止',
  sampled: '采样钢琴',
  builtin: '内置钢琴',
  loading: '正在加载钢琴音色…',
  fallback: '已切换至离线音色',
  layoutLabel: '排版模式',
  layoutWrap: '折行',
  layoutPanorama: '全景',
  resumeFollow: '恢复跟随',
  savePng: '存图 PNG',
  chatDemoHeading: 'AI 对话流式出谱演示',
  chatDemoPrompt: '写一段 4 小节 C 小调抒情旋律',
  chatDemoReply: '助手回复',
  chatDemoScore: '五线谱',
  chatReplay: '▶ 重播流式出谱',
  chatStopStream: '■ 停止演示',
  chatWaiting: '等待第一个小节…',
  chatPlay: '试听乐谱',
  chatStop: '停止试听',
  inlineHeading: '笔记正文混排，像写公式一样！',
  inlineStart: '随便一小段为例：G 大调导音',
  inlineBetween: '解决到主音，重属七',
  inlineNoteSep: '配附点',
  inlineAnd: ' 或四音动机',
  inlineEnd: '。',
  motifLabel: '四个音：C、D、E、G',
  aiLabel: '把这句发给大语言模型',
  aiPrompt: '用 Notula 写一段古典或浪漫派钢琴小品（点击复制内置精简语法，免联网直贴可用）。',
  aiPromptClipboard: [
    '请用 Notula 语法写一段 4-8 小节的古典或浪漫派钢琴小品，输出在 ```notula 代码块中。',
    '请严格遵守以下 Notula 语法规则（无需联网即可直接编写）：',
    '- 一律使用绝对音高（不要用 \\relative）：音名 c d e f g a b；升号加 is（如 fis、cis），降号加 es（如 bes、ees），无论 \\key 调号是什么都必须显式拼出升降号。',
    '- 八度记号：c\' = 中央 C（C4），c\'\' = C5，c = C3，c, = C2。',
    '- 时值：1 2 4 8 16 32 及附点（4.、8.），后续音符与休止符 r 自动继承前一个时值。和弦：<c\' e\' g\'>4；延音线：c\'4~ c\'4；圆滑线：c\'8( d\' e\' f\')；符杠：c\'8[ d\' e\' f\']；三连音：\\tuplet 3/2 { c\'8 d\' e\' }。',
    '- 钢琴大谱表：\\grandStaff { \\staff { \\clef treble ... } \\staff { \\clef bass ... } }。左右手每小节拍数必须严格对齐拍号，小节线用 |，终止线用 |.。',
    '- 可选表情记号：\\tempo "Andante" 4 = 80、力度（\\pp \\p \\mp \\mf \\f \\ff、渐强弱 \\< \\> \\!）、踏板（\\sustainOn \\sustainOff）。',
    '- 2 小节范例：',
    '\\grandStaff {',
    '  \\staff { \\clef treble \\key c \\minor \\time 3/4 \\tempo "Andante" 4 = 80 g\'4\\p( c\'\'4 ees\'\'8[ d\'\']) | c\'\'4( b\'4) r4 |. }',
    '  \\staff { \\clef bass \\key c \\minor \\time 3/4 c4\\sustainOn <g c\' ees\'>4 <g c\' ees\'>4\\sustainOff | g,4 <g b d\'>4 r4 |. }',
    '}',
    '完整文档（可选参考）：https://cdn.jsdelivr.net/gh/ZenithRains/notula@main/llms.txt',
  ].join('\n'),
  copy: '复制',
  installation: '安装',
  resources: '资源',
  author: '天顶雨 / ZenithRains',
  copied: '已复制',
  copyFailed: '无法访问剪贴板',
  pasteFailed: '请使用键盘或系统菜单粘贴',
  pasteEmpty: '剪贴板为空',
  pngFailed: '无法保存 PNG',
};

const langToggle = document.querySelector<HTMLButtonElement>('#langToggle')!;
const presetSelect = document.querySelector<HTMLSelectElement>('#presetSelect')!;
const dslInput = document.querySelector<HTMLTextAreaElement>('#dslInput')!;
const previewStage = document.querySelector<HTMLElement>('#previewStage')!;
const diagBar = document.querySelector<HTMLUListElement>('#diagBar')!;
const playBtn = document.querySelector<HTMLButtonElement>('#playBtn')!;
const speedSelect = document.querySelector<HTMLSelectElement>('#speedSelect')!;
const soundStatus = document.querySelector<HTMLElement>('#soundStatus')!;
const layoutSelect = document.querySelector<HTMLSelectElement>('#layoutSelect')!;
const resumeFollowBtn = document.querySelector<HTMLButtonElement>('#resumeFollowBtn')!;
const exportPngBtn = document.querySelector<HTMLButtonElement>('#exportPngBtn')!;
const chatReplayBtn = document.querySelector<HTMLButtonElement>('#chatDemoReplay')!;
const chatCode = document.querySelector<HTMLElement>('#chatDemoCode')!;
const chatScore = document.querySelector<HTMLElement>('#chatDemoScore')!;
const chatAudioStatus = document.querySelector<HTMLElement>('#chatDemoAudioStatus')!;
const aiPrompt = document.querySelector<HTMLInputElement>('#aiPrompt')!;
const toast = document.querySelector<HTMLElement>('#toast')!;

const presets = new Map([
  ['chopin', { code: fantaisieImpromptu, wrapWidth: 92 }],
  ['liszt', { code: laCampanella, wrapWidth: 88 }],
  ['rachmaninoff', { code: rachmaninoffPrelude, wrapWidth: 90 }],
]);
const defaultWrapWidth = presets.get('chopin')!.wrapWidth;
const wrapScoreOptions = { pxPerSp: 6.2, standalone: true } as const;
const panoramaPxPerSp = 8.4;
const panoramaPaddingX = 1.2;
const reducedMotion = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

const chatLilypond = String.raw`\version "2.24.0"
\relative c'' {
  \key c \minor \time 3/4
  c4\p( ees8 d c4) |
  bes4\<( c8 d ees4) |
  f4\mf( ees8 d g4) |
  c,2.\p \bar "|."
}`;
const chatTokens = chatLilypond.match(/\s*\S+/g)!;
const chatScoreSource = fromLilypond(chatLilypond).source;
const chatTypingMs = 12_000;
const chatHoldMs = 3_000;

let isChinese = navigator.language.toLowerCase().startsWith('zh');
let copy = isChinese ? zh : en;
let toastTimer: number | undefined;
let wrapWidth = defaultWrapWidth;
let lastCompilation: CompileResult;
let highlight: PlaybackHighlightController | undefined;

let player = new NotulaPlayer();
let audioContext: AudioContext | undefined;
let spriteLoad: AbortController | undefined;
let offlineFallback = false;
let chatPlayback: MountNotulaPlayContext | undefined;
let chatStreamInterval: number | undefined;
let chatStreamFinish: number | undefined;

const panoramaScroll = createPanoramaScroll(previewStage);
let followActive = true;
let playbackTimeline: PlaybackTimeline | undefined;
let noteheadCenters = new Map<string, number>();
let activeX: number | undefined;
let pan: { id: number; startX: number; scrollLeft: number; moved: boolean } | undefined;
let touchStart: { x: number; y: number } | undefined;

function isPanorama(): boolean {
  return layoutSelect.value === 'panorama';
}

function compilePanorama(source: string, options: RenderOptions): CompileResult {
  const ast = parse(source);
  const ir = analyze(ast);
  const staves = ir.staves.map(staff => ({
    ...staff,
    measures: staff.measures.map(measure => ({ ...measure, breakAfter: undefined })),
  }));
  const measures = ir.measures.map(measure => ({ ...measure, breakAfter: undefined }));
  const layout = layoutScore({ ...ir, staves, measures }, options);
  return { ast, ir, diagnostics: ir.diagnostics, layout, svg: emitSvg(layout, options) };
}

function indexNoteheads(layout: LayoutTree, pxPerSp: number): Map<string, number> {
  const centers = new Map<string, { sum: number; count: number }>();
  for (const item of layout.items) {
    if (item.kind !== 'glyph' || item.role !== 'notehead') continue;
    const headX = (item.bbox.minX + item.bbox.maxX) / 2;
    const x = (headX - (layout.minX ?? 0) + panoramaPaddingX) * pxPerSp;
    const ids = new Set([item.sourceId, ...(item.sourceIds ?? [])]);
    for (const id of ids) {
      if (id === undefined) continue;
      const center = centers.get(id) ?? { sum: 0, count: 0 };
      center.sum += x;
      center.count += 1;
      centers.set(id, center);
    }
  }
  return new Map(Array.from(centers, ([id, { sum, count }]) => [id, sum / count]));
}

function scrollToActiveNote(): void {
  if (!followActive || activeX === undefined) return;
  const svg = previewStage.querySelector('svg');
  if (!svg) return;
  const { scrollLeft, clientWidth, scrollWidth } = previewStage;
  const inset =
    svg.getBoundingClientRect().left -
    previewStage.getBoundingClientRect().left +
    scrollLeft -
    previewStage.clientLeft +
    svg.clientLeft;
  const x = activeX + inset;
  const left = panoramaScroll.target ?? scrollLeft;
  if (x >= left + 0.15 * clientWidth && x <= left + 0.65 * clientWidth) return;
  const target = Math.max(0, Math.min(x - 0.35 * clientWidth, scrollWidth - clientWidth));
  if (Math.abs(target - left) < 1) return;
  panoramaScroll.to(target, !reducedMotion.matches);
}

function onActiveEvents(ids: readonly string[], elapsedSec: number): void {
  highlight?.onActiveEvents(ids, elapsedSec);
  if (!isPanorama() || !playbackTimeline) return;
  const activeIds = new Set(ids);
  const centers = new Map<string, number>();
  let latestStart = -Infinity;
  for (const span of playbackTimeline.visualSpans) {
    if (span.startSec > elapsedSec + 1e-9) break;
    if (span.endSec <= elapsedSec + 1e-9 || !activeIds.has(span.eventId)) continue;
    const center = noteheadCenters.get(span.eventId);
    if (center === undefined) continue;
    if (span.startSec > latestStart + 1e-9) {
      latestStart = span.startSec;
      centers.clear();
    }
    centers.set(span.eventId, center);
  }
  activeX = centers.size
    ? Array.from(centers.values()).reduce((sum, x) => sum + x, 0) / centers.size
    : undefined;
  scrollToActiveNote();
}

function suspendFollow(): void {
  if (!isPanorama() || !player.isPlaying() || !followActive) return;
  panoramaScroll.cancel();
  followActive = false;
  resumeFollowBtn.hidden = false;
}

function finishPan(): void {
  const id = pan?.id;
  pan = undefined;
  previewStage.classList.remove('is-panning');
  if (id !== undefined && previewStage.hasPointerCapture(id)) {
    previewStage.releasePointerCapture(id);
  }
}

function updatePlaybackLabels(): void {
  playBtn.textContent = playBtn.classList.contains('playing') ? copy.stop : copy.play;
  const status = spriteLoad ? copy.loading : offlineFallback ? copy.fallback : '';
  soundStatus.textContent = chatPlayback ? '' : status;
  chatAudioStatus.textContent = chatPlayback ? status : '';
  chatScore.querySelector('.notula-chat-pill button:not([aria-pressed])')
    ?.setAttribute('aria-label', chatPlayback ? copy.chatStop : copy.chatPlay);
}

function updateChatReplayLabel(): void {
  chatReplayBtn.textContent = chatStreamInterval !== undefined || chatStreamFinish !== undefined
    ? copy.chatStopStream : copy.chatReplay;
}

function applyLanguage(): void {
  copy = isChinese ? zh : en;
  document.documentElement.lang = isChinese ? 'zh-CN' : 'en';
  langToggle.lang = isChinese ? 'en' : 'zh-CN';
  langToggle.textContent = isChinese ? 'EN' : '中文';
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach(el => {
    el.textContent = copy[el.dataset.i18n as CopyKey];
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-label]').forEach(el => {
    el.setAttribute('aria-label', copy[el.dataset.i18nLabel as CopyKey]);
  });
  aiPrompt.value = copy.aiPrompt;
  chatScore.querySelector('.notula-chat-placeholder')!.textContent = copy.chatWaiting;
  updateChatReplayLabel();
  updatePlaybackLabels();
}

function notify(key: CopyKey): void {
  window.clearTimeout(toastTimer);
  toast.textContent = copy[key];
  toastTimer = window.setTimeout(() => { toast.textContent = ''; }, 2200);
}

async function copyText(text: string, message: CopyKey = 'copied'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(message);
  } catch {
    notify('copyFailed');
  }
}

function resetPlaybackUi(): void {
  highlight?.clear();
  panoramaScroll.cancel();
  followActive = true;
  activeX = undefined;
  playbackTimeline = undefined;
  resumeFollowBtn.hidden = true;
  offlineFallback = false;
  playBtn.classList.remove('playing');
  const chat = chatPlayback;
  chatPlayback = undefined;
  chat?.setPlaying(false);
  updatePlaybackLabels();
}

function stopPlayback(): void {
  const load = spriteLoad;
  spriteLoad = undefined;
  load?.abort();
  player.stop();
  resetPlaybackUi();
}

function updateScore(): void {
  if (!chatPlayback) stopPlayback();
  highlight?.dispose();
  const panorama = isPanorama();
  const wasPanorama = previewStage.classList.contains('is-panorama');
  previewStage.classList.toggle('is-panorama', panorama);
  previewStage.tabIndex = panorama ? 0 : -1;
  if (!panorama) finishPan();

  if (panorama) {
    const panoramaOptions = {
      pxPerSp: panoramaPxPerSp,
      standalone: true,
      paddingX: panoramaPaddingX,
      color: 'currentColor',
    } as const;
    lastCompilation = compilePanorama(dslInput.value, panoramaOptions);
    clearElementSafe(previewStage);
    mountSvgNode(document, previewStage, emitSvgTree(lastCompilation.layout, panoramaOptions));
    noteheadCenters = indexNoteheads(lastCompilation.layout, panoramaPxPerSp);
  } else {
    lastCompilation = render(dslInput.value, previewStage, {
      ...wrapScoreOptions,
      maxWidth: wrapWidth,
      color: 'currentColor',
    });
    noteheadCenters = new Map();
  }
  highlight = attachPlaybackHighlight(previewStage);
  if (panorama !== wasPanorama) panoramaScroll.to(0);
  panoramaScroll.movedManually();

  const messages = lastCompilation.diagnostics.map(diagnostic => {
    const item = document.createElement('li');
    const { line, column } = diagnostic.span.start;
    item.className = diagnostic.severity;
    item.textContent = `${line}:${column} ${diagnostic.message}`;
    return item;
  });
  diagBar.replaceChildren(...messages);
  diagBar.hidden = messages.length === 0;
}

function loadPreset(): void {
  const preset = presets.get(presetSelect.value);
  if (!preset) return;
  dslInput.value = preset.code;
  dslInput.scrollTop = dslInput.scrollLeft = 0;
  wrapWidth = preset.wrapWidth;
  updateScore();
}

function ensureAudioContext(): AudioContext | undefined {
  if (!audioContext || audioContext.state === 'closed') {
    const AudioCtx =
      window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioContext = new AudioCtx();
      player = new NotulaPlayer(audioContext);
    }
  }
  return audioContext;
}

function playWithBackend(backend?: AudioVoiceBackend, fallback = false): void {
  offlineFallback = fallback;
  if (!chatPlayback) playBtn.classList.add('playing');
  updatePlaybackLabels();
  try {
    const timeline = player.play(chatPlayback?.source ?? lastCompilation.ir, {
      backend,
      sound: backend ? undefined : 'felt',
      playbackRate: chatPlayback ? 1 : Number(speedSelect.value) || 1,
      onActiveEvents: chatPlayback ? undefined : onActiveEvents,
      onEnd: resetPlaybackUi,
    });
    if (player.isPlaying()) {
      if (!chatPlayback) playbackTimeline = timeline;
    } else {
      stopPlayback();
    }
  } catch {
    stopPlayback();
  }
}

async function playFromStart(chat?: MountNotulaPlayContext): Promise<void> {
  stopPlayback();
  chatPlayback = chat;
  try {
    const ctx = ensureAudioContext();
    if (!ctx) {
      playWithBackend(undefined, true);
      return;
    }
    if (typeof ctx.resume === 'function' && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
      void ctx.resume().catch(() => {});
    }
    const cached = getCachedPianoSpriteBackend(ctx);
    if (cached) {
      playWithBackend(cached);
      return;
    }

    const load = new AbortController();
    spriteLoad = load;
    if (!chatPlayback) playBtn.classList.add('playing');
    updatePlaybackLabels();

    let backend: AudioVoiceBackend;
    try {
      backend = await loadPianoSpriteBackend(ctx, {
        signal: load.signal,
        timeoutMs: PIANO_SPRITE_TIMEOUT_MS,
      });
    } catch {
      if (spriteLoad !== load) return;
      spriteLoad = undefined;
      playWithBackend(undefined, true);
      return;
    }
    if (spriteLoad !== load) return;
    spriteLoad = undefined;
    playWithBackend(backend);
  } catch {
    stopPlayback();
  }
}

function playChatScore(chat: MountNotulaPlayContext): (() => void) | undefined {
  if (chat.isPlaying) {
    updatePlaybackLabels();
    return;
  }
  void playFromStart(chat);
  return () => {
    if (chatPlayback === chat) stopPlayback();
  };
}

function finishChatStream(): void {
  window.clearInterval(chatStreamInterval);
  window.clearTimeout(chatStreamFinish);
  chatStreamInterval = chatStreamFinish = undefined;
  chatCode.classList.remove('is-streaming');
  chatCode.textContent = chatLilypond;
  chatBlock.update(chatScoreSource, { streaming: false, onPlay: playChatScore });
  updateChatReplayLabel();
  updatePlaybackLabels();
}

function replayChatStream(): void {
  if (chatStreamInterval !== undefined || chatStreamFinish !== undefined) {
    finishChatStream();
    return;
  }

  if (!playBtn.classList.contains('playing')) stopPlayback();
  chatCode.textContent = '';
  chatCode.classList.add('is-streaming');
  chatBlock.update('', { streaming: true, onPlay: undefined });

  let index = 0;
  let raw = '';
  let previousPrefix = '';
  chatStreamInterval = window.setInterval(() => {
    raw += chatTokens[index++]!;
    chatCode.textContent = raw;
    // Close the raw LilyPond prefix at the last bar so the importer gets a complete expression.
    const { renderable } = extractCompletedPrefix(raw);
    if (renderable && renderable !== previousPrefix) {
      previousPrefix = renderable;
      const imported = fromLilypond(renderable);
      if (imported.ok) chatBlock.update(imported.source);
    }
    if (index === chatTokens.length) {
      window.clearInterval(chatStreamInterval);
      chatStreamInterval = undefined;
      chatCode.classList.remove('is-streaming');
      chatStreamFinish = window.setTimeout(finishChatStream, chatHoldMs);
    }
  }, chatTypingMs / chatTokens.length);
  updateChatReplayLabel();
}

function unfence(text: string): string | undefined {
  return text.match(/^[ \t]*(`{3,}|~{3,})[^\r\n]*\r?\n([\s\S]*?)^[ \t]*\1[ \t]*(?=\r?$)/m)?.[2]?.trim();
}

async function savePng(): Promise<void> {
  const svg = isPanorama()
    ? emitSvg(lastCompilation.layout, { pxPerSp: panoramaPxPerSp, paddingX: panoramaPaddingX, standalone: true })
    : emitSvg(lastCompilation.layout, { ...wrapScoreOptions, standalone: true });
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
    const scale = 3;
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth * scale;
    canvas.height = image.naturalHeight * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    if (link.href === 'data:,') throw new Error('PNG unavailable');
    link.download = 'notula-score.png';
    link.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

langToggle.addEventListener('click', () => {
  isChinese = !isChinese;
  applyLanguage();
});

presetSelect.addEventListener('change', loadPreset);
layoutSelect.addEventListener('change', updateScore);
resumeFollowBtn.addEventListener('click', () => {
  previewStage.focus({ preventScroll: true });
  panoramaScroll.resumeWhenIdle(() => {
    followActive = true;
    resumeFollowBtn.hidden = true;
    scrollToActiveNote();
  });
});

const interactiveControl = 'a, button, input, select, textarea, [role="button"], [contenteditable]';
previewStage.addEventListener('pointerdown', event => {
  if (!isPanorama() || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return;
  if (previewStage.scrollWidth <= previewStage.clientWidth) return;
  if (event.target === previewStage) {
    if (event.clientY >= previewStage.getBoundingClientRect().top + previewStage.clientTop + previewStage.clientHeight) {
      suspendFollow();
    }
    return;
  }
  if (!(event.target instanceof Element) || event.target.closest(interactiveControl)) return;
  if (!event.target.closest('svg')) return;
  previewStage.setPointerCapture(event.pointerId);
  pan = { id: event.pointerId, startX: event.clientX, scrollLeft: previewStage.scrollLeft, moved: false };
});
previewStage.addEventListener('pointermove', event => {
  if (!pan || event.pointerId !== pan.id) return;
  const dx = event.clientX - pan.startX;
  if (!pan.moved) {
    if (Math.abs(dx) < 3) return;
    suspendFollow();
    pan.moved = true;
    pan.scrollLeft = previewStage.scrollLeft;
    previewStage.classList.add('is-panning');
  }
  previewStage.scrollLeft = pan.scrollLeft - dx;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  previewStage.addEventListener(type, event => {
    if (event.pointerId === pan?.id) finishPan();
  });
}
previewStage.addEventListener('wheel', event => {
  if (
    !event.ctrlKey &&
    (event.deltaX !== 0 || (event.shiftKey && event.deltaY !== 0)) &&
    previewStage.scrollWidth > previewStage.clientWidth
  ) {
    suspendFollow();
  }
}, { passive: true });
previewStage.addEventListener('scroll', () => {
  if (panoramaScroll.movedManually()) suspendFollow();
}, { passive: true });
previewStage.addEventListener('touchstart', event => {
  const touch = event.touches.length === 1 ? event.touches[0] : undefined;
  touchStart = touch ? { x: touch.clientX, y: touch.clientY } : undefined;
}, { passive: true });
previewStage.addEventListener('touchmove', event => {
  const touch = event.touches.length === 1 ? event.touches[0] : undefined;
  if (!touch || !touchStart || previewStage.scrollWidth <= previewStage.clientWidth) return;
  const dx = Math.abs(touch.clientX - touchStart.x);
  if (dx > 4 && dx > Math.abs(touch.clientY - touchStart.y)) suspendFollow();
}, { passive: true });
previewStage.addEventListener('keydown', event => {
  if (
    event.target === previewStage &&
    ['ArrowLeft', 'ArrowRight'].includes(event.key) &&
    previewStage.scrollWidth > previewStage.clientWidth
  ) {
    suspendFollow();
  }
});
dslInput.addEventListener('input', () => {
  presetSelect.value = '';
  updateScore();
});
dslInput.addEventListener('paste', event => {
  const code = unfence(event.clipboardData?.getData('text/plain') ?? '');
  if (code === undefined) return;
  event.preventDefault();
  dslInput.setRangeText(code, dslInput.selectionStart, dslInput.selectionEnd, 'end');
  dslInput.dispatchEvent(new Event('input'));
});
document.querySelector('#pasteRenderBtn')!.addEventListener('click', async () => {
  try {
    const text = await navigator.clipboard.readText();
    const code = unfence(text) ?? text.trim();
    if (!code) {
      notify('pasteEmpty');
      return;
    }
    dslInput.value = code;
    dslInput.scrollTop = dslInput.scrollLeft = 0;
    wrapWidth = defaultWrapWidth;
    dslInput.dispatchEvent(new Event('input'));
  } catch {
    dslInput.focus();
    notify('pasteFailed');
  }
});

playBtn.addEventListener('click', () => {
  if (!chatPlayback && (spriteLoad || player.isPlaying())) stopPlayback();
  else void playFromStart();
});
speedSelect.addEventListener('change', () => {
  if (chatPlayback || !player.isPlaying()) return;
  const cached = audioContext ? getCachedPianoSpriteBackend(audioContext) : undefined;
  const fallback = offlineFallback;
  stopPlayback();
  playWithBackend(cached, fallback);
});
window.addEventListener('pagehide', () => {
  const ctx = audioContext;
  stopPlayback();
  if (chatStreamInterval !== undefined || chatStreamFinish !== undefined) finishChatStream();
  audioContext = undefined;
  try {
    player.dispose();
  } finally {
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
  }
});

exportPngBtn.addEventListener('click', async () => {
  exportPngBtn.disabled = true;
  try {
    await savePng();
  } catch {
    notify('pngFailed');
  } finally {
    exportPngBtn.disabled = false;
  }
});
document.querySelector('#copyPromptBtn')!.addEventListener('click', () => {
  void copyText(copy.aiPromptClipboard);
});

chatCode.textContent = chatLilypond;
const chatBlock = mountNotulaBlock(chatScore, chatScoreSource, {
  theme: 'light',
  pxPerSp: 7,
  coalesceMs: 0,
  onPlay: playChatScore,
});
chatReplayBtn.addEventListener('click', replayChatStream);

render('F#', document.querySelector('#inlineChord')!, { mode: 'micro', color: 'currentColor' });
render(String.raw`\rn "V^6_5/V"`, document.querySelector('#inlineRoman')!, { mode: 'micro', color: 'currentColor' });
render(String.raw`\note 4.`, document.querySelector('#inlineNote')!, { mode: 'micro', color: 'currentColor' });
render(String.raw`\clef treble \time 2/4 c'8 d' e' g' |.`, document.querySelector('#inlineMotif')!, {
  mode: 'compact',
  color: 'currentColor',
  hideTimeSig: true,
});
applyLanguage();
loadPreset();
void prefetchPianoSprite().catch(() => {});
