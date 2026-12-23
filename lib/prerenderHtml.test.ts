import { describe, expect, it } from 'vitest';
import { crawlableBody, renderPage } from './prerenderHtml';

const TEMPLATE =
  '<html><head><title>Spotlight</title><meta name="description" content="default" /></head><body><div id="root"></div></body></html>';
const page = (title: string) =>
  renderPage(
    TEMPLATE,
    { title, description: title, canonical: 'https://x.test/', ogType: 'website', image: null, jsonLd: { name: title } } as never,
    crawlableBody(title, 'intro', []),
  );

describe('renderPage', () => {
  // Every one of these means something to String.replace.
  it.each(["Cash $$ Money", "Rock $& Roll", "Before $` After", "The $' Heist"])('prints %s as written', (title) => {
    const doc = new DOMParser().parseFromString(page(title), 'text/html');
    expect(doc.title).toBe(title);
    expect(doc.querySelector('h1')!.textContent).toBe(title);
    expect(JSON.parse(doc.querySelector('script')!.textContent!)).toEqual({ name: title });
    expect(page(title).match(/<\/head>/g)).toHaveLength(1);
  });

  it('replaces the template defaults and escapes markup', () => {
    const html = page('</title><script>x</script>');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html).not.toContain('content="default"');
    expect(html).not.toContain('<script>x');
  });
});
