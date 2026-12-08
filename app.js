/* ==========================================================
   Mis Finanzas — lógica de la interfaz
   ========================================================== */
'use strict';

/* ---------- Estado en memoria (espejo de IndexedDB) ---------- */
const S = {
  settings: {}, categories: [], periods: [], expenses: [], incomes: [],
  receivables: [], carContributions: [], savingsGoals: [], savingsMovements: []
};
let month = currentMonth();
let view = 'inicio';
let charts = [];
const gf = { month: null, cat: '', from: '', to: '', q: '' };     // filtros de gastos
const rf = { status: 'todas' };                                    // filtro cuentas por cobrar
const cmp = { a: null, b: null };                                  // comparación de meses

/* ---------- Utilidades ---------- */
const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0, minimumFractionDigits: 0 });
const NUM = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const fmt = n => COP.format(Math.round(Number(n) || 0)).replace(/\s/g, '\u00a0');
const fmtNum = n => NUM.format(Math.round(Number(n) || 0));
const parseMoney = s => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
function todayISO() { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function currentMonth() { return todayISO().slice(0, 7); }
const monthName = m => { const [y, mo] = m.split('-').map(Number); return `${MESES[mo - 1]} de ${y}`; };
const monthShort = m => { const [y, mo] = m.split('-').map(Number); return `${MESES[mo - 1].slice(0, 3)} ${String(y).slice(2)}`; };
const fmtDate = d => d ? d.split('-').reverse().join('/') : '—';
const lastDay = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo, 0).getDate(); };
const defaultDate = () => month === currentMonth() ? todayISO() : `${month}-01`;
const pctTxt = p => p === Infinity ? 'sin presupuesto' : `${Math.round(p)}%`;
const catById = id => S.categories.find(c => c.id === id);
const PAY_METHODS = ['Efectivo', 'Transferencia', 'Tarjeta débito', 'Tarjeta crédito', 'Otro'];
const INCOME_CATS = ['Salario', 'Pago de deuda', 'Ingreso adicional', 'Bonificación', 'Otros'];
const PALETTE = ['#c0394d', '#e07a5f', '#d4a017', '#8e1f33', '#e8899a', '#b5651d', '#9c6b98', '#f2a48c', '#6d3a4a', '#d9776b', '#a0785a', '#8f7f82'];

/* ---------- Persistencia ---------- */
async function loadAll() {
  for (const s of DB.STORES) {
    const rows = await DB.all(s);
    if (s === 'settings') { S.settings = {}; rows.forEach(r => S.settings[r.key] = r.value); }
    else S[s] = rows;
  }
}
async function save(store, obj) {
  await DB.put(store, obj);
  const arr = S[store]; const i = arr.findIndex(x => x.id === obj.id);
  if (i >= 0) arr[i] = obj; else arr.push(obj);
  return obj;
}
async function remove(store, id) {
  await DB.del(store, id);
  S[store] = S[store].filter(x => x.id !== id);
}
async function setSetting(k, v) { S.settings[k] = v; await DB.setSetting(k, v); }

/* ---------- Datos iniciales ---------- */
const DEFAULT_CATS = [
  ['Mercado', '🛒', 500000, 'fijo'], ['Cota / apartamento', '🏠', 500000, 'fijo'], ['Thor', '🐶', 300000, 'fijo'],
  ['Administración', '🏢', 200000, 'fijo'], ['Claro', '📱', 100000, 'fijo'], ['Transporte', '🚌', 0, 'variable'],
  ['Alimentación fuera de casa', '🍽️', 0, 'variable'], ['Compras personales', '🛍️', 0, 'variable'], ['Salud', '🩺', 0, 'variable'],
  ['Entretenimiento', '🎬', 0, 'variable'], ['Carro de Cota', '🚗', 0, 'fijo'], ['Otros', '📦', 0, 'variable']
];

async function seedIfNeeded() {
  if (S.settings.initialized) return;
  const start = currentMonth();
  const budgets = {};
  for (let i = 0; i < DEFAULT_CATS.length; i++) {
    const [name, icon, budget, type] = DEFAULT_CATS[i];
    const c = { id: uid(), name, icon, color: PALETTE[i % PALETTE.length], defaultType: type, order: i,
                isCar: name === 'Carro de Cota', isOther: name === 'Otros' };
    await save('categories', c);
    if (!c.isCar) budgets[c.id] = budget;
  }
  await save('periods', { id: start, salary: 2770000, carMonthly: 1170000, budgets });
  await save('savingsGoals', { id: uid(), name: 'Ahorro general', target: 0, createdAt: todayISO() });
  await setSetting('startMonth', start);
  await setSetting('salaryRecurring', true);
  await setSetting('salaryDay', 1);
  await setSetting('carName', 'Carro de Cota');
  await setSetting('carPrice', 0);
  await setSetting('carGoal', 0);
  await setSetting('alertPct', 80);
  await setSetting('skippedRecurring', []);
  await setSetting('initialized', true);
}

/** Crea el período de cada mes (desde el inicio hasta hoy) copiando el anterior. */
async function ensurePeriods() {
  const start = S.settings.startMonth || currentMonth();
  for (const m of Calc.monthRange(start, currentMonth())) {
    if (!S.periods.find(p => p.id === m)) {
      const prev = Calc.periodFor(S, m);
      await save('periods', { id: m, salary: prev.salary, carMonthly: prev.carMonthly, budgets: { ...prev.budgets } });
    }
  }
}

async function ensurePeriod(m) {
  let p = S.periods.find(x => x.id === m);
  if (!p) {
    const prev = Calc.periodFor(S, m);
    p = await save('periods', { id: m, salary: prev.beforeStart ? 0 : prev.salary, carMonthly: prev.beforeStart ? 0 : prev.carMonthly, budgets: { ...prev.budgets } });
  }
  return p;
}

/** Salario recurrente: crea el ingreso del mes una sola vez (clave única por mes). */
async function applyRecurringSalary() {
  if (!S.settings.salaryRecurring) return;
  const start = S.settings.startMonth || currentMonth();
  const day = Math.max(1, Math.min(31, Number(S.settings.salaryDay) || 1));
  const skipped = S.settings.skippedRecurring || [];
  const today = todayISO();
  for (const m of Calc.monthRange(start, currentMonth())) {
    const key = 'sal-' + m;
    if (skipped.includes(key) || S.incomes.some(i => i.recurringKey === key)) continue;
    const date = `${m}-${String(Math.min(day, lastDay(m))).padStart(2, '0')}`;
    if (date > today) continue;
    const p = Calc.periodFor(S, m);
    if (!p.salary) continue;
    await save('incomes', { id: key, desc: 'Salario', amount: p.salary, date, category: 'Salario', notes: 'Ingreso recurrente automático', recurringKey: key });
  }
}

/* ---------- Navegación ---------- */
const VIEWS = {
  inicio: { t: 'Inicio', ico: '🏠', r: renderDashboard },
  comovoy: { t: '¿Cómo voy?', ico: '🧭', r: renderComoVoy },
  gastos: { t: 'Gastos', ico: '💸', r: renderGastos },
  ingresos: { t: 'Ingresos', ico: '💰', r: renderIngresos },
  presupuestos: { t: 'Presupuestos', ico: '📊', r: renderPresupuestos },
  carro: { t: 'Mi carro de Cota', short: 'Carro', ico: '🚗', r: renderCarro },
  cobrar: { t: 'Cuentas por cobrar', short: 'Por cobrar', ico: '🤝', r: renderCobrar },
  ahorros: { t: 'Ahorros', ico: '🐷', r: renderAhorros },
  historial: { t: 'Historial mensual', short: 'Historial', ico: '🗓️', r: renderHistorial },
  ajustes: { t: 'Ajustes y copias', short: 'Ajustes', ico: '⚙️', r: renderAjustes }
};

function buildNav() {
  document.getElementById('nav').innerHTML = Object.entries(VIEWS)
    .map(([k, v]) => `<a href="#${k}" data-view="${k}"><span class="ico">${v.ico}</span>${v.t}</a>`).join('');
  document.getElementById('bottomNav').innerHTML = ['inicio', 'gastos', 'carro', 'cobrar']
    .map(k => `<a href="#${k}" data-view="${k}"><span class="ico">${VIEWS[k].ico}</span>${VIEWS[k].short || VIEWS[k].t}</a>`).join('')
    + `<a href="#" id="moreBtn"><span class="ico">☰</span>Más</a>`;
}

function go(v) { if (location.hash !== '#' + v) location.hash = v; else render(); }

function render() {
  view = (location.hash.slice(1) || 'inicio');
  if (!VIEWS[view]) view = 'inicio';
  charts.forEach(c => c.destroy()); charts = [];
  document.querySelectorAll('[data-view]').forEach(a => a.classList.toggle('active', a.dataset.view === view));
  document.getElementById('viewTitle').textContent = VIEWS[view].t;
  document.getElementById('monthSel').value = month;
  document.title = `${VIEWS[view].t} · Mis Finanzas`;
  const el = document.getElementById('view');
  el.innerHTML = VIEWS[view].r();
  if (VIEWS[view].after) VIEWS[view].after();
  drawPendingCharts();
  animateNumbers();
  document.getElementById('sidebar').classList.remove('open');
}

