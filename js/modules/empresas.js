import { vistaABM, insignia, boton, toast, confirmar } from "../ui.js";
import { esc, formatearRuc, hoyISO, sumarMeses, periodoActual, calcularDV } from "../utils.js";
import { COLECCIONES_EMPRESA, PLAN_CUENTAS_BASE, CONCEPTOS_BASE } from "../config.js";
import { calcularMontos, armarAsientoComprobante } from "../contabilidad.js";
import { parametrosDe } from "../app.js";

const campos = (fila) => [
  { tipo: "titulo", etiqueta: "Identificación" },
  { nombre: "nombre", etiqueta: "Nombre corto", requerido: true, placeholder: "Ej.: Mi Empresa" },
  { nombre: "razonSocial", etiqueta: "Razón social", requerido: true },
  { nombre: "ruc", etiqueta: "RUC", tipo: "ruc", requerido: true, placeholder: "80012345-6" },
  { nombre: "actividad", etiqueta: "Actividad principal" },
  { nombre: "domicilio", etiqueta: "Domicilio", ancho: 2 },
  { nombre: "localidad", etiqueta: "Localidad" },
  { nombre: "telefono", etiqueta: "Teléfono" },
  { nombre: "email", etiqueta: "Correo", tipo: "email" },
  { tipo: "titulo", etiqueta: "Régimen tributario" },
  { nombre: "inicioEjercicio", etiqueta: "Inicio del ejercicio fiscal", tipo: "select", defecto: "01", opciones: [{ value: "01", label: "Enero" }, { value: "07", label: "Julio" }] },
  { nombre: "regimenIRE", etiqueta: "Régimen IRE", tipo: "select", defecto: "GENERAL", opciones: [{ value: "GENERAL", label: "IRE General" }, { value: "SIMPLE", label: "IRE Simple" }, { value: "RESIMPLE", label: "IRE Resimple" }, { value: "NO", label: "No contribuyente" }] },
  { nombre: "contribuyenteIVA", etiqueta: "", tipo: "checkbox", textoCheck: "Contribuyente de IVA", defecto: true },
  { nombre: "contribuyenteIRP", etiqueta: "", tipo: "checkbox", textoCheck: "Contribuyente de IRP", defecto: false },
  { tipo: "titulo", etiqueta: "Responsables" },
  { nombre: "representante", etiqueta: "Representante legal" },
  { nombre: "rucRepresentante", etiqueta: "RUC / CI representante", tipo: "ruc", campoDv: "dvRepresentante" },
  { nombre: "contador", etiqueta: "Contador" },
  { nombre: "rucContador", etiqueta: "RUC contador", tipo: "ruc", campoDv: "dvContador" },
  { nombre: "activo", etiqueta: "", tipo: "checkbox", textoCheck: "Empresa activa", defecto: true },
  { nombre: "sembrarPlan", etiqueta: "", tipo: "checkbox", textoCheck: "Cargar plan de cuentas y conceptos base", defecto: true, oculto: Boolean(fila) },
];

export async function sembrarPlanBase(ctx, empresaId) {
  await ctx.db.guardarLote(`empresas/${empresaId}/cuentas`, PLAN_CUENTAS_BASE.map((c) => ({ ...c, id: c.cuenta.replace(/\./g, "_") })));
  await ctx.db.guardarLote(`empresas/${empresaId}/conceptos`, CONCEPTOS_BASE.map((c) => ({ ...c, activo: true })));
}

export async function eliminarEmpresaCompleta(ctx, empresaId) {
  const orden = ["auditoria", ...COLECCIONES_EMPRESA.filter((c) => c !== "auditoria")];
  for (const col of orden) {
    const ruta = `empresas/${empresaId}/${col}`;
    const docs = await ctx.db.listar(ruta, { fresco: true });
    if (docs.length) await ctx.db.eliminarLote(ruta, docs.map((d) => d.id));
  }
  await ctx.db.eliminar("empresas", empresaId);
}

