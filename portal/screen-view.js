// Draws the big screen into any box: full screen at /screen, and small as the preview in the admin console.
// Everything is sized in cqw/cqh (a share of the box), so both look the same.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

const PER_PAGE = { leaderboard: 8, teams: 10, schedule: 5, tracks: 6 };
const PAGE_MS = 8000;

export const clockText = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${h ? `${h}:` : ''}${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

// long lists are shown a page at a time
function page(list, per, now) {
  const pages = Math.max(1, Math.ceil(list.length / per));
  const at = Math.floor(now / PAGE_MS) % pages;
  return { items: list.slice(at * per, (at + 1) * per), note: pages > 1 ? `Page ${at + 1} of ${pages}` : '' };
}

const head = (title, note = '') => `<h1>${esc(title)}</h1>${note ? `<p class="note">${esc(note)}</p>` : ''}`;
const board = (rows) => `<ol class="board" style="--n:${Math.max(8, rows.length)}">${rows.map((r) => `<li class="${r.cls || ''}"><span class="rank">${r.rank}</span><span class="name">${r.team ? `${esc(r.team)}<small>${r.teamNo ?? ''}</small>` : '?'}</span><span class="score">${r.score ?? ''}</span></li>`).join('')}</ol>`;
const logo = '<img class="logo" src="/brand/icon-512.png" alt="">';

const VIEWS = {
  idle: () => `${logo}<h1 class="hero">Makeathon <em>2027</em></h1><p class="lead">VIT Vellore · 19–20 January 2027</p>`,
  message: (v) => `<h1 class="hero">${esc(v.title)}</h1><p class="lead pre">${esc(v.text)}</p>`,
  phases: (v) => `${head('Now')}<p class="huge">${v.current.length ? v.current.map(esc).join(' · ') : 'Break'}</p>${v.next ? `<p class="lead">Next: <b>${esc(v.next)}</b></p>` : ''}`,
  countdown: (v, c) => {
    const left = c.countdown.endsAt ? c.countdown.endsAt - c.now : c.countdown.remaining;
    return `${head(c.countdown.label || 'Countdown')}<p class="clock ${left <= 60000 && c.countdown.endsAt ? 'soon' : ''}">${left <= 0 && c.countdown.endsAt ? "Time's up" : clockText(left)}</p>`;
  },
  schedule: (v, c) => { const p = page(v.items, PER_PAGE.schedule, c.now); return `${head('Schedule', p.note)}<ul class="sched">${p.items.map((i) => `<li><b>${esc(i.time)}</b><span>${esc(i.title)}</span></li>`).join('') || '<li><span>To be announced</span></li>'}</ul>`; },
  leaderboard: (v, c) => {
    if (v.hidden) return `${head('Leaderboard')}<p class="huge">Hidden until the reveal</p>`;
    const p = page(v.rows, PER_PAGE.leaderboard, c.now);
    const note = [v.frozen ? 'Standings are frozen' : '', p.note].filter(Boolean).join(' · ');
    return `${head(v.title === 'Overall' ? 'Leaderboard' : v.title, note)}${p.items.length ? board(p.items) : '<p class="lead">No scores yet</p>'}`;
  },
  reveal: (v) => {
    const hidden = v.total - v.rows.length;
    // places come out from the last to the first
    const rows = [...Array.from({ length: hidden }, (_, i) => ({ rank: i + 1, cls: 'wait' })), ...v.rows.map((r, i) => ({ ...r, cls: i === 0 ? 'new' : '' }))];
    return `${head(v.title)}${board(rows)}`;
  },
  teams: (v, c) => { const p = page(v.teams, PER_PAGE.teams, c.now); return `${head(v.title, p.note)}${p.items.length ? `<ul class="cards">${p.items.map((t) => `<li><b>${t.teamNo ?? ''}</b><span>${esc(t.name)}</span></li>`).join('')}</ul>` : '<p class="lead">To be announced</p>'}`; },
  tracks: (v, c) => { const p = page(v.tracks, PER_PAGE.tracks, c.now); return `${head('Tracks', p.note)}<ul class="tracks">${p.items.map((t) => `<li><b>${esc(t.name)}</b><span>${esc(t.focus || '')}</span></li>`).join('')}</ul>`; },
  call: (v) => `<p class="lead">${v.teamNo ? `Team ${v.teamNo}` : ''}</p><h1 class="hero">${esc(v.team || `Team ${v.teamNo}`)}</h1><p class="lead">please report to</p><p class="huge">${esc(v.place || 'the help desk')}</p>`,
  stats: (v) => `${head('Makeathon so far')}<ul class="nums">${v.items.map(([k, n]) => `<li><b>${n}</b><span>${esc(k)}</span></li>`).join('')}</ul>`,
  info: (v) => {
    if (v.kind === 'wifi') return `${head(v.title || 'Wi-Fi')}<p class="lead">Network</p><p class="huge">${esc(v.wifi.name || '—')}</p><p class="lead">Password</p><p class="huge">${esc(v.wifi.password || '—')}</p>`;
    if (v.kind === 'qr') return `${head(v.title || 'Scan me')}${v.qr ? `<img class="qr" src="${v.qr}" alt="QR code"><p class="lead">${esc(v.text || v.link)}</p>` : '<p class="lead">No link set</p>'}`;
    if (v.kind === 'sponsors') return `${head(v.title || 'Our sponsors')}<div class="logos">${v.logos.map((l) => `<img src="${esc(l.src)}" alt="${esc(l.name)}">`).join('') || '<p class="lead">No logos yet</p>'}</div>`;
    return `<h1 class="hero">${esc(v.title || 'Break')}</h1><p class="lead pre">${esc(v.text || '')}</p>`;
  },
};

// screen: what /api/screen returned; now: the server's time
export function paint(box, screen, now) {
  if (screen.blank && !screen.urgent) { set(box, '<div class="blank"></div>'); return; }
  const views = screen.views?.length ? screen.views : [{ type: 'idle' }];
  const view = views[Math.floor(now / ((screen.every || 15) * 1000)) % views.length];
  const body = screen.urgent
    ? `<section class="view urgent"><h1>Attention</h1><p class="huge pre">${esc(screen.urgent)}</p></section>`
    : `<section class="view v-${view.type}">${(VIEWS[view.type] || VIEWS.idle)(view, { now, countdown: screen.countdown || { remaining: 0 } })}</section>`;
  const ticker = screen.ticker ? `<div class="ticker"><span style="animation-duration:${Math.max(14, screen.ticker.length / 5)}s">${esc(screen.ticker)}</span></div>` : '';
  set(box, body + ticker);
}

// only touch the page when something changed, so animations are not restarted every tick
function set(box, html) {
  if (box.dataset.html === html) return;
  // a ticking clock or a turning page changes the view; the scrolling ticker must carry on
  const old = box.querySelector('.ticker');
  const next = document.createElement('div');
  next.innerHTML = html;
  const ticker = next.querySelector('.ticker');
  if (old && ticker && old.textContent === ticker.textContent) {
    [...box.children].forEach((c) => { if (c !== old) c.remove(); });
    ticker.remove();
    box.prepend(...next.children);
  } else box.innerHTML = html;
  box.dataset.html = html;
}
