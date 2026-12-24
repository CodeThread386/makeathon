// /screen: asks the server about once a second what to show. If the connection drops it keeps showing the last thing,
// keeps the countdown and rotation running, and picks up again by itself.
import { paint } from './screen-view.js';

const KEEP = 'mk-screen';
const stage = document.getElementById('stage');
let screen = { views: [{ type: 'idle' }], countdown: { remaining: 0 } };
let tag = '';
let offset = 0; // server time minus this computer's time
let failures = 0;
try { const kept = JSON.parse(localStorage.getItem(KEEP)); if (kept) ({ screen, offset } = kept); } catch { /* start idle */ }

const draw = () => paint(stage, screen, Date.now() + offset);

async function poll() {
  try {
    const asked = Date.now();
    const res = await fetch(`/api/screen?have=${tag}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    offset = data.now - (asked + Date.now()) / 2;
    if (!data.same) {
      screen = data;
      tag = data.tag || '';
      try { localStorage.setItem(KEEP, JSON.stringify({ screen, offset })); } catch { /* storage full or off */ }
    }
    failures = 0;
    draw();
  } catch {
    failures += 1;
  }
  document.getElementById('offline').hidden = failures < 3;
  // once a second; slower while the network is down
  setTimeout(poll, failures ? Math.min(5000, 1000 * failures) : 1000);
}

const full = document.getElementById('full');
let lock = null;
const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ } };
const goFull = () => { document.documentElement.requestFullscreen?.().catch(() => {}); awake(); };
full.addEventListener('click', goFull);
document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') goFull(); });
document.addEventListener('fullscreenchange', () => { full.hidden = Boolean(document.fullscreenElement); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && lock) awake(); });
// the button gets out of the way by itself
setTimeout(() => { full.hidden = true; }, 15000);

draw();
setInterval(draw, 250);
poll();
