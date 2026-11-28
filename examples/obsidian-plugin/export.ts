import type {
  ObsidianBlockExtensionContext,
  ObsidianSettingsExtensionContext,
} from '../../src/integrations/obsidian.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const WHITE = '#ffffff';
const INK = '#111827';
const EXPORT_THEME = 'exportTheme';
const DYNAMIC_PAINT = /\b(?:currentcolor\b|var\s*\()/i;
const PNG_FAILURE = 'PNG export failed. Use Save SVG instead.';
const COPY_FAILURE = 'Clipboard image copy is unavailable. Use Save PNG (2×) instead.';
type Notify = (message: string) => void;

const THEMES: Array<[ExportTheme, string]> = [
  ['print-light', 'Print light (white)'],
  ['current-theme', 'Follow current theme'],
  ['transparent', 'Transparent (SVG only, white for PNG)'],
];
export type ExportTheme = 'print-light' | 'current-theme' | 'transparent';
type ExportFormat = 'svg' | 'png';

function exportTheme(value: unknown): ExportTheme {
  return value === 'current-theme' || value === 'transparent' ? value : 'print-light';
}

export function renderExportSettings<T>(ctx: ObsidianSettingsExtensionContext<T>): void {
  ctx.addDropdown('Export theme', THEMES, exportTheme(ctx.getExtraSetting(EXPORT_THEME)),
    value => ctx.saveExtraSetting(EXPORT_THEME, exportTheme(value)),
    'Print light keeps the score legible when exporting from dark mode to light slides, Anki, or WeChat.');
}

interface ExportColors {
  foreground: string;
  background: string;
}

function isVisibleColor(value: string): boolean {
  return !!value && !DYNAMIC_PAINT.test(value)
    && !/^(?:transparent|inherit|initial|unset|revert(?:-layer)?)$/i.test(value)
    && !/^#(?:[\da-f]{3}0|[\da-f]{6}00)$/i.test(value)
    && !/(?:\/|^(?:rgba?|hsla?)\([^,]+,[^,]+,[^,]+,)\s*(?:0(?:\.0+)?|\.0+)%?\s*\)$/i.test(value);
}

function resolvePaint(value: string, foreground: string, background: string, style?: CSSStyleDeclaration): string {
  const variable = /var\(\s*(--[\w-]+)(?:\s*,\s*((?:[^()]|\([^()]*\))*))?\s*\)/gi;
  for (let depth = 0; depth < 8 && /\bvar\s*\(/i.test(value); depth++) {
    const next = value.replace(variable, (_, name: string, fallback?: string) => {
      const themeColor = /background|paper/i.test(name) ? background : foreground;
      const resolved = style?.getPropertyValue(name).trim() || fallback?.trim();
      // Only the current-theme export reads host variables or their CSS fallbacks.
      return (style && resolved) || themeColor;
    });
    if (next === value) break;
    value = next;
  }
  return /\bvar\s*\(/i.test(value) ? foreground : value.replace(/\bcurrentcolor\b/gi, foreground);
}

function themeColors(stage: HTMLElement, theme: ExportTheme): ExportColors {
  if (theme !== 'current-theme') return { foreground: INK, background: WHITE };

  const view = stage.ownerDocument.defaultView;
  let foreground: string | undefined;
  let background: string | undefined;
  let themeForeground: string | undefined;
  let themeBackground: string | undefined;
  for (let element: HTMLElement | null = stage; element; element = element.parentElement) {
    const style = view?.getComputedStyle(element);
    if (!style) break;
    const color = style.color.trim();
    const bg = style.backgroundColor.trim();
    if (!foreground && isVisibleColor(color)) foreground = color;
    if (!background && isVisibleColor(bg)) background = bg;
    if (foreground && background) break;
    const inkVar = style.getPropertyValue('--text-normal').trim();
    if (!themeForeground && isVisibleColor(inkVar) && view?.CSS.supports('color', inkVar)) themeForeground = inkVar;
    for (const name of ['--background-primary-alt', '--background-primary']) {
      const paperVar = style.getPropertyValue(name).trim();
      if (!themeBackground && isVisibleColor(paperVar) && view?.CSS.supports('color', paperVar)) themeBackground = paperVar;
    }
  }
  return { foreground: foreground ?? themeForeground ?? INK, background: background ?? themeBackground ?? WHITE };
}

const PAINT_ATTRIBUTES = ['fill', 'stroke', 'stop-color'] as const;

function solidifyColors(
  original: Element,
  clone: Element,
  colors: ExportColors,
  theme: ExportTheme,
  inheritedColor: string,
): void {
  if (clone.classList.contains('notula-playing')) {
    clone.classList.remove('notula-playing');
    if (clone.classList.length === 0) clone.removeAttribute('class');
  }

  const inline = (clone as SVGElement).style;
  let computed: CSSStyleDeclaration | undefined;
  const solid = (value: string, foreground: string): string => {
    if (theme === 'current-theme' && /\bvar\s*\(/i.test(value)) {
      computed ??= original.ownerDocument.defaultView?.getComputedStyle(original);
    }
    return resolvePaint(value, foreground, colors.background, computed);
  };

  const colorAttr = clone.getAttribute('color');
  const inlineColor = inline.getPropertyValue('color');
  const attrColor = colorAttr ? solid(colorAttr, inheritedColor) : inheritedColor;
  const color = inlineColor ? solid(inlineColor, inheritedColor) : attrColor;
  if (colorAttr || clone.localName === 'svg') clone.setAttribute('color', attrColor);
  if (inlineColor) inline.setProperty('color', color, inline.getPropertyPriority('color'));

  for (const property of PAINT_ATTRIBUTES) {
    const attr = clone.getAttribute(property);
    if (attr && DYNAMIC_PAINT.test(attr)) clone.setAttribute(property, solid(attr, color));
  }
  for (let i = 0; i < inline.length; i++) {
    const property = inline.item(i);
    const value = inline.getPropertyValue(property);
    if (property !== 'color' && DYNAMIC_PAINT.test(value)) {
      inline.setProperty(property, solid(value, color), inline.getPropertyPriority(property));
    }
  }
  for (let i = 0; i < clone.children.length; i++) {
    solidifyColors(original.children[i]!, clone.children[i]!, colors, theme, color);
  }
}

export interface PreparedExportSvg {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
}

export function prepareExportSvg(
  stage: HTMLElement, theme: ExportTheme, format: ExportFormat,
): PreparedExportSvg | null {
  const svg = stage.querySelector('svg');
  if (!svg) return null;
  const box = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (box?.length !== 4 || !box.every(Number.isFinite)) return null;
  const [x, y, boxWidth, boxHeight] = box as [number, number, number, number];
  if (boxWidth <= 0 || boxHeight <= 0) return null;

  const bounds = svg.getBoundingClientRect();
  // A hidden source-view stage still has the emitter's intrinsic SVG dimensions.
  const renderedWidth = bounds.width || Number.parseFloat(svg.getAttribute('width') ?? '') || boxWidth;
  const renderedHeight = bounds.height || renderedWidth * boxHeight / boxWidth;
  const paddingPx = 20;
  const pad = paddingPx * boxWidth / renderedWidth;
  const width = renderedWidth + 2 * paddingPx;
  const height = renderedHeight + 2 * paddingPx;

  const doc = stage.ownerDocument;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.removeAttribute('xmlns');
  clone.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns', SVG_NS);
  const frame = [x - pad, y - pad, boxWidth + 2 * pad, boxHeight + 2 * pad];
  clone.setAttribute('viewBox', frame.join(' '));
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.style.removeProperty('width');
  clone.style.removeProperty('height');

  const colors = themeColors(stage, theme);
  solidifyColors(svg, clone, colors, theme, colors.foreground);
  if (theme !== 'transparent' || format === 'png') {
    const paper = doc.createElementNS(SVG_NS, 'rect');
    ['x', 'y', 'width', 'height'].forEach((name, i) => paper.setAttribute(name, String(frame[i])));
    paper.setAttribute('fill', colors.background);
    clone.prepend(paper);
  }
  const Serializer = doc.defaultView?.XMLSerializer ?? XMLSerializer;
  return { svg: new Serializer().serializeToString(clone), width, height };
}

export interface PngExportPlan {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly downsampled: boolean;
}

export function computePngExportPlan(width: number, height: number, isMobile: boolean): PngExportPlan | null {
  const maxSide = isMobile ? 4096 : 12_000;
  const maxArea = isMobile ? 16_777_216 : 64_000_000;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1
    || width > maxSide || height > maxSide || width * height > maxArea) return null;

  const safeScale = Math.min(2, maxSide / width, maxSide / height, Math.sqrt(maxArea / (width * height)));
  const scale = Math.floor(safeScale * 4) / 4;
  return { width: Math.floor(width * scale), height: Math.floor(height * scale), scale, downsampled: scale < 2 };
}

export async function rasterizeSvgToPng(
  prepared: PreparedExportSvg, doc: Document, isMobile: boolean, notice: Notify,
): Promise<Blob | null> {
  const plan = computePngExportPlan(prepared.width, prepared.height, isMobile);
  if (!plan) {
    notice('Score is too wide for PNG export. Use Save SVG instead.');
    return null;
  }
  if (plan.downsampled) notice('Wide score downsampled to ' + plan.scale + '× for PNG export');

  const urls = doc.defaultView?.URL ?? URL;
  const ImageCtor = doc.defaultView?.Image ?? Image;
  let url: string | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    url = urls.createObjectURL(new Blob([prepared.svg], { type: 'image/svg+xml;charset=utf-8' }));
    const image = new ImageCtor();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = reject;
      image.src = url!;
    });

    canvas = doc.createElement('canvas');
    canvas.width = plan.width;
    canvas.height = plan.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0, plan.width, plan.height);
    const blob = await new Promise<Blob | null>(resolve => canvas!.toBlob(resolve, 'image/png'));
    if (!blob?.size) throw new Error('Empty image');
    return blob;
  } catch {
    notice(PNG_FAILURE);
    return null;
  } finally {
    if (url) urls.revokeObjectURL(url);
    if (canvas) canvas.width = canvas.height = 0;
  }
}

