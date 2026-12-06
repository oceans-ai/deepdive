/**
 * The platform's emails in deepdive's look (scheme C · Control Room, as Keycloak's own: dev/keycloak/themes/deepdive/
 * email): the dark bar with the name, a white card, the violet button. Inline styles only (email clients).
 *
 * emailPage() makes a whole email; the mail sender (jobs/mail.ts) puts any email written as a fragment (not a whole
 * page) into the same frame, so every email the platform sends looks the same.
 */
const FONT = "'Barlow',Arial,sans-serif";
export const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);

export interface EmailParts {
  title?: string;
  /** HTML (already escaped where it holds what people typed) */
  body: string;
  button?: string;
  href?: string;
  small?: string;
}

export function emailPage(p: EmailParts): string {
  const button = p.button && p.href
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0;"><tr><td style="background:#4F20F9;border-radius:3px;">`
      + `<a href="${esc(p.href)}" style="display:inline-block;padding:12px 22px;font:600 15px/1 ${FONT};color:#FFFFFF;text-decoration:none;">${p.button}</a></td></tr></table>`
      + `<p style="margin:0;font-size:12px;color:#55555F;">Or open this link: <a href="${esc(p.href)}" style="color:#4F20F9;word-break:break-all;">${esc(p.href)}</a></p>`
    : '';
  return `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:0;background:#EBEBEE;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EBEBEE;padding:24px 12px;"><tr><td align="center">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #CFCFD6;border-radius:4px;">`
    + `<tr><td style="background:#1C1D26;padding:18px 28px;border-radius:4px 4px 0 0;"><span style="font:600 22px/1 ${FONT};color:#E8E8EC;letter-spacing:.01em;">deepdive</span>`
    + `<span style="display:inline-block;width:28px;height:3px;background:#8C5FF6;margin-left:10px;vertical-align:middle;"></span>`
    + `<span style="float:right;font:400 12px/22px ${FONT};color:#A9A9B4;">by oceans.ai</span></td></tr>`
    + `<tr><td style="padding:28px;font:400 15px/1.55 ${FONT};color:#18181D;">`
    + (p.title ? `<h1 style="margin:0 0 14px;font:600 22px/1.25 ${FONT};color:#18181D;">${p.title}</h1>` : '')
    + p.body + button
    + (p.small ? `<p style="margin:18px 0 0;font-size:13px;color:#55555F;">${p.small}</p>` : '')
    + `</td></tr></table></td></tr></table></body></html>`;
}

/** An email written as a fragment, in the frame; a whole page (its own <html>) is left as it is. */
export function framed(html: string): string {
  return /<html[\s>]|<!doctype/i.test(html) ? html : emailPage({ body: html });
}
