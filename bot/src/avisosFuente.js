// src/avisosFuente.js
// "Fuente de la verdad" por texto: lo que escriben en el grupo ciertas
// personas de confianza (por defecto @vivigo81, Vivi) sobre el estado del
// servicio — accidentes, servicio limitado, demoras, cortes — se toma como
// dato oficial del bot y manda por sobre el semáforo y la señal informal.
//
// Regla clave: un aviso NUNCA es indefinido. Todo aviso tiene vencimiento:
//  - si la fuente dice cuánto dura ("por 30 min", "hasta las 18:30") se usa eso;
//  - si no, se le asigna una vigencia estimada según el tipo (ver TTL_DEFAULT_MIN);
//  - si escribe que se normalizó, se cierran todos los avisos abiertos.
// Vencido el aviso, sale del contexto y el bot vuelve al estado oficial.
//
// Variable: FUENTES_VERDAD="vivigo81,123456" (usernames o IDs; se suman a los
// de por defecto).

import { GoogleGenAI } from "@google/genai";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { similitud } from "./imageIntel.js";
import { extraerEstaciones, setTramoLimitado, limpiarTramoLimitado } from "./servicioLimitado.js";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const MODEL = "gemini-3.5-flash-lite";

const FUENTES_DEFAULT = ["vivigo81"];
const TTL_DEFAULT_MIN = { accidente: 90, servicio_limitado: 120, demora: 60, interrumpido: 120, otro_relevante: 60 };
const TTL_MIN_MIN = 10;
const TTL_MAX_MIN = 12 * 60;
const COLECCION = "avisosFuente";
const AR_OFFSET_MS = 3 * 60 * 60 * 1000; // Argentina: UTC-3 fijo, sin horario de verano

let db = null;
function ensureInit() {
  if (db) return db;
  if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_CLIENT_EMAIL || !process.env.FIREBASE_PRIVATE_KEY) return null;
  try {
    if (!getApps().length) {
      initializeApp({
        credential: cert({
          projectId: process.env.FIREBASE_PROJECT_ID,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
        }),
      });
    }
    db = getFirestore();
    return db;
  } catch (err) {
    console.error("Error inicializando Firebase en avisosFuente:", err.message);
    return null;
  }
}

// Respaldo en memoria: si Firestore no está disponible, igual funciona hasta
// el próximo reinicio.
let enMemoria = []; // { id, ...aviso }

export function esFuenteVerdad(ctx) {
  const lista = `${FUENTES_DEFAULT.join(",")},${process.env.FUENTES_VERDAD || ""}`
    .split(",")
    .map((s) => s.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);
  const id = String(ctx.from?.id ?? "").toLowerCase();
  const user = (ctx.from?.username || "").toLowerCase();
  return lista.includes(id) || (!!user && lista.includes(user));
}

function fechaHoraARTexto(fecha) {
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(fecha);
}

// "YYYY-MM-DDTHH:MM" (reloj de Buenos Aires) -> Date, o null si no es válido.
function parseFechaAR(txt) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(String(txt || ""));
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + AR_OFFSET_MS;
  return Number.isFinite(t) ? new Date(t) : null;
}

function horaAR(fecha) {
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false }).format(fecha);
}

function limpiarJSON(t) {
  return t.replace(/```json|```/g, "").trim();
}

