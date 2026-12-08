import { encabezado, boton, kpis, renderTabla, insignia, abrirFormulario, abrirModal, toast, confirmar, cargando } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, sumBy, toCSV, descargarCSV, compararCuentas } from "../utils.js";
import { cuadroDepreciacion, guardarAsientoVinculado } from "../contabilidad.js";
import { RUBROS_ACTIVO } from "../config.js";

export default {
  async render(contenedor, ctx) {
    const ruta = ctx.rutaEmpresa("bienes");
    const anio = Number(ctx.periodo.slice(0, 4));
    contenedor.innerHTML = `
      ${encabezado("Activo fijo", `Bienes de uso, revalúo y depreciación lineal del ejercicio <strong>${anio}</strong>. Los coeficientes de revalúo se configuran en Configuración → Catálogos.`,
        `${boton("Exportar", { icono: "download", accion: "exportar" })}${boton(`Asiento depreciación ${anio}`, { icono: "journal", accion: "asiento" })}${boton("Nuevo bien", { icono: "plus", clase: "btn-primario", accion: "nuevo" })}`)}
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;

    const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const coef = ctx.config.coeficientesRevaluo || [];
    const prorrateo = Boolean(ctx.params.prorrateoPrimerAnio);
    let bienes = [];
    let tabla;

    const calcular = (b) => {
      const filas = Number(String(b.fechaCompra).slice(0, 4)) <= anio ? cuadroDepreciacion(b, anio, coef, prorrateo) : [];
      const ult = filas[filas.length - 1];
      return { ...b, cuadro: filas, valorRevaluado: ult?.valorRevaluado || 0, cuotaEjercicio: ult?.cuota || 0, acumulada: ult?.acumulada || 0, valorNeto: ult?.valorNeto || 0 };
    };

    const cargar = async () => {
      bienes = (await ctx.db.listar(ruta, { fresco: true })).map(calcular).sort((a, b) => String(a.fechaCompra).localeCompare(String(b.fechaCompra)));
      const activos = bienes.filter((b) => b.estado !== "BAJA");
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: "Bienes activos", valor: fmtNum(activos.length), icono: "box" },
        { titulo: "Valor de origen", valor: fmtGs(sumBy(activos, "valorCompra")), icono: "dollar" },
        { titulo: `Valor revaluado ${anio}`, valor: fmtGs(sumBy(activos, "valorRevaluado")), icono: "up", tono: "info" },
        { titulo: `Depreciación ${anio}`, valor: fmtGs(sumBy(activos, "cuotaEjercicio")), icono: "down", tono: "aviso" },
        { titulo: "Valor neto fiscal", valor: fmtGs(sumBy(activos, "valorNeto")), icono: "shield", tono: "acento" },
      ]);
      if (!tabla) {
        tabla = renderTabla(contenedor.querySelector("[data-tabla]"), {
          columnas: [
            { titulo: "Bien", campo: "descripcion", formato: (v, b) => `<span class="celda-doble"><strong>${esc(v)}</strong><span>${esc(RUBROS_ACTIVO.find((r) => r.value === b.rubro)?.label || b.rubro || "")}</span></span>` },
            { titulo: "Compra", campo: "fechaCompra", formato: fmtFecha },
            { titulo: "Vida", campo: "vidaUtil", alinear: "der", formato: (v) => `${v} años` },
            { titulo: "Valor origen", campo: "valorCompra", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Revaluado", campo: "valorRevaluado", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: `Dep. ${anio}`, campo: "cuotaEjercicio", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Dep. acumulada", campo: "acumulada", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Valor neto", campo: "valorNeto", alinear: "der", formato: (v) => `<strong>${fmtNum(v)}</strong>`, total: true },
            { titulo: "Estado", campo: "estado", formato: (v) => insignia(v === "BAJA" ? "Baja" : "Activo", v === "BAJA" ? "neutro" : "ok") },
          ],
          filas: bienes,
          totales: true,
          vacio: "No hay bienes registrados.",
          acciones: [
            { icono: "chart", titulo: "Cuadro de depreciación", onClick: (b) => verCuadro(b) },
            { icono: "edit", titulo: "Editar", onClick: (b) => editar(b) },
            { icono: "trash", titulo: "Eliminar", peligro: true, onClick: (b) => eliminar(b) },
          ],
          alClick: (b) => verCuadro(b),
        });
      } else tabla.setFilas(bienes);
    };

    function editar(b = null) {
      abrirFormulario({
        titulo: b ? "Editar bien" : "Nuevo bien",
        ancho: "lg",
        campos: [
          { nombre: "descripcion", etiqueta: "Descripción", requerido: true, ancho: 2 },
          { nombre: "rubro", etiqueta: "Rubro", tipo: "select", opciones: RUBROS_ACTIVO, defecto: "MUEBLES", requerido: true },
          { nombre: "nroRotulo", etiqueta: "Nº de rótulo / inventario" },
          { nombre: "fechaCompra", etiqueta: "Fecha de compra", tipo: "date", requerido: true },
          { nombre: "valorCompra", etiqueta: "Valor de compra (Gs.)", tipo: "dinero", requerido: true, validar: (v) => (v > 0 ? "" : "Ingresá el valor.") },
          { nombre: "vidaUtil", etiqueta: "Vida útil (años)", tipo: "numero", min: 1, requerido: true },
          { nombre: "valorResidual", etiqueta: "Valor residual (Gs.)", tipo: "dinero" },
          { nombre: "cuenta", etiqueta: "Cuenta del activo", tipo: "select", opciones: cuentas.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` })), vacio: "—", ancho: 2 },
          { nombre: "proveedor", etiqueta: "Proveedor" },
          { nombre: "factura", etiqueta: "Factura de compra" },
          { nombre: "nroSerie", etiqueta: "Nº de serie / chapa" },
          { nombre: "estado", etiqueta: "Estado", tipo: "select", opciones: [{ value: "ACTIVO", label: "Activo" }, { value: "BAJA", label: "Dado de baja" }], defecto: "ACTIVO" },
          { nombre: "fechaBaja", etiqueta: "Fecha de baja", tipo: "date" },
        ],
        valores: b || { vidaUtil: RUBROS_ACTIVO.find((r) => r.value === "MUEBLES").vida, cuenta: RUBROS_ACTIVO.find((r) => r.value === "MUEBLES").cuenta, estado: "ACTIVO" },
        alMontar: (form) => {
          const rubro = form.querySelector('[name="rubro"]');
          rubro.addEventListener("change", () => {
            const r = RUBROS_ACTIVO.find((x) => x.value === rubro.value);
            if (!r) return;
            form.querySelector('[name="vidaUtil"]').value = r.vida;
            if (cuentas.some((c) => c.cuenta === r.cuenta)) form.querySelector('[name="cuenta"]').value = r.cuenta;
          });
        },
        alGuardar: async (d) => {
          const { cuadro, valorRevaluado, cuotaEjercicio, acumulada, valorNeto, ...limpio } = { ...(b || {}), ...d };
          await ctx.db.guardar(ruta, limpio, b?.id);
          toast("Bien guardado.");
          await cargar();
        },
      });
    }

    function verCuadro(b) {
      const filas = b.cuadro.length ? b.cuadro : cuadroDepreciacion(b, Math.max(anio, Number(String(b.fechaCompra).slice(0, 4))), coef, prorrateo);
      abrirModal({
        titulo: `Cuadro de depreciación · ${b.descripcion}`,
        ancho: "xl",
        contenido: `
          <p class="ayuda">Método lineal sobre valor revaluado. Valor de compra ${fmtGs(b.valorCompra)}, vida útil ${b.vidaUtil} años${prorrateo ? ", prorrateo mensual el primer año" : ""}.</p>
          <div class="tabla-scroll"><table class="tabla">
            <thead><tr><th>Ejercicio</th><th class="der">Coef.</th><th class="der">Valor inicio</th><th class="der">Revalúo</th><th class="der">Valor revaluado</th><th class="der">Dep. del ejercicio</th><th class="der">Dep. acumulada</th><th class="der">Valor neto</th><th class="der">Vida restante</th></tr></thead>
            <tbody>${filas.map((f) => `<tr><td>${f.anio}</td><td class="der num">${fmtNum(f.coeficiente, 4)}</td><td class="der num">${fmtNum(f.valorInicio)}</td><td class="der num">${fmtNum(f.revaluo)}</td><td class="der num">${fmtNum(f.valorRevaluado)}</td><td class="der num">${fmtNum(f.cuota)}</td><td class="der num">${fmtNum(f.acumulada)}</td><td class="der num"><strong>${fmtNum(f.valorNeto)}</strong></td><td class="der num">${f.vidaRestante}</td></tr>`).join("")}</tbody>
          </table></div>`,
        acciones: [{ texto: "Cerrar" }],
      });
    }

    async function eliminar(b) {
      if (!(await confirmar(`¿Eliminar el bien "${b.descripcion}"? Si fue vendido o desechado, mejor marcalo como "Dado de baja".`, { peligro: true, textoOk: "Eliminar" }))) return;
      await ctx.db.eliminar(ruta, b.id, b.descripcion);
      toast("Bien eliminado.");
      await cargar();
    }

    async function generarAsiento() {
      const p = ctx.params.cuentas;
      if (!p.depreciacionGasto || !p.depreciacionAcumulada) return toast("Configurá las cuentas de depreciación en Configuración → Parámetros.", "aviso", 6000);
      const total = sumBy(bienes.filter((b) => b.estado !== "BAJA"), "cuotaEjercicio");
      if (!total) return toast(`No hay depreciación para ${anio}.`, "info");
      const rutaAs = ctx.rutaEmpresa("asientos");
      const existentes = await ctx.db.listar(rutaAs, { donde: [["origenId", "==", `depreciacion-${anio}`]], fresco: true });
      if (!(await confirmar(`Se ${existentes.length ? "actualizará" : "generará"} el asiento de depreciación ${anio} por ${fmtGs(total)} al 31/12/${anio}.`, { textoOk: "Generar" }))) return;
      const lineas = [
        { cuenta: p.depreciacionGasto, debe: total, haber: 0, detalle: `Depreciación ejercicio ${anio}` },
        { cuenta: p.depreciacionAcumulada, debe: 0, haber: total, detalle: `Depreciación ejercicio ${anio}` },
      ];
      await guardarAsientoVinculado(
        ctx,
        { fecha: `${anio}-12-31`, periodo: `${anio}-12`, descripcion: `Depreciación de bienes de uso · ejercicio ${anio}`, origen: "depreciacion", origenId: `depreciacion-${anio}`, lineas, cuentasUsadas: lineas.map((l) => l.cuenta), totalDebe: total, totalHaber: total },
        existentes[0]?.id
      );
      toast(`Asiento de depreciación ${anio} listo (periodo diciembre).`);
    }

    function exportar() {
      const csv = toCSV(bienes, [
        { campo: "descripcion", titulo: "Bien" },
        { campo: "rubro", titulo: "Rubro" },
        { campo: "fechaCompra", titulo: "Fecha compra", valor: (b) => fmtFecha(b.fechaCompra) },
        { campo: "valorCompra", titulo: "Valor origen" },
        { campo: "vidaUtil", titulo: "Vida útil" },
        { campo: "valorRevaluado", titulo: `Valor revaluado ${anio}` },
        { campo: "cuotaEjercicio", titulo: `Depreciación ${anio}` },
        { campo: "acumulada", titulo: "Depreciación acumulada" },
        { campo: "valorNeto", titulo: "Valor neto" },
        { campo: "estado", titulo: "Estado" },
      ]);
      descargarCSV(`activo_fijo_${ctx.empresa.ruc}_${anio}.csv`, csv);
    }

    contenedor.querySelector('[data-accion="nuevo"]').addEventListener("click", () => editar());
    contenedor.querySelector('[data-accion="asiento"]').addEventListener("click", () => generarAsiento().catch((e) => toast(e, "error")));
    contenedor.querySelector('[data-accion="exportar"]').addEventListener("click", exportar);
    await cargar();
  },
};
