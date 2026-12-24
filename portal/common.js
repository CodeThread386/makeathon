// Shared by /review, /checkin and /judge: helpers, the top bar, toasts and the sign-in box.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
export const time = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

// A request that cannot hang for ever on a weak venue network.
export async function api(path, body) {
  const init = { credentials: 'same-origin', signal: AbortSignal.timeout(15000) };
  if (body) Object.assign(init, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let res;
  try { res = await fetch(path, init); } catch { throw Object.assign(new Error('No connection. Check the network and try again.'), { status: 0 }); }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `Request failed (${res.status})`), { status: res.status, field: data?.field });
  return data;
}

let toastTimer = 0;
export function toast(message, bad = false) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.toggle('bad', bad);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), bad ? 6000 : 3000);
}

export async function busy(btn, fn) {
  if (!btn || btn.getAttribute('aria-busy') === 'true') return;
  const html = btn.innerHTML;
  btn.setAttribute('aria-busy', 'true');
  btn.innerHTML = '<span class="spin" aria-hidden="true"></span>Working';
  try { return await fn(); } finally { btn.removeAttribute('aria-busy'); btn.innerHTML = html; }
}

export function who(text, onSignOut) {
  $('#who').textContent = text || '';
  const out = $('#signout');
  out.hidden = !onSignOut;
  out.onclick = onSignOut || null;
}

export async function signOut() {
  try { await api('/api/auth', { action: 'logout' }); } catch { /* already gone */ }
  location.reload();
}

// Google, or a code by email, the same as the registration page. `next` is where Google sends people back to.
export async function signIn(view, { next, title, lede, done }) {
  who('');
  let providers = { enabled: false, email: false };
  try { providers = await api('/api/google?status=1'); } catch { /* shown below */ }
  view.innerHTML = `<div class="signin"><h2>${title}</h2><p class="lede">${lede}</p>
    ${providers.enabled ? `<a class="gbtn" href="/api/google?next=${next}">Continue with Google</a>` : ''}
    ${providers.enabled && providers.email ? '<div class="or">or get a code by email</div>' : ''}
    ${providers.email ? `<form id="f-email" novalidate><label class="lbl" for="in-email">Email</label>
      <input class="in" id="in-email" type="email" autocomplete="email" maxlength="254"><button class="btn" type="submit">Send code</button></form>
    <form id="f-code" novalidate hidden><label class="lbl" for="in-code">6-digit code from the email</label>
      <input class="in code-in" id="in-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><button class="btn" type="submit">Sign in</button></form>` : ''}
    ${providers.enabled || providers.email ? '' : '<div class="note bad"><span>Sign-in is not available right now.</span></div>'}
    <p class="err" role="alert"></p></div>`;
  const err = $('.err', view);
  let email = '';
  $('#f-email', view)?.addEventListener('submit', (e) => {
    e.preventDefault();
    email = $('#in-email').value.trim().toLowerCase();
    err.textContent = '';
    busy($('button', e.target), async () => {
      try {
        await api('/api/auth', { action: 'request', email });
        $('#f-email').hidden = true; $('#f-code').hidden = false; $('#in-code').focus();
      } catch (x) { err.textContent = x.message; }
    });
  });
  $('#f-code', view)?.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    busy($('button', e.target), async () => {
      try { await api('/api/auth', { action: 'verify', email, code: $('#in-code').value.replace(/\D/g, '') }); done(); }
      catch (x) { err.textContent = x.message; }
    });
  });
}

export function denied(view, message) {
  view.innerHTML = `<div class="signin"><h2>No access</h2><div class="note bad"><span>${esc(message)}</span></div>
    <button class="btn" type="button" id="b-out">Sign in with another account</button></div>`;
  $('#b-out', view).addEventListener('click', signOut);
}

export function failed(view, message, retry) {
  view.innerHTML = `<div class="note bad"><span>${esc(message)}</span></div><p><button class="btn" type="button" id="b-again">Try again</button></p>`;
  $('#b-again', view).addEventListener('click', retry);
}