/* ---------- Componentes ---------- */
function kpi(label, value, sub = '', accent = 'var(--primary)', icon = '', href = '') {
  const tag = href ? 'a' : 'div';
  return `<${tag} class="card kpi" style="--accent:${accent}"${href ? ` href="#${href}"` : ''}><div class="label">${icon ? `<span class="ico-b">${icon}</span>` : ''} ${esc(label)}</div>
    <div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ''}${href ? '<span class="go">›</span>' : ''}</${tag}>`;
}
/** Cifra animada: se cuenta desde 0 al mostrarse. */
const money = n => `<span data-count="${Math.round(Number(n) || 0)}">${fmt(n)}</span>`;
function ring(p, calm) {
  const v = Math.max(0, Math.min(100, p || 0)), r = 22, c = 2 * Math.PI * r;
  const col = calm ? '#cf4256' : p > 100 ? '#7a1626' : p >= Number(S.settings.alertPct || 80) ? '#e0892b' : '#cf4256';
  return `<div class="ring"><svg width="54" height="54"><circle cx="27" cy="27" r="${r}" fill="none" stroke="rgba(176,48,63,.12)" stroke-width="6"/>
    <circle cx="27" cy="27" r="${r}" fill="none" stroke="${col}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c}" data-ring="${c * (1 - v / 100)}" style="transition:stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)"/></svg><b>${Math.round(p || 0)}%</b></div>`;
}
function feat(label, icon, value, p, left, right, href, calm) {
  return `<a class="card feat" href="#${href}"><div class="bubble"></div>${ring(p, calm)}<div class="label"><span class="ico-b" style="--accent:#cf4256">${icon}</span>${esc(label)}</div>
    <div class="value">${money(value)}</div>${progress(p, calm ? '' : p > 100 ? 'bad' : p >= Number(S.settings.alertPct || 80) ? 'warn' : '')}<div class="sub"><span>${left}</span><span>${right}</span></div></a>`;
}
function featTrio(s, compact) {
  return `  <div class="grid feature${compact ? ' compact' : ''}">
    ${feat('Salario mensual', '💼', s.salary, s.salary ? s.income / s.salary * 100 : 0, `Recibido: ${fmt(s.income)}`, s.income >= s.salary ? '✅ Completo' : `Falta ${fmt(s.salary - s.income)}`, 'ingresos', true)}
    ${feat('Gastos presupuestados', '📊', s.budgetTotal, s.salary ? s.budgetTotal / s.salary * 100 : 0, `${s.salary ? Math.round(s.budgetTotal / s.salary * 100) : 0}% del salario`, `Sin asignar: ${fmt(s.unassigned)}`, 'presupuestos')}
    ${feat('Gastos realizados', '💸', s.spent, s.budgetTotal ? s.spent / s.budgetTotal * 100 : 0, `${s.budgetTotal ? Math.round(s.spent / s.budgetTotal * 100) : 0}% del presupuesto`, s.budgetDiff >= 0 ? `Te quedan ${fmt(s.budgetDiff)}` : `Excedido ${fmt(-s.budgetDiff)}`, 'gastos')}
  </div>
`;
}
function animateNumbers() {
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('[data-ring]').forEach(el => requestAnimationFrame(() => requestAnimationFrame(() => el.style.strokeDashoffset = el.dataset.ring)));
  if (reduce) return;
  document.querySelectorAll('[data-count]').forEach(el => {
    const end = Number(el.dataset.count); if (!end) return;
    const t0 = performance.now(), dur = 900;
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(end * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
function progress(p, cls = '') {
  const w = p === Infinity ? 100 : Math.max(0, Math.min(100, p));
  return `<div class="progress ${cls}"><span style="width:${w}%"></span></div>`;
}
function budgetState(spent, budget) {
  const alert = Number(S.settings.alertPct || 80);
  if (budget <= 0) return spent > 0 ? { cls: 'bad', chip: 'bad', txt: 'Sin presupuesto' } : { cls: '', chip: '', txt: 'Sin movimientos' };
  const p = spent / budget * 100;
  if (p > 100) return { cls: 'bad', chip: 'bad', txt: `Superado ${fmt(spent - budget)}` };
  if (p >= alert) return { cls: 'warn', chip: 'warn', txt: p >= 100 ? 'Al límite' : 'Cerca del límite' };
  return { cls: '', chip: 'good', txt: 'Dentro del presupuesto' };
}
const signed = n => `<span class="${n < 0 ? 'neg' : n > 0 ? 'pos' : ''}">${fmt(n)}</span>`;
const emptyBox = t => `<div class="card empty">${t}</div>`;

/* ---------- Gráficos ---------- */
let pendingCharts = [];
function chart(id, cfg) { pendingCharts.push([id, cfg]); return `<div class="chart-box"><canvas id="${id}"></canvas></div>`; }
const shortMoney = v => Math.abs(v) >= 1e6 ? `$${(v / 1e6).toFixed(1).replace('.', ',')} M` : Math.abs(v) >= 1e3 ? `$${Math.round(v / 1e3)} mil` : `$${v}`;
function drawPendingCharts() {
  if (typeof Chart === 'undefined') { pendingCharts = []; return; }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = '#8a646b';
  for (const [id, cfg] of pendingCharts) {
    const el = document.getElementById(id); if (!el) continue;
    cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: { duration: 350 } }, cfg.options || {});
    cfg.options.plugins = Object.assign({
      legend: { position: 'bottom', labels: { boxWidth: 12, usePointStyle: true } },
      tooltip: { callbacks: { label: c => `${c.dataset.label || c.label}: ${fmt(c.parsed.y ?? c.parsed)}` } }
    }, cfg.options.plugins || {});
    if (cfg.type !== 'doughnut') {
      cfg.options.scales = Object.assign({
        y: { beginAtZero: true, suggestedMax: 100000, ticks: { callback: shortMoney }, grid: { color: 'rgba(176,48,63,.08)' } },
        x: { grid: { display: false } }
      }, cfg.options.scales || {});
    }
    charts.push(new Chart(el, cfg));
  }
  pendingCharts = [];
}
function lastMonths(n) {
  const from = Calc.shiftMonth(month, -(n - 1)); const first = Calc.firstMonth(S, month);
  return Calc.monthRange(first > from && first <= month ? first : from, month);
}

/* ---------- Resumen en texto ---------- */
function summarySentence(s) {
  const when = s.month === currentMonth() ? 'Este mes' : `En ${monthName(s.month)}`;
  if (!s.income && !s.spent && !s.carPaidMonth) return `${when} aún no hay movimientos registrados. Tienes ${fmt(s.carAssigned)} asignados al carro de Cota.`;
  let t = `${when} recibiste ${fmt(s.income)}, gastaste ${fmt(s.spent)}, destinaste ${fmt(s.carCommitted)} al carro`;
  if (s.carPaidMonth < s.carAssigned) t += ` (abonado: ${fmt(s.carPaidMonth)})`;
  if (s.savingsNet > 0) t += `, ahorraste ${fmt(s.savingsNet)}`;
  if (s.savingsNet < 0) t += `, retiraste ${fmt(-s.savingsNet)} de tus ahorros`;
  t += s.available >= 0 ? ` y te quedan ${fmt(s.available)} disponibles.` : ` y tienes un faltante de ${fmt(-s.available)}.`;
  if (s.budgetTotal > 0) t += s.budgetDiff >= 0 ? ` Vas ${fmt(s.budgetDiff)} por debajo de tu presupuesto de gastos.` : ` Superaste tu presupuesto de gastos en ${fmt(-s.budgetDiff)}.`;
  return t;
}

/* ==========================================================
   VISTA: INICIO (Dashboard)
   ========================================================== */
function renderDashboard() {
  const s = Calc.monthSummary(S, month);
  const acc = Calc.accumulatedAvailable(S, month);
  const alerts = s.byCategory.filter(x => budgetState(x.spent, x.budget).cls);
  const lastB = S.settings.lastBackup;
  const hasData = S.expenses.length + S.incomes.length + S.carContributions.length > 3;
  const needBackup = hasData && (!lastB || (Date.now() - new Date(lastB).getTime()) > 30 * 864e5);

  const spentCats = s.byCategory.filter(x => x.spent > 0);
  const bvr = s.byCategory.filter(x => x.budget > 0 || x.spent > 0);
  const months = lastMonths(6);
  const months12 = lastMonths(12);
  const sums = months.map(m => Calc.monthSummary(S, m));

  return `
  ${typeof Sync !== 'undefined' && !Sync.session() ? `<div class="alert warn">☁️ <div><b>Tus datos solo están en este dispositivo.</b> <a href="#ajustes">Inicia sesión en la nube</a> para verlos y registrarlos igual en el celular y en el computador.</div></div>` : ''}
  ${needBackup ? `<div class="alert info">💾 <div>${lastB ? 'Hace más de un mes que no haces una copia de seguridad.' : 'Aún no has hecho una copia de seguridad.'} <a href="#ajustes">Descárgala aquí</a> para no perder tu información.</div></div>` : ''}
  <div class="card hero">
    <h2>🧭 ¿Cómo voy este mes?</h2>
    <p class="summary">${esc(summarySentence(s))}</p>
    <div class="chips">
      <span class="chip">${s.budgetTotal ? `${Math.round(s.spent / s.budgetTotal * 100)}% del presupuesto usado` : 'Sin presupuesto definido'}</span>
      <span class="chip">🚗 ${s.carGoal ? `${s.carPct.toFixed(1).replace('.', ',')}% de la meta del carro` : 'Define la meta del carro'}</span>
      ${alerts.length ? `<span class="chip">⚠️ ${alerts.length} categoría(s) en alerta</span>` : '<span class="chip">✅ Categorías en orden</span>'}
      <a class="chip" href="#comovoy">Ver detalle →</a>
    </div>
  </div>

  ${featTrio(s)}
  <div class="grid kpis section">
    ${kpi('Dinero disponible', `<span class="${s.available < 0 ? 'neg' : ''}">${money(s.available)}</span>`, `Saldo acumulado: ${fmt(acc)}`, '#2e8b57', '👛', 'comovoy')}
    ${kpi('Destinado al carro', money(s.carAssigned), `Abonado este mes: ${fmt(s.carPaidMonth)}`, 'var(--car)', '🚗', 'carro')}
    ${kpi('Total abonado al carro', money(s.carTotal), s.carGoal ? `${s.carPct.toFixed(1).replace('.', ',')}% de ${fmt(s.carGoal)}` : 'Meta sin definir', 'var(--car)', '🏁', 'carro')}
    ${kpi('Me deben', money(s.owedPending), `Total prestado: ${fmt(s.owedTotal)}`, '#9c4a8f', '🤝', 'cobrar')}
    ${kpi('Ya me pagaron', money(s.owedReceived), `Este mes: ${fmt(s.incomeFromDebts)}`, '#9c4a8f', '✅', 'cobrar')}
    ${kpi('Ahorros acumulados', money(s.savingsTotal), `Movimiento del mes: ${fmt(s.savingsNet)}`, '#e07a5f', '🐷', 'ahorros')}
  </div>

  <div class="grid two section">
    <div class="card"><h3>Distribución de mis gastos</h3>
      ${spentCats.length ? chart('cDist', { type: 'doughnut', data: { labels: spentCats.map(x => x.cat.name),
        datasets: [{ data: spentCats.map(x => x.spent), backgroundColor: spentCats.map(x => x.cat.color), borderWidth: 2, borderColor: '#fff' }] },
        options: { cutout: '62%', plugins: { legend: { position: 'right' }, tooltip: { callbacks: { label: c => `${c.label}: ${fmt(c.parsed)}` } } } } })
        : '<div class="empty">Aún no hay gastos este mes.</div>'}
    </div>
    <div class="card"><h3>Presupuesto vs. gasto real</h3>
      ${bvr.length ? chart('cBvr', { type: 'bar', data: { labels: bvr.map(x => x.cat.name),
        datasets: [{ label: 'Presupuesto', data: bvr.map(x => x.budget), backgroundColor: 'rgba(232,137,154,.35)', borderRadius: 8 },
                   { label: 'Gastado', data: bvr.map(x => x.spent), backgroundColor: bvr.map(x => x.spent > x.budget ? '#7a1626' : '#cf4256'), borderRadius: 8 }] } })
        : '<div class="empty">Define presupuestos para comparar.</div>'}
    </div>
    <div class="card"><h3>Evolución de mis ahorros</h3>
      ${chart('cSav', { type: 'line', data: { labels: months12.map(monthShort),
        datasets: [{ label: 'Ahorro acumulado', data: months12.map(m => Calc.savingsBalance(S, null, m)), borderColor: '#e07a5f', backgroundColor: 'rgba(224,122,95,.15)', fill: true, tension: .3 }] } })}
    </div>
    <div class="card"><h3>Evolución de los pagos del carro</h3>
      ${chart('cCar', { type: 'line', data: { labels: months12.map(monthShort),
        datasets: [{ label: 'Total abonado', data: months12.map(m => Calc.sum(S.carContributions.filter(c => c.date.slice(0, 7) <= m))), borderColor: '#c9822b', backgroundColor: 'rgba(201,130,43,.14)', fill: true, tension: .3 },
          ...(s.carGoal ? [{ label: 'Meta', data: months12.map(() => s.carGoal), borderColor: '#999', borderDash: [6, 6], pointRadius: 0 }] : [])] } })}
    </div>
  </div>
  <div class="card section"><h3>Gastos de los últimos 6 meses</h3>
    ${chart('cMonths', { type: 'bar', data: { labels: months.map(monthShort),
      datasets: [{ label: 'Gastado', data: sums.map(x => x.spent), backgroundColor: '#cf4256', borderRadius: 8 },
                 { label: 'Presupuesto', data: sums.map(x => x.budgetTotal), type: 'line', borderColor: '#c9822b', pointRadius: 3 }] } })}
  </div>`;
}

/* ==========================================================
   VISTA: ¿CÓMO VOY?
   ========================================================== */
function renderComoVoy() {
  const s = Calc.monthSummary(S, month);
  const prev = Calc.monthSummary(S, Calc.shiftMonth(month, -1));
  const rows = [
    ['💰 Dinero recibido', fmt(s.income)],
    ['💸 Dinero gastado', fmt(s.spent)],
    ['👛 Dinero disponible', signed(s.available)],
    ['🚗 Destinado al carro (asignación del mes)', fmt(s.carAssigned)],
    ['🏁 Abonado al carro (este mes / total)', `${fmt(s.carPaidMonth)} / ${fmt(s.carTotal)}`],
    ['🤝 Total que me han prestado / deben', fmt(s.owedTotal)],
    ['✅ Me han pagado (total)', fmt(s.owedReceived)],
    ['⏳ Pendiente por cobrar', fmt(s.owedPending)],
    ['🐷 Ahorrado (acumulado)', fmt(s.savingsTotal)],
    [s.budgetDiff >= 0 ? '📉 Por debajo del presupuesto' : '📈 Por encima del presupuesto', signed(s.budgetDiff)]
  ];
  const diffSpent = s.spent - prev.spent;
  return `
  <div class="card hero"><h2>Resumen de ${monthName(month)}</h2><p class="summary">${esc(summarySentence(s))}</p></div>
  <div class="grid two section">
    <div class="card"><h3>Indicadores del mes</h3><div class="stat-list">
      ${rows.map(([a, b]) => `<div class="r"><span>${a}</span><b>${b}</b></div>`).join('')}
    </div></div>
    <div class="card"><h3>Cómo se reparte el salario</h3><div class="stat-list">
      <div class="r"><span>Salario del mes</span><b>${fmt(s.salary)}</b></div>
      <div class="r"><span>Presupuesto de gastos</span><b>${fmt(s.budgetTotal)}</b></div>
      <div class="r"><span>Asignado al carro de Cota</span><b>${fmt(s.carAssigned)}</b></div>
      <div class="r"><span>Sin asignar</span><b>${signed(s.unassigned)}</b></div>
      <div class="r"><span>Ingresos extra (no salario)</span><b>${fmt(s.income - s.incomeSalary)}</b></div>
      <div class="r"><span>Gasto vs. mes anterior</span><b>${diffSpent === 0 ? 'Igual' : `<span class="${diffSpent > 0 ? 'neg' : 'pos'}">${diffSpent > 0 ? '+' : '−'}${fmt(Math.abs(diffSpent))}</span>`}</b></div>
    </div></div>
  </div>
  <div class="section"><div class="section-head"><h2>Presupuesto por categoría</h2><a class="btn sm" href="#presupuestos">Ver presupuestos</a></div>
    <div class="table-wrap"><table><thead><tr><th>Categoría</th><th class="num">Presupuesto</th><th class="num">Gastado</th><th class="num">Diferencia</th><th>Estado</th></tr></thead><tbody>
    ${s.byCategory.filter(x => x.budget || x.spent).map(x => { const st = budgetState(x.spent, x.budget); return `<tr><td>${x.cat.icon} ${esc(x.cat.name)}</td><td class="num">${fmt(x.budget)}</td><td class="num">${fmt(x.spent)}</td><td class="num">${signed(x.balance)}</td><td><span class="chip ${st.chip}">${st.txt}</span></td></tr>`; }).join('')}
    </tbody><tfoot><tr><td>Total</td><td class="num">${fmt(s.budgetTotal)}</td><td class="num">${fmt(s.spent)}</td><td class="num">${signed(s.budgetDiff)}</td><td></td></tr></tfoot></table></div>
  </div>`;
}

/* ==========================================================
   VISTA: GASTOS
   ========================================================== */
function renderGastos() {
  if (gf.month !== month) { gf.month = month; gf.from = `${month}-01`; gf.to = `${month}-${lastDay(month)}`; }
  const cats = Calc.expenseCategories(S).sort((a, b) => a.order - b.order);
  const list = S.expenses.filter(e =>
    (!gf.cat || e.categoryId === gf.cat) && (!gf.from || e.date >= gf.from) && (!gf.to || e.date <= gf.to) &&
    (!gf.q || (e.desc + ' ' + (e.notes || '')).toLowerCase().includes(gf.q.toLowerCase()))
  ).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const total = Calc.sum(list);
  const byCat = cats.map(c => ({ c, t: Calc.sum(list.filter(e => e.categoryId === c.id)), n: list.filter(e => e.categoryId === c.id).length })).filter(x => x.n);

  const sm = Calc.monthSummary(S, month);
  return `
  ${featTrio(sm, true)}
  <div class="card quick section">
    <div class="section-head" style="margin-bottom:6px"><h3 style="margin:0">⚡ Registro rápido</h3><span class="chip" id="qTotal">Total: ${fmt(0)}</span></div>
    <p class="muted" style="margin:0 0 12px;font-size:13px">Toca una categoría y escribe solo el monto. Puedes llenar varias y guardarlas todas juntas.</p>
    <div class="qgrid">${sm.byCategory.slice().sort((a, b) => a.cat.order - b.cat.order).map(x => `
      <label class="qtile ${gf.cat === x.cat.id ? 'sel' : ''}" style="--c:${x.cat.color}">
        <span class="qi">${x.cat.icon}</span><span class="qn">${esc(x.cat.name)}</span>
        <small class="${x.budget && x.spent > x.budget ? 'neg' : ''}">${x.budget ? `Quedan ${fmt(x.balance)}` : `Gastado ${fmt(x.spent)}`}</small>
        <input data-qcat="${x.cat.id}" data-money inputmode="numeric" autocomplete="off" placeholder="$ 0" aria-label="Monto ${esc(x.cat.name)}">
      </label>`).join('')}</div>
    <div class="qbar">
      <input type="date" id="qDate" value="${defaultDate()}" aria-label="Fecha">
      <select id="qMethod" aria-label="Método de pago">${PAY_METHODS.map(m => `<option>${m}</option>`).join('')}</select>
      <button class="btn primary" data-act="quick-save">Guardar gastos</button>
    </div>
  </div>
  <div class="section-head section"><h2 style="margin:0">Movimientos</h2></div>
  <div class="section-head"><div class="btn-row"><span class="chip info">${list.length} movimiento(s)</span><span class="chip bad">Total: ${fmt(total)}</span></div>
    <button class="btn primary" data-act="new-expense">+ Agregar gasto</button></div>
  <div class="filters card" style="padding:12px">
    <select id="fCat"><option value="">Todas las categorías</option>${cats.map(c => `<option value="${c.id}" ${gf.cat === c.id ? 'selected' : ''}>${c.icon} ${esc(c.name)}</option>`).join('')}</select>
    <input type="date" id="fFrom" value="${gf.from}" aria-label="Desde">
    <input type="date" id="fTo" value="${gf.to}" aria-label="Hasta">
    <input type="search" id="fQ" value="${esc(gf.q)}" placeholder="Buscar…">
  </div>
  ${list.length ? `
  <div class="table-wrap hide-mobile"><table><thead><tr><th>Fecha</th><th>Descripción</th><th>Categoría</th><th>Tipo</th><th>Método</th><th class="num">Valor</th><th></th></tr></thead><tbody>
    ${list.map(e => { const c = catById(e.categoryId) || {}; return `<tr><td>${fmtDate(e.date)}</td><td>${esc(e.desc)}${e.notes ? `<br><small>${esc(e.notes)}</small>` : ''}</td>
      <td><span class="swatch" style="background:${c.color}"></span> ${esc(c.name || '—')}</td><td>${e.type === 'fijo' ? 'Fijo' : 'Variable'}</td><td>${esc(e.method)}</td>
      <td class="num">${fmt(e.amount)}</td><td><div class="row-actions"><button class="btn sm" data-act="edit-expense" data-id="${e.id}">Editar</button><button class="btn sm danger" data-act="del-expense" data-id="${e.id}">Eliminar</button></div></td></tr>`; }).join('')}
  </tbody><tfoot><tr><td colspan="5">Total</td><td class="num">${fmt(total)}</td><td></td></tr></tfoot></table></div>
  <div class="list hide-desktop">${list.map(e => { const c = catById(e.categoryId) || {}; return `
    <div class="item" data-act="edit-expense" data-id="${e.id}"><div class="dot" style="background:${c.color}22">${c.icon || '💸'}</div>
      <div class="main-t"><strong>${esc(e.desc)}</strong><small>${fmtDate(e.date)} · ${esc(c.name || '')} · ${esc(e.method)}</small></div>
      <div class="amt neg">−${fmt(e.amount)}</div></div>`; }).join('')}</div>` : emptyBox('No hay gastos con estos filtros. Usa “+ Agregar gasto”.')}
  ${byCat.length ? `<div class="section"><div class="section-head"><h2>Total gastado por categoría</h2></div>
  <div class="table-wrap"><table><thead><tr><th>Categoría</th><th class="num">Movimientos</th><th class="num">Total</th><th class="num">% del total</th></tr></thead><tbody>
  ${byCat.map(x => `<tr><td>${x.c.icon} ${esc(x.c.name)}</td><td class="num">${x.n}</td><td class="num">${fmt(x.t)}</td><td class="num">${total ? Math.round(x.t / total * 100) : 0}%</td></tr>`).join('')}
  </tbody></table></div></div>` : ''}`;
}
VIEWS.gastos.after = () => {
  const bind = (id, k) => document.getElementById(id).addEventListener(id === 'fQ' ? 'input' : 'change', e => {
    gf[k] = e.target.value; const pos = e.target.selectionStart; render();
    if (id === 'fQ') { const q = document.getElementById('fQ'); q.focus(); try { q.setSelectionRange(pos, pos); } catch (_) {} }
  });
  bind('fCat', 'cat'); bind('fFrom', 'from'); bind('fTo', 'to'); bind('fQ', 'q');
  const q = document.querySelector('.quick'); bindMoneyInputs(q);
  const upd = () => {
    let t = 0; q.querySelectorAll('[data-qcat]').forEach(i => { const v = parseMoney(i.value); t += v; i.closest('.qtile').classList.toggle('filled', v > 0); });
    document.getElementById('qTotal').textContent = `Total: ${fmt(t)}`;
  };
  q.addEventListener('input', upd);
  q.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.qcat !== undefined) { e.preventDefault(); ACTIONS['quick-save'](); } });
  if (gf.cat) { const i = q.querySelector(`[data-qcat="${gf.cat}"]`); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } }
};