export async function copyPng(doc: Document, makePng: () => Promise<Blob | null>, notice: Notify): Promise<void> {
  const clipboard = doc.defaultView?.navigator.clipboard;
  const ClipboardItemCtor = doc.defaultView?.ClipboardItem ?? globalThis.ClipboardItem;
  if (!clipboard?.write || !ClipboardItemCtor) {
    notice(COPY_FAILURE);
    return;
  }

  const png = makePng();
  const data = png.then(blob => {
    if (!blob) throw new Error('PNG unavailable');
    return blob;
  });
  // The app can reject the write before it starts consuming the promise.
  void data.catch(() => {});
  try {
    await clipboard.write([new ClipboardItemCtor({ 'image/png': data })]);
    if (await png) notice('Copied PNG to clipboard');
  } catch {
    if (await png) notice(COPY_FAILURE);
  }
}

interface AttachmentApp {
  fileManager?: { getAvailablePathForAttachment?(filename: string, sourcePath?: string): Promise<string> };
  vault?: {
    createBinary?(path: string, data: ArrayBuffer): Promise<unknown>;
    create?(path: string, data: string): Promise<unknown>;
  };
}

function exportFilename(sourcePath: string | undefined, format: ExportFormat): string {
  const slug = sourcePath?.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '').normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 64).replace(/^-|-$/g, '');
  return 'notula-' + (slug || Date.now()) + '.' + format;
}