async function clasificar(texto, ahora) {
  const prompt = `
Sos un clasificador. El siguiente mensaje lo escribió en el grupo de Telegram del Tren Sarmiento una persona de confianza que informa sobre el estado del servicio. Fecha y hora actual en Buenos Aires: ${fechaHoraARTexto(ahora)}.

Mensaje: """${texto}"""

Devolvé SOLO un JSON (sin markdown ni texto extra) con esta forma exacta:
{
  "esAviso": true o false,
  "tipo": "accidente" | "servicio_limitado" | "demora" | "interrumpido" | "normalizacion" | "otro_relevante" | "ninguno",
  "resumen": "1 oración en español rioplatense con lo que informa, sin inventar nada",
  "duracionMin": número de minutos que dice que va a durar, o null si no lo dice,
  "venceHora": "HH:MM" (24hs, hora de Buenos Aires) si dice hasta qué hora dura, o null,
  "tramoDesde": nombre de una estación, o null,
  "tramoHasta": nombre de la otra estación, o null,
  "comienzaEn": "YYYY-MM-DDTHH:MM" (hora de Buenos Aires) si el aviso habla de algo que EMPIEZA MÁS ADELANTE (ej. "este sábado", "mañana a las 10", "el domingo 11/10", "desde las 22 hs"), o null si está pasando ahora o no dice cuándo empieza,
  "terminaEn": "YYYY-MM-DDTHH:MM" (hora de Buenos Aires) si dice hasta cuándo dura un evento programado (ej. "hasta el domingo a las 18"), o null
}

Criterios:
- "accidente": accidente, atropello, persona en las vías, choque, descarrilamiento, etc.
- "servicio_limitado": el servicio circula limitado o parcial (ej. solo hasta cierta estación, un solo andén, frecuencia reducida).
- "demora": demoras o esperas sin corte.
- "interrumpido": servicio cortado/suspendido.
- "normalizacion": informa que el servicio se normalizó / se restableció / ya circula normal.
- "otro_relevante": otro dato operativo útil para pasajeros (obra, desvío, cambio de andén).
- Si es charla común, una pregunta, un saludo, un comentario sin dato del servicio: esAviso=false, tipo="ninguno".
- HECHOS PASADOS: si el mensaje cuenta o comenta algo que ya ocurrió (ayer, anoche, otro día) y no dice que siga afectando el servicio ahora, NO es un aviso: esAviso=false, tipo="ninguno". Aunque hable de un accidente o de una persona fallecida. Si dice que hoy o ahora sigue la afectación, sí es un aviso.
- No inventes duraciones: si no las dice, null.
- comienzaEn / terminaEn: calculalas a partir de la fecha y hora actual de arriba (ej. si hoy es jueves 08/10 y dice "este fin de semana", sábado = 2026-10-10). Si dice "fin de semana" sin horario, usá el sábado 00:00 y el domingo 23:59. SOLO completalas si el evento NO está ocurriendo todavía; si ya está pasando, null.
- Si el mensaje es una sugerencia, recomendación o consulta para los pasajeros (ej. "acérquense a Once o Haedo a preguntar por el diferencial", "consultá en boletería", "fijate en la estación"), NO informa el estado del servicio: esAviso=false, tipo="ninguno". El Servicio Diferencial es un servicio normal del ramal: preguntar o hablar del diferencial NO es servicio limitado. Las estaciones que se nombran solo como lugar donde ir a consultar NO son un tramo.
- Nombrar dos estaciones unidas por "o" o por "y" (ej. "Once o Haedo") NO define un tramo. El tramo solo existe si el mensaje dice que el servicio circula limitado/parcial entre esas estaciones.
- tramoDesde / tramoHasta: SOLO si el mensaje dice entre qué dos estaciones circula el servicio limitado (ej. "servicio limitado entre Moreno y Liniers" → tramoDesde "Liniers", tramoHasta "Moreno"; "solo circulan trenes Haedo–Moreno" → "Haedo" y "Moreno"). Son las dos puntas del tramo donde los trenes SÍ circulan. Si el mensaje solo nombra el lugar de un accidente o una estación suelta, o no habla de tramo: null en ambos.
`.trim();

  const response = await ai.models.generateContent({ model: MODEL, contents: prompt });
  return JSON.parse(limpiarJSON(response.text.trim()));
}

// Red de seguridad (oct 2026): Vivi sugirió acercarse a Once o Haedo a consultar por el
// diferencial y el bot lo tomó como servicio limitado Once–Haedo. Un mensaje que es una
// sugerencia/consulta y NO menciona ninguna afectación del servicio nunca es un aviso,
// aunque el clasificador diga otra cosa.
const normSinAcentos = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const ES_SUGERENCIA_O_CONSULTA = /acerc|acerq|consult|pregunt|averigu|fijate|fijense|vayan a|anda a|boleteria/;
const INDICIO_DE_AFECTACION = /limitad|parcial|solo (circul|hasta|entre)|unicamente|interrump|suspendid|cortad|sin servicio|no (circula|circulan|llega|llegan|sale|salen)|accident|atropell|descarril|choque|persona en (las )?vias|demora|retras|normaliz|restablec/;
export function esSugerenciaSinAfectacion(texto) {
  const t = normSinAcentos(texto);
  return ES_SUGERENCIA_O_CONSULTA.test(t) && !INDICIO_DE_AFECTACION.test(t);
}

// Red de seguridad (dic 2026): un audio de la fuente mencionó un hecho del día
// anterior y el bot lo volvió a tomar como actual. Si el mensaje habla del pasado
// y no dice nada del presente, no es un aviso.
const REFIERE_AL_PASADO = /\b(ayer|anoche|anteayer|antes de ayer)\b/;
const INDICIO_DE_PRESENTE = /\b(hoy|ahora|todavia|aun|sigue|siguen|continua|continuan|en este momento|normaliz\w*|restablec\w*)\b/;
export function esHechoPasado(texto) {
  const t = normSinAcentos(texto);
  return REFIERE_AL_PASADO.test(t) && !INDICIO_DE_PRESENTE.test(t);
}