function expenseForm(e) {
  const cats = Calc.expenseCategories(S).sort((a, b) => a.order - b.order);
  const isNew = !e;
  e = e || { date: defaultDate(), method: 'Efectivo', type: (cats[0] || {}).defaultType || 'variable', categoryId: (cats[0] || {}).id };
  openForm({
    title: isNew ? 'Nuevo gasto' : 'Editar gasto',
    fields: [
      { name: 'desc', label: 'Descripción', required: true, placeholder: 'Ej: Mercado de la semana' },
      [{ name: 'amount', label: 'Valor (COP)', type: 'money', required: true },
       { name: 'date', label: 'Fecha', type: 'date', required: true }],
      { name: 'categoryId', label: 'Categoría', type: 'select', options: cats.map(c => ({ v: c.id, l: `${c.icon} ${c.name}` })),
        hint: 'Los aportes al carro de Cota se registran en su propia sección para no contarlos dos veces.' },
      { name: 'type', label: 'Tipo de gasto', type: 'seg', options: [{ v: 'fijo', l: 'Fijo' }, { v: 'variable', l: 'Variable' }] },
      { name: 'method', label: 'Método de pago', type: 'select', options: PAY_METHODS.map(m => ({ v: m, l: m })) },
      { name: 'notes', label: 'Observaciones (opcional)', type: 'textarea' }
    ],
    values: e,
    onDelete: isNew ? null : () => ACTIONS['del-expense'](e.id),
    onInput: (f, changed) => { if (changed === 'categoryId') { const c = catById(f.categoryId.value); if (c) f.querySelector(`[name=type][value=${c.defaultType}]`).checked = true; } },
    onSubmit: async v => {
      if (v.amount <= 0) return 'El valor debe ser mayor a cero.';
      const obj = { ...e, ...v, id: e.id || uid(), createdAt: e.createdAt || new Date().toISOString() };
      await save('expenses', obj);
      const s = Calc.monthSummary(S, obj.date.slice(0, 7));
      const row = s.byCategory.find(x => x.cat.id === obj.categoryId);
      const st = row && budgetState(row.spent, row.budget);
      if (st && st.cls) toast(`⚠️ ${row.cat.name}: ${pctTxt(row.pct)} del presupuesto (${st.txt.toLowerCase()})`, 4500);
      else toast(`Gasto guardado. Saldo de ${row ? row.cat.name : 'la categoría'}: ${fmt(row ? row.balance : 0)}`);
    }
  });
}

/* ==========================================================
   VISTA: INGRESOS
   ========================================================== */
