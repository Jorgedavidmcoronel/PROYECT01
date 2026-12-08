// Papelera: registros eliminados lógicamente. Restaurar (permiso "restaurar") o borrar definitivamente (sólo "purgar").
import { encabezado, renderTabla, toast, confirmar, cargando, estadoVacio, opciones, insignia, boton } from "../ui.js";
import { esc, fmtFechaHora, fmtNum } from "../utils.js";

const COLECCIONES = [
  { id: "comprobantes", nombre: "Comprobantes", empresa: true, resumen: (d) => `${d.tipoOperacion === "venta" ? "Venta" : "Compra"} ${d.numeroComprobante || ""} · ${d.razonSocial || ""} · Gs. ${fmtNum(d.total)}` },
  { id: "asientos", nombre: "Asientos", empresa: true, resumen: (d) => `N° ${d.numero || ""} · ${d.descripcion || ""}` },
  { id: "pagos", nombre: "Cobros y pagos", empresa: true, resumen: (d) => `${d.numeroComprobante || ""} · ${d.razonSocial || ""} · Gs. ${fmtNum(d.importe)}` },
  { id: "personas", nombre: "Clientes y proveedores", empresa: true, resumen: (d) => `${d.razonSocial || ""} · ${d.ruc || ""}` },
  { id: "timbrados", nombre: "Timbrados", empresa: true, resumen: (d) => `${d.numero || ""} · ${d.establecimiento || ""}-${d.puntoExpedicion || ""}` },
  { id: "cuentas", nombre: "Plan de cuentas", empresa: true, resumen: (d) => `${d.cuenta || ""} · ${d.descripcion || ""}` },
  { id: "bienes", nombre: "Activo fijo", empresa: true, resumen: (d) => d.descripcion || "" },
  { id: "conceptos", nombre: "Conceptos", empresa: true, resumen: (d) => d.nombre || "" },
  { id: "sucursales", nombre: "Sucursales", empresa: true, resumen: (d) => d.nombre || "" },
  { id: "centros", nombre: "Centros de costo", empresa: true, resumen: (d) => d.nombre || "" },
  { id: "profesionales", nombre: "Responsables", empresa: false, resumen: (d) => d.nombre || "" },
  { id: "empresas", nombre: "Empresas", empresa: false, resumen: (d) => `${d.nombre || ""} · RUC ${d.ruc || ""}` },
];

