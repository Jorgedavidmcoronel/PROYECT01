import { vistaABM, insignia } from "../ui.js";
import { esc, fmtFecha, hoyISO, diasEntre, validarTimbrado } from "../utils.js";

export function estadoTimbrado(t, diasAviso = 30) {
  const hoy = hoyISO();
  if (t.activo === false) return { texto: "Inactivo", tono: "neutro" };
  if (t.vigenciaDesde && hoy < t.vigenciaDesde) return { texto: "Aún no vigente", tono: "info" };
  if (t.vigenciaHasta && hoy > t.vigenciaHasta) return { texto: "Vencido", tono: "error" };
  const dias = t.vigenciaHasta ? diasEntre(hoy, t.vigenciaHasta) : 9999;
  if (dias <= diasAviso) return { texto: `Vence en ${dias} día${dias === 1 ? "" : "s"}`, tono: "aviso" };
  return { texto: "Vigente", tono: "ok" };
}

export default {
  async render(contenedor, ctx) {
    const personas = await ctx.db.listar(ctx.rutaEmpresa("personas"));
    const nombrePorRuc = new Map(personas.map((p) => [p.ruc, p.razonSocial]));
    const tipos = ctx.config.tiposComprobante.filter((t) => t.activo !== false).map((t) => ({ value: t.codigo, label: t.nombre }));
    vistaABM(contenedor, ctx, {
      titulo: "Timbrados",
      subtitulo: "Control de timbrados propios y de proveedores, con alerta de vencimiento.",
      tituloRegistro: "timbrado",
      ruta: () => ctx.rutaEmpresa("timbrados"),
      anchoModal: "lg",
      campos: [
        { nombre: "tipo", etiqueta: "Tipo", tipo: "select", requerido: true, defecto: "propio", opciones: [{ value: "propio", label: "Propio (ventas)" }, { value: "proveedor", label: "De proveedor (compras)" }] },
        { nombre: "numero", etiqueta: "Número de timbrado", requerido: true, maxlength: 8, placeholder: "12345678", validar: (v) => (validarTimbrado(v) ? "" : "Debe tener 8 dígitos.") },
        { nombre: "tipoComprobante", etiqueta: "Tipo de comprobante", tipo: "select", opciones: tipos, defecto: "FACTURA" },
        { nombre: "ruc", etiqueta: "RUC del proveedor", tipo: "datalist", opciones: personas.filter((p) => p.tipo !== "cliente").map((p) => ({ value: p.ruc, label: p.razonSocial })), ayuda: "Sólo para timbrados de proveedor." },
        { nombre: "establecimiento", etiqueta: "Establecimiento", defecto: "001", maxlength: 3, validar: (v) => (!v || /^\d{3}$/.test(v) ? "" : "3 dígitos.") },
        { nombre: "puntoExpedicion", etiqueta: "Punto de expedición", defecto: "001", maxlength: 3, validar: (v) => (!v || /^\d{3}$/.test(v) ? "" : "3 dígitos.") },
        { nombre: "vigenciaDesde", etiqueta: "Vigencia desde", tipo: "date", requerido: true },
        { nombre: "vigenciaHasta", etiqueta: "Vigencia hasta", tipo: "date", requerido: true, validar: (v, d) => (d.vigenciaDesde && v < d.vigenciaDesde ? "Debe ser posterior al inicio." : "") },
        { nombre: "numeroDesde", etiqueta: "Numeración desde", tipo: "numero", min: 1 },
        { nombre: "numeroHasta", etiqueta: "Numeración hasta", tipo: "numero", min: 1 },
        { nombre: "activo", etiqueta: "", tipo: "checkbox", textoCheck: "Activo", defecto: true },
      ],
      ordenar: (a, b) => String(b.vigenciaHasta).localeCompare(String(a.vigenciaHasta)),
      columnas: [
        { titulo: "Timbrado", campo: "numero", formato: (v) => `<strong class="mono">${esc(v)}</strong>` },
        { titulo: "Tipo", campo: "tipo", formato: (v) => insignia(v === "propio" ? "Propio" : "Proveedor", v === "propio" ? "acento" : "info") },
        { titulo: "Proveedor", valor: (f) => (f.tipo === "proveedor" ? nombrePorRuc.get(f.ruc) || f.ruc || "" : ctx.empresa.razonSocial) },
        { titulo: "Est.-Pto.", valor: (f) => `${f.establecimiento || "001"}-${f.puntoExpedicion || "001"}`, clase: "mono" },
        { titulo: "Desde", campo: "vigenciaDesde", formato: fmtFecha },
        { titulo: "Hasta", campo: "vigenciaHasta", formato: fmtFecha },
        { titulo: "Estado", valor: (f) => estadoTimbrado(f, ctx.params.diasAvisoTimbrado).texto, formato: (v, f) => insignia(v, estadoTimbrado(f, ctx.params.diasAvisoTimbrado).tono) },
      ],
      normalizarAntes: async (datos, fila, filas) => {
        const dup = filas.find((f) => f.numero === datos.numero && f.establecimiento === datos.establecimiento && f.puntoExpedicion === datos.puntoExpedicion && f.id !== fila?.id && (f.ruc || "") === (datos.ruc || ""));
        if (dup) throw new Error("Ese timbrado ya está cargado para el mismo establecimiento y punto.");
        if (datos.tipo === "propio") datos.ruc = "";
        return datos;
      },
    });
  },
};
