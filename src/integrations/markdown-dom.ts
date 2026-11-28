const renderedNotula = '.notula-obsidian-block, [data-notula-rendered="1"], .notula-inline';

export function isRenderedNotula(el: Element): boolean {
  return Boolean(el.closest?.(renderedNotula));
}

export function isNotulaInlineCode(code: Element, text: string): boolean {
  return (text.startsWith('notula:') || text.startsWith('notula-compact:')) &&
    !code.closest?.(`pre, ${renderedNotula}`);
}
