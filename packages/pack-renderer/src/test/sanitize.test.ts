import { describe, expect, it } from "vitest";
import { hardenMindMapHtml, sanitizePackHtml } from "../sanitize.js";

describe("@avana/pack-renderer sanitizePackHtml", () => {
  it("returns empty string for empty input", () => {
    expect(sanitizePackHtml("")).toBe("");
  });

  it("strips <script> tags and their content", () => {
    const out = sanitizePackHtml('<p>سلام</p><script>alert("xss")</script><b>خوب</b>');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("alert(");
    expect(out).toContain("<p>سلام</p>");
    expect(out).toContain("<b>خوب</b>");
  });

  it("strips inline event handlers and srcdoc attributes", () => {
    const out = sanitizePackHtml(
      '<img src="data:image/png;base64,AA==" onerror="alert(1)" onclick="evil()" /><div onmouseover="x()" srcdoc="<script>alert(2)</script>">متن</div>',
    );
    expect(out).not.toContain("onerror");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("onmouseover");
    expect(out).not.toContain("srcdoc");
    expect(out).toContain("متن");
    expect(out).toContain('src="data:image/png;base64,AA=="');
  });

  it("strips javascript:, vbscript:, data:text/html, and data:image/svg+xml URLs", () => {
    const html = [
      '<a href="javascript:alert(1)">js</a>',
      '<a href="  java\tscript:alert(2)">js-ws</a>',
      '<a href="vbscript:msgbox(1)">vb</a>',
      '<a href="data:text/html,<script>alert(3)</script>">data-html</a>',
      '<img src="data:image/svg+xml;base64,PHN2Zz4=" />',
    ].join("");
    const out = sanitizePackHtml(html);
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("vbscript:");
    expect(out).not.toContain("data:text/html");
    expect(out).not.toContain("data:image/svg+xml");
  });

  it("strips remote URLs on src attributes while preserving safe href links", () => {
    const html =
      '<img src="https://evil.example/a.png" /><img src="//evil.example/b.png" /><img src="http://evil.example/c.png" /><a href="https://avana.ir/docs">مستندات</a>';
    const out = sanitizePackHtml(html);
    expect(out).not.toContain("evil.example");
    expect(out).toContain('href="https://avana.ir/docs"');
  });

  it("strips unsafe CSS primitives in style attributes", () => {
    const html = [
      '<div style="background: url(https://evil.example/track.png)">a</div>',
      '<div style="width: expression(alert(1))">b</div>',
      '<div style="@import url(x.css)">c</div>',
      '<div style="-moz-binding: url(x.xml)">d</div>',
      '<div style="color: #006666">safe</div>',
    ].join("");
    const out = sanitizePackHtml(html);
    expect(out).not.toContain("url(");
    expect(out).not.toContain("expression(");
    expect(out).not.toContain("@import");
    expect(out).not.toContain("-moz-binding");
    expect(out).toContain('style="color: #006666"');
  });

  it("removes blocked tags including iframe, object, embed, form, style, link, meta, base, and SVG XSS vectors", () => {
    const html = [
      '<iframe src="https://evil.example"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<form action="https://evil.example"><input /></form>',
      "<style>body{display:none}</style>",
      '<link rel="stylesheet" href="evil.css">',
      '<meta http-equiv="refresh" content="0;url=evil">',
      '<base href="https://evil.example/">',
      '<svg><foreignobject><div>x</div></foreignobject><animate attributeName="x"/><animatetransform /><set /><use xlink:href="#x" /></svg>',
      "<p>ایمن</p>",
    ].join("");
    const out = sanitizePackHtml(html);
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("<object");
    expect(out).not.toContain("<embed");
    expect(out).not.toContain("<form");
    expect(out).not.toContain("<style");
    expect(out).not.toContain("<link");
    expect(out).not.toContain("<meta");
    expect(out).not.toContain("<base");
    expect(out).not.toContain("<foreignobject");
    expect(out).not.toContain("<animate");
    expect(out).not.toContain("<animatetransform");
    expect(out).not.toContain("<set");
    expect(out).not.toContain("<use");
    expect(out).toContain("<p>ایمن</p>");
  });

  it("preserves safe educational HTML (headings, lists, tables, callouts, KaTeX, data PNG images)", () => {
    const safeHtml =
      '<h1>تیتر</h1><p>متن <strong>کلیدی</strong></p><ul><li>مورد ۱</li></ul>' +
      '<table><thead><tr><th>ستون</th></tr></thead><tbody><tr><td>مقدار</td></tr></tbody></table>' +
      '<div class="lesson-callout callout-ultra"><span class="callout-ultra-title">نکته بالینی</span></div>' +
      '<span class="katex"><span class="katex-html">x²</span></span>' +
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="نمودار" />';
    const out = sanitizePackHtml(safeHtml);
    expect(out).toContain("<h1>تیتر</h1>");
    expect(out).toContain("<strong>کلیدی</strong>");
    expect(out).toContain("<table>");
    expect(out).toContain("lesson-callout callout-ultra");
    expect(out).toContain("katex-html");
    expect(out).toContain('alt="نمودار"');
  });

  it("allows only valid raster base64 data:image URLs on src under size cap and blocks unsafe/non-image data URIs", () => {
    const valid = [
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="png" />',
      '<img src="data:image/jpeg;base64,/9j/4AAQ" alt="jpg" />',
      '<img src="data:image/webp;base64,UklGRg==" alt="webp" />',
      '<img src="data:image/gif;base64,R0lGODlh" alt="gif" />',
    ].join("");
    const safeOut = sanitizePackHtml(valid);
    expect(safeOut).toContain("data:image/png;base64,iVBORw0KGgo=");
    expect(safeOut).toContain("data:image/jpeg;base64,/9j/4AAQ");
    expect(safeOut).toContain("data:image/webp;base64,UklGRg==");
    expect(safeOut).toContain("data:image/gif;base64,R0lGODlh");

    const hugePayload = "A".repeat(2_800_050);
    const malicious = [
      '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+" alt="svg" />',
      '<img src="data:image/png;utf8,<script>alert(1)</script>" alt="utf8" />',
      '<img src="data:image/png;base64,bad!chars$" alt="badchars" />',
      '<img src="data:application/javascript;base64,YWxlcnQoMSk=" alt="js" />',
      `<img src="data:image/png;base64,${hugePayload}" alt="huge" />`,
      '<a href="data:image/png;base64,iVBORw0KGgo=">link</a>',
    ].join("");
    const badOut = sanitizePackHtml(malicious);
    expect(badOut).not.toContain("src=");
    expect(badOut).not.toContain("href=");
  });

  it("fails closed by escaping all HTML when DOMParser is unavailable", () => {
    const originalDOMParser = globalThis.DOMParser;
    try {
      // @ts-expect-error simulating runtime without DOMParser
      delete globalThis.DOMParser;
      const hugePayload = "A".repeat(2_800_050);
      const vectors = [
        '<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="svg" />',
        '<img src="data:image/png;utf8,<script>alert(1)</script>" alt="utf8" />',
        '<img src="data:text/html;base64,PHNjcmlwdD4=" alt="html" />',
        '<img src="data:image/png;base64,bad!chars$" alt="bad" />',
        `<img src="data:image/png;base64,${hugePayload}" alt="huge" />`,
        '<a href="data:image/png;base64,iVBORw0KGgo=">link</a>',
        '<img src="https://evil.example/a.png" onerror="alert(1)" />',
        '<script>alert(1)</script>',
      ];
      for (const input of vectors) {
        const out = sanitizePackHtml(input);
        expect(out).not.toContain("<");
        expect(out).not.toContain(">");
        expect(out).toContain("&lt;");
        expect(out).toContain("&gt;");
      }
    } finally {
      globalThis.DOMParser = originalDOMParser;
    }
  });
});

describe("@avana/pack-renderer hardenMindMapHtml", () => {
  it("returns empty string for empty input", () => {
    expect(hardenMindMapHtml("")).toBe("");
  });

  it("injects strict CSP meta inside <head> when present", () => {
    const raw = "<!doctype html><html><head><title>Mind Map</title></head><body>OK</body></html>";
    const out = hardenMindMapHtml(raw);
    expect(out).toContain(
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:;">',
    );
    expect(out.indexOf("Content-Security-Policy")).toBeGreaterThan(out.indexOf("<head>"));
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("</head>"));
  });

  it("prepends strict CSP meta when no <head> tag exists", () => {
    const out = hardenMindMapHtml("<div>node</div>");
    expect(out.startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(out).toContain("<div>node</div>");
  });

  it("replaces any existing CSP meta tag with the strict policy", () => {
    const raw =
      '<html><head><meta http-equiv="Content-Security-Policy" content="default-src *"><title>T</title></head><body></body></html>';
    const out = hardenMindMapHtml(raw);
    expect(out).not.toContain("default-src *");
    expect(out.match(/Content-Security-Policy/gi)?.length).toBe(1);
    expect(out).toContain("default-src 'none'");
  });
});
