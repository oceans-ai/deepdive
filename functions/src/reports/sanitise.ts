import sanitizeHtml = require('sanitize-html');

/**
 * A text block's rich text, cleaned (the reports plan, R1): paragraphs, emphasis, lists, simple tables and links, and
 * nothing else. No scripts, no styles (colours and fonts are the brand's, which site users can't change), no images
 * (images are blocks of their own) and no links anywhere but the web and email.
 */
export function cleanRichText(html: string): string {
  return sanitizeHtml(html || '', {
    allowedTags: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'ul', 'ol', 'li', 'blockquote', 'h4', 'h5',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a', 'span', 'hr'],
    allowedAttributes: { a: ['href'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
  });
}
