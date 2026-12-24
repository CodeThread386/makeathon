// The Makeathon look around every email sent from "Send email" in /melonlusk. The admin writes plain text; this puts
// the header, heading and footer around it. Email apps are strict: nested tables, inline styles, nothing else needed.
import { EVENT } from './event.js';

const C = { page: '#E9EDEA', forest: '#17261F', deep: '#122019', amber: '#F2B84B', paper: '#FFFFFF', ink: '#1B2420', mute: '#5C6862', line: '#DCE2DE', onDark: '#EDF1EF', dim: '#A9B8B0' };
const HEAD = "'Barlow Condensed','Arial Narrow','Roboto Condensed','Helvetica Neue',Arial,sans-serif";
const BODY = "'Helvetica Neue',Helvetica,Arial,sans-serif";

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ESC[c]);
const linkify = (html) => html.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (u) => `<a href="${u}" style="color:#8A5B00;text-decoration:underline;">${u}</a>`);

const P = `margin:0 0 16px;font-family:${BODY};font-size:16px;line-height:26px;color:${C.ink};`;

const button = (url, label) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 22px;"><tr><td bgcolor="${C.amber}" style="border-radius:6px;background:${C.amber};">
<a href="${esc(url)}" target="_blank" style="display:inline-block;padding:14px 30px;font-family:${BODY};font-size:15px;font-weight:bold;letter-spacing:.04em;color:${C.deep};text-decoration:none;">${esc(label)}</a></td></tr></table>`;

// Blank lines make paragraphs; lines starting with "- " make a list; the sign-up link on a line of its own is a button.
function blocks(text, link) {
  return text.split(/\n{2,}/).map((block) => {
    const out = [];
    let lines = [];
    let items = [];
    const flush = () => {
      if (lines.length) out.push(`<p style="${P}">${lines.map((l) => linkify(esc(l))).join('<br>')}</p>`);
      if (items.length) out.push(`<ul style="margin:0 0 16px;padding:0 0 0 22px;">${items.map((i) => `<li style="${P}margin:0 0 6px;">${linkify(esc(i))}</li>`).join('')}</ul>`);
      lines = [];
      items = [];
    };
    for (const line of block.split('\n')) {
      const item = /^\s*[-•]\s+(.*)$/.exec(line);
      if (line.trim() === link) { flush(); out.push(button(link, 'Open my Makeathon page')); }
      else if (item) { if (lines.length) flush(); items.push(item[1]); }
      else { if (items.length) flush(); lines.push(line); }
    }
    flush();
    return out.join('');
  }).join('');
}

// subject and text are already filled in for one person. `extra` is trusted HTML (the check-in QR code).
export function mailTemplate({ subject, text, site, link, extra = '' }) {
  const { dates, venue, contactEmail } = EVENT;
  const preview = text.split('\n').filter(Boolean).slice(0, 3).join(' ').slice(0, 140);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<style>@media only screen and (max-width:620px){.shell{width:100%!important}.px{padding-left:22px!important;padding-right:22px!important}.mark{font-size:23px!important;letter-spacing:.06em!important}}</style></head>
<body style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" class="shell" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
  <tr><td class="px" bgcolor="${C.forest}" style="background:${C.forest};border-radius:10px 10px 0 0;padding:24px 40px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="56" valign="middle"><img src="${esc(site)}/brand/icon-192.png" width="56" height="56" alt="" style="display:block;border:0;border-radius:10px;"></td>
      <td valign="middle" style="padding-left:16px;">
        <div class="mark" style="font-family:${HEAD};font-size:30px;line-height:32px;font-weight:bold;letter-spacing:.12em;color:${C.onDark};">MAKEATHON <span style="color:${C.amber};">2027</span></div>
        <div style="font-family:${BODY};font-size:12px;line-height:18px;letter-spacing:.08em;color:${C.dim};">SELECT &middot; VIT VELLORE</div>
      </td></tr></table>
  </td></tr>
  <tr><td height="4" bgcolor="${C.amber}" style="height:4px;background:${C.amber};font-size:0;line-height:0;">&nbsp;</td></tr>
  <tr><td class="px" bgcolor="${C.paper}" style="background:${C.paper};padding:34px 40px 18px;">
    <h1 style="margin:0 0 22px;padding:0 0 16px;border-bottom:1px solid ${C.line};font-family:${HEAD};font-size:28px;line-height:34px;font-weight:bold;color:${C.forest};">${esc(subject)}</h1>
    ${blocks(text, link)}${extra}
  </td></tr>
  <tr><td class="px" bgcolor="${C.forest}" style="background:${C.forest};border-radius:0 0 10px 10px;padding:22px 40px;font-family:${BODY};font-size:13px;line-height:21px;color:${C.dim};">
    <b style="color:${C.onDark};">Makeathon 2027</b> &middot; ${esc(dates)} &middot; ${esc(venue)}<br>
    Questions? Write to <a href="mailto:${esc(contactEmail)}" style="color:${C.amber};">${esc(contactEmail)}</a> or visit <a href="${esc(site)}/" style="color:${C.amber};">makeathon.in</a>.<br>
    You are receiving this because you registered for Makeathon 2027.
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}