export async function sembrarDemo(ctx) {
  const id = await ctx.db.guardar("empresas", {
    nombre: "Demo Comercial",
    razonSocial: "DEMO COMERCIAL S.A.",
    ruc: "80099999",
    dv: calcularDV("80099999"),
    actividad: "Comercio al por mayor",
    domicilio: "Av. Mcal. López 1234",
    localidad: "Asunción",
    inicioEjercicio: "01",
    regimenIRE: "GENERAL",
    contribuyenteIVA: true,
    contribuyenteIRP: false,
    activo: true,
    parametros: {},
  });
  await sembrarPlanBase(ctx, id);
  const base = `empresas/${id}`;
  const personas = [
    { razonSocial: "DISTRIBUIDORA NORTE S.R.L.", ruc: "80011111", tipo: "proveedor" },
    { razonSocial: "ANDE", ruc: "80000199", tipo: "proveedor" },
    { razonSocial: "SERVICIOS TÉCNICOS DEL ESTE", ruc: "80022222", tipo: "proveedor" },
    { razonSocial: "SUPERMERCADO CENTRAL S.A.", ruc: "80033333", tipo: "cliente" },
    { razonSocial: "JUAN PÉREZ", ruc: "1234567", tipo: "cliente" },
    { razonSocial: "AGRO INSUMOS S.A.", ruc: "80044444", tipo: "ambos" },
  ].map((p) => ({ ...p, dv: calcularDV(p.ruc), tipoIdentificacion: "11", activo: true }));
  await ctx.db.guardarLote(`${base}/personas`, personas);
  const anio = new Date().getFullYear();
  await ctx.db.guardarLote(`${base}/timbrados`, [
    { numero: "17654321", tipo: "propio", establecimiento: "001", puntoExpedicion: "001", vigenciaDesde: `${anio}-01-01`, vigenciaHasta: `${anio + 1}-12-31`, tipoComprobante: "FACTURA", numeroDesde: 1, numeroHasta: 5000, activo: true },
    { numero: "15111222", tipo: "proveedor", ruc: "80011111", establecimiento: "001", puntoExpedicion: "002", vigenciaDesde: `${anio}-01-01`, vigenciaHasta: `${anio}-12-31`, tipoComprobante: "FACTURA", activo: true },
  ]);
  const conceptos = await ctx.db.listar(`${base}/conceptos`);
  const cMerc = conceptos.find((c) => c.nombre === "Compra de mercaderías");
  const cGastos = conceptos.find((c) => c.nombre === "Energía y comunicaciones");
  const cVenta = conceptos.find((c) => c.nombre === "Venta de mercaderías");
  const per = periodoActual();
  const fechas = [0, -1, -2].map((n) => sumarMeses(per, n));
  const empresa = { parametros: {} };
  const params = parametrosDe(empresa);
  const comps = [];
  let nroVenta = 1;
  fechas.forEach((p, i) => {
    const dia = (d) => `${p}-${String(d).padStart(2, "0")}`;
    comps.push(
      { tipoOperacion: "compra", tipoComprobante: "FACTURA", condicion: "CREDITO", fecha: dia(5), timbrado: "15111222", numeroComprobante: `001-002-${String(10 + i).padStart(7, "0")}`, ruc: "80011111", razonSocial: "DISTRIBUIDORA NORTE S.R.L.", conceptoId: cMerc?.id, cuenta: cMerc?.cuenta, montos: { monto10: 5_500_000 + i * 330_000, monto5: 0, exenta: 0 } },
      { tipoOperacion: "compra", tipoComprobante: "FACTURA", condicion: "CONTADO", fecha: dia(12), timbrado: "12345678", numeroComprobante: `001-001-${String(4500 + i).padStart(7, "0")}`, ruc: "80000199", razonSocial: "ANDE", conceptoId: cGastos?.id, cuenta: cGastos?.cuenta, montos: { monto10: 880_000 + i * 22_000, monto5: 0, exenta: 0 } },
      { tipoOperacion: "venta", tipoComprobante: "FACTURA", condicion: "CONTADO", fecha: dia(15), timbrado: "17654321", numeroComprobante: `001-001-${String(nroVenta++).padStart(7, "0")}`, ruc: "80033333", razonSocial: "SUPERMERCADO CENTRAL S.A.", conceptoId: cVenta?.id, montos: { monto10: 7_700_000 + i * 550_000, monto5: 1_050_000, exenta: 200_000 } },
      { tipoOperacion: "venta", tipoComprobante: "FACTURA", condicion: "CREDITO", fecha: dia(22), timbrado: "17654321", numeroComprobante: `001-001-${String(nroVenta++).padStart(7, "0")}`, ruc: "80044444", razonSocial: "AGRO INSUMOS S.A.", conceptoId: cVenta?.id, montos: { monto10: 3_300_000, monto5: 0, exenta: 0 } }
    );
  });
  let numeroAsiento = 0;
  for (const c of comps) {
    const m = calcularMontos(c.montos, ctx.config.impuestos);
    const comp = {
      ...c,
      ...m,
      montos: undefined,
      dv: calcularDV(c.ruc),
      tipoIdentificacion: "11",
      periodo: c.fecha.slice(0, 7),
      moneda: "PYG",
      cotizacion: 1,
      imputaIVA: true,
      imputaIRE: true,
      imputaIRP: false,
      noImputa: false,
      estado: c.condicion === "CONTADO" ? "PAGADO" : "PENDIENTE",
      saldo: c.condicion === "CONTADO" ? 0 : m.total,
    };
    const compId = await ctx.db.guardar(`${base}/comprobantes`, comp);
    const concepto = conceptos.find((x) => x.id === c.conceptoId);
    const { asiento } = armarAsientoComprobante({ ...comp, id: compId }, params, ctx.config, concepto);
    if (asiento) {
      const asientoId = await ctx.db.guardar(`${base}/asientos`, { ...asiento, numero: ++numeroAsiento });
      await ctx.db.guardar(`${base}/comprobantes`, { asientoId }, compId);
    }
  }
  await ctx.db.guardarLote(`${base}/bienes`, [
    { descripcion: "Camioneta de reparto", rubro: "RODADOS", fechaCompra: `${anio - 2}-03-10`, valorCompra: 185_000_000, vidaUtil: 5, valorResidual: 0, cuenta: "1.2.1.02", estado: "ACTIVO" },
    { descripcion: "Notebooks administración (3)", rubro: "INFORMATICA", fechaCompra: `${anio - 1}-08-01`, valorCompra: 21_000_000, vidaUtil: 4, valorResidual: 0, cuenta: "1.2.1.04", estado: "ACTIVO" },
  ]);
  return id;
}

