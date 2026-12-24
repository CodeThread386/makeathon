// Takes identifying details out of a submission before an OC member sees it. This catches the team's own names,
// addresses and numbers; anything cleverer (a nickname, a logo in a slide) is for the admin to hide by hand.
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (s) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(s).replace(/\\?\s+/g, '\\s*')}(?![\\p{L}\\p{N}])`, 'giu');

const GENERIC = [
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email hidden]'],
  [/\b(?:https?:\/\/|www\.)\S+/gi, '[link hidden]'],
  [/\b[\w-]+(?:\.[\w-]+)*\.(?:com|in|io|org|net|dev|app|me|co|ai|xyz)\/\S*/gi, '[link hidden]'], // github.com/someone
  [/(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[number hidden]'],
  [/\b\d{2}[A-Za-z]{3}\d{4}\b/g, '[number hidden]'], // VIT registration numbers
];

// team: { name, inviteCode }, members: participants rows
export function scrubber(team, members) {
  const secrets = new Set();
  const add = (v, min = 3) => { const s = String(v ?? '').trim(); if (s.length >= min) secrets.add(s); };
  add(team.name);
  add(team.invite_code, 6);
  for (const m of members) {
    add(m.full_name);
    for (const part of String(m.full_name ?? '').split(/[\s.]+/)) add(part, 4);
    add(m.vit_reg_no, 6);
    add(m.phone, 8);
    for (const e of [m.email, m.vit_email, m.personal_email]) { add(e, 5); add(String(e ?? '').split('@')[0], 5); }
  }
  const own = [...secrets].sort((a, b) => b.length - a.length).map(word);
  return (value) => {
    let out = String(value ?? '');
    for (const [re, mask] of GENERIC) out = out.replace(re, mask);
    for (const re of own) out = out.replace(re, '[name hidden]');
    return out;
  };
}
