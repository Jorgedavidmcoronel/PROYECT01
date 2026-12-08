import { encabezado, boton, kpis, renderTabla, insignia, toast, cargando, icon, opciones, estadoVacio } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtFechaHora, fmtPeriodo, sumBy, toCSV, descargarCSV, descargar, crearZip, validarNroComprobante, validarTimbrado, compararCuentas, sumarMeses } from "../utils.js";
import { signoComprobante, balanceSumasSaldos, movimientosPorCuenta, listaPrefijos, grupoDe } from "../contabilidad.js";
import { cargarComprobantesPeriodo } from "./comprobantes.js";

const PESTANAS = [
  { id: "iva", texto: "Liquidación IVA", icono: "shield" },
  { id: "rg90", texto: "RG 90 Marangatu", icono: "upload" },
  { id: "mayor", texto: "Libro mayor", icono: "book" },
  { id: "balance", texto: "Sumas y saldos", icono: "layers" },
  { id: "resultados", texto: "Estado de resultados", icono: "chart" },
  { id: "general", texto: "Balance general", icono: "building" },
  { id: "auditoria", texto: "Auditoría", icono: "eye" },
];

export function filaRG90(c, config) {
  const rg = config.rg90;
  const tipo = config.tiposComprobante.find((t) => t.codigo === c.tipoComprobante);
  const sn = (v) => (v ? "S" : "N");
  return {
    tipoRegistro: c.tipoOperacion === "venta" ? rg.codigoVenta : rg.codigoCompra,
    tipoIdentificacion: c.tipoIdentificacion || "11",
    numeroIdentificacion: c.ruc,
    razonSocial: c.razonSocial,
    codigoComprobante: tipo?.codigoSet || c.codigoSet || "",
    fecha: fmtFecha(c.fecha),
    timbrado: c.timbrado,
    numeroComprobante: c.numeroComprobante,
    monto10: Math.round(c.monto10 || 0),
    monto5: Math.round(c.monto5 || 0),
    exenta: Math.round(c.exenta || 0),
    total: Math.round(c.total || 0),
    condicion: c.condicion === "CREDITO" ? rg.codigoCredito : rg.codigoContado,
    monedaExtranjera: sn(c.moneda && c.moneda !== "PYG"),
    imputaIVA: sn(c.imputaIVA),
    imputaIRE: sn(c.imputaIRE),
    imputaIRP: sn(c.imputaIRP),
    noImputa: sn(c.noImputa),
    comprobanteAsociado: c.comprobanteAsociado || "",
    timbradoAsociado: c.timbradoAsociado || "",
    dv: c.dv ?? "",
  };
}

export function validarRG90(c) {
  const errores = [];
  if (!c.ruc) errores.push("Sin RUC/documento");
  if (!validarTimbrado(c.timbrado)) errores.push("Timbrado inválido");
  if (!validarNroComprobante(c.numeroComprobante)) errores.push("Número de comprobante inválido");
  if (!c.razonSocial) errores.push("Sin razón social");
  if (!c.imputaIVA && !c.imputaIRE && !c.imputaIRP && !c.noImputa) errores.push("Sin imputación");
  if (Math.round((c.monto10 || 0) + (c.monto5 || 0) + (c.exenta || 0)) !== Math.round(c.total || 0)) errores.push("Total no coincide con la suma de montos");
  return errores;
}

