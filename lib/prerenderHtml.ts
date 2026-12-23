import type { PageMeta } from "../shared/seo.js";

// The HTML scripts/prerender.ts writes. Separate from it because that file
// starts a build as soon as it is imported.

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** JSON-LD sits inside a <script> block, so the one sequence that can break
 *  out of it has to go. Escaping the whole payload as HTML would corrupt the
 *  JSON instead. */
function safeJsonLd(payload: Record<string, unknown>): string {
  return JSON.stringify(payload).replace(/</g, "\\u003c");
}

function metaTags(meta: PageMeta): string {
  const tags = [
    `<title>${escapeHtml(meta.title)}</title>`,
    `<meta name="description" content="${escapeHtml(meta.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(meta.canonical)}" />`,
    `<meta property="og:site_name" content="Spotlight" />`,
    `<meta property="og:type" content="${meta.ogType}" />`,
    `<meta property="og:title" content="${escapeHtml(meta.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(meta.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(meta.canonical)}" />`,
    `<meta name="twitter:card" content="${meta.image ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${escapeHtml(meta.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(meta.description)}" />`,
  ];
  if (meta.image) {
    tags.push(`<meta property="og:image" content="${escapeHtml(meta.image)}" />`);
    tags.push(`<meta name="twitter:image" content="${escapeHtml(meta.image)}" />`);
  }
  if (meta.jsonLd) {
    tags.push(`<script type="application/ld+json">${safeJsonLd(meta.jsonLd)}</script>`);
  }
  return tags.join("\n    ");
}

/**
 * The content a crawler reads.
 *
 * Rendered inside #root, which React's createRoot clears on mount — so this is
 * what a crawler (and a reader on a slow connection) sees, and it is replaced
 * by the live app the moment JavaScript runs. Deliberately not hidden markup
 * off-screen: content a user can never see is cloaking, and the point here is
 * that the HTML and the rendered page say the same thing.
 */
export function crawlableBody(heading: string, intro: string, items: { label: string; href: string }[]): string {
  const list = items
    .map(
      (item, i) =>
        `<li><a href="${escapeHtml(item.href)}">${i + 1}. ${escapeHtml(item.label)}</a></li>`,
    )
    .join("");
  return (
    `<div><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(intro)}</p>` +
    (list ? `<ol>${list}</ol>` : "") +
    `</div>`
  );
}

export function renderPage(template: string, meta: PageMeta, body: string): string {
  // The template's own <title> and description are the site-wide defaults;
  // replacing rather than appending avoids two of each, which search engines
  // resolve unpredictably.
  let html = template
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<meta\s+name="description"[^>]*>\s*/i, "");
  // Functions, because a replacement string treats `$&` and friends as
  // patterns and a title can contain a dollar sign.
  html = html.replace("</head>", () => `  ${metaTags(meta)}\n  </head>`);
  html = html.replace('<div id="root"></div>', () => `<div id="root">${body}</div>`);
  return html;
}
