// Fase 0: registra qué datos entrega SOFSE para el Roca.
// node sonda.mjs            -> sondea hasta Ctrl+C (o MINUTOS=30)
// node sonda.mjs --informe  -> resume lo registrado
import { readFileSync, appendFileSync, mkdirSync, existsSync } from "node:fs";

const cfg = JSON.parse(readFileSync(new URL("./config.json", import.meta.url)));
const BASE = (process.env.TRENES_PROXY_URL || cfg.proxy).replace(/\/$/, "");
const DIR = new URL("./datos/", import.meta.url);
const ARCHIVO = new URL("sonda.jsonl", DIR);
const norm = (t) => String(t || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(ruta) {
  const res = await fetch(BASE + ruta, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} en ${ruta}`);
  return res.json();
}

async function buscarId({ nombre, buscar, id }) {
  if (id) return { nombre, id };
  const data = await get(`/infraestructura/estaciones?nombre=${encodeURIComponent(buscar)}`);
  const lista = Array.isArray(data) ? data : data.results || data.estaciones || [];
  const e = lista.find((x) => norm(x.nombre) === norm(nombre));
  if (!e) console.warn(`Sin coincidencia exacta para ${nombre}. Candidatas: ${lista.map((x) => x.nombre).join(", ") || "ninguna"}`);
  return e && { nombre, id: e.id_estacion ?? e.id };
}

// Solo se guardan campos útiles: "cancelacion" puede traer datos personales.
function registro(estacion, r) {
  const s = r.servicio || {};
  const a = r.arribo || {};
  const t = a.llegada?.programada ? a.llegada : a.salida || {};
  return {
    visto: new Date().toISOString(), estacion,
    numero: s.numero ?? null, ramal: s.ramal?.nombre ?? null,
    destino: s.hasta?.estacion?.nombre ?? null,
    programada: t.programada ?? null, estimada: t.estimada ?? null, real: t.real ?? null,
    gps: s.location?.lat && s.location?.long ? [s.location.lat, s.location.long] : null,
    cancelado: !!s.cancelacion,
  };
}

async function sondear() {
  mkdirSync(DIR, { recursive: true });
  const estaciones = [];
  for (const e of cfg.sondear) {
    const hallada = await buscarId(e).catch((err) => console.warn(err.message));
    if (hallada) estaciones.push(hallada);
  }
  if (!estaciones.length) throw new Error("No se encontró ninguna estación");
  const fin = process.env.MINUTOS ? Date.now() + process.env.MINUTOS * 60000 : Infinity;
  while (Date.now() < fin) {
    for (const est of estaciones) {
      try {
        const data = await get(`/arribos/estacion/${est.id}?cantidad=8`);
        const filas = (data.results || [])
          .filter((r) => norm(r.servicio?.gerencia?.nombre).includes("roca"))
          .map((r) => JSON.stringify(registro(est.nombre, r)));
        if (filas.length) appendFileSync(ARCHIVO, filas.join("\n") + "\n");
        console.log(new Date().toLocaleTimeString("es-AR"), est.nombre, filas.length);
      } catch (err) {
        console.warn(est.nombre, err.message);
      }
      await pausa(500);
    }
    await pausa(cfg.intervaloSegundos * 1000);
  }
}

function informe() {
  if (!existsSync(ARCHIVO)) return console.log("Todavía no hay datos.");
  const servicios = new Map();
  for (const linea of readFileSync(ARCHIVO, "utf8").split("\n").filter(Boolean)) {
    const f = JSON.parse(linea);
    const clave = `${f.programada?.slice(0, 10)}|${f.numero}`;
    const s = servicios.get(clave) || { ramal: f.ramal || "sin ramal", gps: false, estimada: false, real: false, cancelado: false };
    for (const k of ["gps", "estimada", "real", "cancelado"]) s[k] ||= !!f[k];
    servicios.set(clave, s);
  }
  const porRamal = Object.groupBy([...servicios.values()], (s) => s.ramal);
  for (const [ramal, lista] of Object.entries(porRamal)) {
    const pct = (k) => `${Math.round((100 * lista.filter((s) => s[k]).length) / lista.length)}%`;
    console.log(`${ramal}: ${lista.length} servicios | GPS ${pct("gps")} | estimada ${pct("estimada")} | real ${pct("real")} | cancelados ${pct("cancelado")}`);
  }
}

if (process.argv.includes("--informe")) informe();
else await sondear();
