import MarkdownIt from "markdown-it";

const md = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

const ALLOWED_ELEMENTS = [
  "p",
  "br",
  "strong",
  "b",
  "em",
  "i",
  "code",
  "pre",
  "ul",
  "ol",
  "li",
  "blockquote",
  "h1",
  "h2",
  "h3",
  "h4",
  "a",
  "hr",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

const ALLOWED_ATTRIBUTES = ["href", "class"];

interface SanitizerCapableElement extends HTMLElement {
  setHTML?: (
    input: string,
    options?: { sanitizer?: { elements?: string[]; attributes?: string[] } }
  ) => void;
}

let domPurifyPromise: Promise<typeof import("dompurify")["default"]> | null = null;

function loadDOMPurify() {
  domPurifyPromise ??= import("dompurify").then((mod) => mod.default ?? mod);
  return domPurifyPromise;
}

/**
 * 安全写入 HTML：优先使用浏览器原生 Sanitizer API (Element.setHTML)，
 * 在尚不支持的浏览器中按需加载 DOMPurify 并保持一致的严格白名单行为。
 */
export async function safeSetHTML(el: HTMLElement, rawHtml: string): Promise<void> {
  if ("setHTML" in Element.prototype) {
    const target = el as SanitizerCapableElement;
    target.setHTML?.(rawHtml, {
      sanitizer: {
        elements: ALLOWED_ELEMENTS,
        attributes: ALLOWED_ATTRIBUTES,
      },
    });
    return;
  }

  const DOMPurify = await loadDOMPurify();
  el.innerHTML = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [...ALLOWED_ELEMENTS, "#text"],
    ALLOWED_ATTR: ALLOWED_ATTRIBUTES,
    ALLOW_ARIA_ATTR: false,
    ALLOW_DATA_ATTR: false,
    KEEP_CONTENT: false,
  });
}

export async function renderMarkdownToElement(
  el: HTMLElement,
  markdownText: string
): Promise<void> {
  const renderedHtml = md.render(markdownText);
  await safeSetHTML(el, renderedHtml);
}