// Fallback si Gemini falla: heurística simple para no perder un aviso real.
function clasificarPorPalabras(texto) {
  const t = texto.toLowerCase();
  if (/normaliz|restablec|ya circula|circula normal|servicio normal/.test(t)) return { esAviso: true, tipo: "normalizacion", resumen: texto.slice(0, 200), duracionMin: null, venceHora: null };
  if (/accidente|atropell|persona en (las )?v[ií]as|choque|descarril/.test(t)) return { esAviso: true, tipo: "accidente", resumen: texto.slice(0, 200), duracionMin: null, venceHora: null };
  if (/limitado|parcial|solo hasta|s[oó]lo hasta|un solo and[eé]n/.test(t)) return { esAviso: true, tipo: "servicio_limitado", resumen: texto.slice(0, 200), duracionMin: null, venceHora: null };
  if (/interrumpid|suspendid|cortado|sin servicio/.test(t)) return { esAviso: true, tipo: "interrumpido", resumen: texto.slice(0, 200), duracionMin: null, venceHora: null };
  if (/demora|retraso/.test(t)) return { esAviso: true, tipo: "demora", resumen: texto.slice(0, 200), duracionMin: null, venceHora: null };
  return { esAviso: false, tipo: "ninguno" };
}

// Calcula cuándo vence. Devuelve { venceEn: Date, estimado: boolean }.
export function calcularVencimiento({ tipo, duracionMin, venceHora }, ahora = new Date()) {
  const ttlDefault = TTL_DEFAULT_MIN[tipo] ?? 60;
  const ms = (min) => Math.min(Math.max(min, TTL_MIN_MIN), TTL_MAX_MIN) * 60 * 1000;

  if (Number.isFinite(duracionMin) && duracionMin > 0) {
    return { venceEn: new Date(ahora.getTime() + ms(duracionMin)), estimado: false };
  }

  const m = /^(\d{1,2}):(\d{2})$/.exec(venceHora || "");
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 24 && mm < 60) {
      const ar = new Date(ahora.getTime() - AR_OFFSET_MS); // campos UTC = reloj de Buenos Aires
      let objetivo = Date.UTC(ar.getUTCFullYear(), ar.getUTCMonth(), ar.getUTCDate(), hh, mm) + AR_OFFSET_MS;
      if (objetivo <= ahora.getTime()) objetivo += 24 * 60 * 60 * 1000;
      const dif = objetivo - ahora.getTime();
      if (dif <= TTL_MAX_MIN * 60 * 1000) {
        return { venceEn: new Date(ahora.getTime() + Math.max(dif, TTL_MIN_MIN * 60 * 1000)), estimado: false };
      }
    }
  }
  return { venceEn: new Date(ahora.getTime() + ms(ttlDefault)), estimado: true };
}

async function cerrarAvisosAbiertos(ahora) {
  await limpiarTramoLimitado().catch(() => {}); // si se normalizó, también se cierra el servicio limitado
  const iso = ahora.toISOString();
  // Los eventos programados que todavía no empezaron NO se cierran con una normalización.
  const yaEmpezo = (a) => !a.desdeEn || a.desdeEn <= iso;
  enMemoria = enMemoria.map((a) => (a.venceEn > iso && yaEmpezo(a) ? { ...a, cerrado: true } : a));
  const firestore = ensureInit();
  if (!firestore) return;
  try {
    const snap = await firestore.collection(COLECCION).where("venceEn", ">", iso).get();
    const abiertos = snap.docs.filter((d) => !d.data().cerrado && yaEmpezo(d.data()));
    await Promise.all(abiertos.map((d) => d.ref.update({ cerrado: true, cerradoEn: iso })));
  } catch (err) {
    console.error("Error cerrando avisos:", err.message);
  }
}

// Si el aviso dice entre qué estaciones circula el servicio limitado, se carga
// como tramo operativo (lo respetan el bot y el tablero) con el mismo
// vencimiento del aviso. Usa lo que extrajo el clasificador y, si no vino,
// busca "entre X y Y" en el texto.
async function aplicarTramoDelAviso(clasif, textoOriginal, venceEn, quien, resumen) {
  if (clasif.tipo !== "servicio_limitado" && clasif.tipo !== "accidente") return null;
  let estaciones = extraerEstaciones(`${clasif.tramoDesde || ""} ${clasif.tramoHasta || ""}`);
  if (estaciones.length < 2) {
    const m = /\bentre\b([\s\S]+)/i.exec(textoOriginal || "");
    estaciones = m ? extraerEstaciones(m[1]) : [];
  }
  if (estaciones.length < 2 || estaciones[0] === estaciones[1]) return null;
  try {
    return await setTramoLimitado({ estA: estaciones[0], estB: estaciones[1], motivo: resumen, venceEn: venceEn.toISOString(), origen: "vivi", quien });
  } catch (err) {
    console.error("Error cargando el tramo del servicio limitado:", err.message);
    return null;
  }
}