function renderIngresos() {
  const list = Calc.inMonth(S.incomes, month).sort((a, b) => b.date.localeCompare(a.date));
  const total = Calc.sum(list);
  const byCat = INCOME_CATS.map(c => ({ c, t: Calc.sum(list.filter(i => i.category === c)) })).filter(x => x.t);
  const recName = id => { const r = S.receivables.find(x => x.id === id); return r ? r.person : '(deuda eliminada)'; };
  return `
  <div class="section-head"><div class="btn-row"><span class="chip good">Recibido en ${monthName(month)}: ${fmt(total)}</span></div>
    <button class="btn primary" data-act="new-income">+ Agregar ingreso</button></div>
  <div class="alert info">🔁 <div>Salario recurrente: <b>${S.settings.salaryRecurring ? `activo, se registra el día ${S.settings.salaryDay} de cada mes` : 'desactivado'}</b>. Puedes cambiarlo en <a href="#ajustes">Ajustes</a>. Los abonos de personas que te deben se registran desde <a href="#cobrar">Cuentas por cobrar</a> o aquí con la categoría “Pago de deuda”: es el mismo registro, no se duplica.</div></div>
  ${list.length ? `<div class="list">${list.map(i => `
    <div class="item"><div class="dot" style="background:var(--good-soft)">${i.receivableId ? '🤝' : i.category === 'Salario' ? '💼' : '💰'}</div>
      <div class="main-t"><strong>${esc(i.desc)}</strong><small>${fmtDate(i.date)} · ${esc(i.category)}${i.receivableId ? ` · Abono de ${esc(recName(i.receivableId))}` : ''}${i.notes ? ` · ${esc(i.notes)}` : ''}</small></div>
      <div class="amt pos">+${fmt(i.amount)}</div>
      <div class="row-actions"><button class="btn sm" data-act="edit-income" data-id="${i.id}" aria-label="Editar">✏️</button><button class="btn sm danger" data-act="del-income" data-id="${i.id}" aria-label="Eliminar">🗑️</button></div>
    </div>`).join('')}</div>` : emptyBox('No hay ingresos registrados en este mes.')}
  ${byCat.length ? `<div class="section"><div class="section-head"><h2>Ingresos por categoría</h2></div><div class="card"><div class="stat-list">
    ${byCat.map(x => `<div class="r"><span>${esc(x.c)}</span><b>${fmt(x.t)}</b></div>`).join('')}
    <div class="r"><span><b>Total</b></span><b>${fmt(total)}</b></div></div></div></div>` : ''}`;
}

function incomeForm(inc, presetReceivable, asDebtPayment) {
  const isNew = !inc;
  if (presetReceivable) asDebtPayment = true;
  inc = inc || { date: defaultDate(), category: asDebtPayment ? 'Pago de deuda' : 'Ingreso adicional', receivableId: presetReceivable || '' };
  const recOptions = S.receivables.filter(r => Calc.receivableInfo(S, r).pending > 0 || r.id === inc.receivableId)
    .map(r => ({ v: r.id, l: `${r.person} — pendiente ${fmt(Calc.receivableInfo(S, r).pending)}` }));
  openForm({
    title: isNew ? (asDebtPayment ? 'Registrar abono recibido' : 'Nuevo ingreso') : 'Editar ingreso',
    fields: [
      { name: 'category', label: 'Categoría', type: 'select', options: INCOME_CATS.map(c => ({ v: c, l: c })) },
      { name: 'receivableId', label: '¿De cuál cuenta por cobrar?', type: 'select', options: [{ v: '', l: '— Selecciona —' }, ...recOptions] },
      { name: 'desc', label: 'Descripción', required: false, placeholder: 'Ej: Bonificación de fin de año' },
      [{ name: 'amount', label: 'Valor (COP)', type: 'money', required: true }, { name: 'date', label: 'Fecha', type: 'date', required: true }],
      { name: 'notes', label: 'Observaciones (opcional)', type: 'textarea' }
    ],
    values: inc,
    onInput: f => { f.querySelector('[data-field=receivableId]').hidden = f.category.value !== 'Pago de deuda'; },
    onSubmit: async v => {
      if (v.amount <= 0) return 'El valor debe ser mayor a cero.';
      if (v.category === 'Pago de deuda') {
        if (!v.receivableId) return 'Selecciona la cuenta por cobrar a la que corresponde este pago.';
        const r = S.receivables.find(x => x.id === v.receivableId);
        const info = Calc.receivableInfo(S, r);
        const avail = info.pending + (inc.receivableId === r.id ? Number(inc.amount || 0) : 0);
        if (v.amount > avail) return `El abono supera el saldo pendiente de ${r.person} (${fmt(avail)}).`;
        if (!v.desc) v.desc = `Abono de ${r.person}`;
      } else v.receivableId = '';
      if (!v.desc) return 'Escribe una descripción.';
      await save('incomes', { ...inc, ...v, id: inc.id || uid() });
      if (v.receivableId) {
        const r = S.receivables.find(x => x.id === v.receivableId); const info = Calc.receivableInfo(S, r);
        toast(`Abono registrado. ${r.person}: saldo ${fmt(info.pending)} · ${info.status}`, 4000);
      } else toast('Ingreso guardado');
    }
  });
}

/* ==========================================================
   VISTA: PRESUPUESTOS
   ========================================================== */
function renderPresupuestos() {
  const s = Calc.monthSummary(S, month);
  const car = Calc.carCategory(S);
  const rows = [...s.byCategory].sort((a, b) => a.cat.order - b.cat.order);
  return `
  <div class="grid kpis">
    ${kpi('Salario del mes', fmt(s.salary), '', 'var(--primary)', '💼')}
    ${kpi('Presupuesto de gastos', fmt(s.budgetTotal), `Gastado: ${fmt(s.spent)}`, 'var(--info)', '📊')}
    ${kpi('Carro de Cota (asignado)', fmt(s.carAssigned), 'No es dinero libre', 'var(--car)', '🚗')}
    ${kpi('Sin asignar', signed(s.unassigned), 'Salario − gastos − carro', 'var(--good)', '🧮')}
  </div>
  ${s.unassigned < 0 ? `<div class="alert bad section">⚠️ <div>Tu presupuesto (${fmt(s.budgetTotal + s.carAssigned)}) supera tu salario en ${fmt(-s.unassigned)}.</div></div>` : ''}
  ${s.overBudget.length ? `<div class="alert bad section">🚨 <div>Superaste el presupuesto en: ${s.overBudget.map(x => `<b>${esc(x.cat.name)}</b>`).join(', ')}.</div></div>` : ''}
  <div class="section-head section"><h2>Categorías de ${monthName(month)}</h2>
    <div class="btn-row"><button class="btn primary" data-act="new-cat">+ Nueva categoría</button></div></div>
  <div class="grid two">
    ${rows.map(x => { const st = budgetState(x.spent, x.budget); return `
    <div class="card cat-card">
      <div class="top"><strong>${x.cat.icon} ${esc(x.cat.name)}</strong><span class="chip ${st.chip}">${st.txt}</span></div>
      ${progress(x.pct, st.cls)}
      <div class="nums"><div><small>Presupuesto</small><b>${fmt(x.budget)}</b></div><div><small>Gastado</small><b>${fmt(x.spent)}</b></div><div><small>Saldo</small><b>${signed(x.balance)}</b></div></div>
      <div class="section-head" style="margin:10px 0 0"><small>Ejecución: <b>${pctTxt(x.pct)}</b></small>
        <div class="btn-row"><button class="btn sm" data-act="edit-cat" data-id="${x.cat.id}">Editar</button>${x.cat.isOther ? '' : `<button class="btn sm danger" data-act="del-cat" data-id="${x.cat.id}">Eliminar</button>`}</div></div>
    </div>`; }).join('')}
    ${car ? `<div class="card cat-card" style="border-color:#f0d9b8">
      <div class="top"><strong>${car.icon} ${esc(car.name)}</strong><span class="chip car">Asignación</span></div>
      ${progress(s.carAssigned ? s.carPaidMonth / s.carAssigned * 100 : 0, 'car')}
      <div class="nums"><div><small>Asignado</small><b>${fmt(s.carAssigned)}</b></div><div><small>Abonado</small><b>${fmt(s.carPaidMonth)}</b></div><div><small>Por abonar</small><b>${fmt(Math.max(0, s.carAssigned - s.carPaidMonth))}</b></div></div>
      <div class="section-head" style="margin:10px 0 0"><small>Se gestiona en su módulo</small><a class="btn sm" href="#carro">Ir al carro</a></div>
    </div>` : ''}
  </div>`;
}

function catForm(c) {
  const isNew = !c;
  const p = Calc.periodFor(S, month);
  c = c || { icon: '🏷️', color: PALETTE[S.categories.length % PALETTE.length], defaultType: 'variable' };
  openForm({
    title: isNew ? 'Nueva categoría' : `Editar ${c.name}`,
    fields: [
      { name: 'name', label: 'Nombre', required: true },
      [{ name: 'icon', label: 'Ícono (emoji)', maxlength: 4 }, { name: 'color', label: 'Color', type: 'color' }],
      { name: 'budget', label: `Presupuesto mensual (desde ${monthName(month)})`, type: 'money' },
      { name: 'defaultType', label: 'Tipo de gasto por defecto', type: 'seg', options: [{ v: 'fijo', l: 'Fijo' }, { v: 'variable', l: 'Variable' }] }
    ],
    values: { ...c, budget: c.id ? (p.budgets?.[c.id] || 0) : 0 },
    onSubmit: async v => {
      if (S.categories.some(x => x.id !== c.id && x.name.trim().toLowerCase() === v.name.trim().toLowerCase())) return 'Ya existe una categoría con ese nombre.';
      const obj = await save('categories', { ...c, name: v.name.trim(), icon: v.icon || '🏷️', color: v.color, defaultType: v.defaultType,
        id: c.id || uid(), order: c.order ?? S.categories.length, isCar: !!c.isCar, isOther: !!c.isOther });
      await setBudgetFrom(month, obj.id, v.budget);
      toast('Categoría guardada');
    }
  });
}

/** Cambia el presupuesto de una categoría en el mes y en los meses siguientes ya creados. */
async function setBudgetFrom(m, catId, amount) {
  await ensurePeriod(m);
  for (const p of S.periods.filter(x => x.id >= m)) {
    await save('periods', { ...p, budgets: { ...p.budgets, [catId]: amount } });
  }
}
async function setPeriodValueFrom(m, key, amount) {
  await ensurePeriod(m);
  for (const p of S.periods.filter(x => x.id >= m)) await save('periods', { ...p, [key]: amount });
}

/* ==========================================================
   VISTA: CARRO DE COTA
   ========================================================== */
