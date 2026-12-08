import { encabezado, boton, kpis, renderTabla, insignia, abrirModal, toast, confirmar, cargando, icon, el, opciones } from "../ui.js";
import { esc, fmtNum, fmtGs, fmtFecha, fmtPeriodo, hoyISO, parseNum, sumBy, redondear, compararCuentas } from "../utils.js";
import { siguienteNumeroAsiento } from "../contabilidad.js";

const ORIGENES = { manual: "Manual", comprobante: "Comprobante", pago: "Cobro/Pago", depreciacion: "Depreciación", apertura: "Apertura", cierre: "Cierre" };

export function htmlAsiento(a, cuentas = []) {
  const desc = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));
  const td = (a.lineas || []).reduce((x, l) => x + (Number(l.debe) || 0), 0);
  const th = (a.lineas || []).reduce((x, l) => x + (Number(l.haber) || 0), 0);
  return `
    <div class="ficha"><div><span>Número</span>${esc(a.numero)}</div><div><span>Fecha</span>${fmtFecha(a.fecha)}</div><div><span>Origen</span>${esc(a.origen || "manual")}</div><div class="ancho"><span>Concepto</span>${esc(a.descripcion || "")}</div></div>
    <table class="tabla"><thead><tr><th>Cuenta</th><th>Descripción</th><th>Detalle</th><th class="der">Debe</th><th class="der">Haber</th></tr></thead>
    <tbody>${(a.lineas || []).map((l) => `<tr><td class="mono">${esc(l.cuenta)}</td><td>${esc(desc.get(l.cuenta) || "")}</td><td>${esc(l.detalle || "")}</td><td class="der num">${l.debe ? fmtNum(l.debe) : ""}</td><td class="der num">${l.haber ? fmtNum(l.haber) : ""}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="3">Totales</td><td class="der num">${fmtNum(td)}</td><td class="der num">${fmtNum(th)}</td></tr></tfoot></table>
    <p class="ayuda">Registrado por ${esc(a.createdBy || "—")}.</p>`;
}

export default {
  async render(contenedor, ctx) {
    const ruta = ctx.rutaEmpresa("asientos");
    contenedor.innerHTML = `
      ${encabezado("Libro diario", `Asientos contables de <strong>${esc(fmtPeriodo(ctx.periodo))}</strong>. Los generados desde comprobantes se actualizan solos.`,
        `${boton("Renumerar ejercicio", { icono: "refresh", accion: "renumerar" })}${boton("Nuevo asiento", { icono: "plus", clase: "btn-primario", accion: "nuevo" })}`)}
      <div data-kpis></div>
      <div class="card" data-tabla>${cargando()}</div>`;

    const [cuentas, centros] = await Promise.all([ctx.db.listar(ctx.rutaEmpresa("cuentas")), ctx.db.listar(ctx.rutaEmpresa("centros"))]);
    const asentables = cuentas.filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
    const descCuenta = new Map(cuentas.map((c) => [c.cuenta, c.descripcion]));
    let asientos = [];
    let tabla;

    const cargar = async () => {
      asientos = (await ctx.db.listar(ruta, { donde: [["periodo", "==", ctx.periodo]], fresco: true })).sort((a, b) => (a.numero || 0) - (b.numero || 0));
      const desbalanceados = asientos.filter((a) => Math.abs((a.totalDebe || 0) - (a.totalHaber || 0)) > 0.5);
      contenedor.querySelector("[data-kpis]").innerHTML = kpis([
        { titulo: "Asientos", valor: fmtNum(asientos.length), icono: "journal", detalle: `${asientos.filter((a) => a.origen === "manual").length} manuales` },
        { titulo: "Total debe", valor: fmtGs(sumBy(asientos, "totalDebe")), icono: "up", tono: "info" },
        { titulo: "Total haber", valor: fmtGs(sumBy(asientos, "totalHaber")), icono: "down", tono: "info" },
        { titulo: "Desbalanceados", valor: fmtNum(desbalanceados.length), icono: desbalanceados.length ? "alert" : "check", tono: desbalanceados.length ? "error" : "ok" },
      ]);
      const filas = asientos;
      if (!tabla) {
        tabla = renderTabla(contenedor.querySelector("[data-tabla]"), {
          columnas: [
            { titulo: "Nº", campo: "numero", alinear: "der", formato: (v) => `<strong>${esc(v)}</strong>` },
            { titulo: "Fecha", campo: "fecha", formato: fmtFecha },
            { titulo: "Descripción", campo: "descripcion", buscar: (a) => `${a.descripcion} ${(a.lineas || []).map((l) => `${l.cuenta} ${descCuenta.get(l.cuenta) || ""}`).join(" ")}` },
            { titulo: "Cuentas", valor: (a) => (a.lineas || []).length, formato: (v, a) => `<span class="lineas-mini">${(a.lineas || []).slice(0, 3).map((l) => `<span class="mono">${esc(l.cuenta)}</span>`).join("")}${(a.lineas || []).length > 3 ? `<span>+${a.lineas.length - 3}</span>` : ""}</span>` },
            { titulo: "Origen", campo: "origen", formato: (v) => insignia(ORIGENES[v] || v, v === "manual" ? "acento" : "neutro") },
            { titulo: "Debe", campo: "totalDebe", alinear: "der", formato: (v) => fmtNum(v), total: true },
            { titulo: "Haber", campo: "totalHaber", alinear: "der", formato: (v) => fmtNum(v), total: true },
          ],
          filas,
          totales: true,
          vacio: `No hay asientos en ${fmtPeriodo(ctx.periodo)}.`,
          filaClase: (a) => (Math.abs((a.totalDebe || 0) - (a.totalHaber || 0)) > 0.5 ? "fila-error" : ""),
          acciones: [
            { icono: "eye", titulo: "Ver / editar", onClick: (a) => editor(a) },
            { icono: "printer", titulo: "Imprimir asiento", onClick: (a) => imprimirAsiento(a) },
            { icono: "trash", titulo: "Enviar a la papelera", peligro: true, visible: (a) => a.origen === "manual" || a.origen === "apertura" || a.origen === "cierre" || a.origen === "depreciacion", onClick: (a) => eliminar(a) },
          ],
          alClick: (a) => editor(a),
        });
      } else tabla.setFilas(filas);
    };

    function editor(asiento = null) {
      const soloLectura = asiento && !["manual", "apertura", "cierre", "depreciacion"].includes(asiento.origen);
      const lineas = asiento?.lineas?.length ? asiento.lineas.map((l) => ({ ...l })) : [{ cuenta: "", detalle: "", debe: 0, haber: 0 }, { cuenta: "", detalle: "", debe: 0, haber: 0 }];
      const optsCentro = centros.length ? opciones(centros.map((c) => ({ value: c.codigo || c.id, label: c.nombre })), "", { vacio: "—" }) : "";
      const form = el(`
        <form class="editor-asiento" novalidate>
          ${soloLectura ? `<div class="alerta alerta-info">${icon("info")}<span>Asiento generado automáticamente (${esc(ORIGENES[asiento.origen] || asiento.origen)}). Para modificarlo, editá el comprobante o movimiento de origen.</span></div>` : ""}
          <div class="form-grid">
            <div class="campo"><label>Fecha</label><input type="date" name="fecha" value="${esc(asiento?.fecha || (ctx.periodo === hoyISO().slice(0, 7) ? hoyISO() : `${ctx.periodo}-01`))}" ${soloLectura ? "readonly" : ""} required></div>
            <div class="campo"><label>Tipo</label><select name="origen" ${soloLectura ? "disabled" : ""}>${opciones([{ value: "manual", label: "Manual" }, { value: "apertura", label: "Apertura" }, { value: "cierre", label: "Cierre" }, { value: "depreciacion", label: "Depreciación" }, ...(soloLectura ? [{ value: asiento.origen, label: ORIGENES[asiento.origen] || asiento.origen }] : [])], asiento?.origen || "manual")}</select></div>
            <div class="campo span-2"><label>Descripción</label><input type="text" name="descripcion" value="${esc(asiento?.descripcion || "")}" ${soloLectura ? "readonly" : ""} required placeholder="Concepto del asiento"></div>
          </div>
          <datalist id="dl-cuentas">${asentables.map((c) => `<option value="${esc(c.cuenta)}">${esc(c.descripcion)}</option>`).join("")}</datalist>
          <div class="tabla-scroll">
            <table class="tabla tabla-lineas">
              <thead><tr><th>Cuenta</th><th>Descripción</th><th>Detalle</th>${centros.length ? "<th>Centro</th>" : ""}<th class="der">Debe</th><th class="der">Haber</th><th></th></tr></thead>
              <tbody></tbody>
              <tfoot><tr><td colspan="${centros.length ? 4 : 3}"><strong>Totales</strong> <span data-dif></span></td><td class="der num" data-tdebe></td><td class="der num" data-thaber></td><td></td></tr></tfoot>
            </table>
          </div>
          ${soloLectura ? "" : `<button type="button" class="btn btn-fantasma" data-agregar>${icon("plus")}<span>Agregar línea</span></button>`}
        </form>`);
      const tbody = form.querySelector("tbody");
      const pintarLineas = () => {
        tbody.innerHTML = lineas
          .map(
            (l, i) => `
          <tr data-i="${i}">
            <td><input class="mono" list="dl-cuentas" data-c="cuenta" value="${esc(l.cuenta)}" ${soloLectura ? "readonly" : ""} placeholder="1.1.1.01"></td>
            <td class="desc-cuenta">${esc(descCuenta.get(l.cuenta) || "")}</td>
            <td><input data-c="detalle" value="${esc(l.detalle || "")}" ${soloLectura ? "readonly" : ""}></td>
            ${centros.length ? `<td><select data-c="centro" ${soloLectura ? "disabled" : ""}>${optsCentro.replace(`value="${esc(l.centro || "")}"`, `value="${esc(l.centro || "")}" selected`)}</select></td>` : ""}
            <td><input class="der input-dinero" inputmode="decimal" data-c="debe" value="${l.debe ? fmtNum(l.debe) : ""}" ${soloLectura ? "readonly" : ""}></td>
            <td><input class="der input-dinero" inputmode="decimal" data-c="haber" value="${l.haber ? fmtNum(l.haber) : ""}" ${soloLectura ? "readonly" : ""}></td>
            <td>${soloLectura ? "" : `<button type="button" class="btn-icon peligro" data-quitar title="Quitar">${icon("x")}</button>`}</td>
          </tr>`
          )
          .join("");
        totales();
      };
      const totales = () => {
        const d = sumBy(lineas, "debe");
        const h = sumBy(lineas, "haber");
        form.querySelector("[data-tdebe]").textContent = fmtNum(d);
        form.querySelector("[data-thaber]").textContent = fmtNum(h);
        const dif = redondear(d - h);
        form.querySelector("[data-dif]").innerHTML = dif ? insignia(`Diferencia ${fmtNum(dif)}`, "error") : insignia("Balanceado", "ok");
      };
      tbody.addEventListener("input", (e) => {
        const tr = e.target.closest("tr");
        const i = Number(tr.dataset.i);
        const c = e.target.dataset.c;
        if (c === "debe" || c === "haber") {
          lineas[i][c] = parseNum(e.target.value);
          if (lineas[i][c]) {
            const otro = c === "debe" ? "haber" : "debe";
            lineas[i][otro] = 0;
            tr.querySelector(`[data-c="${otro}"]`).value = "";
          }
          totales();
        } else {
          lineas[i][c] = e.target.value.trim();
          if (c === "cuenta") tr.querySelector(".desc-cuenta").textContent = descCuenta.get(lineas[i].cuenta) || "";
        }
      });
      tbody.addEventListener("change", (e) => {
        if (e.target.dataset.c === "centro") lineas[Number(e.target.closest("tr").dataset.i)].centro = e.target.value;
      });
      tbody.addEventListener("focusout", (e) => {
        if (e.target.classList.contains("input-dinero") && e.target.value) e.target.value = fmtNum(parseNum(e.target.value));
      });
      tbody.addEventListener("keydown", (e) => {
        if (e.key === "Enter") e.preventDefault();
      });
      tbody.addEventListener("click", (e) => {
        if (!e.target.closest("[data-quitar]")) return;
        lineas.splice(Number(e.target.closest("tr").dataset.i), 1);
        pintarLineas();
      });
      form.querySelector("[data-agregar]")?.addEventListener("click", () => {
        const dif = redondear(sumBy(lineas, "debe") - sumBy(lineas, "haber"));
        lineas.push({ cuenta: "", detalle: "", debe: dif < 0 ? -dif : 0, haber: dif > 0 ? dif : 0 });
        pintarLineas();
        tbody.querySelector("tr:last-child input")?.focus();
      });
      pintarLineas();

      abrirModal({
        titulo: asiento ? `Asiento Nº ${asiento.numero}` : "Nuevo asiento",
        ancho: "xl",
        contenido: form,
        acciones: soloLectura
          ? [{ texto: "Cerrar" }]
          : [
              { texto: "Cancelar" },
              {
                texto: "Guardar asiento",
                clase: "btn-primario",
                icono: "check",
                onClick: async () => {
                  const fecha = form.querySelector('[name="fecha"]').value;
                  const descripcion = form.querySelector('[name="descripcion"]').value.trim();
                  const origen = form.querySelector('[name="origen"]').value;
                  if (!fecha || !descripcion) throw new Error("Completá la fecha y la descripción.");
                  const validas = lineas.filter((l) => l.cuenta && (l.debe || l.haber)).map((l) => ({ cuenta: l.cuenta, detalle: l.detalle || "", centro: l.centro || "", debe: redondear(l.debe), haber: redondear(l.haber) }));
                  if (validas.length < 2) throw new Error("El asiento necesita al menos dos líneas con importe.");
                  const malas = validas.filter((l) => !asentables.some((c) => c.cuenta === l.cuenta));
                  if (malas.length) throw new Error(`La cuenta ${malas[0].cuenta} no existe o no es asentable.`);
                  const td = sumBy(validas, "debe");
                  const th = sumBy(validas, "haber");
                  if (Math.abs(td - th) > 0.001) throw new Error(`El asiento no balancea: diferencia ${fmtNum(td - th)}.`);
                  const periodo = fecha.slice(0, 7);
                  const numero = asiento && String(asiento.periodo).slice(0, 4) === periodo.slice(0, 4) ? asiento.numero : await siguienteNumeroAsiento(ctx, periodo);
                  await ctx.db.guardar(ruta, { fecha, periodo, descripcion, origen, lineas: validas, cuentasUsadas: [...new Set(validas.map((l) => l.cuenta))], totalDebe: td, totalHaber: th, numero }, asiento?.id);
                  toast(`Asiento Nº ${numero} guardado.`);
                  if (periodo !== ctx.periodo) toast(`El asiento quedó en ${fmtPeriodo(periodo)}.`, "info");
                  await cargar();
                },
              },
            ],
      });
    }

    async function imprimirAsiento(a) {
      const { imprimirDocumento } = await import("../imprimir.js");
      imprimirDocumento(ctx, { titulo: `Asiento N° ${a.numero}`, subtitulo: fmtFecha(a.fecha), tipo: "asiento", cuerpo: htmlAsiento(a, cuentas) });
    }

    async function eliminar(a) {
      const { pedirMotivo } = await import("../ui.js");
      const motivo = await pedirMotivo(`¿Enviar el asiento Nº ${a.numero} (${a.descripcion}) a la papelera?`);
      if (motivo === null) return;
      await ctx.db.eliminar(ruta, a.id, `Asiento ${a.numero}`, motivo);
      toast("Asiento enviado a la papelera.");
      await cargar();
    }

    async function renumerar() {
      const anio = ctx.periodo.slice(0, 4);
      if (!(await confirmar(`Se renumerarán todos los asientos del ejercicio ${anio} en orden de fecha. ¿Continuar?`, { textoOk: "Renumerar" }))) return;
      const todos = await ctx.db.listar(ruta, { donde: [["periodo", ">=", `${anio}-01`], ["periodo", "<=", `${anio}-12`]], fresco: true });
      todos.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)) || (a.origen === "apertura" ? -1 : 0) || (a.numero || 0) - (b.numero || 0));
      await ctx.db.guardarLote(ruta, todos.map((a, i) => ({ ...a, numero: i + 1 })));
      toast(`Se renumeraron ${todos.length} asientos.`);
      await cargar();
    }

    contenedor.querySelector('[data-accion="nuevo"]').addEventListener("click", () => editor());
    contenedor.querySelector('[data-accion="renumerar"]').addEventListener("click", renumerar);
    await cargar();
  },
};