function downloadFile(doc: Document, blob: Blob, filename: string): boolean {
  const link = doc.createElement('a');
  if (!doc.body || !('download' in link) || typeof link.click !== 'function') return false;
  const urls = doc.defaultView?.URL ?? URL;
  let url: string | undefined;
  try {
    url = urls.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    link.hidden = true;
    doc.body.appendChild(link);
    link.click();
    const downloadUrl = url;
    setTimeout(() => urls.revokeObjectURL(downloadUrl), 10_000);
    return true;
  } catch {
    if (url) urls.revokeObjectURL(url);
    return false;
  } finally {
    link.remove();
  }
}

export async function saveExportFile(
  doc: Document, data: Blob | string, sourcePath: string | undefined,
  isMobile: boolean, app: AttachmentApp | undefined, notice: Notify,
): Promise<void> {
  const format = typeof data === 'string' ? 'svg' : 'png';
  const filename = exportFilename(sourcePath, format);
  const fileManager = app?.fileManager;
  const vault = app?.vault;
  try {
    if (!isMobile && downloadFile(doc,
      typeof data === 'string' ? new Blob([data], { type: 'image/svg+xml;charset=utf-8' }) : data,
      filename,
    )) {
      notice('Downloaded ' + filename);
      return;
    }
    if (!fileManager?.getAvailablePathForAttachment || !vault
      || (typeof data === 'string' ? !vault.create : !vault.createBinary)) {
      notice('Image saving is unavailable in this view.');
      return;
    }
    const path = await fileManager.getAvailablePathForAttachment(filename, sourcePath ?? '');
    if (typeof data === 'string') await vault.create!(path, data);
    else await vault.createBinary!(path, await data.arrayBuffer());
    notice('Saved ' + path);
  } catch {
    notice('Could not save ' + filename);
  }
}

interface ExportMenu {
  addItem(cb: (item: { setTitle(title: string): unknown; onClick(cb: () => void): unknown }) => void): unknown;
  showAtPosition(position: { x: number; y: number }, doc?: Document): unknown;
  onHide(cb: () => void): void;
  hide(): unknown;
}

interface ExportHost {
  readonly Menu?: new () => ExportMenu;
  readonly isMobile: boolean;
  readonly notice: Notify;
}

