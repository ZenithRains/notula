const renderedNotula = '.notula-obsidian-block, [data-notula-rendered="1"], .notula-inline';

export function isRenderedNotula(el: Element): boolean {
  return Boolean(el.closest?.(renderedNotula));
}

type InlineMode = 'micro' | 'compact';

export function getNotulaInlineMode(text: string, code?: Element): InlineMode | undefined {
  const mode = text.startsWith('notula:') ? 'micro'
    : text.startsWith('notula-compact:') ? 'compact' : undefined;
  if (mode === undefined || code?.closest?.(`pre, ${renderedNotula}`)) return undefined;
  return mode;
}

export function parseNotulaInline(text: string, code?: Element): { mode: InlineMode; source: string } | undefined {
  const mode = getNotulaInlineMode(text, code);
  if (mode === undefined) return undefined;
  return { mode, source: text.slice(mode === 'micro' ? 'notula:'.length : 'notula-compact:'.length).trim() };
}
