// What the event pages share: load, "Run setup" when the tables are missing, errors, redraw and optional refresh.
import { $, act, api, busy, esc, pageHead, toast } from './core.js';

export function panel({ hash, title, desc, load, paint, every = 0 }) {
  let root = null;
  let data = null;
  let timer = 0;
  let last = Promise.resolve();   // changes go to the server one at a time, in the order they were pressed
  const here = () => root && root.isConnected && location.hash.split('?')[0] === hash;
  const head = () => pageHead({ crumbs: [[title]], title, desc });

  async function reload(quiet = false) {
    try {
      data = await load();
    } catch (e) {
      if (!here()) return;
      if (quiet) return; // keep what is shown; the next round tries again
      const setup = e.status === 409 && /Run setup/.test(e.message);
      root.innerHTML = `${head()}<div class="alert ${setup ? 'warn' : 'bad'}">${esc(e.message)}
        <div class="row"><button class="btn primary" type="button" id="p-go">${setup ? 'Run setup' : 'Try again'}</button></div></div>`;
      $('#p-go', root).addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
        try { if (setup) await act('setup'); await reload(); } catch (err) { toast(err.message, true); }
      }));
      return;
    }
    if (!here()) return;
    // a background refresh must not wipe a box someone is typing in
    const typing = quiet && root.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if (!typing) draw();
  }

  function draw() {
    const y = window.scrollY;
    root.innerHTML = head();
    const body = document.createElement('div');
    root.appendChild(body);
    paint(body, data, ui);
    window.scrollTo(0, y);
  }

  const ui = {
    reload,
    redraw: draw,
    // runs one change on the server, says what happened and reloads
    async run(button, path, action, payload = {}) {
      const send = async () => {
        try {
          const r = await api(path, { action, ...payload });
          await reload();
          if (r?.message) toast(r.message);
          return r;
        } catch (e) { toast(e.message, true); return null; }
      };
      const change = () => (last = last.then(send));
      return button ? busy(button, change) : change();
    },
  };

  return function render(view) {
    root = view;
    clearInterval(timer);
    if (data) draw(); else root.innerHTML = `${head()}<div class="muted"><span class="spin"></span> Loading…</div>`;
    reload();
    if (every) timer = setInterval(() => { if (!here()) clearInterval(timer); else if (!document.hidden && !$('#dlg').open) reload(true); }, every);
  };
}

export const options = (list, chosen) => list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(chosen) ? 'selected' : ''}>${esc(label)}</option>`).join('');