export default {
  async render(contenedor, ctx) {
    let sembrar = false;
    vistaABM(contenedor, ctx, {
      titulo: "Empresas",
      subtitulo: "Contribuyentes que administrás. Cada empresa tiene sus propios datos, plan de cuentas y parámetros.",
      tituloRegistro: "empresa",
      ruta: () => "empresas",
      campos,
      anchoModal: "lg",
      ordenar: (a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"),
      accionesExtra: boton("Cargar empresa de ejemplo", { icono: "sparkles", accion: "demo" }),
      columnas: [
        { titulo: "Nombre", campo: "nombre", formato: (v, f) => `<strong>${esc(v)}</strong>${f.id === ctx.empresa?.id ? ` ${insignia("Activa", "acento")}` : ""}` },
        { titulo: "Razón social", campo: "razonSocial" },
        { titulo: "RUC", valor: (f) => formatearRuc(f.ruc, f.dv) },
        { titulo: "Régimen", valor: (f) => [f.contribuyenteIVA !== false ? "IVA" : "", f.regimenIRE && f.regimenIRE !== "NO" ? `IRE ${f.regimenIRE}` : "", f.contribuyenteIRP ? "IRP" : ""].filter(Boolean).join(" · ") },
        { titulo: "Estado", valor: (f) => (f.activo === false ? "Inactiva" : "Activa"), formato: (v) => insignia(v, v === "Activa" ? "ok" : "neutro") },
      ],
      normalizarAntes: async (datos, fila) => {
        const { sembrarPlan, ...resto } = datos;
        resto.razonSocial = resto.razonSocial.toUpperCase();
        if (!fila) resto.parametros = {};
        sembrar = Boolean(sembrarPlan) && !fila;
        return resto;
      },
      despues: async (guardada, fila) => {
        if (sembrar) {
          await sembrarPlanBase(ctx, guardada.id);
          toast("Se cargó el plan de cuentas base.", "info");
        }
        await ctx.recargarEmpresas(fila ? ctx.empresa?.id : guardada.id);
      },
      antesDeEliminar: async (fila) => {
        const ok = await confirmar(`Se eliminará "${fila.nombre}" con TODOS sus comprobantes, asientos, personas y demás datos. Te recomendamos exportar un respaldo antes.`, { titulo: "Eliminar empresa", peligro: true, textoOk: "Entiendo, continuar" });
        if (!ok) return true;
        await eliminarEmpresaCompleta(ctx, fila.id);
        await ctx.recargarEmpresas();
        toast("Empresa eliminada.");
        ctx.refrescar();
        return true;
      },
      alAccion: async (accion, { recargar }) => {
        if (accion !== "demo") return;
        toast("Creando empresa de ejemplo…", "info");
        const id = await sembrarDemo(ctx);
        await ctx.recargarEmpresas(id);
        toast("Empresa de ejemplo lista. Explorá Inicio, Compras y Reportes.");
        await recargar();
      },
    });
  },
};
