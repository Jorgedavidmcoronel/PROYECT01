// Control de datos: busca duplicados y registros que no cuadran, y permite corregirlos.
import { encabezado, boton, kpis, renderTabla, insignia, toast, cargando, icon, opciones, estadoVacio, confirmar, pedirMotivo } from "../ui.js";
import { esc, fmtNum, fmtFecha, fmtPeriodo, calcularDV, formatearRuc, validarTimbrado, validarNroComprobante, normalizar, redondear } from "../utils.js";
import { calcularMontos } from "../contabilidad.js";
import { cargarIATarea, preguntarIA, iaConfigurada } from "../ai.js";

const GRAVEDAD = { alta: { texto: "Corregir", tono: "error" }, media: { texto: "Revisar", tono: "aviso" }, baja: { texto: "Aviso", tono: "info" } };

function claveComprobante(c) {
  return [c.tipoOperacion, c.tipoComprobante, String(c.ruc).trim(), String(c.timbrado).trim(), String(c.numeroComprobante).trim()].join("|");
}

export function analizar({ comprobantes, personas, asientos, cuentas, timbrados, params, config }) {
  const hallazgos = [];
  const agregar = (id, titulo, gravedad, descripcion, filas, columnas, accion) => {
    if (filas.length) hallazgos.push({ id, titulo, gravedad, descripcion, filas, columnas, accion });
  };
  const vigentes = comprobantes.filter((c) => c.estado !== "ANULADO");
  const colComp = [
    { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
    { titulo: "Op.", campo: "tipoOperacion", formato: (v) => insignia(v === "venta" ? "Venta" : "Compra", v === "venta" ? "ok" : "info") },
    { titulo: "Número", campo: "numeroComprobante", clase: "mono" },
    { titulo: "Timbrado", campo: "timbrado", clase: "mono" },
    { titulo: "Razón social", campo: "razonSocial" },
    { titulo: "Total", campo: "total", alinear: "der", formato: (v) => fmtNum(v) },
  ];

  // 1. Comprobantes duplicados (mismo tipo, RUC, timbrado y número)
  const grupos = new Map();
  for (const c of vigentes) {
    const k = claveComprobante(c);
    grupos.set(k, [...(grupos.get(k) || []), c]);
  }
  const dups = [];
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    const ord = [...lista].sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
    ord.forEach((c, i) => dups.push({ ...c, _copia: i > 0, _detalle: i > 0 ? `Copia de la cargada el ${fmtFecha(String(ord[0].createdAt || "").slice(0, 10)) || "—"}` : `Original (${lista.length} cargas)` }));
  }
  agregar("comp-dup", "Comprobantes cargados más de una vez", "alta", "Mismo tipo, RUC, timbrado y número. Se conserva la primera carga; las copias pueden ir a la papelera (también su asiento).", dups, [...colComp, { titulo: "Detalle", campo: "_detalle", formato: (v, f) => (f._copia ? `<span class="texto-error">${esc(v)}</span>` : esc(v)) }, { titulo: "Cargado por", campo: "createdBy" }], { texto: "Enviar copias a la papelera", tipo: "papelera-copias" });

  // 2. Personas duplicadas por RUC
  const porRuc = new Map();
  for (const p of personas) {
    const k = String(p.ruc || "").trim();
    if (k) porRuc.set(k, [...(porRuc.get(k) || []), p]);
  }
  const pdups = [];
  for (const lista of porRuc.values()) if (lista.length > 1) lista.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || ""))).forEach((p, i) => pdups.push({ ...p, _copia: i > 0 }));
  agregar("per-dup", "Clientes/proveedores repetidos", "media", "El mismo RUC aparece más de una vez en el padrón. Se conserva el primero.", pdups, [
    { titulo: "RUC", valor: (p) => formatearRuc(p.ruc, p.dv), clase: "mono" },
    { titulo: "Razón social", campo: "razonSocial" },
    { titulo: "Tipo", campo: "tipo" },
    { titulo: "", campo: "_copia", formato: (v) => (v ? insignia("Repetido", "error") : insignia("Se conserva", "ok")) },
  ], { texto: "Enviar repetidos a la papelera", tipo: "papelera-copias" });

  // 3. DV incorrecto
  const dvMal = [
    ...personas.filter((p) => (p.tipoIdentificacion || "11") === "11" && p.ruc && p.dv !== null && p.dv !== undefined && p.dv !== "" && Number(p.dv) !== calcularDV(p.ruc)).map((p) => ({ ...p, _origen: "Padrón", _correcto: calcularDV(p.ruc) })),
    ...vigentes.filter((c) => c.tipoIdentificacion === "11" && c.ruc && c.dv !== null && c.dv !== undefined && c.dv !== "" && Number(c.dv) !== calcularDV(c.ruc)).map((c) => ({ ...c, _origen: `Comprobante ${c.numeroComprobante}`, _correcto: calcularDV(c.ruc) })),
  ];
  agregar("dv", "RUC con dígito verificador incorrecto", "alta", "El DV guardado no corresponde al RUC (módulo 11).", dvMal, [
    { titulo: "Origen", campo: "_origen" },
    { titulo: "RUC guardado", valor: (x) => `${x.ruc}-${x.dv}`, clase: "mono" },
    { titulo: "DV correcto", campo: "_correcto", clase: "mono" },
    { titulo: "Razón social", campo: "razonSocial" },
  ], { texto: "Corregir el DV", tipo: "corregir-dv" });

  // 4. Razón social distinta al padrón
  const padron = new Map(personas.map((p) => [String(p.ruc), p]));
  const nombres = vigentes.filter((c) => padron.has(String(c.ruc)) && normalizar(padron.get(String(c.ruc)).razonSocial) !== normalizar(c.razonSocial)).map((c) => ({ ...c, _padron: padron.get(String(c.ruc)).razonSocial }));
  agregar("nombre", "Razón social distinta a la del padrón", "baja", "El mismo RUC figura con otro nombre en el comprobante. Puede ser un cambio de denominación o un error de tipeo.", nombres, [...colComp.slice(0, 3), { titulo: "En el comprobante", campo: "razonSocial" }, { titulo: "En el padrón", campo: "_padron" }], { texto: "Usar el nombre del padrón", tipo: "nombre-padron" });

  // 5. Montos que no cuadran
  const montos = [];
  for (const c of vigentes) {
    const m = calcularMontos({ monto10: c.monto10, monto5: c.monto5, exenta: c.exenta }, config.impuestos);
    const suma = redondear((c.monto10 || 0) + (c.monto5 || 0) + (c.exenta || 0));
    const problemas = [];
    if (Math.abs(suma - (c.total || 0)) > 1) problemas.push(`total ${fmtNum(c.total)} ≠ suma ${fmtNum(suma)}`);
    if (Math.abs(m.iva10 - (c.iva10 || 0)) > 1) problemas.push(`IVA 10% ${fmtNum(c.iva10)} (debería ${fmtNum(m.iva10)})`);
    if (Math.abs(m.iva5 - (c.iva5 || 0)) > 1) problemas.push(`IVA 5% ${fmtNum(c.iva5)} (debería ${fmtNum(m.iva5)})`);
    if (!c.total) problemas.push("sin montos");
    if (problemas.length) montos.push({ ...c, _problema: problemas.join(" · ") });
  }
  agregar("montos", "Montos o IVA que no cuadran", "alta", "Se recalcula el IVA sobre los montos con IVA incluido y se compara con lo guardado.", montos, [...colComp, { titulo: "Problema", campo: "_problema", formato: (v) => `<span class="texto-error">${esc(v)}</span>` }], { texto: "Recalcular IVA y total", tipo: "recalcular" });

  // 6. Timbrado / número / periodo
  const tim = new Map(timbrados.map((t) => [String(t.numero), t]));
  const formato = [];
  for (const c of vigentes) {
    const p = [];
    if (!validarTimbrado(c.timbrado)) p.push("timbrado inválido");
    if (!validarNroComprobante(c.numeroComprobante)) p.push("número con formato inválido");
    if (c.fecha && c.periodo && String(c.fecha).slice(0, 7) !== c.periodo) p.push(`guardado en ${fmtPeriodo(c.periodo)} pero la fecha es de ${fmtPeriodo(String(c.fecha).slice(0, 7))}`);
    const t = tim.get(String(c.timbrado));
    if (t && c.fecha && ((t.vigenciaHasta && c.fecha > t.vigenciaHasta) || (t.vigenciaDesde && c.fecha < t.vigenciaDesde))) p.push("fecha fuera de la vigencia del timbrado");
    if (!c.imputaIVA && !c.imputaIRE && !c.imputaIRP && !c.noImputa) p.push("sin imputación");
    if (p.length) formato.push({ ...c, _problema: p.join(" · ") });
  }
  agregar("formato", "Timbrado, numeración, periodo o imputación", "media", "Datos que la RG 90 o Marangatu pueden rechazar.", formato, [...colComp, { titulo: "Problema", campo: "_problema", formato: (v) => `<span class="texto-error">${esc(v)}</span>` }]);

  // 7. Saltos de numeración en ventas propias
  const series = new Map();
  for (const c of vigentes.filter((x) => x.tipoOperacion === "venta" && validarNroComprobante(x.numeroComprobante))) {
    const k = `${c.timbrado}|${c.tipoComprobante}|${String(c.numeroComprobante).slice(0, 7)}`;
    series.set(k, [...(series.get(k) || []), Number(String(c.numeroComprobante).slice(8))]);
  }
  const saltos = [];
  for (const [k, nums] of series) {
    const [timbrado, tipo, serie] = k.split("|");
    const ord = [...new Set(nums)].sort((a, b) => a - b);
    for (let i = 1; i < ord.length; i++) {
      if (ord[i] - ord[i - 1] > 1) saltos.push({ timbrado, tipo, desde: `${serie}-${String(ord[i - 1] + 1).padStart(7, "0")}`, hasta: `${serie}-${String(ord[i] - 1).padStart(7, "0")}`, faltan: ord[i] - ord[i - 1] - 1 });
    }
  }
  agregar("saltos", "Números de venta faltantes", "media", "Huecos en la numeración propia: comprobantes no cargados o anulados que no se registraron como anulados.", saltos, [
    { titulo: "Timbrado", campo: "timbrado", clase: "mono" },
    { titulo: "Tipo", campo: "tipo" },
    { titulo: "Desde", campo: "desde", clase: "mono" },
    { titulo: "Hasta", campo: "hasta", clase: "mono" },
    { titulo: "Faltan", campo: "faltan", alinear: "der" },
  ]);

  // 8. Saldos de crédito
  const saldos = vigentes.filter((c) => c.condicion === "CREDITO" && Math.abs(redondear((c.total || 0) - (c.pagado || 0)) - (c.saldo ?? c.total)) > 1).map((c) => ({ ...c, _esperado: redondear((c.total || 0) - (c.pagado || 0)) }));
  agregar("saldos", "Saldos de crédito inconsistentes", "media", "El saldo guardado no es total − pagado.", saldos, [...colComp, { titulo: "Pagado", campo: "pagado", alinear: "der", formato: (v) => fmtNum(v) }, { titulo: "Saldo guardado", campo: "saldo", alinear: "der", formato: (v) => fmtNum(v) }, { titulo: "Debería", campo: "_esperado", alinear: "der", formato: (v) => fmtNum(v) }], { texto: "Corregir saldos", tipo: "saldos" });

  // 9. Contabilidad
  const asientosPorId = new Map(asientos.map((a) => [a.id, a]));
  const compsPorId = new Map(comprobantes.map((c) => [c.id, c]));
  if (params.asientoAutomatico) {
    const sinAsiento = vigentes.filter((c) => !c.asientoId || !asientosPorId.has(c.asientoId));
    agregar("sin-asiento", "Comprobantes sin asiento contable", "media", "La generación automática está activa pero el comprobante no tiene asiento (o su asiento se eliminó). Abrilo y guardalo de nuevo para regenerarlo.", sinAsiento, colComp);
  }
  const huerfanos = asientos.filter((a) => a.origen === "comprobante" && a.origenId && (!compsPorId.has(a.origenId) || compsPorId.get(a.origenId).estado === "ANULADO"));
  const colAs = [
    { titulo: "N°", campo: "numero", alinear: "der" },
    { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
    { titulo: "Descripción", campo: "descripcion" },
    { titulo: "Origen", campo: "origen" },
  ];
  agregar("huerfanos", "Asientos de comprobantes inexistentes o anulados", "alta", "Asientos automáticos cuyo comprobante ya no existe o está anulado: inflan los saldos.", huerfanos, colAs, { texto: "Enviar a la papelera", tipo: "papelera-todos", coleccion: "asientos" });
  const descuadrados = asientos
    .map((a) => {
      const d = (a.lineas || []).reduce((s, l) => s + (Number(l.debe) || 0), 0);
      const h = (a.lineas || []).reduce((s, l) => s + (Number(l.haber) || 0), 0);
      return { ...a, _debe: d, _haber: h };
    })
    .filter((a) => Math.abs(a._debe - a._haber) > 1);
  agregar("descuadrados", "Asientos que no balancean", "alta", "La suma del Debe no es igual a la del Haber.", descuadrados, [...colAs, { titulo: "Debe", campo: "_debe", alinear: "der", formato: (v) => fmtNum(v) }, { titulo: "Haber", campo: "_haber", alinear: "der", formato: (v) => fmtNum(v) }, { titulo: "Diferencia", valor: (a) => a._debe - a._haber, alinear: "der", formato: (v) => `<span class="texto-error">${fmtNum(v)}</span>` }]);
  const plan = new Map(cuentas.map((c) => [c.cuenta, c]));
  const cuentasMal = [];
  for (const a of asientos) for (const l of a.lineas || []) {
    const c = plan.get(l.cuenta);
    if (!c) cuentasMal.push({ ...a, _cuenta: l.cuenta, _problema: "la cuenta no existe en el plan" });
    else if (!c.asentable) cuentasMal.push({ ...a, _cuenta: l.cuenta, _problema: "la cuenta no es asentable (es de agrupación)" });
  }
  agregar("cuentas", "Asientos con cuentas inexistentes o no asentables", "alta", "Revisá los parámetros contables y el concepto del comprobante.", cuentasMal, [...colAs, { titulo: "Cuenta", campo: "_cuenta", clase: "mono" }, { titulo: "Problema", campo: "_problema" }]);

  return hallazgos;
}