function renderCarro() {
  const s = Calc.monthSummary(S, month);
  const name = S.settings.carName || 'Carro de Cota';
  const hist = [...S.carContributions].sort((a, b) => b.date.localeCompare(a.date));
  const totalAll = Calc.sum(S.carContributions);
  const goal = s.carGoal;
  const remaining = Math.max(0, goal - totalAll);
  const pctAll = goal ? Math.min(100, totalAll / goal * 100) : 0;
  const monthsLeft = s.carAssigned > 0 && remaining > 0 ? Math.ceil(remaining / s.carAssigned) : 0;
  const pendingThisMonth = Math.max(0, s.carAssigned - s.carPaidMonth);
  const months12 = lastMonths(12);
  return `
  <div class="card" style="background:linear-gradient(135deg,#fff,#fbf0e1);border-color:#f0d9b8">
    <div class="section-head"><h2>🚗 ${esc(name)}</h2><button class="btn sm" data-act="car-config">Configurar meta</button></div>
    ${goal ? `
    <div style="display:flex;justify-content:space-between;align-items:end;margin:8px 0 8px"><div><small>Total abonado</small><div style="font-size:28px;font-weight:750">${fmt(totalAll)}</div></div>
      <div style="text-align:right"><div style="font-size:26px;font-weight:750;color:var(--car)">${pctAll.toFixed(1).replace('.', ',')}%</div><small>de ${fmt(goal)}</small></div></div>
    ${progress(pctAll, 'big car')}
    <div class="grid kpis" style="margin-top:14px">
      ${kpi('Te falta', fmt(remaining), '', 'var(--car)')}
      ${kpi('Valor total del carro', fmt(S.settings.carPrice || goal), '', 'var(--car)')}
      ${kpi('Aporte mensual', fmt(s.carAssigned), monthsLeft ? `≈ ${monthsLeft} mes(es) más · ${monthName(Calc.shiftMonth(currentMonth(), monthsLeft - (s.carPaidMonth >= s.carAssigned ? 0 : 1)))}` : remaining === 0 ? '¡Meta cumplida! 🎉' : '', 'var(--car)')}
    </div>` : `<div class="alert warn" style="margin-top:10px">🏁 <div>Aún no has definido el valor total del carro ni tu meta. <a href="#" data-act="car-config">Defínelos aquí</a> para ver tu porcentaje de avance. Total abonado hasta hoy: <b>${fmt(totalAll)}</b>.</div></div>`}
  </div>

  <div class="grid two section">
    <div class="card"><h3>${monthName(month)}</h3><div class="stat-list">
      <div class="r"><span>Asignado del salario</span><b>${fmt(s.carAssigned)}</b></div>
      <div class="r"><span>Abonado este mes</span><b>${fmt(s.carPaidMonth)}</b></div>
      <div class="r"><span>Pendiente por abonar del mes</span><b>${fmt(pendingThisMonth)}</b></div>
    </div>
    <div class="btn-row" style="margin-top:12px">
      <button class="btn primary" data-act="car-monthly">${pendingThisMonth ? `Registrar aporte mensual (${fmt(pendingThisMonth)})` : 'Registrar aporte mensual'}</button>
      <button class="btn" data-act="car-extra">+ Abono adicional</button>
      <button class="btn" data-act="car-change-monthly">Cambiar aporte mensual</button>
    </div>
    <p class="muted" style="font-size:12.5px;margin:12px 0 0">El dinero del carro es una asignación de tu salario: no se cuenta como gasto ni como ahorro, y nunca se suma dos veces.</p>
    </div>
    <div class="card"><h3>Avance acumulado</h3>
      ${chart('cCar2', { type: 'bar', data: { labels: months12.map(monthShort), datasets: [
        { label: 'Aportes del mes', data: months12.map(m => Calc.sum(Calc.inMonth(S.carContributions, m))), backgroundColor: '#e8c08a', borderRadius: 6 },
        { label: 'Total acumulado', type: 'line', data: months12.map(m => Calc.sum(S.carContributions.filter(c => c.date.slice(0, 7) <= m))), borderColor: '#c9822b', tension: .3 }] } })}
    </div>
  </div>

  <div class="section"><div class="section-head"><h2>Historial de aportes</h2><span class="chip car">Total: ${fmt(totalAll)}</span></div>
  ${hist.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th class="hide-mobile">Observaciones</th><th class="num">Valor</th><th></th></tr></thead><tbody>
    ${hist.map(c => `<tr><td>${fmtDate(c.date)}</td><td><span class="chip ${c.type === 'mensual' ? 'car' : 'info'}">${c.type === 'mensual' ? 'Mensual' : 'Adicional'}</span></td><td class="hide-mobile">${esc(c.notes || '')}</td>
    <td class="num">${fmt(c.amount)}</td><td><div class="row-actions"><button class="btn sm" data-act="edit-car" data-id="${c.id}">✏️</button><button class="btn sm danger" data-act="del-car" data-id="${c.id}">🗑️</button></div></td></tr>`).join('')}
  </tbody></table></div>` : emptyBox('Aún no has registrado aportes al carro.')}</div>`;
}

function carForm(c, type) {
  const isNew = !c;
  const s = Calc.monthSummary(S, month);
  c = c || { date: defaultDate(), type, amount: type === 'mensual' ? Math.max(0, s.carAssigned - s.carPaidMonth) || s.carAssigned : 0 };
  openForm({
    title: isNew ? (type === 'mensual' ? 'Aporte mensual al carro' : 'Abono adicional al carro') : 'Editar aporte',
    fields: [
      [{ name: 'amount', label: 'Valor (COP)', type: 'money', required: true }, { name: 'date', label: 'Fecha del aporte', type: 'date', required: true }],
      { name: 'type', label: 'Tipo', type: 'seg', options: [{ v: 'mensual', l: 'Mensual' }, { v: 'adicional', l: 'Adicional' }] },
      { name: 'notes', label: 'Observaciones (opcional)', type: 'textarea' }
    ],
    values: c,
    onSubmit: async v => {
      if (v.amount <= 0) return 'El valor debe ser mayor a cero.';
      await save('carContributions', { ...c, ...v, id: c.id || uid() });
      const tot = Calc.sum(S.carContributions); const g = Number(S.settings.carGoal || 0);
      toast(g ? `Aporte guardado. Avance: ${(Math.min(100, tot / g * 100)).toFixed(1).replace('.', ',')}%` : 'Aporte guardado');
    }
  });
}

/* ==========================================================
   VISTA: CUENTAS POR COBRAR
   ========================================================== */
function renderCobrar() {
  const today = todayISO();
  const all = S.receivables.map(r => ({ r, ...Calc.receivableInfo(S, r) }));
  const list = all.filter(x => rf.status === 'todas' || (rf.status === 'pendientes' ? x.status !== 'Pagado' : x.status === rf.status))
    .sort((a, b) => (a.status === 'Pagado') - (b.status === 'Pagado') || (a.r.dueDate || '9').localeCompare(b.r.dueDate || '9'));
  const chipCls = st => st === 'Pagado' ? 'good' : st === 'Abono parcial' ? 'warn' : 'bad';
  return `
  <div class="grid kpis">
    ${kpi('Total que me han debido', fmt(Calc.sum(all, x => x.r.total)), `${all.length} cuenta(s)`, 'var(--violet)', '🤝')}
    ${kpi('Total recibido', fmt(Calc.sum(all, x => x.received)), 'Ya entró como ingreso', 'var(--good)', '✅')}
    ${kpi('Pendiente por cobrar', fmt(Calc.sum(all, x => x.pending)), 'Aún no es ingreso', 'var(--bad)', '⏳')}
  </div>
  <div class="section-head section">
    <div class="seg" style="min-width:300px">${[['todas', 'Todas'], ['pendientes', 'Por cobrar'], ['Pagado', 'Pagadas']].map(([k, l]) => `<label><input type="radio" name="rfs" value="${k}" ${rf.status === k ? 'checked' : ''} data-act="rf"><span>${l}</span></label>`).join('')}</div>
    <button class="btn primary" data-act="new-rec">+ Nueva cuenta por cobrar</button>
  </div>
  ${list.length ? `<div class="grid two">${list.map(x => { const overdue = x.status !== 'Pagado' && x.r.dueDate && x.r.dueDate < today; return `
    <div class="card cat-card">
      <div class="top"><div><strong>${esc(x.r.person)}</strong><br><small>${esc(x.r.reason)}</small></div>
        <div style="text-align:right"><span class="chip ${chipCls(x.status)}">${x.status}</span>${overdue ? '<br><span class="chip bad" style="margin-top:4px">Vencida</span>' : ''}</div></div>
      ${progress(x.r.total ? x.received / x.r.total * 100 : 0, x.status === 'Pagado' ? '' : 'warn')}
      <div class="nums"><div><small>Valor inicial</small><b>${fmt(x.r.total)}</b></div><div><small>Recibido</small><b class="pos">${fmt(x.received)}</b></div><div><small>Saldo</small><b class="${x.pending ? 'neg' : ''}">${fmt(x.pending)}</b></div></div>
      <small style="display:block;margin-top:8px">Generada: ${fmtDate(x.r.date)} · Pago estimado: ${fmtDate(x.r.dueDate)}${x.r.notes ? ` · ${esc(x.r.notes)}` : ''}</small>
      <div class="btn-row" style="margin-top:10px">
        ${x.status !== 'Pagado' ? `<button class="btn sm primary" data-act="pay-rec" data-id="${x.r.id}">+ Registrar abono</button>` : ''}
        <button class="btn sm" data-act="hist-rec" data-id="${x.r.id}">Abonos (${x.payments.length})</button>
        <button class="btn sm" data-act="edit-rec" data-id="${x.r.id}">Editar</button>
        <button class="btn sm danger" data-act="del-rec" data-id="${x.r.id}">Eliminar</button>
      </div>
    </div>`; }).join('')}</div>` : emptyBox('No hay cuentas por cobrar en esta vista.')}
  <p class="muted" style="font-size:12.5px">El dinero que te deben no cuenta como ingreso. Cada abono que registres entra a tus ingresos del mes en que lo recibiste, vinculado a su deuda.</p>`;
}

function recForm(r) {
  const isNew = !r;
  r = r || { date: defaultDate() };
  openForm({
    title: isNew ? 'Nueva cuenta por cobrar' : 'Editar cuenta por cobrar',
    fields: [
      { name: 'person', label: 'Nombre de la persona', required: true },
      { name: 'reason', label: 'Motivo', required: true, placeholder: 'Ej: Préstamo para el arriendo' },
      { name: 'total', label: 'Valor total de la deuda', type: 'money', required: true },
      [{ name: 'date', label: 'Fecha en que se generó', type: 'date', required: true }, { name: 'dueDate', label: 'Fecha estimada de pago', type: 'date' }],
      { name: 'notes', label: 'Observaciones', type: 'textarea' }
    ],
    values: r,
    onSubmit: async v => {
      if (v.total <= 0) return 'El valor debe ser mayor a cero.';
      if (r.id) { const info = Calc.receivableInfo(S, r); if (v.total < info.received) return `Ya recibiste ${fmt(info.received)}; el valor total no puede ser menor.`; }
      await save('receivables', { ...r, ...v, id: r.id || uid() });
      toast('Cuenta por cobrar guardada');
    }
  });
}

function recHistory(id) {
  const r = S.receivables.find(x => x.id === id); const info = Calc.receivableInfo(S, r);
  openModal(`Abonos de ${esc(r.person)}`, `
    <div class="stat-list" style="margin-bottom:12px">
      <div class="r"><span>Valor inicial</span><b>${fmt(r.total)}</b></div>
      <div class="r"><span>Total recibido</span><b class="pos">${fmt(info.received)}</b></div>
      <div class="r"><span>Saldo pendiente</span><b>${fmt(info.pending)}</b></div>
      <div class="r"><span>Estado</span><b>${info.status}</b></div></div>
    ${info.payments.length ? `<div class="list">${info.payments.map(p => `<div class="item"><div class="main-t"><strong>${esc(p.desc)}</strong><small>${fmtDate(p.date)}${p.notes ? ' · ' + esc(p.notes) : ''}</small></div><div class="amt pos">+${fmt(p.amount)}</div>
      <div class="row-actions"><button class="btn sm" data-act="edit-income" data-id="${p.id}">✏️</button><button class="btn sm danger" data-act="del-income" data-id="${p.id}">🗑️</button></div></div>`).join('')}</div>` : '<div class="empty">Sin abonos todavía.</div>'}
    ${info.pending ? `<button class="btn primary" style="width:100%;margin-top:14px" data-act="pay-rec" data-id="${r.id}">+ Registrar abono</button>` : ''}`);
}

/* ==========================================================
   VISTA: AHORROS
   ========================================================== */
function renderAhorros() {
  const goals = S.savingsGoals;
  const mv = [...S.savingsMovements].sort((a, b) => b.date.localeCompare(a.date));
  const sm = Calc.inMonth(S.savingsMovements, month);
  const gName = id => (goals.find(g => g.id === id) || {}).name || '—';
  return `
  <div class="grid kpis">
    ${kpi('Ahorro total acumulado', fmt(Calc.savingsBalance(S)), `${goals.length} meta(s)`, 'var(--info)', '🐷')}
    ${kpi('Aportes del mes', fmt(Calc.sum(sm.filter(x => x.type === 'aporte'))), monthName(month), 'var(--good)', '⬆️')}
    ${kpi('Retiros del mes', fmt(Calc.sum(sm.filter(x => x.type === 'retiro'))), monthName(month), 'var(--bad)', '⬇️')}
  </div>
  <div class="alert info section">ℹ️ <div>Tus ahorros generales están separados del dinero del carro de Cota, que se lleva en <a href="#carro">su propio módulo</a>.</div></div>
  <div class="section-head"><h2>Metas de ahorro</h2><div class="btn-row"><button class="btn" data-act="new-goal">+ Nueva meta</button><button class="btn primary" data-act="new-sav" data-type="aporte">+ Registrar aporte</button></div></div>
  ${goals.length ? `<div class="grid two">${goals.map(g => { const bal = Calc.savingsBalance(S, g.id); const p = g.target ? bal / g.target * 100 : 0; return `
    <div class="card cat-card"><div class="top"><strong>🎯 ${esc(g.name)}</strong>${g.target ? `<span class="chip ${p >= 100 ? 'good' : 'info'}">${Math.min(100, p).toFixed(0)}%</span>` : '<span class="chip">Sin objetivo</span>'}</div>
      ${progress(p)}
      <div class="nums"><div><small>Ahorrado</small><b>${fmt(bal)}</b></div><div><small>Objetivo</small><b>${g.target ? fmt(g.target) : '—'}</b></div><div><small>Falta</small><b>${g.target ? fmt(Math.max(0, g.target - bal)) : '—'}</b></div></div>
      <div class="btn-row" style="margin-top:10px"><button class="btn sm primary" data-act="new-sav" data-type="aporte" data-goal="${g.id}">Aportar</button><button class="btn sm" data-act="new-sav" data-type="retiro" data-goal="${g.id}">Retirar</button>
        <button class="btn sm" data-act="edit-goal" data-id="${g.id}">Editar</button><button class="btn sm danger" data-act="del-goal" data-id="${g.id}">Eliminar</button></div>
    </div>`; }).join('')}</div>` : emptyBox('Crea tu primera meta de ahorro.')}
  <div class="section"><div class="section-head"><h2>Historial de movimientos</h2></div>
  ${mv.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Meta</th><th>Tipo</th><th class="num">Valor</th><th></th></tr></thead><tbody>
    ${mv.map(x => `<tr><td>${fmtDate(x.date)}</td><td>${esc(gName(x.goalId))}${x.notes ? `<br><small>${esc(x.notes)}</small>` : ''}</td><td><span class="chip ${x.type === 'aporte' ? 'good' : 'bad'}">${x.type === 'aporte' ? 'Aporte' : 'Retiro'}</span></td>
      <td class="num ${x.type === 'aporte' ? 'pos' : 'neg'}">${x.type === 'aporte' ? '+' : '−'}${fmt(x.amount)}</td><td><div class="row-actions"><button class="btn sm" data-act="edit-sav" data-id="${x.id}">✏️</button><button class="btn sm danger" data-act="del-sav" data-id="${x.id}">🗑️</button></div></td></tr>`).join('')}
  </tbody></table></div>` : emptyBox('Sin movimientos de ahorro.')}</div>`;
}

