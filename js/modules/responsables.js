// Responsables (contadores, representantes legales, auditores…): una sola lista para todas las empresas.
// Cada empresa sólo guarda la referencia (empresa.responsables = [{ profesionalId, funcion, cargo }]),
// así los datos, el registro profesional y la firma se cargan una vez.
import { encabezado, boton, toast, icon, abrirFormulario, pedirMotivo, confirmar, estadoVacio, cargando, insignia } from "../ui.js";
import { esc, formatearRuc, normalizar } from "../utils.js";
import { FUNCIONES_RESPONSABLE } from "../config.js";
import { selectorImagen, obtenerImagen } from "../imagen.js";
import { imprimirDocumento } from "../imprimir.js";

const RUTA = "profesionales";

export const camposProfesional = [
  { tipo: "titulo", etiqueta: "Datos personales" },
  { nombre: "nombre", etiqueta: "Nombre y apellido", requerido: true, ancho: 2, mayusculas: false },
  { nombre: "titulo", etiqueta: "Título (abreviado)", placeholder: "Lic., C.P., Abg." },
  { nombre: "funcion", etiqueta: "Función habitual", tipo: "select", opciones: FUNCIONES_RESPONSABLE, defecto: "contador", requerido: true },
  { nombre: "tipoDocumento", etiqueta: "Documento", tipo: "select", opciones: [{ value: "RUC", label: "RUC" }, { value: "CI", label: "Cédula de identidad" }], defecto: "RUC" },
  { nombre: "documento", etiqueta: "Número", tipo: "ruc", placeholder: "1234567-8" },
  { nombre: "email", etiqueta: "Correo", tipo: "email" },
  { nombre: "telefono", etiqueta: "Teléfono" },
  { tipo: "titulo", etiqueta: "Registro profesional" },
  { nombre: "registro", etiqueta: "Número de registro / matrícula", placeholder: "Ej.: 1234" },
  { nombre: "organismoRegistro", etiqueta: "Organismo", placeholder: "Ej.: Reg. Contadores DNIT, CCPy, CSJ" },
  { nombre: "vencimientoRegistro", etiqueta: "Vencimiento del registro", tipo: "date" },
  { nombre: "mostrarRegistro", tipo: "checkbox", textoCheck: "Mostrar el registro debajo de la firma", defecto: true },
  { nombre: "activo", tipo: "checkbox", textoCheck: "Activo", defecto: true },
];

export async function listarProfesionales(ctx) {
  return (await ctx.db.listar(RUTA)).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"));
}

export function buscarDuplicadoProfesional(lista, datos, idActual) {
  const doc = String(datos.documento || "").trim();
  return lista.find((p) => p.id !== idActual && ((doc && String(p.documento) === doc) || (!doc && normalizar(p.nombre) === normalizar(datos.nombre))));
}

// Pasa los nombres escritos en cada empresa (sistema anterior) a la lista única, sin duplicar.
async function unificarDesdeEmpresas(ctx) {
  let lista = await listarProfesionales(ctx);
  let creados = 0;
  let vinculos = 0;
  for (const e of ctx.estado.empresas) {
    const pendientes = [
      ["representante", e.representante, e.rucRepresentante, e.dvRepresentante],
      ["contador", e.contador, e.rucContador, e.dvContador],
    ].filter(([, nombre]) => nombre && String(nombre).trim());
    if (!pendientes.length) continue;
    const responsables = Array.isArray(e.responsables) ? [...e.responsables] : [];
    for (const [funcion, nombre, doc, dv] of pendientes) {
      let p = buscarDuplicadoProfesional(lista, { documento: doc, nombre });
      if (!p) {
        const datos = { nombre: String(nombre).trim(), funcion, tipoDocumento: "RUC", documento: doc || "", dv: dv ?? null, mostrarRegistro: true, activo: true };
        const id = await ctx.db.guardar(RUTA, datos);
        p = { ...datos, id };
        lista.push(p);
        creados++;
      }
      if (!responsables.some((r) => r.profesionalId === p.id && r.funcion === funcion)) {
        responsables.push({ profesionalId: p.id, funcion });
        vinculos++;
      }
    }
    await ctx.db.guardar("empresas", { responsables, representante: "", rucRepresentante: "", dvRepresentante: null, contador: "", rucContador: "", dvContador: null }, e.id);
  }
  await ctx.recargarEmpresas();
  return { creados, vinculos };
}