export default {
  async render(contenedor, ctx) {
    let sel = sessionStorage.getItem("p01:papelera") || "comprobantes";
    const disponibles = COLECCIONES.filter((c) => !c.empresa || ctx.empresa);
    if (!disponibles.some((c) => c.id === sel)) sel = disponibles[0].id;
    contenedor.innerHTML = `
      ${encabezado("Papelera", `Registros eliminados. ${ctx.puede("purgar") ? "Como administrador podés restaurarlos o borrarlos definitivamente." : "Podés restaurarlos; sólo un administrador puede borrarlos definitivamente."}`, boton("Imprimir", { icono: "printer", accion: "imprimir" }))}
      <div class="filtros card"><label>Ver <select data-col>${opciones(disponibles.map((c) => ({ value: c.id, label: `${c.nombre}${c.empresa ? ` · ${ctx.empresa.nombre}` : ""}` })), sel)}</select></label>
        ${ctx.puede("purgar") ? boton("Vaciar esta lista", { icono: "trash", clase: "btn-peligro", accion: "vaciar" }) : ""}</div>
      <div class="card" data-tabla>${cargando()}</div>`;
    const zona = contenedor.querySelector("[data-tabla]");
    let filas = [];
    const col = () => COLECCIONES.find((c) => c.id === sel);
    const ruta = () => (col().empresa ? ctx.rutaEmpresa(sel) : sel);

    async function borrarDefinitivo(d) {
      if (sel === "empresas") {
        const { eliminarEmpresaCompleta } = await import("./empresas.js");
        await eliminarEmpresaCompleta(ctx, d.id);
        return;
      }
      await ctx.db.purgar(ruta(), d.id, col().resumen(d));
      // Un comprobante o pago arrastra su asiento automático, que también estaba en la papelera.
      if (d.asientoId && (sel === "comprobantes" || sel === "pagos")) {
        try {
          const a = await ctx.db.obtener(ctx.rutaEmpresa("asientos"), d.asientoId);
          if (a?.eliminado) await ctx.db.purgar(ctx.rutaEmpresa("asientos"), d.asientoId, "asiento vinculado");
        } catch {
          /* ya no existe */
        }
      }
    }

    async function cargar() {
      zona.innerHTML = cargando();
      try {
        filas = (await ctx.db.listar(ruta(), { donde: [["eliminado", "==", true]], soloEliminados: true, fresco: true })).sort((a, b) => String(b.eliminadoEn).localeCompare(String(a.eliminadoEn)));
      } catch (e) {
        zona.innerHTML = estadoVacio("No se pudo leer la papelera", e.message);
        return;
      }
      renderTabla(zona, {
        columnas: [
          { titulo: "Eliminado", campo: "eliminadoEn", formato: fmtFechaHora },
          { titulo: "Por", campo: "eliminadoPor" },
          { titulo: "Registro", valor: (d) => col().resumen(d) },
          { titulo: "Motivo", campo: "motivoEliminacion", formato: (v) => (v ? esc(v) : '<span class="ayuda">—</span>') },
          { titulo: "Cargado por", campo: "createdBy" },
        ],
        filas,
        vacio: "La papelera está vacía.",
        acciones: [
          ...(ctx.puede("restaurar") ? [{ icono: "undo", titulo: "Restaurar", onClick: (d) => restaurar(d) }] : []),
          ...(ctx.puede("purgar") ? [{ icono: "trash", titulo: "Borrar definitivamente", peligro: true, onClick: (d) => purgar(d) }] : []),
        ],
      });
    }

    async function restaurar(d) {
      await ctx.db.restaurar(ruta(), d.id, col().resumen(d));
      if (d.asientoId && (sel === "comprobantes" || sel === "pagos")) {
        try {
          await ctx.db.restaurar(ctx.rutaEmpresa("asientos"), d.asientoId, "asiento vinculado");
        } catch {
          /* el asiento no estaba en la papelera */
        }
      }
      if (sel === "empresas") await ctx.recargarEmpresas();
      toast(`Restaurado. ${sel === "pagos" ? "Revisá el saldo del comprobante en Cobros y pagos." : ""}`);
      await cargar();
    }

    async function purgar(d) {
      if (!(await confirmar(`Se borrará para siempre: ${col().resumen(d)}. No se puede deshacer.`, { titulo: "Borrar definitivamente", peligro: true, textoOk: "Borrar para siempre" }))) return;
      await borrarDefinitivo(d);
      toast("Borrado definitivamente.");
      await cargar();
    }

    contenedor.querySelector("[data-col]").addEventListener("change", (e) => {
      sel = e.target.value;
      sessionStorage.setItem("p01:papelera", sel);
      cargar();
    });
    contenedor.querySelector('[data-accion="vaciar"]')?.addEventListener("click", async () => {
      if (!filas.length) return toast("No hay nada para borrar.", "info");
      if (!(await confirmar(`Se borrarán para siempre ${filas.length} registro(s) de ${col().nombre}. No se puede deshacer.`, { titulo: "Vaciar papelera", peligro: true, textoOk: "Borrar todo" }))) return;
      for (const d of filas) await borrarDefinitivo(d);
      toast("Papelera vaciada.");
      await cargar();
    });
    contenedor.querySelector('[data-accion="imprimir"]').addEventListener("click", async () => {
      const { imprimirVista } = await import("../imprimir.js");
      imprimirVista(ctx, contenedor, { titulo: `Papelera · ${col().nombre}`, tipo: "listado" });
    });
    await cargar();
  },
};

export { COLECCIONES as COLECCIONES_PAPELERA };
export const insigniaEliminado = () => insignia("En papelera", "error");