type ExportAction = 'copy' | 'png' | 'svg';
const ACTIONS: ReadonlyArray<readonly [ExportAction, string]> = [
  ['copy', 'Copy PNG'],
  ['png', 'Save PNG (2×)'],
  ['svg', 'Save SVG'],
];

function exportButton(doc: Document): HTMLButtonElement {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'notula-obsidian-export-btn';
  button.title = 'Export image (PNG / SVG)';
  button.setAttribute('aria-label', 'Export score image');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const icon = doc.createElementNS(SVG_NS, 'svg');
  icon.setAttribute('width', '14');
  icon.setAttribute('height', '14');
  icon.setAttribute('viewBox', '0 0 14 14');
  icon.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M7 1.5v7m-2.5-2.5L7 8.5 9.5 6M2 9v2.5h10V9');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.4');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  icon.appendChild(path);
  button.appendChild(icon);
  return button;
}

function showFallbackMenu(
  button: HTMLButtonElement, select: (action: ExportAction) => void, onClose: () => void,
): () => void {
  const doc = button.ownerDocument;
  const menu = doc.createElement('div');
  menu.className = 'notula-obsidian-export-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Export score image');
  const close = () => {
    doc.removeEventListener('click', outside, true);
    doc.removeEventListener('keydown', navigate, true);
    menu.removeEventListener('click', activate);
    menu.remove();
    onClose();
  };
  const outside = (event: MouseEvent) => {
    const target = event.target as Node | null;
    if (!menu.contains(target) && !button.contains(target)) close();
  };
  const items = ACTIONS.map(([, label]) => {
    const item = doc.createElement('button');
    item.type = 'button';
    item.tabIndex = -1;
    item.setAttribute('role', 'menuitem');
    item.textContent = label;
    menu.appendChild(item);
    return item;
  });
  function activate(event: MouseEvent): void {
    const index = items.indexOf(event.target as HTMLButtonElement);
    const action = ACTIONS[index]?.[0];
    if (!action) return;
    close();
    button.focus();
    select(action);
  }
  function navigate(event: KeyboardEvent): void {
    const index = items.indexOf(doc.activeElement as HTMLButtonElement);
    if (event.key === 'Escape' || event.key === 'Tab') {
      close();
      button.focus();
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp') next = index <= 0 ? items.length - 1 : index - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    items[next]?.focus();
  }
  button.after(menu);
  menu.addEventListener('click', activate);
  doc.addEventListener('click', outside, true);
  doc.addEventListener('keydown', navigate, true);
  items[0]?.focus();
  return close;
}

export function mountExportControl<T extends { app?: AttachmentApp }>(
  ctx: ObsidianBlockExtensionContext<T>, host: ExportHost,
): void {
  const { secondary, stage, sourcePath, doc, plugin, getExtraSetting, registerCleanup } = ctx;
  const { Menu, isMobile, notice } = host;
  const button = exportButton(doc);
  let closeMenu: (() => void) | undefined;
  const onClose = () => {
    closeMenu = undefined;
    button.setAttribute('aria-expanded', 'false');
  };
  const select = async (action: ExportAction): Promise<void> => {
    const format = action === 'svg' ? 'svg' : 'png';
    const prepared = prepareExportSvg(stage, exportTheme(getExtraSetting(EXPORT_THEME)), format);
    if (!prepared) {
      notice('No rendered score is available to export.');
      return;
    }
    const makePng = () => rasterizeSvgToPng(prepared, doc, isMobile, notice);
    if (action === 'copy') {
      await copyPng(doc, makePng, notice);
      return;
    }
    const data = action === 'svg' ? prepared.svg : await makePng();
    if (data) await saveExportFile(doc, data, sourcePath, isMobile, plugin.app, notice);
  };
  const activate = (action: ExportAction) => {
    void select(action).catch(() => notice('Could not export the score image.'));
  };
  const toggle = () => {
    if (closeMenu) {
      closeMenu();
      return;
    }
    button.setAttribute('aria-expanded', 'true');
    if (Menu) {
      const menu = new Menu();
      for (const [action, label] of ACTIONS) {
        menu.addItem(item => {
          item.setTitle(label);
          item.onClick(() => activate(action));
        });
      }
      const { left, bottom } = button.getBoundingClientRect();
      closeMenu = () => menu.hide();
      menu.onHide(onClose);
      menu.showAtPosition({ x: left, y: bottom }, doc);
    } else {
      closeMenu = showFallbackMenu(button, activate, onClose);
    }
  };
  secondary.appendChild(button);
  button.addEventListener('click', toggle);
  registerCleanup(() => {
    closeMenu?.();
    button.removeEventListener('click', toggle);
    button.remove();
  });
}