// Procesa un mensaje de la fuente. Devuelve el aviso guardado, "normalizado"
// si cerró los abiertos, o null si no era un aviso.
export async function procesarMensajeFuente({ texto, quien, userId, origen = "texto" }) {
  const limpio = (texto || "").trim();
  if (limpio.length < 8 || limpio.startsWith("/")) return null;

  if (esSugerenciaSinAfectacion(limpio)) {
    console.log("avisosFuente: sugerencia/consulta sin afectación del servicio, no se toma como aviso.");
    return null;
  }

  if (esHechoPasado(limpio)) {
    console.log("avisosFuente: habla de un hecho pasado, no se toma como aviso.");
    return null;
  }

  const ahora = new Date();
  let clasif;
  try {
    clasif = await clasificar(limpio, ahora);
  } catch (err) {
    console.warn("avisosFuente: Gemini falló, uso heurística:", err.message);
    clasif = clasificarPorPalabras(limpio);
  }
  if (!clasif?.esAviso || clasif.tipo === "ninguno") return null;

  if (clasif.tipo === "normalizacion") {
    await cerrarAvisosAbiertos(ahora);
    return "normalizado";
  }

  let { venceEn, estimado } = calcularVencimiento(clasif, ahora);

  // Evento PROGRAMADO (todavía no empezó): no es el estado de ahora. Se guarda
  // con desdeEn y recién se considera vigente cuando llega esa hora.
  let desdeEn = null;
  const comienza = parseFechaAR(clasif.comienzaEn);
  if (comienza && comienza.getTime() > ahora.getTime() + 15 * 60 * 1000) {
    desdeEn = comienza;
    const termina = parseFechaAR(clasif.terminaEn);
    if (termina && termina.getTime() > comienza.getTime()) {
      venceEn = termina;
      estimado = false;
    } else {
      venceEn = new Date(comienza.getTime() + TTL_MAX_MIN * 60 * 1000);
      estimado = true;
    }
  }

  // Si ya hay un aviso vigente del mismo tipo que dice lo mismo (la fuente
  // repite o reconfirma), no se duplica: se renueva su vigencia.
  const resumenNuevo = String(clasif.resumen || limpio).slice(0, 300);
  const vigentes = await avisosAbiertos();
  const igual = vigentes.find((a) => a.tipo === clasif.tipo && similitud(a.resumen, resumenNuevo) >= 0.5);
  if (igual) {
    const nuevoVence = new Date(Math.max(new Date(igual.venceEn).getTime(), venceEn.getTime())).toISOString();
    const cambios = { venceEn: nuevoVence, vigenciaEstimada: estimado && igual.vigenciaEstimada !== false, ultimaConfirmacion: ahora.toISOString() };
    if (igual.id && ensureInit()) {
      try {
        await ensureInit().collection(COLECCION).doc(igual.id).update(cambios);
      } catch (err) {
        console.error("Error renovando aviso de fuente:", err.message);
      }
    } else {
      enMemoria = enMemoria.map((a) => (a.id === igual.id ? { ...a, ...cambios } : a));
    }
    await aplicarTramoDelAviso(clasif, limpio, new Date(nuevoVence), quien, resumenNuevo);
    return { ...igual, ...cambios, renovado: true };
  }

  const aviso = {
    tipo: clasif.tipo,
    resumen: resumenNuevo,
    origen,
    textoOriginal: limpio.slice(0, 500),
    creadoPor: quien,
    userId: userId ?? null,
    timestamp: ahora.toISOString(),
    desdeEn: desdeEn ? desdeEn.toISOString() : null,
    venceEn: venceEn.toISOString(),
    vigenciaEstimada: estimado,
    cerrado: false,
  };

  const firestore = ensureInit();
  let id = null;
  if (firestore) {
    try {
      const ref = await firestore.collection(COLECCION).add({ ...aviso, creadoEn: FieldValue.serverTimestamp() });
      id = ref.id;
    } catch (err) {
      console.error("Error guardando aviso de fuente:", err.message);
    }
  }
  if (!id) enMemoria.push({ id: `mem-${Date.now()}`, ...aviso });
  await aplicarTramoDelAviso(clasif, limpio, venceEn, quien, resumenNuevo);
  return aviso;
}

