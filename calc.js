/* ==========================================================
   Reglas de cálculo (funciones puras, sin acceso a la BD)
   ----------------------------------------------------------
   - El carro de Cota es una ASIGNACIÓN: no es gasto ni ahorro.
     Se reserva max(aporte mensual asignado, lo realmente abonado).
   - Lo que me deben NO es ingreso hasta que llega un abono.
     Cada abono se guarda UNA sola vez, como ingreso con
     receivableId -> el saldo y el estado de la deuda se calculan
     de esos ingresos (no hay doble registro).
   - Los gastos nunca incluyen la categoría del carro.
   ========================================================== */
const Calc = (() => {
  const sum = (arr, f = x => x.amount) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
  const ym = d => (d || '').slice(0, 7);
  const inMonth = (arr, m) => arr.filter(x => ym(x.date) === m);
  const upTo = (arr, m) => arr.filter(x => ym(x.date) && ym(x.date) <= m);

  function shiftMonth(m, delta) {
    let [y, mo] = m.split('-').map(Number);
    mo += delta;
    while (mo < 1) { mo += 12; y--; }
    while (mo > 12) { mo -= 12; y++; }
    return `${y}-${String(mo).padStart(2, '0')}`;
  }

  function monthRange(from, to) {
    const out = [];
    let m = from;
    while (m <= to) { out.push(m); m = shiftMonth(m, 1); }
    return out;
  }

  /** Período (presupuesto) de un mes. Si no existe, usa el último anterior. */
  function periodFor(state, m) {
    const ps = [...state.periods].sort((a, b) => a.id.localeCompare(b.id));
    let p = ps.find(x => x.id === m);
    if (!p) p = [...ps].reverse().find(x => x.id < m);
    // Meses anteriores al inicio de la app: sin salario ni asignación al carro
    if (!p && ps[0]) return { id: m, salary: 0, carMonthly: 0, budgets: { ...ps[0].budgets }, beforeStart: true };
    return p || { id: m, salary: 0, carMonthly: 0, budgets: {} };
  }

  const carCategory = state => state.categories.find(c => c.isCar);
  const expenseCategories = state => state.categories.filter(c => !c.isCar);

  function receivableInfo(state, r, m = '9999-12') {
    const payments = state.incomes
      .filter(i => i.receivableId === r.id && ym(i.date) <= m)
      .sort((a, b) => a.date.localeCompare(b.date));
    const received = sum(payments);
    const pending = Math.max(0, r.total - received);
    let status = 'Pendiente';
    if (received >= r.total && r.total > 0) status = 'Pagado';
    else if (received > 0) status = 'Abono parcial';
    return { payments, received, pending, status };
  }

  function savingsBalance(state, goalId, m = '9999-12') {
    const mv = state.savingsMovements.filter(x => (!goalId || x.goalId === goalId) && ym(x.date) <= m);
    return sum(mv.filter(x => x.type === 'aporte')) - sum(mv.filter(x => x.type === 'retiro'));
  }

  function monthSummary(state, m) {
    const period = periodFor(state, m);
    const cats = expenseCategories(state);

    // Ingresos del mes
    const inc = inMonth(state.incomes, m);
    const income = sum(inc);
    const incomeFromDebts = sum(inc.filter(i => i.receivableId));
    const incomeSalary = sum(inc.filter(i => i.category === 'Salario'));

    // Gastos del mes (sin carro)
    const exp = inMonth(state.expenses, m);
    const spent = sum(exp);
    const byCategory = cats.map(c => {
      const budget = Number(period.budgets?.[c.id] || 0);
      const catSpent = sum(exp.filter(e => e.categoryId === c.id));
      const pct = budget > 0 ? (catSpent / budget) * 100 : (catSpent > 0 ? Infinity : 0);
      return { cat: c, budget, spent: catSpent, balance: budget - catSpent, pct };
    });
    const budgetTotal = sum(byCategory, x => x.budget);

    // Carro de Cota (asignación)
    const carAssigned = Number(period.carMonthly || 0);
    const carPaidMonth = sum(inMonth(state.carContributions, m));
    const carCommitted = Math.max(carAssigned, carPaidMonth);

    // Ahorros del mes
    const sm = inMonth(state.savingsMovements, m);
    const savingsIn = sum(sm.filter(x => x.type === 'aporte'));
    const savingsOut = sum(sm.filter(x => x.type === 'retiro'));
    const savingsNet = savingsIn - savingsOut;

    // Disponible real del mes
    const available = income - spent - carCommitted - savingsNet;

    // Acumulados hasta el fin del mes
    const carTotal = sum(upTo(state.carContributions, m));
    const carGoal = Number(state.settings.carGoal || 0);
    const savingsTotal = savingsBalance(state, null, m);

    const recs = state.receivables.filter(r => ym(r.date) <= m);
    const recInfo = recs.map(r => ({ r, ...receivableInfo(state, r, m) }));
    const owedTotal = sum(recs, r => r.total);
    const owedReceived = sum(recInfo, x => x.received);
    const owedPending = sum(recInfo, x => x.pending);

    return {
      month: m, period,
      salary: Number(period.salary || 0),
      income, incomeFromDebts, incomeSalary, incomeOther: income - incomeFromDebts - incomeSalary,
      spent, byCategory, budgetTotal, budgetDiff: budgetTotal - spent,
      overBudget: byCategory.filter(x => x.budget > 0 && x.spent > x.budget || x.budget === 0 && x.spent > 0),
      carAssigned, carPaidMonth, carCommitted, carTotal, carGoal,
      carRemaining: Math.max(0, carGoal - carTotal),
      carPct: carGoal > 0 ? Math.min(100, (carTotal / carGoal) * 100) : 0,
      savingsIn, savingsOut, savingsNet, savingsTotal,
      owedTotal, owedReceived, owedPending,
      available,
      unassigned: Number(period.salary || 0) - budgetTotal - carAssigned
    };
  }

  /** Primer mes con información registrada. */
  function firstMonth(state, fallback) {
    const dates = [
      ...state.expenses, ...state.incomes, ...state.carContributions,
      ...state.savingsMovements, ...state.receivables
    ].map(x => ym(x.date)).filter(Boolean);
    const ps = state.periods.map(p => p.id);
    const all = [...dates, ...ps].sort();
    return all[0] || fallback;
  }

  /** Saldo acumulado: suma de lo disponible de todos los meses hasta m. */
  function accumulatedAvailable(state, m) {
    const from = firstMonth(state, m);
    return monthRange(from, m).reduce((a, mm) => a + monthSummary(state, mm).available, 0);
  }

  return { sum, ym, shiftMonth, monthRange, periodFor, carCategory, expenseCategories,
           receivableInfo, savingsBalance, monthSummary, firstMonth, accumulatedAvailable, inMonth };
})();
