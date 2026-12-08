import { encabezado, boton, kpis, renderTabla, insignia, abrirModal, renderCampos, conectarCampos, leerCampos, toast, confirmar, cargando, estadoVacio, icon, el, opciones } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, hoyISO, parseNum, separarRuc, formatearRuc, normalizarNroComprobante, validarNroComprobante, validarTimbrado, sumBy, toCSV, descargarCSV, leerArchivoBase64, calcularDV, redondear, compararCuentas } from "../utils.js";
import { calcularMontos, armarAsientoComprobante, guardarAsientoVinculado, eliminarAsientoVinculado, signoComprobante } from "../contabilidad.js";
import { cargarConfigIA, preguntarIA, extraerJSON, iaConfigurada, PROMPT_LEER_COMPROBANTE } from "../ai.js";

const CONDICIONES = [
  { value: "CONTADO", label: "Contado" },
  { value: "CREDITO", label: "Crédito" },
];

export async function cargarComprobantesPeriodo(ctx, periodo, operacion) {
  const donde = [["periodo", "==", periodo]];
  if (operacion) donde.push(["tipoOperacion", "==", operacion]);
  return ctx.db.listar(ctx.rutaEmpresa("comprobantes"), { donde });
}

export async function guardarComprobante(ctx, datos, existente, { conceptos = [], personas = [], guardarPersona = false } = {}) {
  const ruta = ctx.rutaEmpresa("comprobantes");
  const pagado = Number(existente?.pagado) || 0;
  const comp = { ...datos };
  if (comp.condicion === "CONTADO") {
    comp.estado = "PAGADO";
    comp.saldo = 0;
  } else {
    comp.saldo = Math.max(0, redondear(comp.total - pagado));
    comp.estado = comp.saldo <= 0 ? "PAGADO" : "PENDIENTE";
    comp.pagado = pagado;
  }
  const id = await ctx.db.guardar(ruta, comp, existente?.id);
  const avisos = [];
  if (ctx.params.asientoAutomatico) {
    const concepto = conceptos.find((c) => c.id === comp.conceptoId);
    const { asiento, avisos: av } = armarAsientoComprobante({ ...comp, id }, ctx.params, ctx.config, concepto);
    if (asiento) {
      const asientoId = await guardarAsientoVinculado(ctx, asiento, existente?.asientoId);
      if (asientoId !== existente?.asientoId) await ctx.db.guardar(ruta, { asientoId }, id);
    } else avisos.push(...av);
  }
  if (guardarPersona && comp.ruc && !personas.some((p) => p.ruc === comp.ruc)) {
    await ctx.db.guardar(ctx.rutaEmpresa("personas"), {
      ruc: comp.ruc,
      dv: comp.dv,
      tipoIdentificacion: comp.tipoIdentificacion,
      razonSocial: comp.razonSocial,
      tipo: comp.tipoOperacion === "compra" ? "proveedor" : "cliente",
      activo: true,
    });
  }
  return { id, avisos };
}

function siguienteNumero(comprobantes, timbrado, estab, punto) {
  const prefijo = `${estab}-${punto}-`;
  const max = comprobantes
    .filter((c) => c.timbrado === timbrado && String(c.numeroComprobante).startsWith(prefijo))
    .reduce((m, c) => Math.max(m, Number(String(c.numeroComprobante).slice(8)) || 0), 0);
  return `${prefijo}${String(max + 1).padStart(7, "0")}`;
}

