/**
 * Defense-in-depth HTML sanitizer for pre-rendered pack content (lesson, flashcards, quiz, reviewSummary).
 * Strips scripts, iframes, object/embed/form, SVG XSS vectors, inline event handlers,
 * unsafe/remote URLs, and CSS exfiltration primitives while preserving KaTeX & safe images.
 */
const MAX_DATA_IMAGE_LENGTH = 2_800_000; // ~2 MB decoded image payload
const SAFE_DATA_IMAGE_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=]+$/i;

export function sanitizePackHtml(rawHtml: string): string {
  if (!rawHtml) return "";

  const isUnsafeUrl = (rawVal: string, isSrcAttr: boolean): boolean => {
    const normalized = rawVal.replace(/[\s\u0000-\u001f]+/g, "").toLowerCase();
    if (
      normalized.startsWith("javascript:") ||
      normalized.startsWith("vbscript:")
    ) {
      return true;
    }
    if (normalized.startsWith("data:")) {
      if (!isSrcAttr) return true;
      if (normalized.length > MAX_DATA_IMAGE_LENGTH) return true;
      return !SAFE_DATA_IMAGE_RE.test(normalized);
    }
    if (
      isSrcAttr &&
      (normalized.startsWith("http://") ||
        normalized.startsWith("https://") ||
        normalized.startsWith("//"))
    ) {
      return true;
    }
    return false;
  };

  const hasUnsafeCss = (styleVal: string): boolean => {
    const normalized = styleVal.replace(/[\s\u0000-\u001f]+/g, "").toLowerCase();
    return (
      normalized.includes("url(") ||
      normalized.includes("expression(") ||
      normalized.includes("@import") ||
      normalized.includes("-moz-binding")
    );
  };

  if (typeof DOMParser !== "undefined") {
    try {
      const doc = new DOMParser().parseFromString(rawHtml, "text/html");
      const blockedTagNames = new Set([
        "script",
        "iframe",
        "object",
        "embed",
        "form",
        "style",
        "link",
        "meta",
        "base",
        "foreignobject",
        "animate",
        "animatetransform",
        "set",
        "use",
      ]);

      const urlAttrs = new Set([
        "href",
        "src",
        "xlink:href",
        "action",
        "formaction",
        "poster",
        "background",
        "data",
      ]);

      const allElements = Array.from(doc.body.querySelectorAll("*"));
      allElements.forEach((el) => {
        if (blockedTagNames.has(el.tagName.toLowerCase())) {
          el.remove();
          return;
        }
        const attrs = Array.from(el.attributes);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          if (name.startsWith("on") || name === "srcdoc") {
            el.removeAttribute(attr.name);
            continue;
          }
          if (name === "style" && hasUnsafeCss(attr.value)) {
            el.removeAttribute(attr.name);
            continue;
          }
          if (urlAttrs.has(name) && isUnsafeUrl(attr.value, name === "src")) {
            el.removeAttribute(attr.name);
          }
        }
      });
      return doc.body.innerHTML;
    } catch {
      // Fallback to regex stripping below
    }
  }

  // Fail-closed fallback when DOMParser is unavailable or throws:
  // Escape all HTML so no untrusted tags, event handlers, or data:/remote URLs can execute.
  return rawHtml
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MIND_MAP_CSP_META =
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:;">';

/**
 * Injects a strict Content-Security-Policy into Mind Map srcDoc HTML so that
 * even inside sandbox="allow-scripts", the Mind Map cannot make network requests
 * (fetch/XHR/img) or load external resources.
 */
export function hardenMindMapHtml(rawHtml: string): string {
  if (!rawHtml) return "";
  const withoutExistingCsp = rawHtml.replace(
    /<meta[^>]*http-equiv=["']?content-security-policy["']?[^>]*>/gi,
    "",
  );
  if (/<head[^>]*>/i.test(withoutExistingCsp)) {
    return withoutExistingCsp.replace(
      /<head[^>]*>/i,
      (match) => `${match}${MIND_MAP_CSP_META}`,
    );
  }
  return `${MIND_MAP_CSP_META}${withoutExistingCsp}`;
}