function goalForm(g) {
  const isNew = !g; g = g || {};
  openForm({
    title: isNew ? 'Nueva meta de ahorro' : 'Editar meta',
    fields: [{ name: 'name', label: 'Nombre de la meta', required: true, placeholder: 'Ej: Fondo de emergencia' },
             { name: 'target', label: 'Valor objetivo (opcional)', type: 'money' }],
    values: g,
    onSubmit: async v => { await save('savingsGoals', { ...g, ...v, id: g.id || uid(), createdAt: g.createdAt || todayISO() }); toast('Meta guardada'); }
  });
}

function savForm(x, type, goalId) {
  if (!S.savingsGoals.length) { toast('Primero crea una meta de ahorro'); return goalForm(); }
  const isNew = !x;
  x = x || { date: defaultDate(), type: type || 'aporte', goalId: goalId || S.savingsGoals[0].id };
  openForm({
    title: isNew ? (x.type === 'retiro' ? 'Retiro de ahorro' : 'Aporte a ahorro') : 'Editar movimiento',
    fields: [
      { name: 'goalId', label: 'Meta', type: 'select', options: S.savingsGoals.map(g => ({ v: g.id, l: g.name })) },
      { name: 'type', label: 'Tipo', type: 'seg', options: [{ v: 'aporte', l: 'Aporte' }, { v: 'retiro', l: 'Retiro' }] },
      [{ name: 'amount', label: 'Valor (COP)', type: 'money', required: true }, { name: 'date', label: 'Fecha', type: 'date', required: true }],
      { name: 'notes', label: 'Observaciones', type: 'textarea' }
    ],
    values: x,
    onSubmit: async v => {
      if (v.amount <= 0) return 'El valor debe ser mayor a cero.';
      if (v.type === 'retiro') {
        let bal = Calc.savingsBalance(S, v.goalId);
        if (x.id && x.goalId === v.goalId) bal += x.type === 'aporte' ? -x.amount : x.amount;
        if (v.amount > bal) return `No puedes retirar más de lo ahorrado en esta meta (${fmt(bal)}).`;
      }
      await save('savingsMovements', { ...x, ...v, id: x.id || uid() });
      toast('Movimiento de ahorro guardado');
    }
  });
}

/* ==========================================================
   VISTA: HISTORIAL Y COMPARACIÓN
   ========================================================== */
function renderHistorial() {
  const end = month > currentMonth() ? month : currentMonth();
  const months = Calc.monthRange(Calc.firstMonth(S, month) < end ? Calc.firstMonth(S, month) : end, end).reverse();
  const data = months.map(m => ({ m, s: Calc.monthSummary(S, m) }));
  cmp.b = cmp.b || month; cmp.a = cmp.a || Calc.shiftMonth(cmp.b, -1);
  const A = Calc.monthSummary(S, cmp.a), B = Calc.monthSummary(S, cmp.b);
  const metrics = [['Ingresos', 'income'], ['Gastos', 'spent'], ['Presupuesto de gastos', 'budgetTotal'], ['Destinado al carro', 'carAssigned'],
    ['Aportes al carro', 'carPaidMonth'], ['Recibido de deudores', 'incomeFromDebts'], ['Deudas pendientes', 'owedPending'], ['Ahorros acumulados', 'savingsTotal'], ['Saldo final del mes', 'available']];
  const chron = [...data].reverse().slice(-12);
  return `
  <p class="muted" style="margin-top:0">Cada mes se conserva por separado. Al llegar un mes nuevo se crea su período con el mismo presupuesto, sin borrar nada de los meses anteriores. Toca un mes para abrirlo.</p>
  <div class="table-wrap"><table><thead><tr><th>Mes</th><th class="num">Ingresos</th><th class="num">Gastos</th><th class="num">Presupuesto</th><th class="num">Carro asignado</th><th class="num">Aportes carro</th><th class="num">Cobrado</th><th class="num">Deudas pend.</th><th class="num">Ahorros acum.</th><th class="num">Saldo final</th></tr></thead><tbody>
  ${data.map(({ m, s }) => `<tr style="cursor:pointer;${m === month ? 'background:var(--primary-soft)' : ''}" data-act="open-month" data-id="${m}"><td><b>${monthName(m)}</b></td><td class="num">${fmt(s.income)}</td><td class="num">${fmt(s.spent)}</td><td class="num">${fmt(s.budgetTotal)}</td><td class="num">${fmt(s.carAssigned)}</td><td class="num">${fmt(s.carPaidMonth)}</td><td class="num">${fmt(s.incomeFromDebts)}</td><td class="num">${fmt(s.owedPending)}</td><td class="num">${fmt(s.savingsTotal)}</td><td class="num">${signed(s.available)}</td></tr>`).join('')}
  </tbody></table></div>
  <div class="card section"><h3>Evolución financiera</h3>
    ${chart('cEvo', { type: 'bar', data: { labels: chron.map(x => monthShort(x.m)), datasets: [
      { label: 'Ingresos', data: chron.map(x => x.s.income), backgroundColor: 'rgba(232,137,154,.55)', borderRadius: 6 },
      { label: 'Gastos', data: chron.map(x => x.s.spent), backgroundColor: '#a8283a', borderRadius: 6 },
      { label: 'Aportes carro', data: chron.map(x => x.s.carPaidMonth), backgroundColor: '#e8c08a', borderRadius: 6 },
      { label: 'Saldo final', type: 'line', data: chron.map(x => x.s.available), borderColor: '#5b1a28', tension: .3 }] }, options: { scales: { y: { beginAtZero: false, ticks: { callback: shortMoney } } } } })}
  </div>
  <div class="section"><div class="section-head"><h2>Comparar meses</h2>
    <div class="btn-row"><input type="month" id="cmpA" value="${cmp.a}" class="btn"><span style="align-self:center">vs</span><input type="month" id="cmpB" value="${cmp.b}" class="btn"></div></div>
  <div class="table-wrap"><table><thead><tr><th>Indicador</th><th class="num">${monthShort(cmp.a)}</th><th class="num">${monthShort(cmp.b)}</th><th class="num">Diferencia</th></tr></thead><tbody>
    ${metrics.map(([l, k]) => `<tr><td>${l}</td><td class="num">${fmt(A[k])}</td><td class="num">${fmt(B[k])}</td><td class="num">${signed(B[k] - A[k])}</td></tr>`).join('')}
    <tr><th colspan="4">Gasto por categoría</th></tr>
    ${Calc.expenseCategories(S).map(c => { const a = A.byCategory.find(x => x.cat.id === c.id)?.spent || 0, b = B.byCategory.find(x => x.cat.id === c.id)?.spent || 0;
      return (a || b) ? `<tr><td>${c.icon} ${esc(c.name)}</td><td class="num">${fmt(a)}</td><td class="num">${fmt(b)}</td><td class="num"><span class="${b > a ? 'neg' : b < a ? 'pos' : ''}">${b - a > 0 ? '+' : ''}${fmt(b - a)}</span></td></tr>` : ''; }).join('')}
  </tbody></table></div></div>`;
}
VIEWS.historial.after = () => {
  document.getElementById('cmpA').addEventListener('change', e => { if (e.target.value) { cmp.a = e.target.value; render(); } });
  document.getElementById('cmpB').addEventListener('change', e => { if (e.target.value) { cmp.b = e.target.value; render(); } });
};

/* ==========================================================
   VISTA: AJUSTES, COPIAS Y EXPORTACIÓN
   ========================================================== */
