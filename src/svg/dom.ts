import { sanitizeXmlChars, type SvgElementNode } from './emitter.js';

export function clearElementSafe(el: Element): void {
  const host = el as Element & { empty?: () => void };
  if (host.empty) host.empty();
  else if (el.replaceChildren) el.replaceChildren();
  else el.textContent = '';
}

export function createSvgDom(doc: Document, node: SvgElementNode): Element {
  const el = doc.createElementNS('http://www.w3.org/2000/svg', node.tagName);
  for (const [key, value] of Object.entries(node.attrs)) el.setAttribute(key, sanitizeXmlChars(value));
  for (const child of node.children) {
    el.appendChild(typeof child === 'string' ? doc.createTextNode(sanitizeXmlChars(child)) : createSvgDom(doc, child));
  }
  return el;
}

export function mountSvgNode(doc: Document, container: Element, node: SvgElementNode): void {
  const svg = createSvgDom(doc, node);
  clearElementSafe(container);
  container.appendChild(svg);
}
