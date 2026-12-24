// The welcome email sent to people brought in from the Unstop sheet. Pure: data in, { subject, html, text } out
// (no database, no network), so /melonlusk can preview it.
//
// Email clients are far stricter than browsers: layout is nested tables, every style is inline, and the few
// things clients do support in <style> (the phone layout, Apple Mail's web fonts) only improve the picture,
// never hold it up. The look is the site's: forest green, amber, condensed capitals. Keep it short.
import { EVENT } from './event.js';

const C = {
  page: '#0E1713', card: '#17261F', raise: '#1D3027', line: '#2B4034', line2: '#3B5A49',
  ink: '#EDF1EF', mute: '#C1CBC6', dim: '#9BACA4', amber: '#F2B84B', amberInk: '#17261F', ok: '#86D49F',
};
const HEAD = "'Barlow Condensed','Arial Narrow','Roboto Condensed','Helvetica Neue',Arial,sans-serif";
const BODY = "'Helvetica Neue',Helvetica,Arial,sans-serif";

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Unstop names arrive as typed: "SUDEEP ANBARASAN", "navya jain". Tidy all-capitals and all-lowercase, leave the rest.
export function tidyName(value) {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (name && (name === name.toUpperCase() || name === name.toLowerCase())) {
    return name.toLowerCase().replace(/(^|[\s'’.-])([a-z\u00C0-\u024F])/g, (m, pre, ch) => pre + ch.toUpperCase());
  }
  return name;
}

// The fields an imported profile can still lack, put the way a person would say them.
const MISSING_WORDS = [
  [['dob'], 'date of birth'],
  [['yearOfStudy'], 'year of study'],
  [['graduationYear'], 'graduation year'],
  [['cgpa'], 'CGPA'],
  [['educationLevel', 'degree', 'branch'], 'degree and branch'],
  [['orgName', 'orgAddress'], 'college details'],
  [['vitEmail', 'personalEmail'], 'a second email address'],
  [['residence', 'hostelBlock', 'hostelRoom'], 'hostel or day-scholar details'],
];
export function missingSummary(keys = []) {
  const have = new Set(keys);
  const words = MISSING_WORDS.filter(([fields]) => fields.some((f) => have.has(f))).map(([, word]) => word);
  if (!words.length) return '';
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

// One line on where they stand with a team.
function teamLine(team) {
  const { teamMin: min, teamMax: max } = EVENT;
  if (!team) return `Start a team, or join a friend's with their code (${min} to ${max} people).`;
  const size = team.size === 1 ? '1 member' : `${team.size} members`;
  return `Your team ${team.name} is already set up (${size}${team.role === 'leader' ? ', you are the leader' : ''}).`;
}

function button(href, label) {
  const url = esc(href);
  return `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:56px;v-text-anchor:middle;width:320px;" arcsize="18%" stroke="f" fillcolor="${C.amber}"><w:anchorlock/><center style="color:${C.amberInk};font-family:Arial,sans-serif;font-size:17px;font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${url}" target="_blank" class="btn" style="display:inline-block;background:${C.amber};color:${C.amberInk};font-family:${BODY};font-size:17px;font-weight:700;line-height:20px;text-decoration:none;padding:18px 34px;border-radius:12px;mso-hide:all;">${esc(label)}&nbsp;&nbsp;&rarr;</a><!--<![endif]-->`;
}

// person: { name, email, team: { name, role: 'leader' | 'member', size, leaderName } | null, missing: [field keys] }
// options: { siteUrl, test }
export function welcomeEmail(person, { siteUrl, test = false } = {}) {
  const site = String(siteUrl || 'https://www.makeathon.in').replace(/\/+$/, '');
  const name = tidyName(person.name) || 'there';
  const email = String(person.email || '');
  const register = `${site}/register`;
  const team = teamLine(person.team);
  const missing = missingSummary(person.missing);
  const { registrationCloses, contactEmail } = EVENT;
  const subject = `${test ? '[Test] ' : ''}${EVENT.name}: finish your registration`;
  const intro = `Your Unstop registration is in. To complete your entry, finish it on our website and submit your idea by ${registrationCloses}.`;
  const still = missing ? `Still to add: ${missing}.` : '';
  const fee = 'Entry is free for VIT students. Others pay ₹500 per person, only if shortlisted.';

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${esc(subject)}</title>
<style>
@font-face{font-family:'Barlow Condensed';font-weight:600;src:url(${esc(site)}/fonts/barlow-condensed-600-latin.woff2) format('woff2');}
@media only screen and (max-width:540px){.shell{width:100%!important;}.px{padding-left:22px!important;padding-right:22px!important;}.btn{display:block!important;text-align:center!important;}}
</style>
</head>
<body style="margin:0;padding:0;width:100%;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(intro)}${'&nbsp;&zwnj;'.repeat(40)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" class="shell" width="520" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width:520px;max-width:520px;background:${C.card};border:1px solid ${C.line};border-radius:16px;">
    <tr><td class="px" style="padding:32px 36px;font-family:${BODY};font-size:16px;line-height:25px;color:${C.mute};">
      <div style="font-family:${HEAD};font-size:22px;line-height:26px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${C.ink};">Makeathon <span style="color:${C.amber};">2027</span></div>
      <p style="margin:22px 0 12px;color:${C.ink};">Hi ${esc(name)},</p>
      <p style="margin:0 0 12px;">${esc(intro)}</p>
      <p style="margin:0 0 24px;">${esc(team)}${still ? ` ${esc(still)}` : ''}</p>
      ${button(register, 'Complete my registration')}
      <p style="margin:24px 0 12px;">Sign in with <b style="color:${C.ink};">${esc(email)}</b>, the same email you used on Unstop.</p>
      <p style="margin:0 0 20px;">${esc(fee)}</p>
      <p style="margin:0;font-size:13px;line-height:20px;color:${C.dim};">Questions? <a href="mailto:${esc(contactEmail)}" style="color:${C.amber};">${esc(contactEmail)}</a><br>SELECT, VIT Vellore</p>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

  const text = [
    `Hi ${name},`,
    '',
    intro,
    `${team}${still ? ` ${still}` : ''}`,
    '',
    `Complete my registration: ${register}`,
    `Sign in with ${email}, the same email you used on Unstop.`,
    '',
    fee,
    '',
    `Questions? ${contactEmail}`,
    'SELECT, VIT Vellore',
  ].join('\n');

  return { subject, html, text };
}
