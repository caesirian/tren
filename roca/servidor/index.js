// Servidor del Roca: consulta SOFSE (vía proxy comunitario) y guarda 45 s en memoria.
import http from "node:http";
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(new URL("../config.json", import.meta.url)));
const BASE = (process.env.TRENES_PROXY_URL || cfg.proxy).replace(/\/$/, "");
const ORIGENES = ["https://trensarmientoenlinea.com.ar", "https://www.trensarmientoenlinea.com.ar"];
const norm = (t) => String(t || "").toLowerCase();
const cache = new Map();

async function get(ruta) {
  const res = await fetch(BASE + ruta, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`La fuente respondió ${res.status}`);
  return res.json();
}

async function arribos(est) {
  const hit = cache.get(est.nombre);
  if (hit && Date.now() - hit.momento < 45000) return hit.datos;
  const ruta = `/arribos/estacion/${est.id}?cantidad=8`;
  let a;
  try {
    a = await get(ruta).catch(() => get(ruta)); // un reintento
  } catch (err) {
    // Si la fuente falla, se muestra lo último bueno (hasta 15 minutos).
    if (hit && Date.now() - hit.momento < 900000) return { ...hit.datos, desactualizado: true };
    throw err;
  }
  // Solo campos públicos: "cancelacion" puede traer datos personales.
  const datos = {
    actualizado: new Date().toISOString(),
    trenes: (a.results || [])
      .filter((r) => norm(r.servicio?.gerencia?.nombre).includes("roca"))
      .map((r) => {
        const s = r.servicio;
        const t = r.arribo?.llegada?.programada ? r.arribo.llegada : r.arribo?.salida || {};
        return {
          destino: s.hasta?.estacion?.nombre || s.ramal?.nombre || "?",
          programada: t.programada ?? null,
          estimada: t.estimada ?? null,
          cancelado: !!s.cancelacion,
          ramal: s.ramal?.nombre ?? null,
          numero: s.numero ?? null,
          anden: r.arribo?.anden?.nombre ?? null,
          gps: s.location?.lat && s.location?.long ? [s.location.lat, s.location.long] : null,
        };
      }),
  };
  cache.set(est.nombre, { momento: Date.now(), datos });
  return datos;
}

// Une los arribos de cabeceras y Temperley, sin repetir trenes.
let formas;
async function formaciones() {
  if (formas && Date.now() - formas.momento < 45000) return formas.datos;
  const trenes = new Map();
  let fallas = 0;
  for (const id of [93, 386, 132, 13, 43]) {
    try {
      const a = await get(`/arribos/estacion/${id}?cantidad=8`);
      for (const { servicio: s } of a.results || []) {
        if (s?.gerencia?.nombre !== "Roca" || !s.location?.lat || !s.location?.long) continue;
        trenes.set(s.numero, {
          numero: s.numero,
          ramal: s.ramal?.nombre ?? null,
          destino: s.hasta?.estacion?.nombre ?? "?",
          gps: [s.location.lat, s.location.long],
        });
      }
    } catch (err) {
      fallas++;
      console.warn("formaciones", id, err.message);
    }
  }
  if (fallas === 5) {
    if (formas && Date.now() - formas.momento < 300000) return { ...formas.datos, desactualizado: true };
    throw new Error("La fuente no responde");
  }
  const datos = { actualizado: new Date().toISOString(), parcial: fallas > 0, trenes: [...trenes.values()] };
  formas = { momento: Date.now(), datos };
  return datos;
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (ORIGENES.includes(req.headers.origin)) res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
  res.setHeader("Vary", "Origin");
  const responder = (codigo, cuerpo) => {
    res.writeHead(codigo, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(cuerpo));
  };
  if (url.pathname === "/") return responder(200, { ok: true, servicio: "tren-roca" });
  if (url.pathname === "/api/formaciones") {
    return formaciones().then((d) => responder(200, d), (e) => responder(502, { error: e.message }));
  }
  const est = cfg.estaciones.find((e) => String(e.id) === url.searchParams.get("id") || e.nombre === url.searchParams.get("estacion"));
  if (url.pathname !== "/api/arribos" || !est) return responder(404, { error: "No encontrado" });
  try {
    responder(200, await arribos(est));
  } catch (err) {
    console.warn(est.nombre, err.message);
    responder(502, { error: err.message });
  }
}).listen(process.env.PORT || 3000);
