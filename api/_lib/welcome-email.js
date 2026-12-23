// The welcome email sent to people brought in from the Unstop sheet. Pure: data in, { subject, html, text } out
// (no database, no network), so /melonlusk can preview it and the tests can render it.
//
// Email clients are far stricter than browsers: layout is nested tables, every style is inline, and the few
// things clients do support in <style> (the phone layout, Apple Mail's web fonts) only improve the picture,
// never hold it up. The look is the site's: forest green, amber, condensed capitals. The header image is
// brand/email-banner.jpg (scripts/email-banner/ draws it).
import { EVENT } from './event.js';

const C = {
  page: '#0E1713', card: '#17261F', raise: '#1D3027', line: '#2B4034', line2: '#3B5A49',
  ink: '#EDF1EF', mute: '#C1CBC6', dim: '#9BACA4', amber: '#F2B84B', amberInk: '#17261F', ok: '#86D49F',
};
const HEAD = "'Barlow Condensed','Arial Narrow','Roboto Condensed','Helvetica Neue',Arial,sans-serif";
const BODY = "'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'DM Mono','SFMono-Regular',Menlo,Consolas,'Courier New',monospace";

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

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const trackCount = () => EVENT.tracks.filter((t) => !t.ownProblem).length;
const trackWords = () => NUMBER_WORDS[trackCount()] ?? String(trackCount());
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// What the team box says depends on whether the person leads a team, sits in one, or has none yet.
function teamLines(team) {
  const { teamMin: min, teamMax: max } = EVENT;
  if (!team) {
    return { title: 'Your team', name: '', body: `Next you will start a team and lead it, or join a friend's with their 6-character code. A team has ${min} to ${max} people.` };
  }
  const size = team.size === 1 ? 'one member so far' : `${team.size} members so far`;
  const cap = sentence;
  if (team.role === 'leader') {
    return {
      title: 'Your team · you are the leader', name: team.name,
      body: team.size >= min
        ? `${cap(size)} (up to ${max}). Teammates who registered on Unstop will find their place waiting when they sign in with their own Unstop email.`
        : `${cap(size)}, and a team needs ${min} to ${max}. Teammates from Unstop will find their place waiting when they sign in, and you can invite more from the Team step.`,
    };
  }
  return {
    title: 'Your team', name: team.name,
    body: `${team.leaderName ? `Led by ${tidyName(team.leaderName)}, with ` : ''}${team.leaderName ? size : cap(size)}. Your seat is already saved: sign in and you will see it.`,
  };
}

function button(href, label) {
  const url = esc(href);
  return `<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:56px;v-text-anchor:middle;width:320px;" arcsize="18%" stroke="f" fillcolor="${C.amber}"><w:anchorlock/><center style="color:${C.amberInk};font-family:Arial,sans-serif;font-size:17px;font-weight:bold;">${esc(label)}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a href="${url}" target="_blank" class="btn" style="display:inline-block;background:${C.amber};color:${C.amberInk};font-family:${BODY};font-size:17px;font-weight:700;line-height:20px;text-decoration:none;padding:18px 34px;border-radius:12px;mso-hide:all;">${esc(label)}&nbsp;&nbsp;&rarr;</a><!--<![endif]-->`;
}

const label = (text, color = C.amber) => `<div style="font-family:${MONO};font-size:11px;line-height:16px;letter-spacing:.2em;text-transform:uppercase;color:${color};">${text}</div>`;

function step(n, title, body, last = false) {
  return `<tr><td valign="top" width="52" style="padding:0 0 ${last ? 0 : 22}px;">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="38" height="38" align="center" valign="middle" style="width:38px;height:38px;border-radius:19px;background:${C.raise};border:1px solid ${C.line2};font-family:${MONO};font-size:13px;color:${C.amber};">${n}</td></tr></table>
  </td><td valign="top" style="padding:0 0 ${last ? 0 : 22}px;">
    <div style="font-family:${HEAD};font-size:22px;line-height:26px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;color:${C.ink};padding-top:5px;">${title}</div>
    <div style="font-family:${BODY};font-size:15px;line-height:23px;color:${C.mute};padding-top:3px;">${body}</div>
  </td></tr>`;
}

