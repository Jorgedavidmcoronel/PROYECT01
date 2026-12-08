import { encabezado, kpis, renderTabla, insignia, abrirFormulario, toast, confirmar, cargando, icon } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, hoyISO, diasEntre, sumBy, formatearRuc, redondear, compararCuentas } from "../utils.js";
import { armarAsientoPago, guardarAsientoVinculado, eliminarAsientoVinculado } from "../contabilidad.js";
import { MEDIOS_PAGO } from "../config.js";
import { imprimirDocumento } from "../imprimir.js";
import { pedirMotivo } from "../ui.js";

function numeroEnLetras(n) {
  n = Math.round(Math.abs(Number(n) || 0));
  if (n === 0) return "cero";
  const u = ["", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiún", "veintidós", "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve"];
  const d = ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
  const c = ["", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos"];
  const menosDeMil = (x) => {
    if (x === 100) return "cien";
    const cc = Math.floor(x / 100), r = x % 100;
    const dec = r < 30 ? u[r] : `${d[Math.floor(r / 10)]}${r % 10 ? ` y ${u[r % 10]}` : ""}`;
    return [c[cc], dec].filter(Boolean).join(" ");
  };
  const partes = [];
  const millones = Math.floor(n / 1e6), miles = Math.floor((n % 1e6) / 1000), resto = n % 1000;
  if (millones) partes.push(millones === 1 ? "un millón" : `${numeroEnLetras(millones)} millones`);
  if (miles) partes.push(miles === 1 ? "mil" : `${menosDeMil(miles)} mil`);
  if (resto) partes.push(menosDeMil(resto));
  return partes.join(" ");
}

export function htmlRecibo(m, empresa) {
  const esCobro = m.tipoOperacion === "venta";
  return `
    <div class="ficha">
      <div><span>Fecha</span>${fmtFecha(m.fecha)}</div>
      <div><span>${esCobro ? "Recibimos de" : "Pagamos a"}</span>${esc(m.razonSocial)}</div>
      <div><span>RUC</span>${esc(m.ruc ? formatearRuc(m.ruc, m.dv) : "")}</div>
      <div class="ancho"><span>La suma de guaraníes</span><strong>${esc(numeroEnLetras(m.importe)).toUpperCase()}</strong> (Gs. ${fmtNum(m.importe)})</div>
      <div><span>Concepto</span>${esCobro ? "Cobro" : "Pago"} del comprobante <span class="mono">${esc(m.numeroComprobante)}</span></div>
      <div><span>Medio</span>${esc(m.medio || "")}</div>
      <div><span>Referencia</span>${esc(m.referencia || "")}</div>
    </div>
    <p class="ayuda">${esCobro ? `Recibo emitido por ${esc(empresa.razonSocial)}.` : `Constancia de pago de ${esc(empresa.razonSocial)}.`} Registrado por ${esc(m.createdBy || "")}.</p>`;
}

export default {
  async render(contenedor, ctx) {
    let pestana = sessionStorage.getItem("p01:saldos") || "venta";
    contenedor.innerHTML = `
      ${encabezado("Cobros y pagos", "Cuentas a cobrar y a pagar de comprobantes a crédito, con registro de cobros y pagos.")}
      <div class="tabs" role="tablist">
        <button class="tab" data-tab="venta">${icon("receipt")}<span>A cobrar</span></button>
        <button class="tab" data-tab="compra">${icon("cart")}<span>A pagar</span></button>
        <button class="tab" data-tab="historial">${icon("list")}<span>Movimientos del periodo</span></button>
      </div>
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;

    const rutaComp = ctx.rutaEmpresa("comprobantes");
    const rutaPagos = ctx.rutaEmpresa("pagos");
    const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    let pendientes = [];
    let movimientos = [];
    const hoy = hoyISO();

    const cargar = async () => {
      [pendientes, movimientos] = await Promise.all([
        ctx.db.listar(rutaComp, { donde: [["condicion", "==", "CREDITO"], ["estado", "==", "PENDIENTE"]], fresco: true }),
        ctx.db.listar(rutaPagos, { donde: [["periodo", "==", ctx.periodo]], fresco: true }),
      ]);
      pintar();
    };

    const pintar = () => {
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === pestana));
      const zona = contenedor.querySelector("[data-tabla]");
      if (pestana === "historial") {
        const cobros = movimientos.filter((m) => m.tipoOperacion === "venta");
        const pagos = movimientos.filter((m) => m.tipoOperacion === "compra");
        contenedor.querySelector("[data-kpis]").innerHTML = kpis([
          { titulo: "Cobros del periodo", valor: fmtGs(sumBy(cobros, "importe")), icono: "down", tono: "ok", detalle: `${cobros.length} movimientos` },
          { titulo: "Pagos del periodo", valor: fmtGs(sumBy(pagos, "importe")), icono: "up", tono: "error", detalle: `${pagos.length} movimientos` },
          { titulo: "Flujo neto", valor: fmtGs(sumBy(cobros, "importe") - sumBy(pagos, "importe")), icono: "wallet", tono: "acento", detalle: esc(fmtPeriodo(ctx.periodo)) },
        ]);
        renderTabla(zona, {
          columnas: [
            { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
            { titulo: "Tipo", campo: "tipoOperacion", formato: (v) => insignia(v === "venta" ? "Cobro" : "Pago", v === "venta" ? "ok" : "error") },
            { titulo: "Comprobante", campo: "numeroComprobante", clase: "mono" },
            { titulo: "Cliente / proveedor", campo: "razonSocial" },
            { titulo: "Medio", campo: "medio" },
            { titulo: "Referencia", campo: "referencia" },
            { titulo: "Importe", campo: "importe", alinear: "der", formato: (v) => fmtNum(v), total: true },
          ],
          filas: [...movimientos].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))),
          totales: true,
          vacio: "No hay cobros ni pagos registrados en el periodo.",
          acciones: [
            { icono: "printer", titulo: "Imprimir recibo", onClick: (m) => imprimirDocumento(ctx, { titulo: m.tipoOperacion === "venta" ? "Recibo de cobro" : "Constancia de pago", subtitulo: `${esc(m.numeroComprobante)} · ${fmtFecha(m.fecha)}`, tipo: "recibo", cuerpo: htmlRecibo(m, ctx.empresa) }) },
            ...(ctx.puede("anular") || ctx.puede("eliminar") ? [{ icono: "trash", titulo: "Anular", peligro: true, onClick: (m) => anular(m) }] : []),
          ],
        });
        return;
      }
      const lista = pendientes.filter((c) => c.tipoOperacion === pestana);
      const vencidos = lista.filter((c) => (c.vencimiento || c.fecha) < hoy);
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: pestana === "venta" ? "Total a cobrar" : "Total a pagar", valor: fmtGs(sumBy(lista, "saldo")), icono: "wallet", tono: "acento", detalle: `${lista.length} comprobantes` },
        { titulo: "Vencido", valor: fmtGs(sumBy(vencidos, "saldo")), icono: "alert", tono: "error", detalle: `${vencidos.length} comprobantes` },
        { titulo: "Por vencer", valor: fmtGs(sumBy(lista, "saldo") - sumBy(vencidos, "saldo")), icono: "calendar", tono: "ok" },
      ]);
      renderTabla(zona, {
        columnas: [
          { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
          { titulo: "Vence", valor: (c) => c.vencimiento || c.fecha, formato: fmtFecha },
          { titulo: "Atraso", valor: (c) => diasEntre(c.vencimiento || c.fecha, hoy), alinear: "der", formato: (v) => (v > 0 ? insignia(`${v} días`, v > 60 ? "error" : v > 30 ? "aviso" : "info") : insignia("Al día", "ok")) },
          { titulo: "Comprobante", campo: "numeroComprobante", clase: "mono" },
          { titulo: pestana === "venta" ? "Cliente" : "Proveedor", valor: (c) => c.razonSocial, formato: (v, c) => `<span class="celda-doble"><strong>${esc(v)}</strong><span class="mono">${esc(formatearRuc(c.ruc, c.dv))}</span></span>` },
          { titulo: "Total", campo: "total", alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: pestana === "venta" ? "Cobrado" : "Pagado", valor: (c) => Number(c.pagado) || 0, alinear: "der", formato: (v) => fmtNum(v), total: true },
          { titulo: "Saldo", campo: "saldo", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
        ],
        filas: lista.sort((a, b) => String(a.vencimiento || a.fecha).localeCompare(String(b.vencimiento || b.fecha))),
        totales: true,
        vacio: pestana === "venta" ? "No hay saldos a cobrar. ¡Todo al día!" : "No hay saldos a pagar.",
        acciones: [{ icono: "dollar", titulo: pestana === "venta" ? "Registrar cobro" : "Registrar pago", onClick: (c) => registrar(c) }],
        alClick: (c) => registrar(c),
      });
    };

    function registrar(comp) {
      const esCompra = comp.tipoOperacion === "compra";
      const p = ctx.params.cuentas;
      abrirFormulario({
        titulo: `${esCompra ? "Pago a" : "Cobro de"} ${comp.razonSocial}`,
        extra: `<div class="alerta alerta-info span-full">${icon("info")}<span>${esc(comp.numeroComprobante)} · saldo pendiente <strong>${fmtGs(comp.saldo)}</strong></span></div>`,
        campos: [
          { nombre: "fecha", etiqueta: "Fecha", tipo: "date", requerido: true, defecto: hoyISO() },
          { nombre: "importe", etiqueta: "Importe (Gs.)", tipo: "dinero", requerido: true, validar: (v) => (v <= 0 ? "Debe ser mayor a cero." : v > comp.saldo ? `No puede superar el saldo (${fmtNum(comp.saldo)}).` : "") },
          { nombre: "medio", etiqueta: "Medio", tipo: "select", opciones: MEDIOS_PAGO, defecto: "EFECTIVO", requerido: true },
          { nombre: "cuenta", etiqueta: "Cuenta de caja / banco", tipo: "select", opciones: cuentas.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` })), defecto: p.caja, vacio: "— Según medio —" },
          { nombre: "referencia", etiqueta: "Referencia (recibo, cheque, transferencia)", ancho: 2 },
        ],
        valores: { importe: comp.saldo, fecha: hoyISO(), cuenta: p.caja },
        alMontar: (form) => {
          const medio = form.querySelector('[name="medio"]');
          medio.addEventListener("change", () => (form.querySelector('[name="cuenta"]').value = medio.value === "EFECTIVO" ? p.caja : p.banco));
        },
        alGuardar: async (d) => {
          const pago = {
            ...d,
            importe: redondear(d.importe),
            periodo: d.fecha.slice(0, 7),
            compId: comp.id,
            tipoOperacion: comp.tipoOperacion,
            numeroComprobante: comp.numeroComprobante,
            razonSocial: comp.razonSocial,
            ruc: comp.ruc,
          };
          const pagoId = await ctx.db.guardar(rutaPagos, pago);
          const pagado = redondear((Number(comp.pagado) || 0) + pago.importe);
          const saldo = Math.max(0, redondear(comp.total - pagado));
          await ctx.db.guardar(rutaComp, { pagado, saldo, estado: saldo <= 0 ? "PAGADO" : "PENDIENTE" }, comp.id);
          if (ctx.params.asientoAutomatico) {
            const asiento = armarAsientoPago({ ...pago, id: pagoId }, comp, ctx.params);
            if (asiento) {
              const asientoId = await guardarAsientoVinculado(ctx, asiento);
              await ctx.db.guardar(rutaPagos, { asientoId }, pagoId);
            }
          }
          toast(saldo <= 0 ? "Comprobante cancelado totalmente." : `Registrado. Saldo restante ${fmtGs(saldo)}.`);
          await cargar();
        },
      });
    }

    async function anular(m) {
      const motivo = await pedirMotivo(`¿Anular el ${m.tipoOperacion === "venta" ? "cobro" : "pago"} de ${fmtGs(m.importe)} (${m.razonSocial})? Va a la papelera y el saldo del comprobante vuelve a quedar pendiente.`, { titulo: "Anular movimiento", textoOk: "Anular" });
      if (motivo === null) return;
      const comp = await ctx.db.obtener(rutaComp, m.compId);
      if (comp) {
        const pagado = Math.max(0, redondear((Number(comp.pagado) || 0) - m.importe));
        const saldo = redondear(comp.total - pagado);
        await ctx.db.guardar(rutaComp, { pagado, saldo, estado: saldo <= 0 ? "PAGADO" : "PENDIENTE" }, comp.id);
      }
      await eliminarAsientoVinculado(ctx, m.asientoId);
      await ctx.db.eliminar(rutaPagos, m.id, `${m.numeroComprobante} ${m.razonSocial}`, motivo);
      toast("Movimiento anulado.");
      await cargar();
    }

    contenedor.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", () => {
        pestana = t.dataset.tab;
        sessionStorage.setItem("p01:saldos", pestana);
        pintar();
      })
    );
    await cargar();
  },
};
