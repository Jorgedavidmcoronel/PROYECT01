import { encabezado, kpis, insignia, icon, cargando, boton } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, sumarMeses, sumBy, MESES } from "../utils.js";
import { signoComprobante } from "../contabilidad.js";
import { estadoTimbrado } from "./timbrados.js";
import { cargarConfigIA, iaConfigurada } from "../ai.js";

function graficoBarras(series, etiquetas) {
  const ancho = 640;
  const alto = 220;
  const margen = { t: 16, r: 8, b: 28, l: 8 };
  const max = Math.max(1, ...series.flatMap((s) => s.valores));
  const grupo = (ancho - margen.l - margen.r) / etiquetas.length;
  const barra = Math.min(26, (grupo - 14) / series.length);
  const h = alto - margen.t - margen.b;
  let svg = `<svg viewBox="0 0 ${ancho} ${alto}" class="grafico" role="img" aria-label="Compras y ventas por mes">`;
  for (let i = 0; i <= 4; i++) {
    const y = margen.t + (h * i) / 4;
    svg += `<line x1="${margen.l}" x2="${ancho - margen.r}" y1="${y}" y2="${y}" class="grafico-guia"/>`;
  }
  etiquetas.forEach((et, i) => {
    const x0 = margen.l + grupo * i + (grupo - barra * series.length - 4 * (series.length - 1)) / 2;
    series.forEach((s, j) => {
      const v = s.valores[i];
      const bh = Math.max(v > 0 ? 2 : 0, (v / max) * h);
      const x = x0 + j * (barra + 4);
      svg += `<rect x="${x}" y="${margen.t + h - bh}" width="${barra}" height="${bh}" rx="5" class="grafico-barra ${s.clase}"><title>${esc(s.nombre)} ${esc(et)}: Gs. ${fmtNum(v)}</title></rect>`;
    });
    svg += `<text x="${margen.l + grupo * i + grupo / 2}" y="${alto - 8}" class="grafico-eje" text-anchor="middle">${esc(et)}</text>`;
  });
  return `${svg}</svg>`;
}

