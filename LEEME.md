# Mis Finanzas — guía de instalación y uso

Aplicación web instalable (PWA) para controlar salario, gastos, presupuestos, el carro de Cota, cuentas por cobrar, ingresos y ahorros.
Funciona sin internet, guarda los datos en el propio dispositivo (IndexedDB) y no necesita servidores pagos.

## 1. Arquitectura (resumen)

| Pieza | Qué hace |
|---|---|
| `index.html`, `styles.css` | Interfaz adaptable a celular y computador |
| `db.js` | Base de datos local IndexedDB (permanente, sobrevive al cerrar el navegador) |
| `calc.js` | Todas las reglas de cálculo (funciones puras) |
| `app.js` | Pantallas, formularios, gráficos, exportaciones y copias |
| `sw.js` + `manifest.webmanifest` | Funciona sin internet y se instala como app |
| Chart.js y SheetJS | Gráficos y Excel; se descargan la primera vez y quedan guardados para uso sin internet |

Sin frameworks ni compilación: son archivos estáticos que se publican tal cual.

## 2. Reglas de cálculo implementadas

- **Disponible del mes** = ingresos recibidos − gastos − carro − ahorro neto del mes.
- **Carro de Cota**: es una asignación del salario, no un gasto ni un ahorro. Se reserva el mayor entre lo asignado ($1.170.000) y lo realmente abonado, así nunca se cuenta dos veces y nunca aparece como dinero libre.
- **Cuentas por cobrar**: la deuda NO es ingreso. Cada abono se guarda una sola vez como ingreso ligado a su deuda; el saldo y el estado (Pendiente → Abono parcial → Pagado) se calculan de esos abonos.
- **Gastos**: se descuentan del presupuesto de su categoría; alerta al llegar al 80 % (configurable) y alerta roja al superarlo.
- **Meses**: cada mes tiene su propio período (salario, aporte al carro y presupuestos). Al llegar un mes nuevo se crea copiando el anterior, sin borrar nada.
- **Salario recurrente**: se registra automáticamente una vez por mes en el día de pago configurado.

## 3. Publicarla gratis (necesario para instalarla en el celular)

Una PWA necesita una dirección `https`. La opción gratuita y sencilla es **GitHub Pages**.

1. Crea un repositorio nuevo en GitHub, por ejemplo `mis-finanzas` (puede ser privado solo con plan pago; con plan gratuito debe ser **público**. Tus datos NO se suben: viven solo en tu celular/PC).
2. Descomprime el ZIP, abre la carpeta `finanzas-cota` en VS Code y en la terminal pega:

```bash
git init
git add .
git commit -m "Mis Finanzas v1"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/mis-finanzas.git
git push -u origin main
```

3. En GitHub: **Settings → Pages → Branch: `main` / `(root)` → Save**.
4. En 1–2 minutos queda en `https://TU_USUARIO.github.io/mis-finanzas/`.

Alternativa sin Git: Cloudflare Pages o Netlify (crear cuenta gratis y arrastrar la carpeta).

## 4. Instalar en Android

1. Abre la dirección de GitHub Pages en **Chrome**.
2. Menú **⋮ → Instalar aplicación** (o "Agregar a pantalla principal").
3. Aparece el ícono **Finanzas** en tu pantalla de inicio. Se abre a pantalla completa y funciona sin internet.

## 5. Usar en el computador

- **Con la misma dirección**: ábrela en Chrome o Edge y pulsa el ícono de instalar en la barra de direcciones.
- **Solo local** (sin publicar): dentro de la carpeta ejecuta `python -m http.server 8080` y abre `http://localhost:8080`.

> ⚠️ Importante: los datos se guardan **en cada dispositivo por separado**. El celular y el PC no se sincronizan solos. Para pasar la información: en uno, *Ajustes → Descargar copia (.json)*; en el otro, *Ajustes → Restaurar copia*. Te recomiendo usar el celular como dispositivo principal.

## 6. Copias de seguridad y exportación

- **Ajustes → Descargar copia (.json)**: respaldo completo. Guárdalo en Drive o en tu correo. La app te recuerda si llevas más de un mes sin hacerlo.
- **Ajustes → Restaurar copia**: recupera todo desde un respaldo (reemplaza lo actual).
- **Ajustes → Excel (.xlsx) / CSV**: movimientos, resumen mensual, cuentas por cobrar, abonos, carro y ahorros.

## 7. Primeros pasos recomendados

1. *Mi carro de Cota → Configurar meta*: escribe el valor total del carro.
2. Revisa *Ajustes*: salario, día de pago y aporte mensual al carro.
3. Registra tus gastos con el botón **+**.
4. Cuando pagues el carro, *Mi carro de Cota → Registrar aporte mensual*.

## 8. Actualizar la app en el futuro

Si cambias algún archivo, sube el número en `sw.js` (`finanzas-cota-v1` → `v2`) y vuelve a publicar:

```bash
git add .
git commit -m "Actualización"
git push
```

Tus datos no se pierden al actualizar.
