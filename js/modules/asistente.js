import { encabezado, boton, toast, icon, estadoVacio } from "../ui.js";
import { esc, fmtGs, fmtPeriodo, sumBy, leerArchivoBase64, formatearRuc } from "../utils.js";
import { cargarIATarea, preguntarIA, iaConfigurada } from "../ai.js";
import { IA_PROVEEDORES } from "../config.js";
import { signoComprobante } from "../contabilidad.js";
import { cargarComprobantesPeriodo } from "./comprobantes.js";

const SUGERENCIAS = [
  "Resumime la situación de IVA de este mes y qué debería revisar.",
  "¿Qué proveedores concentran la mayor parte de las compras?",
  "Explicame cómo se liquida el IVA con saldo a favor del mes anterior.",
  "¿Qué comprobantes podrían tener errores de carga para la RG 90?",
  "¿Qué gastos son deducibles para el IRE General?",
];

function markdownSimple(texto) {
  let t = esc(texto);
  t = t.replace(/```([\s\S]*?)```/g, (_, c) => `<pre class="codigo">${c.trim()}</pre>`);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/^#{1,4}\s+(.+)$/gm, "<h4>$1</h4>");
  t = t.replace(/^(?:\s*[-*]\s+.+(?:\n|$))+/gm, (bloque) => `<ul>${bloque.trim().split(/\n/).map((l) => `<li>${l.replace(/^\s*[-*]\s+/, "")}</li>`).join("")}</ul>`);
  t = t.replace(/^(?:\s*\d+\.\s+.+(?:\n|$))+/gm, (bloque) => `<ol>${bloque.trim().split(/\n/).map((l) => `<li>${l.replace(/^\s*\d+\.\s+/, "")}</li>`).join("")}</ol>`);
  t = t.replace(/^\|(.+)\|\s*\n\|[-:| ]+\|\s*\n((?:\|.*\|\s*(?:\n|$))*)/gm, (_, cab, cuerpo) => {
    const celdas = (fila) => fila.split("|").map((x) => x.trim()).filter((x, i, a) => !(i === 0 && x === "") && !(i === a.length - 1 && x === ""));
    return `<table class="tabla tabla-compacta"><thead><tr>${celdas(cab).map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${cuerpo.trim().split(/\n/).map((f) => `<tr>${celdas(f.replace(/^\||\|\s*$/g, "")).map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  });
  return t.replace(/\n{2,}/g, "<br><br>").replace(/\n/g, "<br>");
}

export default {
  async render(contenedor, ctx) {
    const cfg = await cargarIATarea(ctx.db, ctx.usuario, "asistente");
    if (!iaConfigurada(cfg)) {
      contenedor.innerHTML = `${encabezado("Asistente IA", "Consultas contables y tributarias con el contexto de tu empresa.")}
        ${estadoVacio("Conectá un proveedor de IA", "Cargá tu clave de API de Gemini, OpenAI, Claude u otro servicio compatible en Configuración → Inteligencia artificial.", '<a class="btn btn-primario" href="#/configuracion?ia">Configurar IA</a>')}`;
      return;
    }
    const claveHist = `p01:chat:${ctx.empresa.id}`;
    let historial = [];
    try {
      historial = JSON.parse(sessionStorage.getItem(claveHist) || "[]");
    } catch {
      historial = [];
    }
    let adjuntos = [];
    contenedor.innerHTML = `
      ${encabezado("Asistente IA", `${esc(IA_PROVEEDORES[cfg.proveedor]?.nombre || cfg.proveedor)} · <span class="mono">${esc(cfg.modelo)}</span> · contexto: ${esc(ctx.empresa.nombre)}, ${esc(fmtPeriodo(ctx.periodo))}`, boton("Nueva conversación", { icono: "refresh", accion: "limpiar" }))}
      <div class="chat card">
        <div class="chat-mensajes" data-mensajes></div>
        <div class="chat-sugerencias" data-sugerencias>${SUGERENCIAS.map((s) => `<button class="chip">${esc(s)}</button>`).join("")}</div>
        <div class="chat-opciones">
          <label class="switch"><input type="checkbox" data-ctx="comprobantes" checked><span class="switch-pista"></span><span class="switch-texto">Incluir comprobantes del periodo</span></label>
          <label class="switch"><input type="checkbox" data-ctx="saldos"><span class="switch-pista"></span><span class="switch-texto">Incluir saldos pendientes</span></label>
          <span class="chat-adjuntos" data-adjuntos></span>
        </div>
        <form class="chat-entrada" data-form>
          <label class="btn-icon" title="Adjuntar imagen o PDF">${icon("upload")}<input type="file" accept="image/*,application/pdf" multiple hidden data-archivo></label>
          <textarea rows="1" placeholder="Escribí tu consulta… (Enter para enviar, Shift+Enter para salto de línea)" data-texto></textarea>
          <button class="btn btn-primario" type="submit" data-enviar>${icon("send")}<span>Enviar</span></button>
        </form>
      </div>
      <p class="ayuda centrado">La IA puede equivocarse. Verificá los datos importantes con la normativa vigente de la DNIT. Tu clave se usa directamente desde este navegador.</p>`;

    const zonaMsg = contenedor.querySelector("[data-mensajes]");
    const texto = contenedor.querySelector("[data-texto]");
    const enviar = contenedor.querySelector("[data-enviar]");

    const pintar = () => {
      contenedor.querySelector("[data-sugerencias]").style.display = historial.length ? "none" : "";
      zonaMsg.innerHTML = historial.length
        ? historial.map((m) => `<div class="msg msg-${m.rol}"><div class="msg-avatar">${icon(m.rol === "usuario" ? "users" : "sparkles")}</div><div class="msg-burbuja">${m.rol === "usuario" ? esc(m.texto).replace(/\n/g, "<br>") : markdownSimple(m.texto)}${m.adjuntos ? `<div class="msg-adj">${m.adjuntos.map((a) => `<span class="chip">${icon("file")}${esc(a)}</span>`).join("")}</div>` : ""}</div></div>`).join("")
        : `<div class="chat-bienvenida">${icon("sparkles", "grande")}<h3>¿En qué te ayudo hoy?</h3><p>Puedo analizar los comprobantes de ${esc(ctx.empresa.nombre)}, explicar normativa tributaria paraguaya o leer documentos que adjuntes.</p></div>`;
      zonaMsg.scrollTop = zonaMsg.scrollHeight;
    };

    const pintarAdjuntos = () => {
      contenedor.querySelector("[data-adjuntos]").innerHTML = adjuntos.map((a, i) => `<span class="chip">${icon("file")}${esc(a.nombre)}<button type="button" data-quitar="${i}" title="Quitar">${icon("x")}</button></span>`).join("");
      contenedor.querySelectorAll("[data-quitar]").forEach((b) => b.addEventListener("click", () => { adjuntos.splice(Number(b.dataset.quitar), 1); pintarAdjuntos(); }));
    };

    async function contexto() {
      const partes = [
        `Empresa: ${ctx.empresa.razonSocial} (RUC ${formatearRuc(ctx.empresa.ruc, ctx.empresa.dv)}). Régimen: ${ctx.empresa.contribuyenteIVA !== false ? "IVA" : "sin IVA"}, IRE ${ctx.empresa.regimenIRE || "GENERAL"}${ctx.empresa.contribuyenteIRP ? ", IRP" : ""}. Actividad: ${ctx.empresa.actividad || "no indicada"}.`,
        `Periodo de trabajo: ${fmtPeriodo(ctx.periodo)}. Fecha de hoy: ${new Date().toLocaleDateString("es-PY")}.`,
      ];
      if (contenedor.querySelector('[data-ctx="comprobantes"]').checked) {
        const comps = await cargarComprobantesPeriodo(ctx, ctx.periodo);
        const s = (c, k) => (Number(c[k]) || 0) * signoComprobante(c, ctx.config);
        const v = comps.filter((c) => c.tipoOperacion === "venta");
        const k = comps.filter((c) => c.tipoOperacion === "compra");
        partes.push(`Resumen del periodo: ventas ${v.length} comprobantes por ${fmtGs(sumBy(v, (c) => s(c, "total")))} (IVA débito ${fmtGs(sumBy(v, (c) => s(c, "iva10") + s(c, "iva5")))}); compras ${k.length} por ${fmtGs(sumBy(k, (c) => s(c, "total")))} (IVA crédito imputable ${fmtGs(sumBy(k.filter((c) => c.imputaIVA), (c) => s(c, "iva10") + s(c, "iva5")))}).`);
        partes.push(
          "Comprobantes (operación;tipo;fecha;número;timbrado;RUC;razón social;gravada10;iva10;gravada5;iva5;exenta;total;condición;imputa IVA/IRE/IRP):\n" +
            comps.slice(0, 300).map((c) => [c.tipoOperacion, c.tipoComprobante, c.fecha, c.numeroComprobante, c.timbrado, formatearRuc(c.ruc, c.dv), c.razonSocial, c.gravada10, c.iva10, c.gravada5, c.iva5, c.exenta, c.total, c.condicion, `${c.imputaIVA ? "S" : "N"}/${c.imputaIRE ? "S" : "N"}/${c.imputaIRP ? "S" : "N"}`].join(";")).join("\n") +
            (comps.length > 300 ? `\n(${comps.length - 300} comprobantes más no incluidos)` : "")
        );
      }
      if (contenedor.querySelector('[data-ctx="saldos"]').checked) {
        const pend = await ctx.db.listar(ctx.rutaEmpresa("comprobantes"), { donde: [["condicion", "==", "CREDITO"], ["estado", "==", "PENDIENTE"]] });
        partes.push("Saldos pendientes (operación;vencimiento;número;razón social;saldo):\n" + pend.slice(0, 200).map((c) => [c.tipoOperacion, c.vencimiento || c.fecha, c.numeroComprobante, c.razonSocial, c.saldo].join(";")).join("\n"));
      }
      return partes.join("\n\n");
    }

    async function preguntar(pregunta) {
      if (!pregunta.trim() && !adjuntos.length) return;
      const msgUsuario = { rol: "usuario", texto: pregunta.trim() || "Analizá el documento adjunto.", adjuntos: adjuntos.map((a) => a.nombre) };
      historial.push(msgUsuario);
      const archivos = adjuntos;
      adjuntos = [];
      pintarAdjuntos();
      texto.value = "";
      pintar();
      zonaMsg.insertAdjacentHTML("beforeend", `<div class="msg msg-asistente" data-pensando><div class="msg-avatar">${icon("sparkles")}</div><div class="msg-burbuja"><span class="puntos"><i></i><i></i><i></i></span></div></div>`);
      zonaMsg.scrollTop = zonaMsg.scrollHeight;
      enviar.disabled = true;
      try {
        const sistema = `Contexto de datos del sistema contable (usalo para responder; los montos están en guaraníes):\n\n${await contexto()}`;
        const mensajes = historial.slice(-12).map((m, i, arr) => ({ rol: m.rol, texto: m.texto, archivos: i === arr.length - 1 ? archivos : [] }));
        const respuesta = await preguntarIA(cfg, mensajes, { sistema });
        historial.push({ rol: "asistente", texto: respuesta || "(sin respuesta)" });
      } catch (e) {
        historial.push({ rol: "asistente", texto: `⚠️ ${e.message}` });
        toast(e.message, "error", 7000);
      } finally {
        enviar.disabled = false;
        sessionStorage.setItem(claveHist, JSON.stringify(historial.slice(-40)));
        pintar();
        texto.focus();
      }
    }

    contenedor.querySelector("[data-form]").addEventListener("submit", (e) => {
      e.preventDefault();
      preguntar(texto.value);
    });
    texto.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        preguntar(texto.value);
      }
    });
    texto.addEventListener("input", () => {
      texto.style.height = "auto";
      texto.style.height = `${Math.min(texto.scrollHeight, 180)}px`;
    });
    contenedor.querySelectorAll("[data-sugerencias] .chip").forEach((b) => b.addEventListener("click", () => preguntar(b.textContent)));
    contenedor.querySelector("[data-archivo]").addEventListener("change", async (e) => {
      for (const f of e.target.files) {
        if (f.size > 15 * 1024 * 1024) { toast(`${f.name} supera 15 MB.`, "aviso"); continue; }
        adjuntos.push(await leerArchivoBase64(f));
      }
      e.target.value = "";
      pintarAdjuntos();
    });
    contenedor.querySelector('[data-accion="limpiar"]').addEventListener("click", () => {
      historial = [];
      sessionStorage.removeItem(claveHist);
      pintar();
    });
    pintar();
  },
};
