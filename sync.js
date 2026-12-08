/* ==========================================================
   Sincronización con la nube (Supabase)
   ----------------------------------------------------------
   - Los datos siempre se guardan primero en el dispositivo
     (IndexedDB), así la app funciona sin internet.
   - Cada cambio queda en una "bandeja de salida" y se sube
     a la nube apenas hay conexión y sesión iniciada.
   - Al abrir la app se descargan los cambios hechos en otros
     dispositivos. Cada persona solo ve sus propios datos
     (seguridad a nivel de fila en la base de datos).
   ========================================================== */
const Sync = (() => {
  const URL_BASE = 'https://tiwgbmhrtcqiyyikyxaa.supabase.co';
  const API_KEY = 'sb_publishable_e5BCbpS4be9uRN1tXnwZ6Q_-zF8cFGZ';
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
    del(k) { try { localStorage.removeItem(k); } catch (_) {} }
  };
  const K = { session: 'fc_session', outbox: 'fc_outbox', lastPull: 'fc_lastPull', linked: 'fc_linkedUser', lastSync: 'fc_lastSync' };
  let busy = false, timer = null, state = 'idle', lastError = '';

  /* ---------- Estado visible ---------- */
  function setState(s, err) {
    state = s; lastError = err || '';
    const b = document.getElementById('cloudBtn');
    if (!b) return;
    const pend = Object.keys(LS.get(K.outbox, {})).length;
    const map = {
      off: ['☁️', 'Sincronización desactivada: toca para activarla', 'off'],
      ok: ['☁️', 'Todo guardado en la nube', 'ok'],
      busy: ['🔄', 'Sincronizando…', 'busy'],
      pending: ['⏳', `${pend} cambio(s) por subir`, 'pending'],
      error: ['⚠️', 'Sin conexión con la nube: se guardará al reconectar', 'error']
    };
    const [ico, title, cls] = map[s] || map.off;
    b.textContent = ico; b.title = title; b.dataset.state = cls;
    const info = document.getElementById('syncInfo');
    if (info) info.innerHTML = statusHTML();
  }
  function statusHTML() {
    const ses = session(); const pend = Object.keys(LS.get(K.outbox, {})).length;
    const last = LS.get(K.lastSync, null);
    if (!ses) return 'No has iniciado sesión. Tus datos solo están en este dispositivo.';
    return `Conectada como <b>${esc(ses.user.email)}</b><br>Última sincronización: ${last ? new Date(last).toLocaleString('es-CO') : 'nunca'}<br>
      Cambios por subir: ${pend}${lastError ? `<br><span class="neg">${esc(lastError)}</span>` : ''}`;
  }

  /* ---------- Sesión ---------- */
  const session = () => LS.get(K.session, null);
  async function authCall(path, body) {
    const r = await fetch(`${URL_BASE}/auth/v1/${path}`, {
      method: 'POST', headers: { apikey: API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(traducir(j.msg || j.error_description || j.message || j.error || `Error ${r.status}`));
    return j;
  }
  function traducir(m) {
    const t = String(m);
    if (/Invalid login credentials/i.test(t)) return 'Correo o contraseña incorrectos.';
    if (/already registered|already exists/i.test(t)) return 'Ese correo ya tiene cuenta. Usa “Iniciar sesión”.';
    if (/Password should be at least/i.test(t)) return 'La contraseña debe tener al menos 6 caracteres.';
    if (/Email not confirmed/i.test(t)) return 'Debes confirmar el correo antes de iniciar sesión.';
    if (/invalid.*email|Unable to validate email/i.test(t)) return 'El correo no es válido.';
    if (/Signups not allowed/i.test(t)) return 'No se permiten cuentas nuevas en esta app.';
    return t;
  }
  function storeSession(j) {
    const s = { access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000, user: { id: j.user.id, email: j.user.email } };
    LS.set(K.session, s); return s;
  }
  async function token() {
    let s = session(); if (!s) return null;
    if (Date.now() > s.expires_at - 60000) {
      try { s = storeSession(await authCall('token?grant_type=refresh_token', { refresh_token: s.refresh_token })); }
      catch (e) { if (navigator.onLine) { LS.del(K.session); setState('off'); } throw e; }
    }
    return s.access_token;
  }
  async function signUp(email, password) {
    const j = await authCall('signup', { email, password });
    if (!j.access_token) {
      // Si el proyecto pide confirmar el correo, se intenta iniciar sesión directamente
      return signIn(email, password);
    }
    storeSession(j); await link(); return true;
  }
  async function signIn(email, password) {
    storeSession(await authCall('token?grant_type=password', { email, password }));
    await link(); return true;
  }
  function signOut() {
    LS.del(K.session); LS.del(K.linked); LS.del(K.lastPull); LS.set(K.outbox, {});
    setState('off');
  }

  /* ---------- REST ---------- */
  async function rest(path, opts = {}) {
    const t = await token();
    const r = await fetch(`${URL_BASE}/rest/v1/${path}`, {
      ...opts, headers: { apikey: API_KEY, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || `Error ${r.status}`); }
    return r.status === 204 ? null : r.json().catch(() => null);
  }

  /* ---------- Bandeja de salida ---------- */
  function enqueue(store, id, data) {
    if (!id) return;
    const ob = LS.get(K.outbox, {});
    ob[`${store}|${id}`] = { store, id: String(id), data: data || null, deleted: !data, t: Date.now() };
    LS.set(K.outbox, ob);
    if (session()) { setState('pending'); schedule(1500); }
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => run(), ms); }

  async function push() {
    const ses = session(); const ob = LS.get(K.outbox, {});
    const items = Object.entries(ob);
    for (let i = 0; i < items.length; i += 400) {
      const chunk = items.slice(i, i + 400);
      await rest('records?on_conflict=user_id,store,id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(chunk.map(([, v]) => ({ user_id: ses.user.id, store: v.store, id: v.id, data: v.data, deleted: v.deleted })))
      });
      const now = LS.get(K.outbox, {});
      for (const [k, v] of chunk) if (now[k] && now[k].t === v.t) delete now[k];
      LS.set(K.outbox, now);
    }
  }

  async function pull() {
    let since = LS.get(K.lastPull, null), changed = false;
    for (;;) {
      const q = `records?select=store,id,data,deleted,updated_at&order=updated_at.asc&limit=1000${since ? `&updated_at=gt.${encodeURIComponent(since)}` : ''}`;
      const rows = await rest(q);
      if (!rows || !rows.length) break;
      const ob = LS.get(K.outbox, {});
      for (const r of rows) {
        if (ob[`${r.store}|${r.id}`] || !DB.STORES.includes(r.store)) continue;
        if (r.deleted) await DB.del(r.store, r.store === 'settings' ? r.id : r.id, { silent: true });
        else if (r.data) await DB.put(r.store, r.data, { silent: true });
        changed = true;
      }
      since = rows[rows.length - 1].updated_at;
      LS.set(K.lastPull, since);
      if (rows.length < 1000) break;
    }
    return changed;
  }

  /** Primera conexión de este dispositivo con la cuenta. */
  async function link() {
    const ses = session();
    if (LS.get(K.linked, null) === ses.user.id) return run();
    const any = await rest('records?select=id&deleted=eq.false&limit=1');
    if (!any || !any.length) {
      // La nube está vacía: se suben todos los datos de este dispositivo
      LS.set(K.outbox, {});
      for (const s of DB.STORES) for (const r of await DB.all(s)) enqueue(s, DB.keyOf(s, r), r);
    } else {
      // La nube ya tiene datos: este dispositivo adopta los datos de la nube
      for (const s of DB.STORES) await DB.clear(s, { silent: true });
      LS.set(K.outbox, {}); LS.del(K.lastPull);
    }
    LS.set(K.linked, ses.user.id);
    await run(true);
  }

  async function run(forceRender) {
    if (!session()) { setState('off'); return; }
    if (busy) { schedule(2000); return; }
    if (!navigator.onLine) { setState('error', ''); return; }
    busy = true; setState('busy');
    try {
      await push();
      const changed = await pull();
      LS.set(K.lastSync, new Date().toISOString());
      if (changed || forceRender) { await loadAll(); await ensurePeriods(); await applyRecurringSalary(); render(); }
      const pend = Object.keys(LS.get(K.outbox, {})).length;
      setState(pend ? 'pending' : 'ok');
      if (pend) schedule(3000);
    } catch (e) {
      setState('error', e.message);
      schedule(30000);
    } finally { busy = false; }
  }

  function init() {
    DB.onChange((store, id, data) => enqueue(store, id, data));
    window.addEventListener('online', () => run());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); });
    setInterval(() => { if (document.visibilityState === 'visible') run(); }, 60000);
    setState(session() ? 'pending' : 'off');
    if (session()) run();
  }

  return { init, run, signUp, signIn, signOut, session, statusHTML, get state() { return state; } };
})();