function renderAjustes() {
  const p = Calc.periodFor(S, currentMonth());
  return `
  <div class="grid two">
    <div class="card"><h3>💼 Salario y distribución</h3>
      <form class="form" id="setForm">
        <label class="f">Salario mensual (desde ${monthName(currentMonth())})<input name="salary" data-money inputmode="numeric" value="${fmtNum(p.salary)}"></label>
        <label class="f">Aporte mensual al carro de Cota<input name="carMonthly" data-money inputmode="numeric" value="${fmtNum(p.carMonthly)}"></label>
        <div class="row2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <label class="f">Salario recurrente<select name="salaryRecurring"><option value="1" ${S.settings.salaryRecurring ? 'selected' : ''}>Sí, registrarlo cada mes</option><option value="0" ${S.settings.salaryRecurring ? '' : 'selected'}>No</option></select></label>
          <label class="f">Día de pago<input name="salaryDay" type="number" min="1" max="31" value="${S.settings.salaryDay || 1}"></label>
        </div>
        <label class="f">Alerta de presupuesto al llegar al (%)<input name="alertPct" type="number" min="50" max="100" value="${S.settings.alertPct || 80}"></label>
        <button class="btn primary" type="submit">Guardar cambios</button>
        <small>Los cambios aplican desde el mes actual en adelante; los meses anteriores conservan sus valores. Los presupuestos por categoría se cambian en <a href="#presupuestos">Presupuestos</a>.</small>
      </form>
    </div>
    <div class="card cloud-card" style="grid-column:1/-1"><h3>☁️ Sincronización en la nube</h3>
      ${Sync.session() ? `<p id="syncInfo" class="muted" style="margin-top:0">${Sync.statusHTML()}</p>
        <div class="btn-row"><button class="btn primary" data-act="sync-now">Sincronizar ahora</button><button class="btn" data-act="sync-out">Cerrar sesión</button></div>`
      : `<p class="muted" style="margin-top:0">Inicia sesión con tu correo y una contraseña. Usa <b>la misma cuenta</b> en el celular y en el computador y tus datos se mantienen iguales en ambos.
        El primer dispositivo con el que entres sube sus datos a la nube; los demás los descargan.</p>
        <form class="form" id="authForm" style="max-width:460px">
          <label class="f">Correo<input name="email" type="email" autocomplete="username" required placeholder="tucorreo@gmail.com"></label>
          <label class="f">Contraseña (mínimo 6 caracteres)<input name="password" type="password" autocomplete="current-password" required minlength="6"></label>
          <div class="alert bad" id="authErr" hidden></div>
          <div class="btn-row"><button class="btn primary" type="submit" name="mode" value="in">Iniciar sesión</button><button class="btn" type="submit" name="mode" value="up">Crear cuenta</button></div>
        </form>`}
    </div>
    <div class="card"><h3>💾 Copias de seguridad</h3>
      <p class="muted" style="margin-top:0">Tus datos se guardan en este dispositivo. Descarga una copia con frecuencia y guárdala en Drive o en tu correo.</p>
      <div class="btn-row"><button class="btn primary" data-act="backup">Descargar copia (.json)</button>
        <label class="btn">Restaurar copia<input type="file" accept=".json,application/json" id="restoreFile" hidden></label></div>
      <small style="display:block;margin-top:10px">Última copia: ${S.settings.lastBackup ? new Date(S.settings.lastBackup).toLocaleString('es-CO') : 'nunca'}</small>
      <h3 style="margin-top:20px">📤 Exportar movimientos</h3>
      <div class="btn-row"><button class="btn" data-act="export-xlsx">Excel (.xlsx)</button><button class="btn" data-act="export-csv">CSV</button></div>
      <h3 style="margin-top:20px">🔒 Almacenamiento</h3>
      <p class="muted" id="persistInfo" style="margin:0">Comprobando…</p>
    </div>
    <div class="card"><h3>📲 Instalar en el celular</h3>
      <p class="muted" style="margin-top:0">En Chrome de Android abre el menú ⋮ y toca <b>“Instalar aplicación”</b> o <b>“Agregar a pantalla principal”</b>. Funciona sin internet.</p>
      <button class="btn" id="installBtn" hidden>Instalar ahora</button>
    </div>
    <div class="card" style="border-color:#f0caca"><h3>⚠️ Zona delicada</h3>
      <p class="muted" style="margin-top:0">Borra toda la información de este dispositivo. Descarga una copia antes.</p>
      <button class="btn danger" data-act="wipe">Borrar todos los datos</button>
    </div>
  </div>`;
}
VIEWS.ajustes.after = () => {
  const af = document.getElementById('authForm');
  if (af) af.addEventListener('submit', async e => {
    e.preventDefault();
    const mode = e.submitter && e.submitter.value, err = document.getElementById('authErr'); err.hidden = true;
    const email = af.email.value.trim(), pw = af.password.value;
    if (mode === 'in' || mode === 'up') {
      if (S.expenses.length + S.incomes.length > 1 && !await confirmBox('Si tu cuenta ya tiene datos en la nube, este dispositivo los descargará y reemplazará lo que tiene ahora. Si la nube está vacía, se subirán los datos de este dispositivo. ¿Continuar?', 'Continuar')) return;
    }
    af.querySelectorAll('button').forEach(b => b.disabled = true);
    try {
      if (mode === 'up') await Sync.signUp(email, pw); else await Sync.signIn(email, pw);
      toast('☁️ Sesión iniciada. Tus datos se sincronizan automáticamente.', 4000); render();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; af.querySelectorAll('button').forEach(b => b.disabled = false); }
  });
  bindMoneyInputs(document.getElementById('setForm'));
  document.getElementById('setForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target; const cm = currentMonth();
    const salary = parseMoney(f.salary.value), carMonthly = parseMoney(f.carMonthly.value);
    const oldSalary = Calc.periodFor(S, cm).salary;
    await setPeriodValueFrom(cm, 'salary', salary);
    await setPeriodValueFrom(cm, 'carMonthly', carMonthly);
    await setSetting('salaryRecurring', f.salaryRecurring.value === '1');
    await setSetting('salaryDay', Math.max(1, Math.min(31, Number(f.salaryDay.value) || 1)));
    await setSetting('alertPct', Math.max(50, Math.min(100, Number(f.alertPct.value) || 80)));
    // Actualiza el salario automático del mes actual si no se ha editado a mano
    const auto = S.incomes.find(i => i.recurringKey === 'sal-' + cm);
    if (auto && auto.amount === oldSalary && salary !== oldSalary) await save('incomes', { ...auto, amount: salary });
    await applyRecurringSalary();
    toast('Ajustes guardados'); render();
  });
  document.getElementById('restoreFile').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    if (!await confirmBox('¿Restaurar esta copia? Reemplazará TODA la información actual de este dispositivo.', 'Restaurar')) { e.target.value = ''; return; }
    try { await DB.importAll(JSON.parse(await file.text())); await loadAll(); toast('Copia restaurada correctamente'); render(); }
    catch (err) { toast('No se pudo restaurar: ' + err.message, 5000); }
  });
  if (navigator.storage && navigator.storage.persisted) {
    navigator.storage.persisted().then(p => {
      const el = document.getElementById('persistInfo'); if (!el) return;
      el.innerHTML = p ? '✅ El navegador marcó tus datos como permanentes (no se borran automáticamente).'
        : 'Los datos están guardados. Para máxima protección instala la app en la pantalla de inicio y haz copias de seguridad.';
    });
  } else document.getElementById('persistInfo').textContent = 'Datos guardados en IndexedDB.';
  const ib = document.getElementById('installBtn');
  if (deferredInstall) { ib.hidden = false; ib.onclick = async () => { deferredInstall.prompt(); deferredInstall = null; ib.hidden = true; }; }
};

function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function movementsRows() {
  const rows = [];
  for (const e of S.expenses) { const c = catById(e.categoryId) || {};
    rows.push({ Fecha: e.date, Tipo: 'Gasto', Descripción: e.desc, Categoría: c.name || '', Valor: -e.amount, 'Método de pago': e.method, 'Fijo/Variable': e.type, Relacionado: '', Observaciones: e.notes || '' }); }
  for (const i of S.incomes) { const r = S.receivables.find(x => x.id === i.receivableId);
    rows.push({ Fecha: i.date, Tipo: 'Ingreso', Descripción: i.desc, Categoría: i.category, Valor: i.amount, 'Método de pago': '', 'Fijo/Variable': '', Relacionado: r ? `Cuenta por cobrar: ${r.person} - ${r.reason}` : '', Observaciones: i.notes || '' }); }
  for (const c of S.carContributions)
    rows.push({ Fecha: c.date, Tipo: 'Aporte carro de Cota', Descripción: c.type === 'mensual' ? 'Aporte mensual' : 'Abono adicional', Categoría: 'Carro de Cota', Valor: -c.amount, 'Método de pago': '', 'Fijo/Variable': '', Relacionado: '', Observaciones: c.notes || '' });
  for (const m of S.savingsMovements) { const g = S.savingsGoals.find(x => x.id === m.goalId);
    rows.push({ Fecha: m.date, Tipo: m.type === 'aporte' ? 'Aporte a ahorro' : 'Retiro de ahorro', Descripción: g ? g.name : '', Categoría: 'Ahorros', Valor: m.type === 'aporte' ? -m.amount : m.amount, 'Método de pago': '', 'Fijo/Variable': '', Relacionado: '', Observaciones: m.notes || '' }); }
  return rows.sort((a, b) => a.Fecha.localeCompare(b.Fecha));
}