export default {
  async render(contenedor, ctx) {
    let pestana = sessionStorage.getItem("p01:reporte") || "iva";
    const anio = ctx.periodo.slice(0, 4);
    const inicioEj = `${anio}-${ctx.empresa.inicioEjercicio || "01"}`;
    const desdeDefecto = inicioEj <= ctx.periodo ? inicioEj : sumarMeses(inicioEj, -12);
    const rango = { desde: desdeDefecto, hasta: ctx.periodo };
    contenedor.innerHTML = `
      ${encabezado("Reportes", `${esc(ctx.empresa.nombre)} · RUC ${esc(ctx.empresa.ruc)}-${esc(ctx.empresa.dv ?? "")}`, boton("Imprimir", { icono: "printer", accion: "imprimir" }))}
      <div class="tabs tabs-scroll">${PESTANAS.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-reporte></div>`;
    const zona = contenedor.querySelector("[data-reporte]");
    const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const descCuenta = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));

    const selectorRango = () => `
      <div class="filtros card">
        <label>Desde <input type="month" data-rango="desde" value="${rango.desde}"></label>
        <label>Hasta <input type="month" data-rango="hasta" value="${rango.hasta}"></label>
        <span class="ayuda">Por defecto: desde el inicio del ejercicio hasta el periodo seleccionado.</span>
      </div>`;
    const conectarRango = () =>
      zona.querySelectorAll("[data-rango]").forEach((i) =>
        i.addEventListener("change", () => {
          if (!i.value) return;
          rango[i.dataset.rango] = i.value;
          pintar();
        })
      );
    const asientosRango = () => ctx.db.listar(ctx.rutaEmpresa("asientos"), { donde: [["periodo", ">=", rango.desde], ["periodo", "<=", rango.hasta]] });

    const reportes = {
      async iva() {
        const comps = await cargarComprobantesPeriodo(ctx, ctx.periodo);
        const s = (c, campo) => (Number(c[campo]) || 0) * signoComprobante(c, ctx.config);
        const ventas = comps.filter((c) => c.tipoOperacion === "venta");
        const compras = comps.filter((c) => c.tipoOperacion === "compra" && c.imputaIVA);
        const v = { g10: sumBy(ventas, (c) => s(c, "gravada10")), i10: sumBy(ventas, (c) => s(c, "iva10")), g5: sumBy(ventas, (c) => s(c, "gravada5")), i5: sumBy(ventas, (c) => s(c, "iva5")), ex: sumBy(ventas, (c) => s(c, "exenta")) };
        const k = { g10: sumBy(compras, (c) => s(c, "gravada10")), i10: sumBy(compras, (c) => s(c, "iva10")), g5: sumBy(compras, (c) => s(c, "gravada5")), i5: sumBy(compras, (c) => s(c, "iva5")), ex: sumBy(compras, (c) => s(c, "exenta")) };
        const debito = v.i10 + v.i5;
        const credito = k.i10 + k.i5;
        const ire = {
          ingresos: sumBy(comps.filter((c) => c.tipoOperacion === "venta" && c.imputaIRE), (c) => s(c, "total") - s(c, "iva10") - s(c, "iva5")),
          egresos: sumBy(comps.filter((c) => c.tipoOperacion === "compra" && c.imputaIRE), (c) => s(c, "total") - (c.imputaIVA ? s(c, "iva10") + s(c, "iva5") : 0)),
        };
        const fila = (t, base, iva, clase = "") => `<tr class="${clase}"><td>${t}</td><td class="der num">${base === null ? "" : fmtNum(base)}</td><td class="der num">${iva === null ? "" : fmtNum(iva)}</td></tr>`;
        zona.innerHTML = `
          ${kpis([
            { titulo: "IVA débito", valor: fmtGs(debito), icono: "receipt", tono: "aviso" },
            { titulo: "IVA crédito", valor: fmtGs(credito), icono: "cart", tono: "info" },
            { titulo: "Saldo anterior a favor", valor: `<input type="text" class="input-kpi input-dinero" data-saldo-ant value="0" inputmode="numeric">`, icono: "refresh" },
            { titulo: "Resultado", valor: `<span data-resultado></span>`, icono: "shield", tono: "acento" },
          ])}
          <div class="grid-2">
            <div class="card">
              <h3 class="card-titulo">Liquidación de IVA · ${esc(fmtPeriodo(ctx.periodo))}</h3>
              <table class="tabla tabla-compacta">
                <thead><tr><th>Concepto</th><th class="der">Base imponible</th><th class="der">Impuesto</th></tr></thead>
                <tbody>
                  <tr class="fila-grupo"><td colspan="3">Débito fiscal (ventas)</td></tr>
                  ${fila("Gravadas 10%", v.g10, v.i10)}${fila("Gravadas 5%", v.g5, v.i5)}${fila("Exentas", v.ex, null)}
                  ${fila("<strong>Total débito fiscal</strong>", v.g10 + v.g5, debito, "fila-total")}
                  <tr class="fila-grupo"><td colspan="3">Crédito fiscal (compras que imputan IVA)</td></tr>
                  ${fila("Gravadas 10%", k.g10, k.i10)}${fila("Gravadas 5%", k.g5, k.i5)}${fila("Exentas", k.ex, null)}
                  ${fila("<strong>Total crédito fiscal</strong>", k.g10 + k.g5, credito, "fila-total")}
                </tbody>
              </table>
            </div>
            <div class="card">
              <h3 class="card-titulo">Comparativo</h3>
              <div class="barras">
                ${[["Débito fiscal", debito, "aviso"], ["Crédito fiscal", credito, "info"]].map(([t, val, tono]) => `<div class="barra"><span>${t}</span><div class="barra-pista"><div class="barra-relleno barra-${tono}" style="width:${Math.max(debito, credito) ? (Math.abs(val) / Math.max(debito, credito)) * 100 : 0}%"></div></div><strong>${fmtNum(val)}</strong></div>`).join("")}
              </div>
              <h3 class="card-titulo">Base IRE del periodo (orientativo)</h3>
              <table class="tabla tabla-compacta"><tbody>
                ${fila("Ingresos que imputan IRE (sin IVA)", null, ire.ingresos)}
                ${fila("Egresos que imputan IRE", null, ire.egresos)}
                ${fila("<strong>Diferencia</strong>", null, ire.ingresos - ire.egresos, "fila-total")}
              </tbody></table>
              <p class="ayuda">Valores informativos para controlar contra el Formulario 120 (IVA) y la liquidación anual del IRE en Marangatu.</p>
            </div>
          </div>`;
        const inp = zona.querySelector("[data-saldo-ant]");
        const calc = () => {
          const ant = Number(String(inp.value).replace(/\./g, "").replace(",", ".")) || 0;
          const r = debito - credito - ant;
          zona.querySelector("[data-resultado]").innerHTML = r >= 0 ? `${fmtGs(r)} <small>a pagar</small>` : `${fmtGs(-r)} <small>a favor</small>`;
        };
        inp.addEventListener("input", calc);
        inp.addEventListener("blur", () => (inp.value = fmtNum(Number(String(inp.value).replace(/\./g, "")) || 0)));
        calc();
      },

      async rg90() {
        const comps = (await cargarComprobantesPeriodo(ctx, ctx.periodo)).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
        const rg = ctx.config.rg90;
        const conErrores = comps.map((c) => ({ ...c, errores: validarRG90(c) })).filter((c) => c.errores.length);
        const ventas = comps.filter((c) => c.tipoOperacion === "venta");
        const compras = comps.filter((c) => c.tipoOperacion === "compra");
        const [a, m] = ctx.periodo.split("-");
        const nombre = rg.nombreArchivo.replace("{RUC}", ctx.empresa.ruc).replace("{MM}", m).replace("{AAAA}", a).replace("{DV}", ctx.empresa.dv ?? "");
        zona.innerHTML = `
          ${kpis([
            { titulo: "Ventas", valor: fmtNum(ventas.length), icono: "receipt", detalle: fmtGs(sumBy(ventas, "total")) },
            { titulo: "Compras", valor: fmtNum(compras.length), icono: "cart", detalle: fmtGs(sumBy(compras, "total")) },
            { titulo: "Con observaciones", valor: fmtNum(conErrores.length), icono: conErrores.length ? "alert" : "check", tono: conErrores.length ? "error" : "ok" },
          ])}
          <div class="card">
            <h3 class="card-titulo">Registro de comprobantes · ${esc(fmtPeriodo(ctx.periodo))}</h3>
            <p>Genera el archivo para importar en <strong>Marangatu → Registro de comprobantes (RG 90)</strong>. Columnas, códigos, separador y nombre del archivo se ajustan en Configuración → RG 90.</p>
            <p class="ayuda">Archivo: <code>${esc(nombre)}.csv</code>${rg.comprimirZip ? ` dentro de <code>${esc(nombre)}.zip</code>` : ""} · separador <code>${esc(rg.separador)}</code> · ${rg.columnas.length} columnas.</p>
            <div class="fila-botones">
              ${boton("Descargar todo", { icono: "download", clase: "btn-primario", accion: "todo" })}
              ${boton("Sólo ventas", { icono: "receipt", accion: "ventas" })}
              ${boton("Sólo compras", { icono: "cart", accion: "compras" })}
              ${boton("Respaldo JSON del periodo", { icono: "database", accion: "json" })}
            </div>
          </div>
          ${conErrores.length ? `<div class="card"><h3 class="card-titulo">Comprobantes a revisar</h3><div data-errores></div></div>` : ""}`;
        if (conErrores.length) {
          renderTabla(zona.querySelector("[data-errores]"), {
            buscar: false,
            columnas: [
              { titulo: "Tipo", campo: "tipoOperacion", formato: (v) => insignia(v === "venta" ? "Venta" : "Compra", v === "venta" ? "ok" : "info") },
              { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
              { titulo: "Número", campo: "numeroComprobante", clase: "mono" },
              { titulo: "Razón social", campo: "razonSocial" },
              { titulo: "Observaciones", valor: (c) => c.errores.join(" · "), formato: (v) => `<span class="texto-error">${esc(v)}</span>` },
            ],
            filas: conErrores,
          });
        }
        const exportar = (lista, sufijo = "") => {
          if (!lista.length) return toast("No hay comprobantes para exportar.", "aviso");
          const columnas = rg.columnas.map((c) => ({ campo: c.campo, titulo: c.titulo }));
          const csv = toCSV(lista.map((c) => filaRG90(c, ctx.config)), columnas, rg.separador, rg.encabezado);
          const archivo = `${nombre}${sufijo}`;
          if (rg.comprimirZip) descargar(`${archivo}.zip`, crearZip([{ nombre: `${archivo}.csv`, datos: csv }]));
          else descargar(`${archivo}.csv`, csv, "text/csv;charset=utf-8");
          toast(`Archivo generado con ${lista.length} comprobantes.`);
        };
        zona.querySelector('[data-accion="todo"]').addEventListener("click", () => exportar(comps));
        zona.querySelector('[data-accion="ventas"]').addEventListener("click", () => exportar(ventas, "_VENTAS"));
        zona.querySelector('[data-accion="compras"]').addEventListener("click", () => exportar(compras, "_COMPRAS"));
        zona.querySelector('[data-accion="json"]').addEventListener("click", () => descargar(`comprobantes_${ctx.empresa.ruc}_${ctx.periodo}.json`, JSON.stringify(comps, null, 2), "application/json"));
      },

      async mayor() {
        const asientos = await asientosRango();
        const mov = movimientosPorCuenta(asientos);
        const conMov = cuentas.filter((c) => mov.has(c.cuenta));
        let sel = sessionStorage.getItem("p01:mayor") || conMov[0]?.cuenta || "";
        zona.innerHTML = `${selectorRango()}
          <div class="filtros card"><label class="flex-1">Cuenta <select data-cuenta>${opciones(conMov.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` })), sel, { vacio: conMov.length ? null : "Sin movimientos en el rango" })}</select></label>${boton("Exportar CSV", { icono: "download", accion: "csv" })}</div>
          <div class="card" data-tabla></div>`;
        conectarRango();
        const pintarCuenta = () => {
          const m = mov.get(sel);
          const tablaZona = zona.querySelector("[data-tabla]");
          if (!m) {
            tablaZona.innerHTML = estadoVacio("Sin movimientos", "Elegí otra cuenta o ampliá el rango de fechas.");
            return [];
          }
          let saldo = 0;
          const filas = m.movimientos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || a.numero - b.numero).map((x) => ({ ...x, saldo: (saldo += (x.debe || 0) - (x.haber || 0)) }));
          renderTabla(tablaZona, {
            columnas: [
              { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
              { titulo: "Asiento", campo: "numero", alinear: "der" },
              { titulo: "Concepto", valor: (x) => x.detalle || x.descripcion, formato: (v, x) => `<span class="celda-doble"><span>${esc(x.descripcion)}</span>${x.detalle ? `<small>${esc(x.detalle)}</small>` : ""}</span>` },
              { titulo: "Debe", campo: "debe", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true },
              { titulo: "Haber", campo: "haber", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), total: true },
              { titulo: "Saldo", campo: "saldo", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>` },
            ],
            filas,
            totales: true,
            porPagina: 300,
          });
          return filas;
        };
        let filas = pintarCuenta();
        zona.querySelector("[data-cuenta]")?.addEventListener("change", (e) => {
          sel = e.target.value;
          sessionStorage.setItem("p01:mayor", sel);
          filas = pintarCuenta();
        });
        zona.querySelector('[data-accion="csv"]').addEventListener("click", () =>
          descargarCSV(`mayor_${sel}_${rango.desde}_${rango.hasta}.csv`, toCSV(filas, [
            { campo: "fecha", titulo: "Fecha", valor: (x) => fmtFecha(x.fecha) },
            { campo: "numero", titulo: "Asiento" },
            { campo: "descripcion", titulo: "Concepto" },
            { campo: "detalle", titulo: "Detalle" },
            { campo: "debe", titulo: "Debe" },
            { campo: "haber", titulo: "Haber" },
            { campo: "saldo", titulo: "Saldo" },
          ]))
        );
      },

      async balance() {
        const filas = balanceSumasSaldos(cuentas, await asientosRango(), ctx.params);
        const maxNivel = Math.max(1, ...filas.map((f) => f.nivel));
        let nivel = Number(sessionStorage.getItem("p01:nivel")) || maxNivel;
        zona.innerHTML = `${selectorRango()}
          <div class="filtros card"><label>Nivel máximo <select data-nivel>${opciones(Array.from({ length: maxNivel }, (_, i) => ({ value: i + 1, label: `Nivel ${i + 1}` })), nivel)}</select></label>${boton("Exportar CSV", { icono: "download", accion: "csv" })}</div>
          <div class="card" data-tabla></div>`;
        conectarRango();
        const visibles = () => filas.filter((f) => f.nivel <= nivel && (f.debe || f.haber));
        const pintarTabla = () =>
          renderTabla(zona.querySelector("[data-tabla]"), {
            columnas: [
              { titulo: "Cuenta", campo: "cuenta", formato: (v, f) => `<span class="mono cuenta-nivel" style="--nivel:${f.nivel - 1}">${esc(v)}</span>`, ordenable: false },
              { titulo: "Descripción", campo: "descripcion", formato: (v, f) => (f.asentable ? esc(v) : `<strong>${esc(v)}</strong>`), ordenable: false },
              { titulo: "Debe", campo: "debe", alinear: "der", formato: (v) => fmtNum(v), ordenable: false },
              { titulo: "Haber", campo: "haber", alinear: "der", formato: (v) => fmtNum(v), ordenable: false },
              { titulo: "Saldo deudor", campo: "saldoDeudor", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), ordenable: false },
              { titulo: "Saldo acreedor", campo: "saldoAcreedor", alinear: "der", formato: (v) => (v ? fmtNum(v) : ""), ordenable: false },
            ],
            filas: visibles(),
            porPagina: 1000,
            vacio: "No hay movimientos en el rango.",
          });
        pintarTabla();
        const raiz = filas.filter((f) => f.nivel === 1);
        const td = sumBy(raiz, "debe");
        const th = sumBy(raiz, "haber");
        zona.querySelector("[data-tabla]").insertAdjacentHTML("beforeend", `<div class="pie-balance">Totales: Debe <strong>${fmtNum(td)}</strong> · Haber <strong>${fmtNum(th)}</strong> ${Math.abs(td - th) < 1 ? insignia("Cuadra", "ok") : insignia(`Diferencia ${fmtNum(td - th)}`, "error")}</div>`);
        zona.querySelector("[data-nivel]").addEventListener("change", (e) => {
          nivel = Number(e.target.value);
          sessionStorage.setItem("p01:nivel", nivel);
          pintar();
        });
        zona.querySelector('[data-accion="csv"]').addEventListener("click", () =>
          descargarCSV(`sumas_saldos_${rango.desde}_${rango.hasta}.csv`, toCSV(visibles(), [
            { campo: "cuenta", titulo: "Cuenta" },
            { campo: "descripcion", titulo: "Descripción" },
            { campo: "debe", titulo: "Debe" },
            { campo: "haber", titulo: "Haber" },
            { campo: "saldoDeudor", titulo: "Saldo deudor" },
            { campo: "saldoAcreedor", titulo: "Saldo acreedor" },
          ]))
        );
      },

      async resultados() {
        const filas = balanceSumasSaldos(cuentas, await asientosRango(), ctx.params);
        const p = ctx.params.prefijos;
        const de = (pref) => {
          const grupos = listaPrefijos(pref);
          return filas.filter((f) => grupos.includes(grupoDe(f.cuenta)) && (f.debe || f.haber));
        };
        const ingresos = de(p.ingresos).map((f) => ({ ...f, importe: f.haber - f.debe }));
        const egresos = de(p.egresos).map((f) => ({ ...f, importe: f.debe - f.haber }));
        const totI = sumBy(ingresos.filter((f) => f.nivel === 1), "importe");
        const totE = sumBy(egresos.filter((f) => f.nivel === 1), "importe");
        const bloque = (titulo, lista) => `<tr class="fila-grupo"><td colspan="2">${esc(titulo)}</td></tr>${lista.map((f) => `<tr><td><span class="cuenta-nivel" style="--nivel:${f.nivel - 1}">${f.asentable ? "" : "<strong>"}${esc(f.cuenta)} · ${esc(f.descripcion)}${f.asentable ? "" : "</strong>"}</span></td><td class="der num">${fmtNum(f.importe)}</td></tr>`).join("")}`;
        zona.innerHTML = `${selectorRango()}
          ${kpis([
            { titulo: "Ingresos", valor: fmtGs(totI), icono: "up", tono: "ok" },
            { titulo: "Egresos", valor: fmtGs(totE), icono: "down", tono: "error" },
            { titulo: totI - totE >= 0 ? "Utilidad" : "Pérdida", valor: fmtGs(Math.abs(totI - totE)), icono: "chart", tono: "acento", detalle: totI ? `Margen ${fmtNum(((totI - totE) / totI) * 100, 1)}%` : "" },
          ])}
          <div class="card">
            <h3 class="card-titulo">Estado de resultados · ${esc(fmtPeriodo(rango.desde))} a ${esc(fmtPeriodo(rango.hasta))}</h3>
            <table class="tabla tabla-compacta">
              <tbody>
                ${bloque("Ingresos", ingresos)}
                <tr class="fila-total"><td>Total ingresos</td><td class="der num">${fmtNum(totI)}</td></tr>
                ${bloque("Egresos", egresos)}
                <tr class="fila-total"><td>Total egresos</td><td class="der num">${fmtNum(totE)}</td></tr>
                <tr class="fila-resultado"><td>Resultado del periodo</td><td class="der num">${fmtNum(totI - totE)}</td></tr>
              </tbody>
            </table>
          </div>`;
        conectarRango();
      },

      async general() {
        const filas = balanceSumasSaldos(cuentas, await asientosRango(), ctx.params);
        const p = ctx.params.prefijos;
        const total = (pref, sentido) =>
          sumBy(filas.filter((x) => x.nivel === 1 && listaPrefijos(pref).includes(x.cuenta)), (f) => (sentido === "d" ? f.debe - f.haber : f.haber - f.debe));
        const activo = total(p.activo, "d");
        const pasivo = total(p.pasivo, "a");
        const patrimonio = total(p.patrimonio, "a");
        const resultado = total(p.ingresos, "a") - total(p.egresos, "d");
        const grupo = (pref, sentido) =>
          filas
            .filter((f) => listaPrefijos(pref).includes(grupoDe(f.cuenta)) && f.nivel > 1 && f.nivel <= 3 && (f.debe || f.haber))
            .map((f) => `<tr><td><span class="cuenta-nivel" style="--nivel:${f.nivel - 2}">${f.nivel === 2 ? "<strong>" : ""}${esc(f.descripcion)}${f.nivel === 2 ? "</strong>" : ""}</span></td><td class="der num">${fmtNum(sentido === "d" ? f.debe - f.haber : f.haber - f.debe)}</td></tr>`)
            .join("");
        zona.innerHTML = `${selectorRango()}
          <div class="grid-2">
            <div class="card"><h3 class="card-titulo">Activo</h3><table class="tabla tabla-compacta"><tbody>${grupo(p.activo, "d")}<tr class="fila-total"><td>Total activo</td><td class="der num">${fmtNum(activo)}</td></tr></tbody></table></div>
            <div class="card"><h3 class="card-titulo">Pasivo y patrimonio neto</h3><table class="tabla tabla-compacta"><tbody>
              ${grupo(p.pasivo, "a")}<tr class="fila-total"><td>Total pasivo</td><td class="der num">${fmtNum(pasivo)}</td></tr>
              ${grupo(p.patrimonio, "a")}<tr><td>Resultado del ejercicio (no cerrado)</td><td class="der num">${fmtNum(resultado)}</td></tr>
              <tr class="fila-total"><td>Total patrimonio neto</td><td class="der num">${fmtNum(patrimonio + resultado)}</td></tr>
              <tr class="fila-resultado"><td>Total pasivo + patrimonio</td><td class="der num">${fmtNum(pasivo + patrimonio + resultado)}</td></tr>
            </tbody></table></div>
          </div>
          <div class="pie-balance">Ecuación patrimonial: ${Math.abs(activo - (pasivo + patrimonio + resultado)) < 1 ? insignia("Cuadra", "ok") : insignia(`Diferencia ${fmtNum(activo - pasivo - patrimonio - resultado)}`, "error")}</div>`;
        conectarRango();
      },

      async auditoria() {
        const todos = (await ctx.db.listar(ctx.rutaEmpresa("auditoria"), { fresco: true })).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
        const usuarios = [...new Set(todos.map((r) => r.usuario).filter(Boolean))].sort();
        const filtro = { usuario: "", operacion: "" };
        zona.innerHTML = `
          <div class="filtros card">
            <label>Usuario <select data-f="usuario"><option value="">Todos</option>${opciones(usuarios)}</select></label>
            <label>Operación <select data-f="operacion"><option value="">Todas</option>${opciones(["alta", "modificación", "baja", "restauración", "borrado definitivo"])}</select></label>
            <span class="ayuda">Quién cargó, modificó, envió a la papelera, restauró o borró cada registro.</span>
          </div>
          <div data-resumen-usuarios></div>
          <div class="card" data-tabla></div>`;
        const resumen = () => {
          const por = new Map();
          for (const r of todos) {
            const u = por.get(r.usuario) || { alta: 0, modificación: 0, baja: 0, otros: 0, ultima: r.fecha };
            if (u[r.operacion] !== undefined) u[r.operacion]++;
            else u.otros++;
            por.set(r.usuario, u);
          }
          zona.querySelector("[data-resumen-usuarios]").innerHTML = `<div class="card"><h3 class="card-titulo">Actividad por usuario</h3><table class="tabla tabla-compacta"><thead><tr><th>Usuario</th><th class="der">Altas</th><th class="der">Cambios</th><th class="der">Bajas</th><th class="der">Otros</th><th>Última actividad</th></tr></thead><tbody>${[...por].map(([u, x]) => `<tr><td>${esc(u)}</td><td class="der num">${x.alta}</td><td class="der num">${x["modificación"]}</td><td class="der num">${x.baja}</td><td class="der num">${x.otros}</td><td>${fmtFechaHora(x.ultima)}</td></tr>`).join("")}</tbody></table></div>`;
        };
        resumen();
        const registros = () => todos.filter((r) => (!filtro.usuario || r.usuario === filtro.usuario) && (!filtro.operacion || r.operacion === filtro.operacion)).slice(0, 2000);
        zona.querySelectorAll("[data-f]").forEach((sel) => sel.addEventListener("change", () => { filtro[sel.dataset.f] = sel.value; tabla.setFilas(registros()); }));
        const tabla = renderTabla(zona.querySelector("[data-tabla]"), {
          columnas: [
            { titulo: "Fecha", campo: "fecha", formato: fmtFechaHora },
            { titulo: "Usuario", campo: "usuario" },
            { titulo: "Operación", campo: "operacion", formato: (v) => insignia(v, v === "baja" || v === "borrado definitivo" ? "error" : v === "alta" || v === "restauración" ? "ok" : "info") },
            { titulo: "Módulo", campo: "coleccion" },
            { titulo: "Detalle", campo: "resumen" },
          ],
          filas: registros(),
          vacio: ctx.params.auditoria === false ? "La auditoría está desactivada en Configuración → Parámetros." : "Sin registros de auditoría.",
        });
      },
    };

    async function pintar() {
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === pestana));
      zona.innerHTML = cargando();
      try {
        await reportes[pestana]();
      } catch (e) {
        zona.innerHTML = estadoVacio("No se pudo generar el reporte", e.message);
      }
    }

    contenedor.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", () => {
        pestana = t.dataset.tab;
        sessionStorage.setItem("p01:reporte", pestana);
        pintar();
      })
    );
    contenedor.querySelector('[data-accion="imprimir"]').addEventListener("click", async () => {
      const { imprimirVista } = await import("../imprimir.js");
      const p = PESTANAS.find((x) => x.id === pestana);
      const conRango = ["mayor", "balance", "resultados", "general"].includes(pestana);
      const sub = conRango ? `${fmtPeriodo(rango.desde)} a ${fmtPeriodo(rango.hasta)}` : fmtPeriodo(ctx.periodo);
      imprimirVista(ctx, zona, { titulo: p.texto, subtitulo: esc(sub), tipo: pestana === "mayor" ? "libro" : pestana === "auditoria" ? "listado" : "reporte" });
    });
    await pintar();
  },
};