// Todos los avisos abiertos (no vencidos ni cerrados), hayan empezado o no.
async function avisosAbiertos() {
  const iso = new Date().toISOString();
  const firestore = ensureInit();
  let lista = enMemoria.filter((a) => a.venceEn > iso && !a.cerrado);
  if (firestore) {
    try {
      const snap = await firestore.collection(COLECCION).where("venceEn", ">", iso).get();
      lista = lista.concat(snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter((a) => !a.cerrado));
    } catch (err) {
      console.error("Error trayendo avisos vigentes:", err.message);
    }
  }
  return lista;
}

// Avisos que valen AHORA (ya empezaron y no vencieron), el más nuevo primero.
// Los programados a futuro quedan afuera: no son el estado actual.
export async function avisosVigentes() {
  const iso = new Date().toISOString();
  const lista = (await avisosAbiertos()).filter((a) => !a.desdeEn || a.desdeEn <= iso);
  return lista.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
}

// Eventos programados que todavía NO empezaron (obras, cortes anunciados), el más próximo primero.
export async function avisosProgramados() {
  const iso = new Date().toISOString();
  const lista = (await avisosAbiertos()).filter((a) => a.desdeEn && a.desdeEn > iso);
  return lista.sort((a, b) => new Date(a.desdeEn) - new Date(b.desdeEn));
}

// Para el admin (/avisos limpiar): cierra todo lo abierto a mano.
export async function cerrarTodosLosAvisos() {
  await cerrarAvisosAbiertos(new Date());
}

export function textoAvisosParaContexto(avisos, ahora = new Date()) {
  const lineas = avisos.map((a) => {
    const hace = Math.max(0, Math.round((ahora - new Date(a.timestamp)) / 60000));
    const vence = new Date(a.venceEn);
    const restan = Math.max(1, Math.round((vence - ahora) / 60000));
    const vigencia = a.vigenciaEstimada
      ? `Vigencia ESTIMADA (la fuente no dijo cuánto dura): hasta aprox. las ${horaAR(vence)} (unos ${restan} min más). Puede normalizarse antes o extenderse si hay novedades.`
      : `Vigencia indicada por la fuente: hasta las ${horaAR(vence)} (unos ${restan} min más).`;
    return `- [${a.tipo.replace("_", " ")}] Informado hace ${hace} min (${horaAR(new Date(a.timestamp))}): ${a.resumen}\n  Texto original: "${a.textoOriginal}"\n  ${vigencia}`;
  });
  return `\n== AVISOS VIGENTES DE LA FUENTE DE VERDAD (información más confiable y actual; manda sobre todo lo demás) ==\n${lineas.join("\n")}\nEstos avisos son TEMPORALES, nunca indefinidos: pasada la hora de vigencia dejan de aplicar y vuelve a regir el estado oficial.`;
}

function fechaCortaAR(fecha) {
  return new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", weekday: "long", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(fecha);
}

export function textoProgramadosParaContexto(avisos, ahora = new Date()) {
  const lineas = avisos.map((a) => `- [${a.tipo.replace("_", " ")}] COMIENZA ${fechaCortaAR(new Date(a.desdeEn))} (todavía NO empezó) y va hasta ${fechaCortaAR(new Date(a.venceEn))}${a.vigenciaEstimada ? " (fin estimado)" : ""}: ${a.resumen}`);
  return `\n== EVENTOS PROGRAMADOS A FUTURO (todavía NO están ocurriendo; hoy es ${fechaCortaAR(ahora)}) ==\n${lineas.join("\n")}\nEstos eventos NO son el estado actual del servicio: ante "¿cómo anda el servicio?" NO los cuentes como algo que pasa ahora. Mencionalos solo si preguntan por ese día/fecha, por obras o cortes próximos, o como una aclaración aparte al final ("ojo que el [día] hay [evento]"), siempre en futuro.`;
}

// Transcribe una nota de voz / audio con Gemini. Devuelve el texto, o null si
// no hay voz o no se entiende.
export async function transcribirAudio(base64Data, mimeType = "audio/ogg") {
  const prompt =
    "Transcribí literalmente este audio en español rioplatense (es de una persona informando sobre el servicio del Tren Sarmiento). " +
    "Devolvé SOLO la transcripción, sin comillas ni comentarios. Si no hay voz o no se entiende nada, devolvé exactamente: SIN_VOZ";
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: "user", parts: [{ text: prompt }, { inlineData: { mimeType, data: base64Data } }] }],
  });
  const texto = response.text.trim();
  return !texto || texto === "SIN_VOZ" ? null : texto;
}