function exportCSV() {
  const rows = movementsRows(); if (!rows.length) return toast('No hay movimientos para exportar');
  const cols = Object.keys(rows[0]);
  const q = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = '﻿' + [cols.join(';'), ...rows.map(r => cols.map(c => q(r[c])).join(';'))].join('\r\n');
  download(`movimientos-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
}

function exportXLSX() {
  if (typeof XLSX === 'undefined') return toast('La librería de Excel aún no carga, intenta de nuevo');
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => { const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Info: 'Sin datos' }]); XLSX.utils.book_append_sheet(wb, ws, name); };
  add('Movimientos', movementsRows());
  const months = Calc.monthRange(Calc.firstMonth(S, currentMonth()), currentMonth());
  add('Resumen mensual', months.map(m => { const s = Calc.monthSummary(S, m); return { Mes: monthName(m), Salario: s.salary, Ingresos: s.income, Gastos: s.spent,
    'Presupuesto gastos': s.budgetTotal, 'Carro asignado': s.carAssigned, 'Aportes carro': s.carPaidMonth, 'Recibido de deudores': s.incomeFromDebts,
    'Deudas pendientes': s.owedPending, 'Ahorros acumulados': s.savingsTotal, 'Saldo final': s.available }; }));
  add('Cuentas por cobrar', S.receivables.map(r => { const i = Calc.receivableInfo(S, r); return { Persona: r.person, Motivo: r.reason, 'Valor inicial': r.total,
    'Total recibido': i.received, 'Saldo pendiente': i.pending, Estado: i.status, 'Fecha generada': r.date, 'Fecha estimada pago': r.dueDate || '', Observaciones: r.notes || '' }; }));
  add('Abonos recibidos', S.incomes.filter(i => i.receivableId).map(i => { const r = S.receivables.find(x => x.id === i.receivableId) || {}; return { Fecha: i.date, Persona: r.person, Descripción: i.desc, Valor: i.amount }; }));
  add('Carro de Cota', S.carContributions.map(c => ({ Fecha: c.date, Tipo: c.type, Valor: c.amount, Observaciones: c.notes || '' })));
  add('Ahorros', S.savingsMovements.map(m => ({ Fecha: m.date, Meta: (S.savingsGoals.find(g => g.id === m.goalId) || {}).name, Tipo: m.type, Valor: m.amount, Observaciones: m.notes || '' })));
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  download(`finanzas-${todayISO()}.xlsx`, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

/* ==========================================================
   Modales, formularios y avisos
   ========================================================== */
function openModal(title, html) {
  document.getElementById('modalTitle').innerHTML = title;
  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('modal').hidden = false;
}
function closeModal() { document.getElementById('modal').hidden = true; document.getElementById('modalBody').innerHTML = ''; }
let toastT;
function toast(msg, ms = 2600) {
  const t = document.getElementById('toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, ms);
}
function confirmBox(msg, okLabel = 'Eliminar') {
  return new Promise(res => {
    openModal('Confirmar', `<p>${msg}</p><div class="btn-row" style="justify-content:flex-end"><button class="btn" id="cNo">Cancelar</button><button class="btn ${okLabel === 'Eliminar' ? 'danger' : 'primary'}" id="cYes">${okLabel}</button></div>`);
    document.getElementById('cNo').onclick = () => { closeModal(); res(false); };
    document.getElementById('cYes').onclick = () => { closeModal(); res(true); };
  });
}

function bindMoneyInputs(root) {
  root.querySelectorAll('[data-money]').forEach(inp => inp.addEventListener('input', () => {
    const n = parseMoney(inp.value); inp.value = n ? fmtNum(n) : '';
  }));
}

function fieldHTML(f, values) {
  const v = values[f.name] ?? '';
  const common = `name="${f.name}" ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.maxlength ? `maxlength="${f.maxlength}"` : ''}`;
  let input;
  if (f.type === 'seg') {
    return `<div class="f" data-field="${f.name}"><label class="f" style="margin:0">${esc(f.label)}</label><div class="seg">${f.options.map(o =>
      `<label><input type="radio" name="${f.name}" value="${o.v}" ${String(v) === String(o.v) ? 'checked' : ''}><span>${esc(o.l)}</span></label>`).join('')}</div></div>`;
  }
  if (f.type === 'money') input = `<input ${common} inputmode="numeric" autocomplete="off" data-money value="${v !== '' && v != null ? fmtNum(v) : ''}" placeholder="$ 0">`;
  else if (f.type === 'select') input = `<select ${common}>${f.options.map(o => `<option value="${esc(o.v)}" ${String(o.v) === String(v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  else if (f.type === 'textarea') input = `<textarea ${common}>${esc(v)}</textarea>`;
  else input = `<input type="${f.type || 'text'}" ${common} value="${esc(v)}">`;
  return `<label class="f" data-field="${f.name}">${esc(f.label)}${input}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</label>`;
}

function openForm({ title, fields, values = {}, onSubmit, onInput, onDelete, submitLabel = 'Guardar' }) {
  const flat = fields.flat();
  openModal(esc(title), `<form class="form" id="dynForm" novalidate>
    <div class="alert bad" id="formErr" hidden></div>
    ${fields.map(f => Array.isArray(f) ? `<div class="row2">${f.map(x => fieldHTML(x, values)).join('')}</div>` : fieldHTML(f, values)).join('')}
    <div class="btn-row" style="justify-content:flex-end;margin-top:4px">${onDelete ? '<button type="button" class="btn danger" id="formDel" style="margin-right:auto">Eliminar</button>' : ''}<button type="button" class="btn" data-act="close">Cancelar</button><button type="submit" class="btn primary">${submitLabel}</button></div>
  </form>`);
  const form = document.getElementById('dynForm');
  bindMoneyInputs(form);
  if (onDelete) document.getElementById('formDel').onclick = onDelete;
  if (onInput) { onInput(form); form.addEventListener('change', e => onInput(form, e.target.name)); }
  const first = form.querySelector('input:not([type=radio]),select'); if (first && window.innerWidth > 860) first.focus();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = document.getElementById('formErr'); err.hidden = true;
    const v = {};
    for (const f of flat) {
      const el = form.elements[f.name];
      let val = f.type === 'seg' ? (form.querySelector(`[name=${f.name}]:checked`) || {}).value : el.value;
      if (f.type === 'money') val = parseMoney(val);
      else if (typeof val === 'string') val = val.trim();
      const hidden = form.querySelector(`[data-field=${f.name}]`)?.hidden;
      if (f.required && !hidden && (val === '' || val == null || (f.type === 'money' && !val))) { err.textContent = `Completa el campo “${f.label}”.`; err.hidden = false; return; }
      v[f.name] = val ?? '';
    }
    try {
      const msg = await onSubmit(v);
      if (msg) { err.textContent = msg; err.hidden = false; return; }
      closeModal(); render();
    } catch (ex) { err.textContent = 'Error al guardar: ' + ex.message; err.hidden = false; }
  });
}

/* ---------- Acciones (delegación de eventos) ---------- */
const ACTIONS = {
  close: () => closeModal(),
  'new-expense': () => expenseForm(),
  'quick-save': async () => {
    const inputs = [...document.querySelectorAll('[data-qcat]')].filter(i => parseMoney(i.value) > 0);
    if (!inputs.length) return toast('Escribe el monto en al menos una categoría');
    const date = document.getElementById('qDate').value || defaultDate(), method = document.getElementById('qMethod').value;
    for (const i of inputs) {
      const c = catById(i.dataset.qcat);
      await save('expenses', { id: uid(), desc: c.name, amount: parseMoney(i.value), categoryId: c.id, date, type: c.defaultType || 'variable', method, notes: 'Registro rápido', createdAt: new Date().toISOString() });
    }
    const sm = Calc.monthSummary(S, date.slice(0, 7));
    const alerts = sm.byCategory.filter(x => inputs.some(i => i.dataset.qcat === x.cat.id) && budgetState(x.spent, x.budget).cls).map(x => x.cat.name);
    render();
    toast(`✅ ${inputs.length} gasto(s) guardado(s). Disponible: ${fmt(sm.available)}${alerts.length ? ` · ⚠️ Revisa: ${alerts.join(', ')}` : ''}`, 4500);
  },
  'edit-expense': id => expenseForm(S.expenses.find(x => x.id === id)),
  'del-expense': async id => { if (await confirmBox('¿Eliminar este gasto?')) { await remove('expenses', id); toast('Gasto eliminado'); render(); } },
  'new-income': () => incomeForm(),
  'edit-income': id => incomeForm(S.incomes.find(x => x.id === id)),
  'del-income': async id => {
    const i = S.incomes.find(x => x.id === id);
    if (!await confirmBox(i.receivableId ? '¿Eliminar este abono? El saldo de la deuda volverá a aumentar.' : '¿Eliminar este ingreso?')) return;
    if (i.recurringKey) await setSetting('skippedRecurring', [...(S.settings.skippedRecurring || []), i.recurringKey]);
    await remove('incomes', id); toast('Ingreso eliminado'); render();
  },
  'new-cat': () => catForm(),
  'edit-cat': id => catForm(catById(id)),
  'del-cat': async id => {
    const c = catById(id); const other = S.categories.find(x => x.isOther);
    const n = S.expenses.filter(e => e.categoryId === id).length;
    if (c.isCar) return toast('La categoría del carro no se puede eliminar');
    if (!await confirmBox(`¿Eliminar la categoría “${esc(c.name)}”?${n ? ` Sus ${n} gasto(s) pasarán a “Otros”.` : ''}`)) return;
    for (const e of S.expenses.filter(e => e.categoryId === id)) await save('expenses', { ...e, categoryId: other.id });
    for (const p of S.periods) { if (p.budgets && id in p.budgets) { const b = { ...p.budgets }; delete b[id]; await save('periods', { ...p, budgets: b }); } }
    await remove('categories', id); toast('Categoría eliminada'); render();
  },
  'car-monthly': () => carForm(null, 'mensual'),
  'car-extra': () => carForm(null, 'adicional'),
  'edit-car': id => carForm(S.carContributions.find(x => x.id === id)),
  'del-car': async id => { if (await confirmBox('¿Eliminar este aporte al carro?')) { await remove('carContributions', id); toast('Aporte eliminado'); render(); } },
  'car-config': () => openForm({
    title: 'Meta del carro de Cota',
    fields: [{ name: 'carName', label: 'Nombre', required: true },
             { name: 'carPrice', label: 'Valor total que necesitas para el carro', type: 'money' },
             { name: 'carGoal', label: 'Meta de ahorro / pago', type: 'money', hint: 'Normalmente igual al valor total. Si solo debes pagar una parte (ej. cuota inicial), pon esa cifra.' }],
    values: { carName: S.settings.carName, carPrice: S.settings.carPrice || 0, carGoal: S.settings.carGoal || 0 },
    onSubmit: async v => { await setSetting('carName', v.carName); await setSetting('carPrice', v.carPrice); await setSetting('carGoal', v.carGoal || v.carPrice); toast('Meta guardada'); }
  }),
  'car-change-monthly': () => openForm({
    title: 'Cambiar aporte mensual',
    fields: [{ name: 'carMonthly', label: `Aporte mensual desde ${monthName(month)}`, type: 'money', required: true,
               hint: 'Aplica a este mes y a los siguientes. Los meses anteriores conservan su valor.' }],
    values: { carMonthly: Calc.periodFor(S, month).carMonthly },
    onSubmit: async v => { await setPeriodValueFrom(month, 'carMonthly', v.carMonthly); toast('Aporte mensual actualizado'); }
  }),
  'new-rec': () => recForm(),
  'edit-rec': id => recForm(S.receivables.find(x => x.id === id)),
  'pay-rec': id => incomeForm(null, id),
  'hist-rec': id => recHistory(id),
  'del-rec': async id => {
    const pays = S.incomes.filter(i => i.receivableId === id);
    if (!await confirmBox(`¿Eliminar esta cuenta por cobrar?${pays.length ? ` También se eliminarán sus ${pays.length} abono(s) registrados como ingreso.` : ''}`)) return;
    for (const p of pays) await remove('incomes', p.id);
    await remove('receivables', id); toast('Cuenta eliminada'); render();
  },
  rf: (_, el) => { rf.status = el.value; render(); },
  'new-goal': () => goalForm(),
  'edit-goal': id => goalForm(S.savingsGoals.find(x => x.id === id)),
  'del-goal': async id => {
    const n = S.savingsMovements.filter(m => m.goalId === id);
    if (!await confirmBox(`¿Eliminar esta meta?${n.length ? ` Se eliminarán sus ${n.length} movimiento(s).` : ''}`)) return;
    for (const m of n) await remove('savingsMovements', m.id);
    await remove('savingsGoals', id); toast('Meta eliminada'); render();
  },
  'new-sav': (_, el) => savForm(null, el.dataset.type, el.dataset.goal),
  'edit-sav': id => savForm(S.savingsMovements.find(x => x.id === id)),
  'del-sav': async id => { if (await confirmBox('¿Eliminar este movimiento de ahorro?')) { await remove('savingsMovements', id); toast('Movimiento eliminado'); render(); } },
  'open-month': id => { month = id; go('inicio'); },
  backup: async () => {
    const data = await DB.exportAll();
    download(`finanzas-respaldo-${todayISO()}.json`, JSON.stringify(data, null, 1), 'application/json');
    await setSetting('lastBackup', new Date().toISOString()); toast('Copia descargada'); render();
  },
  'export-csv': () => exportCSV(),
  'sync-now': async () => { await Sync.run(true); toast(Sync.state === 'ok' ? '☁️ Todo sincronizado' : 'Se sincronizará al tener conexión'); },
  'sync-out': async () => { if (await confirmBox('¿Cerrar sesión en este dispositivo? Tus datos seguirán guardados aquí y en la nube.', 'Cerrar sesión')) { Sync.signOut(); render(); } },
  'export-xlsx': () => exportXLSX(),
  wipe: async () => {
    openModal('Borrar todo', `<p>Escribe <b>BORRAR</b> para confirmar. Esta acción no se puede deshacer.</p>
      <div class="form"><label class="f"><input id="wipeTxt" autocomplete="off"></label>
      <div class="btn-row" style="justify-content:flex-end"><button class="btn" data-act="close">Cancelar</button><button class="btn danger" id="wipeOk">Borrar todo</button></div></div>`);
    document.getElementById('wipeOk').onclick = async () => {
      if (document.getElementById('wipeTxt').value.trim().toUpperCase() !== 'BORRAR') return;
      for (const s of DB.STORES) await DB.clear(s);
      closeModal(); await boot();
    };
  },
  fab: () => openModal('¿Qué quieres registrar?', `<div class="list">
    ${[['new-expense', '💸', 'Gasto'], ['new-income', '💰', 'Ingreso'], ['car-monthly', '🚗', 'Aporte al carro de Cota'], ['pay-abono', '🤝', 'Abono de alguien que me debe'],
       ['new-rec', '📝', 'Nueva cuenta por cobrar'], ['new-sav', '🐷', 'Aporte a ahorros']].map(([a, i, l]) =>
      `<button class="item" style="cursor:pointer;text-align:left" data-act="${a}" data-type="aporte"><div class="dot" style="background:var(--surface-2)">${i}</div><div class="main-t"><strong>${l}</strong></div><span>›</span></button>`).join('')}</div>`),
  'pay-abono': () => {
    if (!S.receivables.some(r => Calc.receivableInfo(S, r).pending > 0)) { closeModal(); toast('No tienes cuentas por cobrar pendientes'); return; }
    incomeForm(null, '', true);
  }
};

document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (!ACTIONS[act]) return;
  if (el.tagName === 'A') e.preventDefault();
  if (act === 'rf') return; // se maneja en change
  await ACTIONS[act](el.dataset.id, el);
});
document.addEventListener('change', e => { if (e.target.dataset.act === 'rf') ACTIONS.rf(null, e.target); });
document.addEventListener('pointerdown', e => {
  const el = e.target.closest('.btn, .fab, a.kpi, a.feat, .item, .bottom-nav a'); if (!el) return;
  const r = el.getBoundingClientRect(), d = Math.max(r.width, r.height), sp = document.createElement('span');
  sp.className = 'ripple'; sp.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  el.style.overflow = 'hidden'; el.appendChild(sp); setTimeout(() => sp.remove(), 650);
});

/* ---------- Instalación PWA ---------- */
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });

/* ---------- Arranque ---------- */
async function boot() {
  await DB.open();
  await loadAll();
  await seedIfNeeded();
  await loadAll();
  await ensurePeriods();
  await applyRecurringSalary();
  render();
  if (!syncStarted && typeof Sync !== 'undefined') { syncStarted = true; Sync.init(); }
}
let syncStarted = false;

function setupChrome() {
  buildNav();
  const sel = document.getElementById('monthSel');
  sel.addEventListener('change', () => { if (sel.value) { month = sel.value; render(); } });
  document.getElementById('prevMonth').onclick = () => { month = Calc.shiftMonth(month, -1); render(); };
  document.getElementById('nextMonth').onclick = () => { month = Calc.shiftMonth(month, 1); render(); };
  document.getElementById('cloudBtn').onclick = () => go('ajustes');
  document.getElementById('menuBtn').onclick = () => document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('bottomNav').addEventListener('click', e => {
    if (e.target.closest('#moreBtn')) { e.preventDefault(); document.getElementById('sidebar').classList.toggle('open'); }
  });
  document.getElementById('fab').onclick = () => ACTIONS.fab();
  document.getElementById('modalClose').onclick = closeModal;
  document.getElementById('modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  window.addEventListener('hashchange', render);
  // Si la app queda abierta y cambia el mes, crea el nuevo período
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && S.settings.initialized) { await ensurePeriods(); await applyRecurringSalary(); render(); }
  });
}

setupChrome();
boot().catch(err => { document.getElementById('view').innerHTML = `<div class="alert bad">No se pudo abrir la base de datos local: ${esc(err.message)}</div>`; });

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