export default {
  async render(contenedor, ctx) {
    const puedeEditar = ctx.puede("responsables") || ctx.puede("empresas");
    const legado = ctx.estado.empresas.filter((e) => e.representante || e.contador).length;
    contenedor.innerHTML = `
      ${encabezado("Responsables y firmas", "Contadores, representantes legales y demás firmantes. Se cargan una sola vez y se asignan a cada empresa desde su ficha.",
        `${legado && puedeEditar ? boton(`Unificar desde empresas (${legado})`, { icono: "refresh", accion: "unificar", titulo: "Pasa los nombres escritos en las fichas de empresa a esta lista, sin duplicar" }) : ""}${boton("Imprimir", { icono: "printer", accion: "imprimir" })}${puedeEditar ? boton("Nuevo responsable", { icono: "plus", clase: "btn-primario", accion: "nuevo" }) : ""}`)}
      <div data-lista>${cargando()}</div>`;
    const zona = contenedor.querySelector("[data-lista]");
    let lista = [];

    const empresasDe = (id) => ctx.estado.empresas.filter((e) => (e.responsables || []).some((r) => r.profesionalId === id));
    const etiqueta = (f) => FUNCIONES_RESPONSABLE.find((x) => x.value === f)?.label || f;

    async function cargar() {
      lista = await listarProfesionales(ctx);
      if (!lista.length) {
        zona.innerHTML = `<div class="card">${estadoVacio("Sin responsables", legado ? "Usá «Unificar desde empresas» para traer los nombres que ya están cargados en las empresas." : "Agregá al contador y a los representantes legales para que aparezcan en las impresiones.")}</div>`;
        return;
      }
      zona.innerHTML = `<div class="grid-tarjetas">${lista
        .map((p) => {
          const emps = empresasDe(p.id);
          const vence = p.vencimientoRegistro && p.vencimientoRegistro < new Date().toISOString().slice(0, 10);
          return `
          <div class="card tarjeta-persona ${p.activo === false ? "inactiva" : ""}" data-id="${esc(p.id)}">
            <div class="tarjeta-persona-cab">
              <span class="avatar">${esc(String(p.nombre).split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase())}</span>
              <div><strong>${esc([p.titulo, p.nombre].filter(Boolean).join(" "))}</strong><span class="ayuda">${esc(etiqueta(p.funcion))}${p.documento ? ` · ${p.tipoDocumento === "CI" ? "C.I." : "RUC"} ${esc(p.tipoDocumento === "CI" ? p.documento : formatearRuc(p.documento, p.dv))}` : ""}</span></div>
            </div>
            <div class="tarjeta-persona-datos">
              ${p.registro ? `<span>${icon("shield")} ${esc(p.organismoRegistro || "Registro")} N° ${esc(p.registro)} ${vence ? insignia("Vencido", "error") : ""}</span>` : `<span class="ayuda">${icon("shield")} Sin registro profesional</span>`}
              ${p.email ? `<span>${icon("send")} ${esc(p.email)}</span>` : ""}
              <span>${icon("building")} ${emps.length ? emps.map((e) => esc(e.nombre)).join(", ") : '<span class="ayuda">No asignado a ninguna empresa</span>'}</span>
            </div>
            <div class="firma-mini" data-firma="${esc(p.id)}"></div>
            ${puedeEditar ? `<div class="fila-botones">${boton("Editar", { icono: "edit", accion: `editar:${p.id}` })}${boton("Firma", { icono: "pen", accion: `firma:${p.id}` })}${ctx.puede("eliminar") ? boton("", { icono: "trash", accion: `borrar:${p.id}`, clase: "btn-fantasma", titulo: "Enviar a la papelera" }) : ""}</div>` : ""}
          </div>`;
        })
        .join("")}</div>`;
      for (const p of lista) {
        const caja = zona.querySelector(`[data-firma="${CSS.escape(p.id)}"]`);
        const url = await obtenerImagen(ctx.db, p.firmaId);
        caja.innerHTML = url ? `<img src="${url}" alt="Firma de ${esc(p.nombre)}">` : `<span class="ayuda">${icon("pen")} Sin firma cargada</span>`;
      }
    }

    function editar(p = null) {
      abrirFormulario({
        titulo: p ? "Editar responsable" : "Nuevo responsable",
        campos: camposProfesional,
        valores: p ? { ...p } : {},
        ancho: "lg",
        alGuardar: async (datos) => {
          const dup = buscarDuplicadoProfesional(lista, datos, p?.id);
          if (dup) throw new Error(`Ya existe ${dup.nombre} con ese documento. Editá ese registro en lugar de crear otro.`);
          await ctx.db.guardar(RUTA, datos, p?.id);
          toast("Responsable guardado.");
          await cargar();
        },
      });
    }

    async function firma(p) {
      const { abrirModal } = await import("../ui.js");
      const caja = document.createElement("div");
      abrirModal({ titulo: `Firma de ${p.nombre}`, contenido: caja, acciones: [{ texto: "Listo", clase: "btn-primario" }], alCerrar: cargar });
      caja.insertAdjacentHTML("beforeend", `<p class="ayuda">Subí una foto o escaneo de la firma sobre papel blanco. Se convierte a PNG, se quita el fondo blanco y se recortan los bordes para que se vea limpia sobre la línea de firma.</p><div data-sel></div>`);
      await selectorImagen(caja.querySelector("[data-sel]"), {
        db: ctx.db,
        id: p.firmaId || "",
        tipo: "firma",
        titulo: "Firma",
        quitarFondo: true,
        maxAncho: 600,
        maxAlto: 240,
        alCambiar: async (id) => {
          await ctx.db.guardar(RUTA, { firmaId: id }, p.id);
          p.firmaId = id;
        },
      });
    }

    async function borrar(p) {
      const emps = empresasDe(p.id);
      if (emps.length) return toast(`Está asignado a: ${emps.map((e) => e.nombre).join(", ")}. Quitalo primero de esas empresas.`, "aviso", 7000);
      const motivo = await pedirMotivo(`¿Enviar a ${p.nombre} a la papelera?`);
      if (motivo === null) return;
      await ctx.db.eliminar(RUTA, p.id, p.nombre, motivo);
      toast("Enviado a la papelera.");
      await cargar();
    }

    contenedor.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-accion]");
      if (!b) return;
      const [accion, id] = b.dataset.accion.split(":");
      const p = lista.find((x) => x.id === id);
      try {
        if (accion === "nuevo") editar();
        else if (accion === "editar") editar(p);
        else if (accion === "firma") await firma(p);
        else if (accion === "borrar") await borrar(p);
        else if (accion === "unificar") {
          if (!(await confirmar("Se creará un responsable por cada nombre distinto escrito en las fichas de empresa (sin repetir por documento) y se vinculará a su empresa. Los campos de texto antiguos quedan vacíos."))) return;
          const r = await unificarDesdeEmpresas(ctx);
          toast(`Listo: ${r.creados} responsables nuevos y ${r.vinculos} asignaciones.`);
          ctx.refrescar();
        } else if (accion === "imprimir") {
          const filas = lista.map((p) => `<tr><td>${esc([p.titulo, p.nombre].filter(Boolean).join(" "))}</td><td>${esc(etiqueta(p.funcion))}</td><td class="mono">${esc(p.documento ? (p.tipoDocumento === "CI" ? p.documento : formatearRuc(p.documento, p.dv)) : "")}</td><td>${esc(p.registro ? `${p.organismoRegistro || ""} ${p.registro}` : "")}</td><td>${esc(empresasDe(p.id).map((x) => x.nombre).join(", "))}</td></tr>`).join("");
          imprimirDocumento(ctx, { titulo: "Responsables", empresa: null, tipo: "listado", cuerpo: `<table class="tabla"><thead><tr><th>Nombre</th><th>Función</th><th>Documento</th><th>Registro</th><th>Empresas</th></tr></thead><tbody>${filas}</tbody></table>` });
        }
      } catch (err) {
        toast(err, "error", 7000);
      }
    });
    await cargar();
  },
};
