import { encabezado, boton, toast, icon, el, renderCampos, conectarCampos, leerCampos, vistaABM, confirmar, cargando, insignia, opciones } from "../ui.js";
import { esc, compararCuentas, descargarJSON, leerArchivoTexto, fmtFechaHora } from "../utils.js";
import { APP, COLECCIONES_EMPRESA, PARAMETROS_DEFECTO, IA_PROVEEDORES, ACENTOS, RG90_COLUMNAS } from "../config.js";
import { cargarConfigIA, guardarConfigIA, preguntarIA } from "../ai.js";
import { guardarConfigFirebase, borrarConfigFirebase, obtenerConfigFirebase, firebaseConfig, configuracionValida } from "../firebase-config.js";

const PESTANAS = [
  { id: "parametros", texto: "Parámetros", icono: "settings", empresa: true },
  { id: "catalogos", texto: "Catálogos", icono: "list" },
  { id: "rg90", texto: "RG 90", icono: "upload" },
  { id: "ia", texto: "Inteligencia artificial", icono: "sparkles" },
  { id: "apariencia", texto: "Apariencia", icono: "palette" },
  { id: "acceso", texto: "Acceso", icono: "shield" },
  { id: "datos", texto: "Datos y respaldo", icono: "database" },
];

const CUENTAS_PARAM = [
  ["caja", "Caja"], ["banco", "Bancos"], ["clientes", "Clientes (deudores por ventas)"], ["proveedores", "Proveedores"],
  ["ivaCredito10", "IVA crédito fiscal 10%"], ["ivaCredito5", "IVA crédito fiscal 5%"], ["ivaDebito10", "IVA débito fiscal 10%"], ["ivaDebito5", "IVA débito fiscal 5%"],
  ["ventas10", "Ventas gravadas 10%"], ["ventas5", "Ventas gravadas 5%"], ["ventasExentas", "Ventas exentas"], ["compras", "Compras / gasto por defecto"],
  ["depreciacionGasto", "Gasto por depreciación"], ["depreciacionAcumulada", "Depreciación acumulada"], ["resultadoEjercicio", "Resultado del ejercicio"],
];

function editorLista(zona, { titulo, descripcion = "", columnas, filas, alGuardar, nuevo }) {
  let datos = filas.map((f) => ({ ...f }));
  zona.innerHTML = `
    <div class="card">
      <div class="card-cabecera"><div><h3 class="card-titulo">${esc(titulo)}</h3>${descripcion ? `<p class="ayuda">${descripcion}</p>` : ""}</div>
        <div class="fila-botones">${boton("Agregar", { icono: "plus", accion: "agregar" })}${boton("Guardar", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></div>
      <div class="tabla-scroll"><table class="tabla tabla-editable"><thead><tr>${columnas.map((c) => `<th>${esc(c.titulo)}</th>`).join("")}<th></th></tr></thead><tbody></tbody></table></div>
    </div>`;
  const tbody = zona.querySelector("tbody");
  const pintar = () => {
    tbody.innerHTML = datos
      .map(
        (f, i) => `<tr data-i="${i}">${columnas
          .map((c) => {
            const v = f[c.campo];
            if (c.tipo === "checkbox") return `<td><input type="checkbox" data-c="${c.campo}" ${v ? "checked" : ""}></td>`;
            if (c.tipo === "select") return `<td><select data-c="${c.campo}">${opciones(c.opciones, v)}</select></td>`;
            return `<td><input type="${c.tipo || "text"}" data-c="${c.campo}" value="${esc(v ?? "")}" ${c.ancho ? `style="width:${c.ancho}"` : ""} step="any"></td>`;
          })
          .join("")}<td class="acciones"><button class="btn-icon" data-sub="${i}" title="Subir">↑</button><button class="btn-icon peligro" data-quitar="${i}" title="Quitar">${icon("x")}</button></td></tr>`
      )
      .join("");
  };
  tbody.addEventListener("input", (e) => {
    const i = Number(e.target.closest("tr").dataset.i);
    const col = columnas.find((c) => c.campo === e.target.dataset.c);
    datos[i][col.campo] = col.tipo === "checkbox" ? e.target.checked : col.tipo === "number" ? Number(e.target.value) : e.target.value;
  });
  tbody.addEventListener("click", (e) => {
    const q = e.target.closest("[data-quitar]");
    const s = e.target.closest("[data-sub]");
    if (q) { datos.splice(Number(q.dataset.quitar), 1); pintar(); }
    if (s && Number(s.dataset.sub) > 0) { const i = Number(s.dataset.sub); [datos[i - 1], datos[i]] = [datos[i], datos[i - 1]]; pintar(); }
  });
  zona.querySelector('[data-accion="agregar"]').addEventListener("click", () => { datos.push(nuevo()); pintar(); tbody.querySelector("tr:last-child input")?.focus(); });
  zona.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
    try {
      tbody.querySelectorAll("[data-c]").forEach((inp) => {
        const i = Number(inp.closest("tr").dataset.i);
        const col = columnas.find((c) => c.campo === inp.dataset.c);
        datos[i][col.campo] = col.tipo === "checkbox" ? inp.checked : col.tipo === "number" ? Number(inp.value) : inp.value.trim();
      });
      await alGuardar(datos);
      toast("Cambios guardados.");
    } catch (e) {
      toast(e, "error");
    }
  });
  pintar();
}

