// Horarios especiales por fecha (feriados con cronograma propio). La fecha puntual
// gana sobre el tipo de día genérico (domingo/feriado). Datos en data/horariosEspeciales.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ARCHIVO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "horariosEspeciales.json");
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };

function cargar() {
  try { return JSON.parse(fs.readFileSync(ARCHIVO, "utf8")); } catch { return {}; }
}

const hoyAR = (ahora) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }).format(ahora); // YYYY-MM-DD

// Fechas (YYYY-MM-DD) mencionadas en la pregunta: "25 de diciembre", "25/12", "1 de enero", "1/1", "navidad", "año nuevo".
export function fechasEnPregunta(pregunta, ahora = new Date()) {
  const t = String(pregunta || "").toLowerCase();
  const [anioHoy] = hoyAR(ahora).split("-").map(Number);
  const out = new Set();
  const agregar = (d, m) => {
    if (!d || !m || d > 31 || m > 12) return;
    const pad = (n) => String(n).padStart(2, "0");
    let anio = anioHoy;
    if (`${anio}-${pad(m)}-${pad(d)}` < hoyAR(ahora)) anio += 1; // fecha ya pasada este año -> la próxima
    out.add(`${anio}-${pad(m)}-${pad(d)}`);
  };
  for (const m of t.matchAll(/\b(\d{1,2})\s*(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/g)) agregar(Number(m[1]), MESES[m[2]]);
  for (const m of t.matchAll(/\b(\d{1,2})[\/\-](\d{1,2})\b/g)) agregar(Number(m[1]), Number(m[2]));
  if (/navidad/.test(t)) agregar(25, 12);
  if (/nochebuena/.test(t)) agregar(24, 12);
  if (/nochevieja|fin\s+de\s+a[nñ]o/.test(t)) agregar(31, 12);
  if (/a[nñ]o\s+nuevo/.test(t)) agregar(1, 1);
  return [...out].sort();
}

// Bloque de contexto para Gemini con los horarios especiales de las fechas pedidas (o de hoy).
export function bloqueHorariosEspeciales(pregunta, ahora = new Date()) {
  const datos = cargar();
  const hoy = hoyAR(ahora);
  const fechas = new Set(fechasEnPregunta(pregunta, ahora));
  if (datos[hoy]) fechas.add(hoy);
  const partes = [];
  for (const f of [...fechas].sort()) {
    const e = datos[f];
    if (!e || f < hoy) continue; // sin excepción o ya pasada
    const [y, m, d] = f.split("-");
    const p = e.primerTren || {}, u = e.ultimoTren || {};
    const lineas = [];
    if (p.desdeOnce || p.desdeMoreno) lineas.push(`Primer tren: desde Once ${p.desdeOnce || "s/d"} hs, desde Moreno ${p.desdeMoreno || "s/d"} hs.`);
    if (u.desdeOnce || u.desdeMoreno) lineas.push(`Último tren: desde Once ${u.desdeOnce || "s/d"} hs, desde Moreno ${u.desdeMoreno || "s/d"} hs.`);
    if (e.nota) lineas.push(e.nota);
    if (!lineas.length) continue; // excepción sin datos cargados: no inventar
    partes.push(`${e.titulo || "Fecha especial"} (${d}/${m}/${y}): ${lineas.join(" ")}`);
  }
  if (!partes.length) return "";
  return `\n== HORARIOS ESPECIALES POR FECHA (comunicado oficial; MANDAN sobre el cronograma de domingo/feriado) ==\n${partes.join("\n")}\nPara esas fechas dá estos horarios exactos. No uses el cronograma genérico de feriado ni los horarios de hoy.`;
}