export default {
  async render(contenedor, ctx) {
    let anio = sessionStorage.getItem("p01:controlAnio") || ctx.periodo.slice(0, 4);
    contenedor.innerHTML = `
      ${encabezado("Control de datos", `Duplicados y registros que no cuadran · ${esc(ctx.empresa.nombre)}`, `${boton("Explicar con IA", { icono: "sparkles", accion: "ia" })}${boton("Imprimir", { icono: "printer", accion: "imprimir" })}${boton("Volver a analizar", { icono: "refresh", clase: "btn-primario", accion: "analizar" })}`)}
      <div class="filtros card"><label>Ejercicio <select data-anio>${opciones(Array.from({ length: 8 }, (_, i) => String(new Date().getFullYear() - i)), anio)}</select></label><span class="ayuda">El análisis lee todos los comprobantes y asientos del año elegido.</span></div>
      <div data-res>${cargando("Analizando…")}</div>`;
    const zona = contenedor.querySelector("[data-res]");
    let hallazgos = [];
    let datos = null;

    async function analizarTodo() {
      zona.innerHTML = cargando("Leyendo y analizando los datos del ejercicio…");
      const rango = [["periodo", ">=", `${anio}-01`], ["periodo", "<=", `${anio}-12`]];
      const [comprobantes, personas, asientos, cuentas, timbrados] = await Promise.all([
        ctx.db.listar(ctx.rutaEmpresa("comprobantes"), { donde: rango, fresco: true }),
        ctx.db.listar(ctx.rutaEmpresa("personas"), { fresco: true }),
        ctx.db.listar(ctx.rutaEmpresa("asientos"), { donde: rango, fresco: true }),
        ctx.db.listar(ctx.rutaEmpresa("cuentas")),
        ctx.db.listar(ctx.rutaEmpresa("timbrados")),
      ]);
      datos = { comprobantes, personas, asientos };
      hallazgos = analizar({ comprobantes, personas, asientos, cuentas, timbrados, params: ctx.params, config: ctx.config });
      pintar();
    }

    function pintar() {
      const cuenta = (g) => hallazgos.filter((h) => h.gravedad === g).reduce((n, h) => n + h.filas.length, 0);
      zona.innerHTML = `
        ${kpis([
          { titulo: "Comprobantes analizados", valor: fmtNum(datos.comprobantes.length), icono: "file", detalle: `${fmtNum(datos.asientos.length)} asientos · ${fmtNum(datos.personas.length)} personas` },
          { titulo: "Para corregir", valor: fmtNum(cuenta("alta")), icono: "alert", tono: cuenta("alta") ? "error" : "ok" },
          { titulo: "Para revisar", valor: fmtNum(cuenta("media")), icono: "eye", tono: cuenta("media") ? "aviso" : "ok" },
          { titulo: "Avisos", valor: fmtNum(cuenta("baja")), icono: "info", tono: "info" },
        ])}
        ${hallazgos.length ? "" : `<div class="card">${estadoVacio("Todo en orden", `No se encontraron duplicados ni inconsistencias en ${anio}.`)}</div>`}
        ${hallazgos.map((h, i) => `
          <details class="card hallazgo" ${h.gravedad === "alta" ? "open" : ""}>
            <summary><span>${insignia(GRAVEDAD[h.gravedad].texto, GRAVEDAD[h.gravedad].tono)} <strong>${esc(h.titulo)}</strong></span><span class="insignia">${fmtNum(h.filas.length)}</span></summary>
            <p class="ayuda">${esc(h.descripcion)}</p>
            ${h.accion && ctx.puede(h.accion.tipo.startsWith("papelera") ? "eliminar" : "editar") ? `<div class="fila-botones">${boton(h.accion.texto, { icono: "check", accion: `corregir:${i}` })}</div>` : ""}
            <div data-h="${i}"></div>
          </details>`).join("")}`;
      hallazgos.forEach((h, i) => renderTabla(zona.querySelector(`[data-h="${i}"]`), { columnas: h.columnas, filas: h.filas, porPagina: 50, buscar: h.filas.length > 10 }));
    }

    async function corregir(h) {
      const rutaC = ctx.rutaEmpresa("comprobantes");
      const tipo = h.accion.tipo;
      if (tipo === "papelera-copias" || tipo === "papelera-todos") {
        const objetivo = tipo === "papelera-copias" ? h.filas.filter((f) => f._copia) : h.filas;
        const motivo = await pedirMotivo(`Se enviarán ${objetivo.length} registro(s) a la papelera.`, { textoOk: "Enviar a la papelera" });
        if (motivo === null) return;
        const ruta = h.id === "per-dup" ? ctx.rutaEmpresa("personas") : h.accion.coleccion ? ctx.rutaEmpresa(h.accion.coleccion) : rutaC;
        for (const f of objetivo) {
          if (h.id === "comp-dup" && Number(f.pagado) > 0) continue;
          await ctx.db.eliminar(ruta, f.id, f.razonSocial || f.descripcion || f.numeroComprobante || "", motivo || "duplicado");
          if (h.id === "comp-dup" && f.asientoId) await ctx.db.eliminar(ctx.rutaEmpresa("asientos"), f.asientoId, "asiento de copia", motivo || "duplicado").catch(() => {});
        }
      } else {
        if (!(await confirmar(`Se corregirán ${h.filas.length} registro(s).`, { textoOk: "Corregir" }))) return;
        for (const f of h.filas) {
          if (tipo === "corregir-dv") await ctx.db.guardar(f._origen === "Padrón" ? ctx.rutaEmpresa("personas") : rutaC, { dv: f._correcto }, f.id);
          if (tipo === "nombre-padron") await ctx.db.guardar(rutaC, { razonSocial: f._padron }, f.id);
          if (tipo === "recalcular") {
            const m = calcularMontos({ monto10: f.monto10, monto5: f.monto5, exenta: f.exenta }, ctx.config.impuestos);
            await ctx.db.guardar(rutaC, { ...m, saldo: f.condicion === "CREDITO" ? Math.max(0, m.total - (f.pagado || 0)) : 0 }, f.id);
          }
          if (tipo === "saldos") await ctx.db.guardar(rutaC, { saldo: Math.max(0, f._esperado), estado: f._esperado <= 0 ? "PAGADO" : "PENDIENTE" }, f.id);
        }
        if (tipo === "recalcular") toast("Montos corregidos. Volvé a guardar los comprobantes para regenerar sus asientos.", "info", 7000);
      }
      toast("Corrección aplicada.");
      await analizarTodo();
    }

    async function explicarIA() {
      const perfil = await cargarIATarea(ctx.db, ctx.usuario, "control");
      if (!iaConfigurada(perfil)) return toast("Configurá la IA en Configuración → Inteligencia artificial.", "aviso");
      if (!hallazgos.length) return toast("No hay hallazgos para explicar.", "info");
      const resumen = hallazgos.map((h) => `- ${h.titulo} (${h.filas.length}): ${h.descripcion}. Ejemplos: ${h.filas.slice(0, 5).map((f) => [f.numeroComprobante, f.razonSocial, f._problema || f._detalle || ""].filter(Boolean).join(" / ")).join("; ")}`).join("\n");
      const { abrirModal } = await import("../ui.js");
      const m = abrirModal({ titulo: "Análisis con IA", ancho: "lg", contenido: cargando("Consultando a la IA…"), acciones: [{ texto: "Cerrar" }] });
      try {
        const r = await preguntarIA(perfil, [{ rol: "usuario", texto: `Empresa ${ctx.empresa.razonSocial}, ejercicio ${anio}. El control automático encontró:\n${resumen}\n\nExplicá en lenguaje simple qué riesgo tiene cada punto (tributario y contable, RG 90 / Marangatu), en qué orden conviene corregirlos y cómo.` }]);
        m.cuerpo.innerHTML = `<div class="respuesta-ia">${esc(r).replace(/\n/g, "<br>")}</div>`;
      } catch (e) {
        m.cuerpo.innerHTML = `<div class="alerta alerta-error">${icon("alert")}<span>${esc(e.message)}</span></div>`;
      }
    }

    contenedor.querySelector("[data-anio]").addEventListener("change", (e) => {
      anio = e.target.value;
      sessionStorage.setItem("p01:controlAnio", anio);
      analizarTodo();
    });
    contenedor.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-accion]");
      if (!b) return;
      const [accion, i] = b.dataset.accion.split(":");
      try {
        if (accion === "analizar") await analizarTodo();
        else if (accion === "corregir") await corregir(hallazgos[Number(i)]);
        else if (accion === "ia") await explicarIA();
        else if (accion === "imprimir") {
          zona.querySelectorAll("details").forEach((d) => (d.open = true));
          const { imprimirVista } = await import("../imprimir.js");
          imprimirVista(ctx, contenedor, { titulo: `Control de datos ${anio}`, tipo: "reporte" });
        }
      } catch (err) {
        toast(err, "error", 7000);
      }
    });
    await analizarTodo();
  },
};
