import { IA_DEFECTO, IA_PROVEEDORES } from "./config.js";

const CLAVE_LOCAL = "p01:ia";

export async function cargarConfigIA(db, usuario) {
  let local = {};
  try {
    local = JSON.parse(localStorage.getItem(CLAVE_LOCAL) || "{}");
  } catch {
    local = {};
  }
  if (local.guardarEn === "cuenta" && db.modo === "firebase" && usuario?.uid) {
    try {
      const remoto = await db.leerDoc(`usuarios/${usuario.uid}/privado/ia`);
      if (remoto) return { ...IA_DEFECTO, ...remoto, guardarEn: "cuenta" };
    } catch {
      /* si falla la lectura remota se usa la copia local */
    }
  }
  return { ...IA_DEFECTO, ...local };
}

export async function guardarConfigIA(db, usuario, cfg) {
  const limpio = { ...IA_DEFECTO, ...cfg };
  if (limpio.guardarEn === "cuenta" && db.modo === "firebase" && usuario?.uid) {
    const { createdAt, updatedAt, createdBy, updatedBy, id, ...doc } = limpio;
    await db.reemplazarDoc(`usuarios/${usuario.uid}/privado/ia`, doc);
    localStorage.setItem(CLAVE_LOCAL, JSON.stringify({ ...doc, apiKey: "" }));
  } else {
    localStorage.setItem(CLAVE_LOCAL, JSON.stringify(limpio));
  }
  return limpio;
}

export function iaConfigurada(cfg) {
  return Boolean(cfg?.apiKey || (cfg?.proveedor === "compatible" && cfg?.endpoint));
}

function endpointDe(cfg) {
  return (cfg.endpoint || IA_PROVEEDORES[cfg.proveedor]?.endpoint || "").replace(/\/+$/, "");
}

async function leerError(resp) {
  let detalle = "";
  try {
    const j = await resp.json();
    detalle = j?.error?.message || j?.message || JSON.stringify(j).slice(0, 300);
  } catch {
    detalle = resp.statusText;
  }
  if (resp.status === 401 || resp.status === 403) return `Clave de API inválida o sin permisos (${resp.status}). ${detalle}`;
  if (resp.status === 429) return `Se alcanzó el límite de uso del proveedor de IA. ${detalle}`;
  return `Error ${resp.status} del proveedor de IA: ${detalle}`;
}

async function llamarGemini(cfg, sistema, mensajes, { json }) {
  const contents = mensajes.map((m) => ({
    role: m.rol === "asistente" ? "model" : "user",
    parts: [
      ...(m.archivos || []).map((a) => ({ inline_data: { mime_type: a.mime, data: a.base64 } })),
      { text: m.texto },
    ],
  }));
  const body = {
    contents,
    generationConfig: { temperature: Number(cfg.temperatura) || 0, ...(json ? { responseMimeType: "application/json" } : {}) },
  };
  if (sistema) body.systemInstruction = { parts: [{ text: sistema }] };
  const resp = await fetch(`${endpointDe(cfg)}/models/${encodeURIComponent(cfg.modelo)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(await leerError(resp));
  const data = await resp.json();
  const texto = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  if (!texto) throw new Error(`La IA no devolvió contenido (${data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || "sin detalle"}).`);
  return texto;
}

async function llamarOpenAI(cfg, sistema, mensajes, { json }) {
  const messages = [];
  if (sistema) messages.push({ role: "system", content: sistema });
  for (const m of mensajes) {
    const imagenes = (m.archivos || []).filter((a) => a.mime.startsWith("image/"));
    if (m.archivos?.some((a) => !a.mime.startsWith("image/"))) {
      throw new Error("Este proveedor sólo acepta imágenes. Usá Gemini o Claude para leer PDF.");
    }
    messages.push({
      role: m.rol === "asistente" ? "assistant" : "user",
      content: imagenes.length
        ? [...imagenes.map((a) => ({ type: "image_url", image_url: { url: `data:${a.mime};base64,${a.base64}` } })), { type: "text", text: m.texto }]
        : m.texto,
    });
  }
  const headers = { "Content-Type": "application/json" };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const resp = await fetch(`${endpointDe(cfg)}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: cfg.modelo,
      messages,
      temperature: Number(cfg.temperatura) || 0,
      ...(json && cfg.proveedor === "openai" ? { response_format: { type: "json_object" } } : {}),
    }),
  });
  if (!resp.ok) throw new Error(await leerError(resp));
  const data = await resp.json();
  return data?.choices?.[0]?.message?.content || "";
}

async function llamarAnthropic(cfg, sistema, mensajes) {
  const messages = mensajes.map((m) => ({
    role: m.rol === "asistente" ? "assistant" : "user",
    content: [
      ...(m.archivos || []).map((a) =>
        a.mime === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: a.mime, data: a.base64 } }
          : { type: "image", source: { type: "base64", media_type: a.mime, data: a.base64 } }
      ),
      { type: "text", text: m.texto },
    ],
  }));
  const resp = await fetch(`${endpointDe(cfg)}/messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": cfg.apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    },
    body: JSON.stringify({ model: cfg.modelo, max_tokens: 4096, temperature: Number(cfg.temperatura) || 0, system: sistema || undefined, messages }),
  });
  if (!resp.ok) throw new Error(await leerError(resp));
  const data = await resp.json();
  return (data?.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

export async function preguntarIA(cfg, mensajes, { sistema, json = false } = {}) {
  if (!iaConfigurada(cfg)) throw new Error("Configurá tu clave de API en Configuración → Inteligencia artificial.");
  const instr = [cfg.instrucciones, sistema].filter(Boolean).join("\n\n");
  switch (cfg.proveedor) {
    case "gemini": return llamarGemini(cfg, instr, mensajes, { json });
    case "anthropic": return llamarAnthropic(cfg, instr, mensajes, { json });
    default: return llamarOpenAI(cfg, instr, mensajes, { json });
  }
}

export function extraerJSON(texto) {
  const limpio = String(texto).replace(/```(?:json)?/gi, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const ini = limpio.indexOf("{");
    const fin = limpio.lastIndexOf("}");
    if (ini >= 0 && fin > ini) return JSON.parse(limpio.slice(ini, fin + 1));
    throw new Error("La IA no devolvió un JSON válido.");
  }
}

export const PROMPT_LEER_COMPROBANTE = `Analizá el comprobante fiscal paraguayo adjunto (factura, nota de crédito, autofactura, ticket, etc.) y devolvé SOLO un objeto JSON con estas claves:
{
  "tipoComprobante": "FACTURA" | "NOTA_CREDITO" | "NOTA_DEBITO" | "AUTOFACTURA" | "TICKET" | "BOLETA_VENTA",
  "rucEmisor": "RUC del emisor sin DV",
  "dvEmisor": número,
  "razonSocialEmisor": "texto",
  "rucReceptor": "RUC o CI del receptor sin DV",
  "dvReceptor": número o null,
  "razonSocialReceptor": "texto",
  "fecha": "AAAA-MM-DD",
  "timbrado": "8 dígitos",
  "numeroComprobante": "001-001-0000001",
  "condicion": "CONTADO" | "CREDITO",
  "moneda": "PYG" | "USD" | "BRL" | "ARS" | "EUR",
  "monto10": total gravado al 10% con IVA incluido,
  "monto5": total gravado al 5% con IVA incluido,
  "exenta": total exento,
  "total": total del comprobante,
  "concepto": "resumen breve de lo comprado o vendido"
}
Los montos deben ser números sin separadores de miles. Si un dato no aparece usá null o 0.`;