// person: { name, email, team: { name, role: 'leader' | 'member', size, leaderName } | null, missing: [field keys] }
// options: { siteUrl, test }
export function welcomeEmail(person, { siteUrl, test = false } = {}) {
  const site = String(siteUrl || 'https://www.makeathon.in').replace(/\/+$/, '');
  const name = tidyName(person.name) || 'there';
  const email = String(person.email || '');
  const register = `${site}/register`;
  const team = teamLines(person.team);
  const missing = missingSummary(person.missing);
  const { dates, venue, registrationCloses, contactEmail, prizePool } = EVENT;
  const subject = `${test ? '[Test] ' : ''}Welcome to ${EVENT.name}! One more step to finish your registration`;
  const preheader = `Your Unstop registration is in. Finish your entry on our website: it takes about five minutes.`;

  const steps = [
    step('01', 'Finish your profile', `Unstop shared your name and phone number, and we have filled those in.${missing ? ` Still to add: <b style="color:${C.ink};">${esc(missing)}</b>.` : ' Check that everything is right.'}`),
    step('02', 'Get your team in place', person.team ? 'Your team is already created from Unstop. Confirm it, and add anyone who is missing.' : `Start a team and lead it, or join a friend's with their 6-character code. ${EVENT.teamMin} to ${EVENT.teamMax} people per team.`),
    step('03', 'Choose a track', `${sentence(trackWords())} tracks, each with four problem statements. Or pick <i>Open Innovation</i> and bring a problem of your own. The team leader chooses.`),
    step('04', 'List the hardware you need', 'Search the parts list and tap what your team will use. Add anything that is not listed.'),
    step('05', 'Submit your idea', 'A title, a short summary and a link to your document. This is what we screen, so make it sharp.', true),
  ].join('');

  const roadmapCell = (tag, title, body, first) => `<td class="rm" valign="top" width="33%" style="padding:18px ${first ? '14px 18px 0' : '0 18px 18px'};${first ? '' : `border-left:1px solid ${C.line};`}">${label(tag, C.dim)}<div style="font-family:${HEAD};font-size:20px;line-height:24px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:${C.ink};padding-top:6px;">${title}</div><div style="font-family:${BODY};font-size:13px;line-height:19px;color:${C.mute};padding-top:3px;">${body}</div></td>`;

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no">
<title>${esc(subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
@font-face{font-family:'Barlow Condensed';font-style:normal;font-weight:600;src:url(${esc(site)}/fonts/barlow-condensed-600-latin.woff2) format('woff2');}
@font-face{font-family:'DM Mono';font-style:normal;font-weight:400;src:url(${esc(site)}/fonts/dm-mono-400-latin.woff2) format('woff2');}
body,table,td,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table,td{mso-table-lspace:0;mso-table-rspace:0;}
img{-ms-interpolation-mode:bicubic;border:0;outline:none;text-decoration:none;}
a{color:${C.amber};}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;}
@media only screen and (max-width:620px){
  .shell{width:100%!important;}
  .px{padding-left:22px!important;padding-right:22px!important;}
  .h1{font-size:44px!important;line-height:46px!important;}
  .rm{display:block!important;width:100%!important;box-sizing:border-box;padding:14px 0 0!important;border-left:0!important;}
  .btn{display:block!important;text-align:center!important;}
  .em{font-size:14px!important;line-height:22px!important;}
}
</style>
</head>
<body style="margin:0;padding:0;width:100%;background:${C.page};">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(preheader)}${'&nbsp;&zwnj;'.repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td align="center" style="padding:28px 12px 36px;">

  <table role="presentation" class="shell" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    <tr><td style="padding:0 6px 14px;">${label(`${esc(EVENT.name)} &nbsp;·&nbsp; SELECT, VIT Vellore`, C.dim)}</td></tr>
  </table>

  <table role="presentation" class="shell" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.card}" style="width:600px;max-width:600px;background:${C.card};border:1px solid ${C.line};border-radius:18px;overflow:hidden;">

    <tr><td style="padding:0;line-height:0;font-size:0;"><a href="${esc(site)}/" target="_blank"><img src="${esc(site)}/brand/email-banner.jpg" width="600" height="320" alt="${esc(EVENT.name)}: a hardware hackathon at VIT Vellore, ${esc(dates)}" style="display:block;width:100%;max-width:600px;height:auto;background:${C.card};color:${C.amber};font-family:${HEAD};font-size:28px;"></a></td></tr>

    <tr><td class="px" style="padding:6px 44px 8px;">
      ${label('&#9679;&nbsp; Unstop registration received')}
      <div class="h1" style="font-family:${HEAD};font-size:60px;line-height:60px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:${C.ink};padding-top:14px;">Welcome aboard.</div>
      <div style="font-family:${HEAD};font-size:26px;line-height:30px;font-weight:400;letter-spacing:.02em;color:${C.amber};padding-top:8px;">Your Unstop registration is in. Now let&rsquo;s get your entry across the line.</div>
    </td></tr>

    <tr><td class="px" style="padding:22px 44px 0;font-family:${BODY};font-size:16px;line-height:26px;color:${C.mute};">
      <p style="margin:0 0 16px;color:${C.ink};">Hi ${esc(name)},</p>
      <p style="margin:0 0 16px;">Thank you for registering for <b style="color:${C.ink};">${esc(EVENT.name)}</b> on Unstop. We are genuinely happy you are taking part: 36 hours of real hardware, a hall full of people who love building things, and an idea of yours at the centre of it.</p>
      <p style="margin:0 0 6px;">Here is the one thing we need from you. <b style="color:${C.ink};">Unstop gave us your name and contact details, but the rest of the registration happens on our website.</b> We have already set up your profile${person.team ? ' and your team' : ''}, so you only pick up where Unstop left off. It takes about five minutes to get going.</p>
    </td></tr>

    <tr><td class="px" align="center" style="padding:26px 44px 8px;">
      ${button(register, 'Complete my registration')}
      <div style="font-family:${BODY};font-size:13px;line-height:20px;color:${C.dim};padding-top:16px;">Entries close on <b style="color:${C.amber};">${esc(registrationCloses)}</b>. &nbsp;·&nbsp; <a href="${esc(register)}" target="_blank" style="color:${C.dim};text-decoration:underline;">${esc(register.replace(/^https?:\/\//, ''))}</a></div>
    </td></tr>

    <tr><td class="px" style="padding:26px 44px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.raise};border:1px solid ${C.line2};border-left:4px solid ${C.amber};border-radius:12px;">
        <tr><td style="padding:18px 22px;">
          ${label('Sign in with this email')}
          <div class="em" style="font-family:${MONO};font-size:19px;line-height:28px;color:${C.ink};padding:6px 0 8px;overflow-wrap:anywhere;">${esc(email)}</div>
          <div style="font-family:${BODY};font-size:14px;line-height:22px;color:${C.mute};">Use Google or an emailed code, with <b style="color:${C.ink};">the same address you gave Unstop</b>. That is how we match you to the details${person.team ? ' and the team' : ''} we have already set up. A different address starts a second, empty registration.</div>
        </td></tr>
      </table>
    </td></tr>

    <tr><td class="px" style="padding:14px 44px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.page};border:1px solid ${C.line};border-radius:12px;">
        <tr><td style="padding:18px 22px;">
          ${label(esc(team.title), C.dim)}
          ${team.name ? `<div style="font-family:${HEAD};font-size:30px;line-height:34px;font-weight:600;letter-spacing:.03em;text-transform:uppercase;color:${C.ink};padding-top:6px;">${esc(team.name)}</div>` : ''}
          <div style="font-family:${BODY};font-size:14px;line-height:22px;color:${C.mute};padding-top:${team.name ? 4 : 8}px;">${esc(team.body)}</div>
        </td></tr>
      </table>
    </td></tr>

    <tr><td class="px" style="padding:40px 44px 0;">
      ${label("What's left")}
      <div style="font-family:${HEAD};font-size:34px;line-height:38px;font-weight:600;letter-spacing:.02em;text-transform:uppercase;color:${C.ink};padding:8px 0 22px;">Five steps, one sitting</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${steps}</table>
    </td></tr>

    <tr><td class="px" style="padding:40px 44px 0;">
      ${label('After you submit')}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:14px;border-top:1px solid ${C.line};border-bottom:1px solid ${C.line};">
        <tr>
          ${roadmapCell('Stage 1', 'Idea screening', 'We read every idea and shortlist the strongest.', true)}
          ${roadmapCell('Then', 'Shortlist', 'Shortlisted teams hear from us directly.')}
          ${roadmapCell('Stage 2', esc(dates), `${esc(venue)}. Build for 36 hours.${prizePool ? ` Prize pool ${esc(prizePool)}.` : ''}`)}
        </tr>
      </table>
    </td></tr>

    <tr><td class="px" style="padding:34px 44px 40px;font-family:${BODY};font-size:15px;line-height:24px;color:${C.mute};">
      <p style="margin:0 0 6px;">Stuck, or something looks wrong? Just reply to this email, or write to <a href="mailto:${esc(contactEmail)}" style="color:${C.amber};">${esc(contactEmail)}</a>. We are happy to help.</p>
      <p style="margin:18px 0 0;color:${C.ink};">See you in Vellore,<br><span style="font-family:${HEAD};font-size:20px;letter-spacing:.06em;text-transform:uppercase;color:${C.amber};">Team ${esc(EVENT.name)}</span></p>
    </td></tr>
  </table>

  <table role="presentation" class="shell" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    <tr><td class="px" align="center" style="padding:22px 24px 0;font-family:${BODY};font-size:12px;line-height:19px;color:${C.dim};">
      You are receiving this one-time message because you registered for ${esc(EVENT.name)} on Unstop with <span style="color:${C.mute};">${esc(email)}</span>.<br>
      <a href="${esc(site)}/" target="_blank" style="color:${C.dim};">Website</a> &nbsp;·&nbsp; <a href="${esc(site)}/privacy" target="_blank" style="color:${C.dim};">Privacy</a> &nbsp;·&nbsp; <a href="${esc(site)}/terms" target="_blank" style="color:${C.dim};">Terms</a><br>
      <span style="display:inline-block;padding-top:8px;">SELECT &nbsp;·&nbsp; VIT Vellore</span>
    </td></tr>
  </table>

</td></tr>
</table>
</body>
</html>`;

  const text = [
    `${test ? '[Test] ' : ''}WELCOME ABOARD.`,
    'Your Unstop registration is in. Now let us get your entry across the line.',
    '',
    `Hi ${name},`,
    '',
    `Thank you for registering for ${EVENT.name} on Unstop. We are genuinely happy you are taking part: 36 hours of real hardware, a hall full of people who love building things, and an idea of yours at the centre of it.`,
    '',
    `Here is the one thing we need from you. Unstop gave us your name and contact details, but the rest of the registration happens on our website. We have already set up your profile${person.team ? ' and your team' : ''}, so you only pick up where Unstop left off. It takes about five minutes.`,
    '',
    `COMPLETE MY REGISTRATION: ${register}`,
    `Entries close on ${registrationCloses}.`,
    '',
    `SIGN IN WITH THIS EMAIL: ${email}`,
    `Use Google or an emailed code, with the same address you gave Unstop. That is how we match you to the details${person.team ? ' and the team' : ''} we have already set up. A different address starts a second, empty registration.`,
    '',
    `${team.title.toUpperCase()}${team.name ? `: ${team.name}` : ''}`,
    team.body,
    '',
    "WHAT'S LEFT (five steps, one sitting)",
    `1. Finish your profile.${missing ? ` Still to add: ${missing}.` : ''}`,
    `2. Get your team in place.`,
    `3. Choose a track: ${trackWords()} tracks with four problem statements each, or Open Innovation with a problem of your own.`,
    '4. List the hardware you need.',
    '5. Submit your idea: a title, a short summary and a link to your document.',
    '',
    'AFTER YOU SUBMIT',
    `Stage 1: we read every idea and shortlist the strongest. Shortlisted teams hear from us directly. Stage 2: ${dates}, ${venue}, 36 hours of building.${prizePool ? ` Prize pool ${prizePool}.` : ''}`,
    '',
    `Stuck, or something looks wrong? Reply to this email or write to ${contactEmail}.`,
    '',
    'See you in Vellore,',
    `Team ${EVENT.name}`,
    '',
    '--',
    `You are receiving this one-time message because you registered for ${EVENT.name} on Unstop with ${email}.`,
    `${site}/   ${site}/privacy   ${site}/terms`,
  ].join('\n');

  return { subject, html, text };
}