export default {
  async render(contenedor, ctx) {
    contenedor.innerHTML = `${encabezado(`Hola, ${esc((ctx.usuario.nombre || "").split(" ")[0])}`, `Resumen de <strong>${esc(ctx.empresa.nombre)}</strong> · ${esc(fmtPeriodo(ctx.periodo))}`, `${boton("Nueva compra", { icono: "cart", accion: "compras" })}${boton("Nueva venta", { icono: "receipt", clase: "btn-primario", accion: "ventas" })}`)}${cargando()}`;
    contenedor.querySelector('[data-accion="compras"]').addEventListener("click", () => ctx.navegar("compras"));
    contenedor.querySelector('[data-accion="ventas"]').addEventListener("click", () => ctx.navegar("ventas"));
    const desde = sumarMeses(ctx.periodo, -5);
    const [comps, pendientes, timbrados, cuentas, cfgIA] = await Promise.all([
      ctx.db.listar(ctx.rutaEmpresa("comprobantes"), { donde: [["periodo", ">=", desde], ["periodo", "<=", ctx.periodo]] }),
      ctx.db.listar(ctx.rutaEmpresa("comprobantes"), { donde: [["condicion", "==", "CREDITO"], ["estado", "==", "PENDIENTE"]] }),
      ctx.db.listar(ctx.rutaEmpresa("timbrados")),
      ctx.db.listar(ctx.rutaEmpresa("cuentas")),
      cargarConfigIA(ctx.db, ctx.usuario),
    ]);
    const s = (c, campo) => (Number(c[campo]) || 0) * signoComprobante(c, ctx.config);
    const delPeriodo = comps.filter((c) => c.periodo === ctx.periodo && c.estado !== "ANULADO");
    const ventas = delPeriodo.filter((c) => c.tipoOperacion === "venta");
    const compras = delPeriodo.filter((c) => c.tipoOperacion === "compra");
    const debito = sumBy(ventas, (c) => s(c, "iva10") + s(c, "iva5"));
    const credito = sumBy(compras.filter((c) => c.imputaIVA), (c) => s(c, "iva10") + s(c, "iva5"));
    const saldoIVA = debito - credito;
    const periodos = Array.from({ length: 6 }, (_, i) => sumarMeses(desde, i));
    const etiquetas = periodos.map((p) => MESES[Number(p.slice(5)) - 1].slice(0, 3));
    const serie = (op) => periodos.map((p) => sumBy(comps.filter((c) => c.periodo === p && c.tipoOperacion === op && c.estado !== "ANULADO"), (c) => s(c, "total")));
    const alertasTim = timbrados.map((t) => ({ ...t, est: estadoTimbrado(t, ctx.params.diasAvisoTimbrado) })).filter((t) => ["aviso", "error"].includes(t.est.tono) && t.activo !== false);
    const aCobrar = pendientes.filter((c) => c.tipoOperacion === "venta");
    const aPagar = pendientes.filter((c) => c.tipoOperacion === "compra");
    const recientes = [...delPeriodo].sort((a, b) => String(b.createdAt || b.fecha).localeCompare(String(a.createdAt || a.fecha))).slice(0, 6);

    const pasos = [
      { ok: cuentas.length > 0, texto: "Cargar el plan de cuentas", ruta: "cuentas" },
      { ok: timbrados.some((t) => t.tipo === "propio"), texto: "Registrar tu timbrado de ventas", ruta: "timbrados" },
      { ok: comps.length > 0, texto: "Registrar el primer comprobante", ruta: "compras" },
      { ok: cfgIA.perfiles.some(iaConfigurada), texto: "Conectar la inteligencia artificial (opcional)", ruta: "configuracion" },
    ];

    contenedor.querySelector(".cargando").remove();
    contenedor.insertAdjacentHTML(
      "beforeend",
      `
      ${kpis([
        { titulo: "Ventas del mes", valor: fmtGs(sumBy(ventas, (c) => s(c, "total"))), icono: "receipt", tono: "ok", detalle: `${ventas.length} comprobantes` },
        { titulo: "Compras del mes", valor: fmtGs(sumBy(compras, (c) => s(c, "total"))), icono: "cart", tono: "info", detalle: `${compras.length} comprobantes` },
        { titulo: "IVA débito", valor: fmtGs(debito), icono: "up", tono: "aviso" },
        { titulo: "IVA crédito", valor: fmtGs(credito), icono: "down", tono: "info" },
        { titulo: saldoIVA >= 0 ? "IVA a pagar" : "IVA a favor", valor: fmtGs(Math.abs(saldoIVA)), icono: "shield", tono: saldoIVA >= 0 ? "error" : "ok" },
      ])}
      ${pasos.some((p) => !p.ok) ? `
        <div class="card card-pasos">
          <h3 class="card-titulo">${icon("sparkles")} Primeros pasos</h3>
          <div class="pasos">${pasos.map((p) => `<a class="paso ${p.ok ? "hecho" : ""}" href="#/${p.ruta}">${icon(p.ok ? "check" : "plus")}<span>${esc(p.texto)}</span></a>`).join("")}</div>
        </div>` : ""}
      <div class="grid-dash">
        <div class="card">
          <div class="card-cabecera"><h3 class="card-titulo">Ventas y compras · últimos 6 meses</h3><div class="leyenda"><span class="punto barra-ok"></span>Ventas<span class="punto barra-info"></span>Compras</div></div>
          ${graficoBarras([{ nombre: "Ventas", clase: "barra-ok", valores: serie("venta") }, { nombre: "Compras", clase: "barra-info", valores: serie("compra") }], etiquetas)}
        </div>
        <div class="card">
          <h3 class="card-titulo">Cuentas pendientes</h3>
          <a class="saldo-linea" href="#/saldos"><span>${icon("receipt")} A cobrar</span><strong>${fmtGs(sumBy(aCobrar, "saldo"))}</strong><small>${aCobrar.length} comp.</small></a>
          <a class="saldo-linea" href="#/saldos"><span>${icon("cart")} A pagar</span><strong>${fmtGs(sumBy(aPagar, "saldo"))}</strong><small>${aPagar.length} comp.</small></a>
          <h3 class="card-titulo mt">Timbrados</h3>
          ${alertasTim.length ? alertasTim.map((t) => `<a class="alerta-linea" href="#/timbrados">${icon("alert")}<span class="mono">${esc(t.numero)}</span>${insignia(t.est.texto, t.est.tono)}</a>`).join("") : `<p class="ayuda">${icon("check")} Todos los timbrados están vigentes.</p>`}
        </div>
      </div>
      <div class="card">
        <div class="card-cabecera"><h3 class="card-titulo">Últimos comprobantes del periodo</h3><a href="#/ventas" class="enlace">Ver todo</a></div>
        ${recientes.length ? `<div class="lista-recientes">${recientes.map((c) => `
          <a class="reciente" href="#/${c.tipoOperacion === "venta" ? "ventas" : "compras"}">
            <span class="reciente-icono ${c.tipoOperacion}">${icon(c.tipoOperacion === "venta" ? "receipt" : "cart")}</span>
            <span class="celda-doble"><strong>${esc(c.razonSocial)}</strong><small>${esc(fmtFecha(c.fecha))} · ${esc(c.numeroComprobante)}</small></span>
            <strong class="num">${fmtNum(s(c, "total"))}</strong>
          </a>`).join("")}</div>` : `<p class="ayuda">Todavía no hay comprobantes en ${esc(fmtPeriodo(ctx.periodo))}.</p>`}
      </div>`
    );
  },
};