export default {
  async render(contenedor, ctx) {
    const pedido = location.hash.includes("?") ? location.hash.split("?")[1] : "";
    let pestana = PESTANAS.some((p) => p.id === pedido) ? pedido : sessionStorage.getItem("p01:config") || (ctx.empresa ? "parametros" : "apariencia");
    contenedor.innerHTML = `
      ${encabezado("Configuración", "Todo lo ajustable del sistema: parámetros contables, catálogos, RG 90, IA, apariencia, accesos y respaldos.")}
      <div class="tabs tabs-scroll">${PESTANAS.map((p) => `<button class="tab" data-tab="${p.id}">${icon(p.icono)}<span>${esc(p.texto)}</span></button>`).join("")}</div>
      <div data-zona></div>`;
    const zona = contenedor.querySelector("[data-zona]");

    const vistas = {
      async parametros() {
        if (!ctx.empresa) return (zona.innerHTML = `<div class="card"><p>Creá o seleccioná una empresa para configurar sus parámetros.</p></div>`);
        const p = ctx.params;
        const cuentas = (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta));
        const optsCuentas = cuentas.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` }));
        const campos = [
          { tipo: "titulo", etiqueta: `Generales · ${ctx.empresa.nombre}` },
          { nombre: "monedaBase", etiqueta: "Moneda base", tipo: "select", requerido: true, opciones: ctx.config.monedas.map((m) => ({ value: m.codigo, label: m.nombre })) },
          { nombre: "diasAvisoTimbrado", etiqueta: "Avisar vencimiento de timbrado (días antes)", tipo: "numero", min: 0 },
          { nombre: "asientoAutomatico", tipo: "checkbox", textoCheck: "Generar asientos automáticos desde comprobantes y pagos" },
          { nombre: "auditoria", tipo: "checkbox", textoCheck: "Registrar auditoría de altas, cambios y bajas" },
          { nombre: "prorrateoPrimerAnio", tipo: "checkbox", textoCheck: "Prorratear depreciación por meses el primer año" },
          { tipo: "titulo", etiqueta: "Cuentas contables para asientos automáticos" },
          ...CUENTAS_PARAM.map(([k, label]) => ({ nombre: `cuenta_${k}`, etiqueta: label, tipo: "select", opciones: optsCuentas, vacio: "— Sin asignar —" })),
          { tipo: "titulo", etiqueta: "Grupos del plan para estados contables (separá varios con coma, ej.: 5,10,11)" },
          { nombre: "pre_activo", etiqueta: "Activo" },
          { nombre: "pre_pasivo", etiqueta: "Pasivo" },
          { nombre: "pre_patrimonio", etiqueta: "Patrimonio neto" },
          { nombre: "pre_ingresos", etiqueta: "Ingresos" },
          { nombre: "pre_egresos", etiqueta: "Egresos" },
        ];
        const valores = { ...p };
        for (const [k] of CUENTAS_PARAM) valores[`cuenta_${k}`] = p.cuentas[k];
        for (const k of Object.keys(p.prefijos)) valores[`pre_${k}`] = p.prefijos[k];
        const form = el(`<form class="card form-grid" novalidate>${renderCampos(campos, valores)}<div class="span-full fila-botones fin">${boton("Restablecer valores por defecto", { accion: "reset" })}${boton("Guardar parámetros", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></form>`);
        zona.innerHTML = "";
        zona.appendChild(form);
        conectarCampos(form);
        if (!cuentas.length) form.insertAdjacentHTML("afterbegin", `<div class="alerta alerta-aviso span-full">${icon("alert")}<span>Esta empresa no tiene plan de cuentas. <a href="#/cuentas">Cargalo acá</a> para poder asignar las cuentas.</span></div>`);
        form.addEventListener("submit", (e) => e.preventDefault());
        form.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            const d = leerCampos(form, campos);
            const nuevo = { monedaBase: d.monedaBase, diasAvisoTimbrado: Number(d.diasAvisoTimbrado) || 0, asientoAutomatico: d.asientoAutomatico, auditoria: d.auditoria, prorrateoPrimerAnio: d.prorrateoPrimerAnio, cuentas: {}, prefijos: {} };
            for (const [k] of CUENTAS_PARAM) nuevo.cuentas[k] = d[`cuenta_${k}`] || "";
            for (const k of Object.keys(p.prefijos)) nuevo.prefijos[k] = d[`pre_${k}`] || PARAMETROS_DEFECTO.prefijos[k];
            await ctx.guardarParametros(nuevo);
            toast("Parámetros guardados.");
          } catch (e) {
            toast(e, "error");
          }
        });
        form.querySelector('[data-accion="reset"]').addEventListener("click", async () => {
          if (!(await confirmar("¿Restablecer los parámetros de esta empresa a los valores por defecto?"))) return;
          await ctx.db.escribirDoc(`empresas/${ctx.empresa.id}`, { parametros: {} });
          await ctx.recargarEmpresas(ctx.empresa.id);
          toast("Parámetros restablecidos.");
          vistas.parametros();
        });
      },

      async catalogos() {
        const sub = sessionStorage.getItem("p01:catalogo") || (ctx.empresa ? "conceptos" : "tipos");
        const opcionesSub = [
          ...(ctx.empresa ? [{ id: "conceptos", texto: "Conceptos contables" }, { id: "sucursales", texto: "Sucursales" }, { id: "centros", texto: "Centros de costo" }] : []),
          { id: "tipos", texto: "Tipos de comprobante" },
          { id: "identificacion", texto: "Tipos de identificación" },
          { id: "monedas", texto: "Monedas" },
          { id: "impuestos", texto: "Tasas de IVA" },
          { id: "revaluo", texto: "Coeficientes de revalúo" },
        ];
        zona.innerHTML = `<div class="subtabs">${opcionesSub.map((o) => `<button class="chip ${o.id === sub ? "activo" : ""}" data-sub="${o.id}">${esc(o.texto)}</button>`).join("")}</div><div data-sub-zona></div>`;
        zona.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => { sessionStorage.setItem("p01:catalogo", b.dataset.sub); vistas.catalogos(); }));
        const z = zona.querySelector("[data-sub-zona]");
        const cuentas = ctx.empresa ? (await ctx.db.listar(ctx.rutaEmpresa("cuentas"))).filter((c) => c.asentable).sort((a, b) => compararCuentas(a.cuenta, b.cuenta)) : [];
        const optsCuentas = cuentas.map((c) => ({ value: c.cuenta, label: `${c.cuenta} · ${c.descripcion}` }));
        switch (sub) {
          case "conceptos":
            return vistaABM(z, ctx, {
              titulo: "Conceptos contables",
              subtitulo: "Definen la cuenta contable y las imputaciones por defecto al cargar compras y ventas.",
              tituloRegistro: "concepto",
              ruta: () => ctx.rutaEmpresa("conceptos"),
              campos: [
                { nombre: "nombre", etiqueta: "Nombre", requerido: true, ancho: 2 },
                { nombre: "operacion", etiqueta: "Aplica a", tipo: "select", opciones: [{ value: "compra", label: "Compras" }, { value: "venta", label: "Ventas" }, { value: "ambos", label: "Ambos" }], defecto: "compra" },
                { nombre: "cuenta", etiqueta: "Cuenta contable", tipo: "select", opciones: optsCuentas, vacio: "— Según parámetros —", ancho: 2 },
                { nombre: "imputaIVA", tipo: "checkbox", textoCheck: "Imputa IVA", defecto: true },
                { nombre: "imputaIRE", tipo: "checkbox", textoCheck: "Imputa IRE", defecto: true },
                { nombre: "imputaIRP", tipo: "checkbox", textoCheck: "Imputa IRP", defecto: false },
                { nombre: "activo", tipo: "checkbox", textoCheck: "Activo", defecto: true },
              ],
              ordenar: (a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"),
              columnas: [
                { titulo: "Concepto", campo: "nombre", formato: (v) => `<strong>${esc(v)}</strong>` },
                { titulo: "Aplica a", campo: "operacion" },
                { titulo: "Cuenta", campo: "cuenta", clase: "mono" },
                { titulo: "Imputa", valor: (c) => [c.imputaIVA && "IVA", c.imputaIRE && "IRE", c.imputaIRP && "IRP"].filter(Boolean).join(" · ") },
              ],
            });
          case "sucursales":
          case "centros":
            return vistaABM(z, ctx, {
              titulo: sub === "centros" ? "Centros de costo" : "Sucursales",
              tituloRegistro: sub === "centros" ? "centro de costo" : "sucursal",
              ruta: () => ctx.rutaEmpresa(sub),
              campos: [
                { nombre: "codigo", etiqueta: "Código", requerido: true },
                { nombre: "nombre", etiqueta: "Nombre", requerido: true, ancho: 2 },
                { nombre: "activo", tipo: "checkbox", textoCheck: "Activo", defecto: true },
              ],
              ordenar: (a, b) => String(a.codigo).localeCompare(String(b.codigo), "es", { numeric: true }),
              columnas: [
                { titulo: "Código", campo: "codigo", clase: "mono" },
                { titulo: "Nombre", campo: "nombre" },
                { titulo: "Estado", valor: (f) => (f.activo === false ? "Inactivo" : "Activo"), formato: (v) => insignia(v, v === "Activo" ? "ok" : "neutro") },
              ],
            });
          case "tipos":
            return editorLista(z, {
              titulo: "Tipos de comprobante",
              descripcion: "El código SET se usa en el archivo RG 90. Signo −1 resta en los totales (notas de crédito). Verificá los códigos vigentes en la DNIT.",
              columnas: [
                { campo: "codigo", titulo: "Código interno" },
                { campo: "nombre", titulo: "Nombre" },
                { campo: "codigoSet", titulo: "Código SET", ancho: "80px" },
                { campo: "operacion", titulo: "Operación", tipo: "select", opciones: [{ value: "ambos", label: "Ambos" }, { value: "compra", label: "Compra" }, { value: "venta", label: "Venta" }] },
                { campo: "signo", titulo: "Signo", tipo: "number", ancho: "70px" },
                { campo: "activo", titulo: "Activo", tipo: "checkbox" },
              ],
              filas: ctx.config.tiposComprobante,
              nuevo: () => ({ codigo: "", nombre: "", codigoSet: "", operacion: "ambos", signo: 1, activo: true }),
              alGuardar: (filas) => {
                if (filas.some((f) => !f.codigo || !f.nombre)) throw new Error("Cada tipo necesita código y nombre.");
                return ctx.guardarConfigGeneral({ tiposComprobante: filas.map((f) => ({ ...f, codigo: f.codigo.toUpperCase().replace(/\s+/g, "_") })) });
              },
            });
          case "identificacion":
            return editorLista(z, {
              titulo: "Tipos de identificación",
              descripcion: "Códigos del tipo de documento del comprador/vendedor para la RG 90.",
              columnas: [{ campo: "codigo", titulo: "Código", ancho: "90px" }, { campo: "nombre", titulo: "Nombre" }],
              filas: ctx.config.tiposIdentificacion,
              nuevo: () => ({ codigo: "", nombre: "" }),
              alGuardar: (filas) => ctx.guardarConfigGeneral({ tiposIdentificacion: filas.filter((f) => f.codigo) }),
            });
          case "monedas":
            return editorLista(z, {
              titulo: "Monedas",
              columnas: [{ campo: "codigo", titulo: "Código ISO", ancho: "90px" }, { campo: "nombre", titulo: "Nombre" }, { campo: "simbolo", titulo: "Símbolo", ancho: "80px" }, { campo: "decimales", titulo: "Decimales", tipo: "number", ancho: "80px" }],
              filas: ctx.config.monedas,
              nuevo: () => ({ codigo: "", nombre: "", simbolo: "", decimales: 2 }),
              alGuardar: (filas) => {
                if (!filas.some((f) => f.codigo === "PYG")) throw new Error("El guaraní (PYG) es obligatorio.");
                return ctx.guardarConfigGeneral({ monedas: filas.filter((f) => f.codigo) });
              },
            });
          case "impuestos": {
            const campos = [
              { nombre: "tasaGeneral", etiqueta: "Tasa general de IVA (%)", tipo: "numero", min: 0, requerido: true },
              { nombre: "tasaReducida", etiqueta: "Tasa reducida de IVA (%)", tipo: "numero", min: 0, requerido: true },
            ];
            const form = el(`<form class="card form-grid" novalidate><p class="span-full ayuda">El IVA se calcula sobre montos con IVA incluido: IVA = monto × tasa ÷ (100 + tasa). Con 10% equivale a ÷11 y con 5% a ÷21.</p>${renderCampos(campos, ctx.config.impuestos)}<div class="span-full fila-botones fin">${boton("Guardar", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></form>`);
            z.innerHTML = "";
            z.appendChild(form);
            form.querySelector('[data-accion="guardar"]').addEventListener("click", async (e) => {
              e.preventDefault();
              try {
                await ctx.guardarConfigGeneral({ impuestos: leerCampos(form, campos) });
                toast("Tasas guardadas.");
              } catch (err) {
                toast(err, "error");
              }
            });
            return;
          }
          case "revaluo":
            return editorLista(z, {
              titulo: "Coeficientes de revalúo por ejercicio",
              descripcion: "Coeficiente que publica la DNIT para revaluar bienes del activo fijo al cierre de cada ejercicio (1 = sin revalúo).",
              columnas: [{ campo: "anio", titulo: "Ejercicio", tipo: "number", ancho: "100px" }, { campo: "coeficiente", titulo: "Coeficiente", tipo: "number", ancho: "120px" }, { campo: "obs", titulo: "Observación" }],
              filas: ctx.config.coeficientesRevaluo || [],
              nuevo: () => ({ anio: new Date().getFullYear(), coeficiente: 1, obs: "" }),
              alGuardar: (filas) => ctx.guardarConfigGeneral({ coeficientesRevaluo: filas.filter((f) => f.anio).sort((a, b) => a.anio - b.anio) }),
            });
        }
      },

      async rg90() {
        const rg = ctx.config.rg90;
        const campos = [
          { nombre: "separador", etiqueta: "Separador", tipo: "select", requerido: true, opciones: [{ value: ";", label: "Punto y coma (;)" }, { value: ",", label: "Coma (,)" }, { value: "\t", label: "Tabulación" }, { value: "|", label: "Barra vertical (|)" }] },
          { nombre: "nombreArchivo", etiqueta: "Nombre del archivo", ayuda: "Variables: {RUC} {DV} {MM} {AAAA}", ancho: 2 },
          { nombre: "codigoVenta", etiqueta: "Código tipo de registro: ventas" },
          { nombre: "codigoCompra", etiqueta: "Código tipo de registro: compras" },
          { nombre: "codigoContado", etiqueta: "Código condición contado" },
          { nombre: "codigoCredito", etiqueta: "Código condición crédito" },
          { nombre: "encabezado", tipo: "checkbox", textoCheck: "Incluir fila de títulos" },
          { nombre: "comprimirZip", tipo: "checkbox", textoCheck: "Comprimir en ZIP" },
        ];
        zona.innerHTML = `<form class="card form-grid" novalidate data-form><h3 class="card-titulo span-full">Formato del archivo</h3>${renderCampos(campos, rg)}<div class="span-full fila-botones fin">${boton("Guardar formato", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div></form><div data-columnas></div>`;
        const form = zona.querySelector("[data-form]");
        form.querySelector('[data-accion="guardar"]').addEventListener("click", async (e) => {
          e.preventDefault();
          try {
            await ctx.guardarConfigGeneral({ rg90: { ...ctx.config.rg90, ...leerCampos(form, campos) } });
            toast("Formato RG 90 guardado.");
          } catch (err) {
            toast(err, "error");
          }
        });
        const camposDisponibles = [...RG90_COLUMNAS.map((c) => ({ value: c.campo, label: c.campo })), { value: "dv", label: "dv" }];
        editorLista(zona.querySelector("[data-columnas]"), {
          titulo: "Columnas del archivo (en orden)",
          descripcion: "Ordená, agregá o quitá columnas para que coincidan con la especificación vigente de la DNIT.",
          columnas: [{ campo: "campo", titulo: "Dato", tipo: "select", opciones: camposDisponibles }, { campo: "titulo", titulo: "Título" }],
          filas: rg.columnas,
          nuevo: () => ({ campo: "razonSocial", titulo: "" }),
          alGuardar: (filas) => ctx.guardarConfigGeneral({ rg90: { ...ctx.config.rg90, columnas: filas } }),
        });
      },

      async ia() {
        const cfg = await cargarConfigIA(ctx.db, ctx.usuario);
        const prov = IA_PROVEEDORES[cfg.proveedor] || IA_PROVEEDORES.gemini;
        const campos = [
          { nombre: "proveedor", etiqueta: "Proveedor", tipo: "select", requerido: true, opciones: Object.entries(IA_PROVEEDORES).map(([k, v]) => ({ value: k, label: v.nombre })) },
          { nombre: "modelo", etiqueta: "Modelo", tipo: "datalist", requerido: true, opciones: prov.modelos.map((m) => ({ value: m, label: m })) },
          { nombre: "apiKey", etiqueta: "Clave de API", tipo: "password", ancho: 2, placeholder: "Pegá aquí tu clave", ayuda: prov.ayuda },
          { nombre: "endpoint", etiqueta: "URL base (opcional)", ancho: 2, placeholder: prov.endpoint, ayuda: "Dejalo vacío para usar la URL oficial del proveedor." },
          { nombre: "temperatura", etiqueta: "Creatividad (0 = precisa, 1 = creativa)", tipo: "numero", min: 0, max: 1, paso: 0.1 },
          { nombre: "guardarEn", etiqueta: "Guardar la clave en", tipo: "select", opciones: [{ value: "navegador", label: "Sólo este navegador (recomendado)" }, ...(ctx.db.modo === "firebase" ? [{ value: "cuenta", label: "Mi cuenta (privado, sincronizado)" }] : [])] },
          { nombre: "instrucciones", etiqueta: "Instrucciones del asistente", tipo: "textarea", filas: 4, ancho: "full" },
        ];
        zona.innerHTML = "";
        const form = el(`<form class="card form-grid" novalidate>
          <div class="span-full alerta alerta-info">${icon("key")}<span>La clave se usa directamente desde tu navegador hacia el proveedor elegido; nunca se publica en GitHub. Con “Mi cuenta” se guarda en Firestore en una ruta que sólo tu usuario puede leer.</span></div>
          ${renderCampos(campos, cfg)}
          <div class="span-full fila-botones fin">${boton("Probar conexión", { icono: "sparkles", accion: "probar" })}${boton("Guardar", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div>
          <div class="span-full" data-resultado></div>
        </form>`);
        zona.appendChild(form);
        conectarCampos(form);
        const apiInput = form.querySelector('[name="apiKey"]');
        const envoltura = el('<div class="con-boton"></div>');
        apiInput.before(envoltura);
        envoltura.appendChild(apiInput);
        envoltura.insertAdjacentHTML("beforeend", `<button type="button" class="btn-icon ver-clave" title="Mostrar u ocultar">${icon("eye")}</button>`);
        form.querySelector(".ver-clave").addEventListener("click", () => (apiInput.type = apiInput.type === "password" ? "text" : "password"));
        form.querySelector('[name="proveedor"]').addEventListener("change", (e) => {
          const p = IA_PROVEEDORES[e.target.value];
          form.querySelector('[name="modelo"]').value = p.modelos[0] || "";
          form.querySelector("#dl_modelo").innerHTML = p.modelos.map((m) => `<option value="${esc(m)}"></option>`).join("");
          form.querySelector('[name="endpoint"]').placeholder = p.endpoint;
          const ayuda = form.querySelector('[name="apiKey"]').closest(".campo").querySelector(".ayuda");
          if (ayuda) ayuda.textContent = p.ayuda;
        });
        const leer = () => ({ ...cfg, ...leerCampos(form, campos), temperatura: Number(form.querySelector('[name="temperatura"]').value) || 0 });
        form.addEventListener("submit", (e) => e.preventDefault());
        form.querySelector('[data-accion="guardar"]').addEventListener("click", async () => {
          try {
            await guardarConfigIA(ctx.db, ctx.usuario, leer());
            toast("Configuración de IA guardada.");
          } catch (e) {
            toast(e, "error");
          }
        });
        form.querySelector('[data-accion="probar"]').addEventListener("click", async (e) => {
          const res = form.querySelector("[data-resultado]");
          e.currentTarget.disabled = true;
          res.innerHTML = cargando("Consultando al proveedor…");
          try {
            const r = await preguntarIA(leer(), [{ rol: "usuario", texto: "Respondé sólo con: Conexión correcta. Luego, en una línea, decí qué modelo sos." }]);
            res.innerHTML = `<div class="alerta alerta-ok">${icon("check")}<span>${esc(r.slice(0, 300))}</span></div>`;
          } catch (err) {
            res.innerHTML = `<div class="alerta alerta-error">${icon("alert")}<span>${esc(err.message)}</span></div>`;
          } finally {
            e.currentTarget.disabled = false;
          }
        });
      },

      async apariencia() {
        const a = ctx.estado.apariencia;
        zona.innerHTML = `
          <div class="card form-grid">
            <div class="campo"><label>Tema</label><select data-ap="tema">${opciones([{ value: "auto", label: "Automático (según el sistema)" }, { value: "claro", label: "Claro" }, { value: "oscuro", label: "Oscuro" }], a.tema)}</select></div>
            <div class="campo"><label>Densidad de tablas</label><select data-ap="densidad">${opciones([{ value: "normal", label: "Normal" }, { value: "compacta", label: "Compacta" }, { value: "comoda", label: "Cómoda" }], a.densidad)}</select></div>
            <div class="campo span-2"><label>Nombre de la aplicación</label><input data-ap="nombreApp" value="${esc(a.nombreApp)}"></div>
            <div class="campo span-full"><label>Color de acento</label>
              <div class="muestras">${ACENTOS.map((c) => `<button class="muestra ${c === a.acento ? "activa" : ""}" style="--c:${c}" data-color="${c}" title="${c}"></button>`).join("")}<label class="muestra muestra-libre" title="Elegir otro color"><input type="color" value="${esc(a.acento)}" data-color-libre>${icon("palette")}</label></div>
            </div>
            <p class="span-full ayuda">La apariencia se guarda en este navegador para tu usuario.</p>
          </div>`;
        zona.querySelectorAll("[data-ap]").forEach((i) => i.addEventListener("change", () => ctx.setApariencia({ [i.dataset.ap]: i.value })));
        zona.querySelector('[data-ap="nombreApp"]').addEventListener("input", (e) => ctx.setApariencia({ nombreApp: e.target.value || APP.nombre }));
        const marcar = (c) => zona.querySelectorAll(".muestra").forEach((m) => m.classList.toggle("activa", m.dataset.color === c));
        zona.querySelectorAll("[data-color]").forEach((b) => b.addEventListener("click", () => { ctx.setApariencia({ acento: b.dataset.color }); marcar(b.dataset.color); }));
        zona.querySelector("[data-color-libre]").addEventListener("input", (e) => { ctx.setApariencia({ acento: e.target.value }); marcar(e.target.value); });
      },

      async acceso() {
        if (ctx.db.modo === "local") {
          zona.innerHTML = `<div class="card"><div class="alerta alerta-info">${icon("info")}<span>En modo local no hay control de acceso: los datos sólo existen en este navegador. Conectá Firebase en “Datos y respaldo” para trabajar en la nube con usuarios autorizados.</span></div></div>`;
          return;
        }
        const acceso = ctx.estado.acceso || {};
        zona.innerHTML = `
          <div class="card form-grid">
            ${ctx.esAdmin ? "" : `<div class="span-full alerta alerta-aviso">${icon("shield")}<span>Sólo un administrador puede modificar los accesos.</span></div>`}
            <div class="campo span-2"><label>Correos autorizados (uno por línea)</label><textarea rows="8" data-emails ${ctx.esAdmin ? "" : "readonly"}>${esc((acceso.emails || []).join("\n"))}</textarea><small class="ayuda">Pueden ingresar y trabajar con todas las empresas.</small></div>
            <div class="campo span-2"><label>Administradores (uno por línea)</label><textarea rows="8" data-admins ${ctx.esAdmin ? "" : "readonly"}>${esc((acceso.admins || []).join("\n"))}</textarea><small class="ayuda">Además pueden modificar accesos y la configuración general.</small></div>
            <div class="span-full alerta alerta-info">${icon("info")}<span>El primer administrador se define en <code>firestore.rules</code> (función <code>esAdminFijo</code>). Tu usuario actual: <strong>${esc(ctx.usuario.email)}</strong>.</span></div>
            ${ctx.esAdmin ? `<div class="span-full fila-botones fin">${boton("Guardar accesos", { icono: "check", clase: "btn-primario", accion: "guardar" })}</div>` : ""}
          </div>`;
        zona.querySelector('[data-accion="guardar"]')?.addEventListener("click", async () => {
          const lista = (sel) => [...new Set(zona.querySelector(sel).value.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@")))];
          const doc = { emails: lista("[data-emails]"), admins: lista("[data-admins]") };
          if (!doc.admins.length) doc.admins = [ctx.usuario.email];
          for (const a of doc.admins) if (!doc.emails.includes(a)) doc.emails.push(a);
          try {
            await ctx.db.reemplazarDoc("config/acceso", doc);
            ctx.estado.acceso = doc;
            toast("Accesos guardados.");
            vistas.acceso();
          } catch (e) {
            toast(e, "error", 7000);
          }
        });
      },

      async datos() {
        const cfgFb = obtenerConfigFirebase();
        const fijo = configuracionValida(firebaseConfig);
        zona.innerHTML = `
          <div class="grid-2">
            <div class="card">
              <h3 class="card-titulo">${icon("download")} Respaldo</h3>
              <p>Descargá un archivo JSON con todos los datos para guardarlo o migrarlo (por ejemplo de modo local a Firebase).</p>
              <div class="fila-botones">${ctx.empresa ? boton("Respaldar empresa actual", { icono: "building", accion: "exp-actual" }) : ""}${boton("Respaldar todas las empresas", { icono: "database", clase: "btn-primario", accion: "exp-todas" })}</div>
              <h3 class="card-titulo mt">${icon("upload")} Restaurar</h3>
              <p>Importa un respaldo JSON. Los registros con el mismo identificador se sobrescriben.</p>
              <input type="file" accept=".json" data-arch-restaurar>
              <div class="fila-botones">${boton("Restaurar respaldo", { icono: "upload", accion: "restaurar" })}</div>
            </div>
            <div class="card">
              <h3 class="card-titulo">${icon("database")} Conexión</h3>
              <p>Modo actual: ${ctx.db.modo === "firebase" ? insignia("Firebase · Firestore", "ok") : insignia("Local (este navegador)", "aviso")}</p>
              ${cfgFb ? `<p class="ayuda">Proyecto: <code>${esc(cfgFb.projectId)}</code>${fijo ? " (definido en js/firebase-config.js)" : " (guardado en este navegador)"}</p>` : ""}
              <div class="campo"><label>Configuración de Firebase (firebaseConfig)</label><textarea rows="6" data-fb placeholder='{ "apiKey": "...", "projectId": "proyect01-e3f88", "appId": "..." }'></textarea></div>
              <div class="fila-botones">
                ${boton("Guardar y usar Firebase", { icono: "check", clase: "btn-primario", accion: "fb" })}
                ${ctx.db.modo === "firebase" ? boton("Cambiar a modo local", { icono: "box", accion: "local" }) : cfgFb ? boton("Usar Firebase", { icono: "database", accion: "usar-fb" }) : ""}
                ${!fijo && cfgFb ? boton("Olvidar configuración", { icono: "trash", accion: "olvidar" }) : ""}
              </div>
              <h3 class="card-titulo mt">${icon("refresh")} Mantenimiento</h3>
              <div class="fila-botones">${boton("Limpiar caché", { icono: "refresh", accion: "cache" })}</div>
              <p class="ayuda">Versión ${APP.version}.</p>
            </div>
          </div>`;
        const on = (accion, fn) => zona.querySelector(`[data-accion="${accion}"]`)?.addEventListener("click", async () => { try { await fn(); } catch (e) { toast(e, "error", 7000); } });
        const respaldar = async (empresas) => {
          toast("Preparando respaldo…", "info");
          const salida = { app: APP.nombre, version: APP.version, fecha: new Date().toISOString(), config: { general: await ctx.db.leerDoc("config/general") }, empresas: [] };
          for (const e of empresas) {
            const colecciones = {};
            for (const col of COLECCIONES_EMPRESA) colecciones[col] = await ctx.db.listar(`empresas/${e.id}/${col}`, { fresco: true });
            salida.empresas.push({ empresa: e, colecciones });
          }
          descargarJSON(`respaldo_${empresas.length === 1 ? empresas[0].ruc : "todas"}_${new Date().toISOString().slice(0, 10)}.json`, salida);
          toast("Respaldo descargado.");
        };
        on("exp-actual", () => respaldar([ctx.empresa]));
        on("exp-todas", () => respaldar(ctx.estado.empresas));
        on("restaurar", async () => {
          const archivo = zona.querySelector("[data-arch-restaurar]").files[0];
          if (!archivo) throw new Error("Elegí un archivo de respaldo.");
          const datos = JSON.parse(await leerArchivoTexto(archivo));
          if (!Array.isArray(datos.empresas)) throw new Error("El archivo no es un respaldo válido.");
          const total = datos.empresas.reduce((n, e) => n + Object.values(e.colecciones || {}).reduce((m, l) => m + l.length, 0), 0);
          if (!(await confirmar(`Se restaurarán ${datos.empresas.length} empresa(s) con ${total} registros (respaldo del ${fmtFechaHora(datos.fecha)}).`, { textoOk: "Restaurar" }))) return;
          if (datos.config?.general && ctx.esAdmin) {
            const { id, ...g } = datos.config.general;
            await ctx.db.reemplazarDoc("config/general", g);
          }
          for (const { empresa, colecciones } of datos.empresas) {
            const { id, ...e } = empresa;
            await ctx.db.guardarLote("empresas", [{ id, ...e }]);
            for (const [col, lista] of Object.entries(colecciones || {})) if (lista.length) await ctx.db.guardarLote(`empresas/${id}/${col}`, lista);
          }
          toast("Respaldo restaurado. Recargando…");
          setTimeout(() => location.reload(), 1200);
        });
        on("fb", async () => {
          guardarConfigFirebase(zona.querySelector("[data-fb]").value);
          if (!(await confirmar("Se cambiará a Firebase y la aplicación se recargará. Si tenías datos en modo local, exportá antes un respaldo para restaurarlo en la nube."))) return;
          ctx.cambiarModo("firebase");
        });
        on("usar-fb", () => ctx.cambiarModo("firebase"));
        on("local", async () => { if (await confirmar("¿Cambiar a modo local? Verás los datos guardados en este navegador.")) ctx.cambiarModo("local"); });
        on("olvidar", async () => { if (await confirmar("¿Olvidar la configuración de Firebase guardada en este navegador?")) { borrarConfigFirebase(); ctx.cambiarModo("local"); } });
        on("cache", () => { ctx.db.limpiarCache(); toast("Caché limpiada."); });
      },
    };

    async function pintar() {
      contenedor.querySelectorAll(".tab").forEach((t) => t.classList.toggle("activo", t.dataset.tab === pestana));
      zona.innerHTML = cargando();
      try {
        await vistas[pestana]();
      } catch (e) {
        zona.innerHTML = `<div class="card"><div class="alerta alerta-error">${icon("alert")}<span>${esc(e.message)}</span></div></div>`;
      }
    }
    contenedor.querySelectorAll(".tab").forEach((t) =>
      t.addEventListener("click", () => {
        pestana = t.dataset.tab;
        sessionStorage.setItem("p01:config", pestana);
        pintar();
      })
    );
    await pintar();
  },
};