export default {
  async render(contenedor, ctx) {
    const op = ctx.operacion;
    const esCompra = op === "compra";
    const titulo = esCompra ? "Compras" : "Ventas";
    const rutaComp = ctx.rutaEmpresa("comprobantes");
    contenedor.innerHTML = `
      ${encabezado(titulo, `Registro RG 90 de ${esCompra ? "compras" : "ventas"} · <strong>${esc(fmtPeriodo(ctx.periodo))}</strong> · ${esc(ctx.empresa.nombre)}`,
        `${boton("Leer con IA", { icono: "scan", accion: "ia", titulo: "Cargar desde una foto o PDF del comprobante" })}${boton("Exportar CSV", { icono: "download", accion: "csv" })}${boton(`Nueva ${esCompra ? "compra" : "venta"}`, { icono: "plus", clase: "btn-primario", accion: "nuevo" })}`)}
      <div data-kpis></div>
      <div class="filtros card">
        <label>Tipo <select data-filtro="tipo"><option value="">Todos</option>${opciones(ctx.config.tiposComprobante.map((t) => ({ value: t.codigo, label: t.nombre })))}</select></label>
        <label>Condición <select data-filtro="condicion"><option value="">Todas</option>${opciones(CONDICIONES)}</select></label>
        <label>Estado <select data-filtro="estado"><option value="">Todos</option><option value="PENDIENTE">Pendiente</option><option value="PAGADO">${esCompra ? "Pagado" : "Cobrado"}</option></select></label>
        <label>Imputación <select data-filtro="imputa"><option value="">Todas</option><option value="imputaIVA">IVA</option><option value="imputaIRE">IRE</option><option value="imputaIRP">IRP</option><option value="noImputa">No imputa</option></select></label>
      </div>
      <div class="card" data-tabla>${cargando()}</div>`;

    let [comprobantes, personas, timbrados, conceptos, cuentas] = await Promise.all([
      cargarComprobantesPeriodo(ctx, ctx.periodo, op),
      ctx.db.listar(ctx.rutaEmpresa("personas")),
      ctx.db.listar(ctx.rutaEmpresa("timbrados")),
      ctx.db.listar(ctx.rutaEmpresa("conceptos")),
      ctx.db.listar(ctx.rutaEmpresa("cuentas")),
    ]);
    const asentables = cuentas.filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const conceptosOp = conceptos.filter((c) => c.activo !== false && (c.operacion === op || c.operacion === "ambos"));
    const tiposOp = ctx.config.tiposComprobante.filter((t) => t.activo !== false && (t.operacion === op || t.operacion === "ambos"));
    const nombreTipo = (cod) => ctx.config.tiposComprobante.find((t) => t.codigo === cod)?.nombre || cod;
    const filtros = { tipo: "", condicion: "", estado: "", imputa: "" };

    const filtrar = () =>
      comprobantes
        .filter((c) => (!filtros.tipo || c.tipoComprobante === filtros.tipo) && (!filtros.condicion || c.condicion === filtros.condicion) && (!filtros.estado || c.estado === filtros.estado) && (!filtros.imputa || c[filtros.imputa]))
        .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.numeroComprobante).localeCompare(String(a.numeroComprobante)));

    const s = (c, campo) => (Number(c[campo]) || 0) * signoComprobante(c, ctx.config);

    const pintarKpis = (lista) => {
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: "Comprobantes", valor: fmtNum(lista.length), icono: "file", detalle: `${lista.filter((c) => c.condicion === "CREDITO").length} a crédito` },
        { titulo: "Gravado 10%", valor: fmtGs(sumBy(lista, (c) => s(c, "gravada10"))), icono: "layers", detalle: `IVA ${fmtGs(sumBy(lista, (c) => s(c, "iva10")))}` },
        { titulo: "Gravado 5%", valor: fmtGs(sumBy(lista, (c) => s(c, "gravada5"))), icono: "layers", detalle: `IVA ${fmtGs(sumBy(lista, (c) => s(c, "iva5")))}` },
        { titulo: "Exentas", valor: fmtGs(sumBy(lista, (c) => s(c, "exenta"))), icono: "list" },
        { titulo: esCompra ? "IVA crédito" : "IVA débito", valor: fmtGs(sumBy(lista.filter((c) => c.imputaIVA !== false), (c) => s(c, "iva10") + s(c, "iva5"))), icono: "shield", tono: esCompra ? "info" : "aviso" },
        { titulo: "Total", valor: fmtGs(sumBy(lista, (c) => s(c, "total"))), icono: esCompra ? "cart" : "receipt", tono: "acento" },
      ]);
    };

    const tabla = renderTabla(contenedor.querySelector("[data-tabla]"), {
      columnas: [
        { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
        { titulo: "Comprobante", valor: (c) => `${nombreTipo(c.tipoComprobante)} ${c.numeroComprobante}`, formato: (v, c) => `<span class="celda-doble"><span>${esc(nombreTipo(c.tipoComprobante))}</span><strong class="mono">${esc(c.numeroComprobante)}</strong></span>` },
        { titulo: "Timbrado", campo: "timbrado", clase: "mono" },
        { titulo: esCompra ? "Proveedor" : "Cliente", valor: (c) => `${c.razonSocial} ${c.ruc}`, formato: (v, c) => `<span class="celda-doble"><strong>${esc(c.razonSocial)}</strong><span class="mono">${esc(c.tipoIdentificacion === "11" ? formatearRuc(c.ruc, c.dv) : c.ruc)}</span></span>` },
        { titulo: "Gravado", valor: (c) => s(c, "gravada10") + s(c, "gravada5"), alinear: "der", formato: (v) => fmtNum(v), total: true },
        { titulo: "IVA", valor: (c) => s(c, "iva10") + s(c, "iva5"), alinear: "der", formato: (v) => fmtNum(v), total: true },
        { titulo: "Exenta", valor: (c) => s(c, "exenta"), alinear: "der", formato: (v) => fmtNum(v), total: true },
        { titulo: "Total", valor: (c) => s(c, "total"), alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
        { titulo: "Cond.", campo: "condicion", formato: (v) => insignia(v === "CREDITO" ? "Crédito" : "Contado", v === "CREDITO" ? "info" : "neutro") },
        { titulo: "Estado", campo: "estado", formato: (v, c) => (c.condicion === "CREDITO" ? insignia(v === "PAGADO" ? (esCompra ? "Pagado" : "Cobrado") : `Saldo ${fmtNum(c.saldo)}`, v === "PAGADO" ? "ok" : "aviso") : insignia(esCompra ? "Pagado" : "Cobrado", "ok")) },
      ],
      filas: filtrar(),
      totales: true,
      vacio: `No hay ${esCompra ? "compras" : "ventas"} en ${fmtPeriodo(ctx.periodo)}.`,
      acciones: [
        { icono: "edit", titulo: "Editar", onClick: (c) => abrirForm(c) },
        { icono: "copy", titulo: "Duplicar", onClick: (c) => { const { id, asientoId, numeroComprobante, pagado, saldo, estado, createdAt, createdBy, updatedAt, updatedBy, ...resto } = c; abrirForm(null, resto); } },
        { icono: "trash", titulo: "Eliminar", peligro: true, onClick: (c) => eliminar(c) },
      ],
      alClick: (c) => abrirForm(c),
    });

    const refrescar = () => {
      const lista = filtrar();
      tabla.setFilas(lista);
      pintarKpis(lista);
    };
    const recargar = async () => {
      comprobantes = await cargarComprobantesPeriodo(ctx, ctx.periodo, op);
      personas = await ctx.db.listar(ctx.rutaEmpresa("personas"));
      refrescar();
    };
    pintarKpis(filtrar());

    contenedor.querySelectorAll("[data-filtro]").forEach((sel) =>
      sel.addEventListener("change", () => {
        filtros[sel.dataset.filtro] = sel.value;
        refrescar();
      })
    );

    async function eliminar(c) {
      if (Number(c.pagado) > 0) return toast("El comprobante tiene pagos registrados. Eliminá primero los pagos en Cobros y pagos.", "aviso", 6000);
      if (!(await confirmar(`¿Eliminar ${nombreTipo(c.tipoComprobante)} ${c.numeroComprobante} de ${c.razonSocial}? También se eliminará su asiento contable.`, { peligro: true, textoOk: "Eliminar" }))) return;
      await ctx.db.eliminar(rutaComp, c.id, `${c.numeroComprobante} ${c.razonSocial}`);
      await eliminarAsientoVinculado(ctx, c.asientoId);
      toast("Comprobante eliminado.");
      await recargar();
    }

    function abrirForm(existente = null, base = {}) {
      const v = existente || {
        tipoComprobante: "FACTURA",
        condicion: "CONTADO",
        fecha: ctx.periodo === hoyISO().slice(0, 7) ? hoyISO() : `${ctx.periodo}-01`,
        moneda: ctx.params.monedaBase || "PYG",
        cotizacion: 1,
        tipoIdentificacion: "11",
        imputaIVA: true,
        imputaIRE: ctx.empresa.regimenIRE !== "NO",
        imputaIRP: false,
        noImputa: false,
        ...base,
      };
      const me = v.moneda && v.moneda !== "PYG";
      const montosOrig = v.montosME || { monto10: v.monto10, monto5: v.monto5, exenta: v.exenta };
      const timbradosOp = timbrados.filter((t) => t.activo !== false && (esCompra ? t.tipo === "proveedor" : t.tipo === "propio"));
      const campos = [
        { tipo: "titulo", etiqueta: "Comprobante" },
        { nombre: "tipoComprobante", etiqueta: "Tipo", tipo: "select", requerido: true, opciones: tiposOp.map((t) => ({ value: t.codigo, label: `${t.nombre} (${t.codigoSet})` })) },
        { nombre: "condicion", etiqueta: "Condición", tipo: "select", requerido: true, opciones: CONDICIONES },
        { nombre: "fecha", etiqueta: "Fecha de emisión", tipo: "date", requerido: true },
        { nombre: "vencimiento", etiqueta: "Vencimiento", tipo: "date" },
        { nombre: "moneda", etiqueta: "Moneda", tipo: "select", requerido: true, opciones: ctx.config.monedas.map((m) => ({ value: m.codigo, label: `${m.codigo} · ${m.nombre}` })) },
        { nombre: "cotizacion", etiqueta: "Cotización (Gs.)", tipo: "dinero", decimales: 2 },
        { tipo: "titulo", etiqueta: esCompra ? "Proveedor" : "Cliente" },
        { nombre: "tipoIdentificacion", etiqueta: "Tipo de identificación", tipo: "select", requerido: true, opciones: ctx.config.tiposIdentificacion.map((t) => ({ value: t.codigo, label: `${t.codigo} · ${t.nombre}` })) },
        { nombre: "ruc", etiqueta: "RUC / Documento", tipo: "ruc", requerido: true, placeholder: "80012345-6" },
        { nombre: "razonSocial", etiqueta: "Razón social", tipo: "datalist", requerido: true, mayusculas: true, ancho: 2, opciones: personas.map((p) => ({ value: p.razonSocial, label: formatearRuc(p.ruc, p.dv) })) },
        { tipo: "titulo", etiqueta: "Timbrado y numeración" },
        { nombre: "timbrado", etiqueta: "Timbrado", tipo: "datalist", requerido: true, maxlength: 8, opciones: timbradosOp.map((t) => ({ value: t.numero, label: `${t.establecimiento}-${t.puntoExpedicion} · vence ${fmtFecha(t.vigenciaHasta)}` })), validar: (x) => (validarTimbrado(x) ? "" : "El timbrado debe tener 8 dígitos.") },
        { nombre: "numeroComprobante", etiqueta: "Número", requerido: true, placeholder: "001-001-0000001", validar: (x) => (validarNroComprobante(x) ? "" : "Formato 001-001-0000001.") },
        { nombre: "comprobanteAsociado", etiqueta: "Comprobante asociado (NC/ND)", placeholder: "001-001-0000001" },
        { nombre: "timbradoAsociado", etiqueta: "Timbrado asociado", maxlength: 8 },
        { tipo: "titulo", etiqueta: "Montos (IVA incluido)" },
        { nombre: "monto10", etiqueta: "Gravado 10%", tipo: "dinero", decimales: me ? 2 : 0 },
        { nombre: "monto5", etiqueta: "Gravado 5%", tipo: "dinero", decimales: me ? 2 : 0 },
        { nombre: "exenta", etiqueta: "Exentas / no gravadas", tipo: "dinero", decimales: me ? 2 : 0 },
        { tipo: "titulo", etiqueta: "Imputación y contabilidad" },
        { nombre: "conceptoId", etiqueta: "Concepto", tipo: "select", opciones: conceptosOp.map((c) => ({ value: c.id, label: c.nombre })), vacio: "— Sin concepto —" },
        { nombre: "cuenta", etiqueta: "Cuenta contable", tipo: "select", opciones: asentables.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` })), vacio: "— Según parámetros —", ancho: 2 },
        { nombre: "imputaIVA", tipo: "checkbox", textoCheck: "Imputa IVA" },
        { nombre: "imputaIRE", tipo: "checkbox", textoCheck: "Imputa IRE" },
        { nombre: "imputaIRP", tipo: "checkbox", textoCheck: "Imputa IRP-RSP" },
        { nombre: "noImputa", tipo: "checkbox", textoCheck: "No imputa" },
        { nombre: "guardarPersona", tipo: "checkbox", textoCheck: "Agregar al padrón si es nuevo", defecto: true },
        { nombre: "observacion", etiqueta: "Observaciones", tipo: "textarea", ancho: "full", filas: 2 },
      ];
      const valores = { ...v, ...montosOrig, cotizacion: v.cotizacion || 1, guardarPersona: true };
      const form = el(`<form class="form-grid" novalidate>${renderCampos(campos, valores)}<div class="resumen-montos span-full" data-resumen></div><div class="span-full" data-avisos></div></form>`);
      conectarCampos(form);
      const $ = (n) => form.querySelector(`[name="${n}"]`);
      const campo = (n) => $(n)?.closest(".campo");
      const tasas = ctx.config.impuestos;

      const actualizarVisibles = () => {
        const tipo = ctx.config.tiposComprobante.find((t) => t.codigo === $("tipoComprobante").value);
        const nc = Number(tipo?.signo) < 0 || $("tipoComprobante").value === "NOTA_DEBITO";
        campo("comprobanteAsociado").classList.toggle("oculto-dyn", !nc);
        campo("timbradoAsociado").classList.toggle("oculto-dyn", !nc);
        campo("vencimiento").classList.toggle("oculto-dyn", $("condicion").value !== "CREDITO");
        const esME = $("moneda").value !== "PYG";
        campo("cotizacion").classList.toggle("oculto-dyn", !esME);
        ["monto10", "monto5", "exenta"].forEach((n) => ($(n).dataset.dec = esME ? 2 : 0));
        campo("guardarPersona").classList.toggle("oculto-dyn", personas.some((p) => p.ruc === separarRuc($("ruc").value).ruc));
      };

      const actualizarResumen = () => {
        const cot = $("moneda").value !== "PYG" ? parseNum($("cotizacion").value) || 1 : 1;
        const m = calcularMontos({ monto10: Math.round(parseNum($("monto10").value) * cot), monto5: Math.round(parseNum($("monto5").value) * cot), exenta: Math.round(parseNum($("exenta").value) * cot) }, tasas);
        form.querySelector("[data-resumen]").innerHTML = `
          <div><span>Gravada 10%</span><strong>${fmtNum(m.gravada10)}</strong></div>
          <div><span>IVA 10%</span><strong>${fmtNum(m.iva10)}</strong></div>
          <div><span>Gravada 5%</span><strong>${fmtNum(m.gravada5)}</strong></div>
          <div><span>IVA 5%</span><strong>${fmtNum(m.iva5)}</strong></div>
          <div><span>Exenta</span><strong>${fmtNum(m.exenta)}</strong></div>
          <div class="resumen-total"><span>Total Gs.</span><strong>${fmtNum(m.total)}</strong></div>`;
      };

      const avisar = () => {
        const avisos = [];
        const t = timbrados.find((x) => x.numero === $("timbrado").value);
        const f = $("fecha").value;
        if (t && f && ((t.vigenciaHasta && f > t.vigenciaHasta) || (t.vigenciaDesde && f < t.vigenciaDesde))) avisos.push(`La fecha está fuera de la vigencia del timbrado (${fmtFecha(t.vigenciaDesde)} a ${fmtFecha(t.vigenciaHasta)}).`);
        if (f && f.slice(0, 7) !== ctx.periodo) avisos.push(`La fecha corresponde a ${fmtPeriodo(f.slice(0, 7))}; el comprobante se guardará en ese periodo.`);
        form.querySelector("[data-avisos]").innerHTML = avisos.map((a) => `<div class="alerta alerta-aviso">${icon("alert")}<span>${esc(a)}</span></div>`).join("");
      };

      const buscarPersonaPorRuc = () => {
        const { ruc } = separarRuc($("ruc").value);
        const p = personas.find((x) => x.ruc === ruc);
        if (p) {
          $("razonSocial").value = p.razonSocial;
          $("tipoIdentificacion").value = p.tipoIdentificacion || "11";
          if (esCompra && !$("timbrado").value) {
            const tim = timbrados.find((t) => t.tipo === "proveedor" && t.ruc === ruc && t.activo !== false);
            if (tim) $("timbrado").value = tim.numero;
          }
        }
        actualizarVisibles();
      };

      $("ruc").addEventListener("change", buscarPersonaPorRuc);
      $("razonSocial").addEventListener("change", () => {
        const p = personas.find((x) => x.razonSocial === $("razonSocial").value.toUpperCase());
        if (p) {
          $("ruc").value = formatearRuc(p.ruc, p.tipoIdentificacion === "11" ? p.dv : null);
          $("ruc").dispatchEvent(new Event("input"));
          buscarPersonaPorRuc();
        }
      });
      $("numeroComprobante").addEventListener("blur", () => ($("numeroComprobante").value = normalizarNroComprobante($("numeroComprobante").value)));
      $("comprobanteAsociado").addEventListener("blur", () => ($("comprobanteAsociado").value = normalizarNroComprobante($("comprobanteAsociado").value)));
      $("timbrado").addEventListener("change", () => {
        if (!esCompra && !existente) {
          const t = timbradosOp.find((x) => x.numero === $("timbrado").value);
          if (t) $("numeroComprobante").value = siguienteNumero(comprobantes, t.numero, t.establecimiento || "001", t.puntoExpedicion || "001");
        }
        avisar();
      });
      $("conceptoId").addEventListener("change", () => {
        const c = conceptos.find((x) => x.id === $("conceptoId").value);
        if (!c) return;
        if (c.cuenta) $("cuenta").value = c.cuenta;
        $("imputaIVA").checked = c.imputaIVA !== false;
        $("imputaIRE").checked = Boolean(c.imputaIRE);
        $("imputaIRP").checked = Boolean(c.imputaIRP);
      });
      $("noImputa").addEventListener("change", () => {
        if ($("noImputa").checked) ["imputaIVA", "imputaIRE", "imputaIRP"].forEach((n) => ($(n).checked = false));
      });
      ["imputaIVA", "imputaIRE", "imputaIRP"].forEach((n) => $(n).addEventListener("change", () => { if ($(n).checked) $("noImputa").checked = false; }));
      ["tipoComprobante", "condicion", "moneda"].forEach((n) => $(n).addEventListener("change", () => { actualizarVisibles(); actualizarResumen(); }));
      ["monto10", "monto5", "exenta", "cotizacion"].forEach((n) => $(n).addEventListener("input", actualizarResumen));
      $("fecha").addEventListener("change", avisar);

      if (!existente && !esCompra && !v.timbrado && timbradosOp.length === 1) {
        $("timbrado").value = timbradosOp[0].numero;
        $("numeroComprobante").value = siguienteNumero(comprobantes, timbradosOp[0].numero, timbradosOp[0].establecimiento || "001", timbradosOp[0].puntoExpedicion || "001");
      }
      actualizarVisibles();
      actualizarResumen();
      avisar();

      const modal = abrirModal({
        titulo: existente ? `Editar ${esCompra ? "compra" : "venta"}` : `Nueva ${esCompra ? "compra" : "venta"}`,
        ancho: "xl",
        contenido: form,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Guardar",
            clase: "btn-primario",
            icono: "check",
            onClick: async () => {
              const d = leerCampos(form, campos);
              if (!d.imputaIVA && !d.imputaIRE && !d.imputaIRP && !d.noImputa) throw new Error("Marcá al menos una imputación (IVA, IRE, IRP o No imputa).");
              const esME = d.moneda !== "PYG";
              const cot = esME ? d.cotizacion || 0 : 1;
              if (esME && !cot) throw new Error("Ingresá la cotización.");
              const m = calcularMontos({ monto10: Math.round(d.monto10 * cot), monto5: Math.round(d.monto5 * cot), exenta: Math.round(d.exenta * cot) }, tasas);
              if (!m.total) throw new Error("El comprobante no tiene montos.");
              const dup = comprobantes.find((c) => c.id !== existente?.id && c.ruc === d.ruc && c.timbrado === d.timbrado && c.numeroComprobante === d.numeroComprobante && c.tipoComprobante === d.tipoComprobante);
              if (dup) throw new Error("Ya existe un comprobante con el mismo RUC, timbrado y número en este periodo.");
              const { guardarPersona, monto10, monto5, exenta, ...resto } = d;
              const tipo = ctx.config.tiposComprobante.find((t) => t.codigo === d.tipoComprobante);
              const comp = {
                ...resto,
                ...m,
                tipoOperacion: op,
                codigoSet: tipo?.codigoSet || "",
                periodo: d.fecha.slice(0, 7),
                cotizacion: cot,
                montosME: esME ? { monto10, monto5, exenta, total: monto10 + monto5 + exenta } : null,
                dv: d.tipoIdentificacion === "11" ? d.dv : null,
                vencimiento: d.condicion === "CREDITO" ? d.vencimiento || d.fecha : "",
              };
              const { avisos } = await guardarComprobante(ctx, comp, existente, { conceptos, personas, guardarPersona });
              toast(existente ? "Comprobante actualizado." : "Comprobante registrado.");
              avisos.forEach((a) => toast(a, "aviso", 7000));
              await recargar();
            },
          },
        ],
      });
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        modal.overlay.querySelector(".btn-primario").click();
      });
    }

    async function leerConIA() {
      const cfg = await cargarConfigIA(ctx.db, ctx.usuario);
      if (!iaConfigurada(cfg)) {
        toast("Primero configurá tu clave de IA en Configuración → Inteligencia artificial.", "aviso", 6000);
        ctx.navegar("configuracion");
        return;
      }
      abrirModal({
        titulo: "Leer comprobante con IA",
        contenido: `
          <p>Subí una foto o PDF del comprobante. La IA (${esc(cfg.proveedor)} · ${esc(cfg.modelo)}) extraerá los datos y vas a poder revisarlos antes de guardar.</p>
          <label class="zona-archivo">${icon("upload")}<span>Elegí o arrastrá un archivo (JPG, PNG, PDF)</span><input type="file" accept="image/*,application/pdf" id="arch-ia"></label>
          <div data-estado class="ayuda"></div>`,
        acciones: [
          { texto: "Cancelar" },
          {
            texto: "Analizar",
            clase: "btn-primario",
            icono: "sparkles",
            onClick: async ({ cuerpo }) => {
              const archivo = cuerpo.querySelector("#arch-ia").files[0];
              if (!archivo) throw new Error("Elegí un archivo.");
              if (archivo.size > 15 * 1024 * 1024) throw new Error("El archivo supera 15 MB.");
              cuerpo.querySelector("[data-estado]").innerHTML = cargando("Analizando el comprobante…");
              const adj = await leerArchivoBase64(archivo);
              const respuesta = await preguntarIA(cfg, [{ rol: "usuario", texto: PROMPT_LEER_COMPROBANTE, archivos: [adj] }], { json: true });
              const j = extraerJSON(respuesta);
              const rucPersona = String((esCompra ? j.rucEmisor : j.rucReceptor) || "").replace(/[^0-9A-Za-z]/g, "");
              const persona = personas.find((p) => p.ruc === rucPersona);
              const tipo = ctx.config.tiposComprobante.some((t) => t.codigo === j.tipoComprobante) ? j.tipoComprobante : "FACTURA";
              abrirForm(null, {
                tipoComprobante: tipo,
                condicion: j.condicion === "CREDITO" ? "CREDITO" : "CONTADO",
                fecha: /^\d{4}-\d{2}-\d{2}$/.test(j.fecha || "") ? j.fecha : hoyISO(),
                moneda: ctx.config.monedas.some((m) => m.codigo === j.moneda) ? j.moneda : "PYG",
                ruc: rucPersona,
                dv: rucPersona ? calcularDV(rucPersona) : null,
                razonSocial: persona?.razonSocial || String((esCompra ? j.razonSocialEmisor : j.razonSocialReceptor) || "").toUpperCase(),
                timbrado: String(j.timbrado || "").replace(/\D/g, ""),
                numeroComprobante: normalizarNroComprobante(j.numeroComprobante || ""),
                monto10: Number(j.monto10) || 0,
                monto5: Number(j.monto5) || 0,
                exenta: Number(j.exenta) || 0,
                observacion: j.concepto || "",
              });
              toast("Revisá los datos extraídos antes de guardar.", "info", 5000);
            },
          },
        ],
      });
    }

    function exportarCSV() {
      const lista = filtrar();
      if (!lista.length) return toast("No hay datos para exportar.", "aviso");
      const csv = toCSV(lista, [
        { campo: "fecha", titulo: "Fecha", valor: (c) => fmtFecha(c.fecha) },
        { campo: "tipoComprobante", titulo: "Tipo", valor: (c) => nombreTipo(c.tipoComprobante) },
        { campo: "timbrado", titulo: "Timbrado" },
        { campo: "numeroComprobante", titulo: "Número" },
        { campo: "ruc", titulo: "RUC", valor: (c) => (c.tipoIdentificacion === "11" ? formatearRuc(c.ruc, c.dv) : c.ruc) },
        { campo: "razonSocial", titulo: "Razón social" },
        { campo: "condicion", titulo: "Condición" },
        { campo: "gravada10", titulo: "Gravada 10%" },
        { campo: "iva10", titulo: "IVA 10%" },
        { campo: "gravada5", titulo: "Gravada 5%" },
        { campo: "iva5", titulo: "IVA 5%" },
        { campo: "exenta", titulo: "Exenta" },
        { campo: "total", titulo: "Total" },
        { campo: "imputaIVA", titulo: "Imputa IVA", valor: (c) => (c.imputaIVA ? "S" : "N") },
        { campo: "imputaIRE", titulo: "Imputa IRE", valor: (c) => (c.imputaIRE ? "S" : "N") },
        { campo: "imputaIRP", titulo: "Imputa IRP", valor: (c) => (c.imputaIRP ? "S" : "N") },
        { campo: "estado", titulo: "Estado" },
        { campo: "observacion", titulo: "Observación" },
      ]);
      descargarCSV(`libro_${op}s_${ctx.empresa.ruc}_${ctx.periodo}.csv`, csv);
    }

    contenedor.querySelector('[data-accion="nuevo"]').addEventListener("click", () => abrirForm());
    contenedor.querySelector('[data-accion="ia"]').addEventListener("click", () => leerConIA().catch((e) => toast(e, "error")));
    contenedor.querySelector('[data-accion="csv"]').addEventListener("click", exportarCSV);
  },
};
