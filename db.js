/* ==========================================================
   Capa de datos: IndexedDB (local, permanente, sin servidor)
   ========================================================== */
const DB_NAME = 'finanzas-cota';
const DB_VERSION = 1;
const STORES = [
  'settings',          // clave/valor (salario, aporte carro, meta carro...)
  'categories',        // categorías de presupuesto
  'periods',           // un período por mes (YYYY-MM) con su presupuesto
  'expenses',          // gastos
  'incomes',           // ingresos (incluye abonos de cuentas por cobrar)
  'receivables',       // cuentas por cobrar (deudas a mi favor)
  'carContributions',  // aportes al carro de Cota
  'savingsGoals',      // metas de ahorro
  'savingsMovements'   // aportes / retiros de ahorro
];

const DB = (() => {
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) {
          if (!db.objectStoreNames.contains(s)) {
            db.createObjectStore(s, { keyPath: s === 'settings' ? 'key' : 'id' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }

  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  return {
    open,
    all: store => tx(store, 'readonly', s => reqP(s.getAll())),
    get: (store, id) => tx(store, 'readonly', s => reqP(s.get(id))),
    put: (store, obj) => tx(store, 'readwrite', s => { s.put(obj); return obj; }),
    del: (store, id) => tx(store, 'readwrite', s => { s.delete(id); }),
    clear: store => tx(store, 'readwrite', s => { s.clear(); }),
    async getSetting(key, def) {
      const r = await this.get('settings', key);
      return r ? r.value : def;
    },
    setSetting(key, value) { return this.put('settings', { key, value }); },
    async exportAll() {
      const out = { app: 'finanzas-cota', version: DB_VERSION, exportedAt: new Date().toISOString(), data: {} };
      for (const s of STORES) out.data[s] = await this.all(s);
      return out;
    },
    async importAll(backup) {
      if (!backup || backup.app !== 'finanzas-cota' || !backup.data) throw new Error('El archivo no es una copia de seguridad válida de esta aplicación.');
      const db = await open();
      await new Promise((resolve, reject) => {
        const t = db.transaction(STORES, 'readwrite');
        for (const s of STORES) {
          const st = t.objectStore(s);
          st.clear();
          for (const row of (backup.data[s] || [])) st.put(row);
        }
        t.oncomplete = resolve;
        t.onerror = () => reject(t.error);
      });
    },
    STORES
  };
})();

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
