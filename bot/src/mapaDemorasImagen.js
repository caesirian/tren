// src/mapaDemorasImagen.js
// Mapa VERTICAL de las vías (Once arriba, Moreno abajo) como imagen PNG para
// acompañar el aviso de demoras. Dibujado con código (datos exactos, sin modelo
// generativo). Dos vías: sentido Once (izquierda) y sentido Moreno (derecha).
//   · punto chico sobre la vía; a un costado, el número de la formación
//   · violeta = local · gris = común
//   · punto lleno = ubicación por GPS · punto hueco = estimada por horarios
//   · aro rojo + número en rojo con los minutos = formación con demora
//   · las formaciones que figuran en una cabecera (Once/Moreno) se juntan en una
//     sola línea ("5 por salir" / "4 llegaron"); de ésas solo se detallan las que
//     tienen demora
//
// Fuente: Roboto incluida en assets/fonts (el servidor no trae fuentes y sin esto
// el texto sale en serif y se corta). MAPA_DEMORAS_MODO: "privado" (por defecto:
// solo se lo manda al admin), "grupo" (el aviso del grupo sale con el mapa como
// foto) u "off".

import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { barridoEstructurado, posicionesEnVivo, hora } from "./appTrenes.js";
import { clasificarServicio } from "./locales.js";

export const UMBRAL_DEMORA_MIN = 10; // mismo umbral que el aviso de demoras

const DIR_FUENTES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "assets", "fonts");
let FUENTE = "sans-serif";
try {
  const a = GlobalFonts.registerFromPath(path.join(DIR_FUENTES, "Roboto_400Regular.ttf"), "MapaRoboto");
  const b = GlobalFonts.registerFromPath(path.join(DIR_FUENTES, "Roboto_700Bold.ttf"), "MapaRoboto");
  if (a || b) FUENTE = "MapaRoboto";
} catch (err) {
  console.error("mapaDemorasImagen: no pude registrar la fuente Roboto, uso la del sistema:", err.message);
}
const fuente = (px, negrita = false) => `${negrita ? "bold " : ""}${px}px ${FUENTE}, sans-serif`;

// Mismo orden que ESTACIONES_BARRIDO / COORDS_ESTACIONES (0 = Once … 15 = Moreno).
const NOMBRES = ["Once", "Caballito", "Flores", "Floresta", "Villa Luro", "Liniers", "Ciudadela", "Ramos Mejía", "Haedo", "Morón", "Castelar", "Ituzaingó", "San A. de Padua", "Merlo", "Paso del Rey", "Moreno"];

const S = 2; // escala (la imagen sale al doble para que se lea bien en el celu)
const W = 340;
const X_VIA_ONCE = 112;
const X_VIA_MORENO = 215;
const Y0 = 68;
const PASO = 21;
const SEPARACION_ETIQUETAS = 14;
const MARGEN_CABECERA = 0.15; // a menos de esto de una cabecera = "en cabecera"
const MAX_DEMORADOS_CABECERA = 3;

const C = {
  fondo: "#ffffff",
  texto: "#2c2c2a",
  suave: "#5f5e5a",
  via: "#cfcdc4",
  tick: "#b4b2a9",
  comun: "#888780",
  local: "#7f77dd",
  textoLocal: "#534ab7",
  demora: "#e24b4a",
  textoDemora: "#a32d2d",
  halo: "#fceBEB",
  recuadro: "#f1efe8",
};

const NOMBRES_LARGOS = NOMBRES.map((n) => (n === "San A. de Padua" ? "San Antonio de Padua" : n));

// Dónde está ahora una formación, en palabras: "en Haedo", "entre Haedo y Morón" o, si solo
// figura en una cabecera sin GPS, "por salir de Once" / "llegó a Moreno".
export function ubicacionActual(t) {
  const ultimo = NOMBRES_LARGOS.length - 1;
  const pos = Math.min(Math.max(t.posicion, 0), ultimo);
  const cerca = Math.round(pos);
  const enEstacion = Math.abs(pos - cerca) <= 0.2;
  const porGps = t.fuente === "gps";
  if (enEstacion && (cerca === 0 || cerca === ultimo) && !porGps) {
    const origen = /^moreno-once$/i.test(t.sentido || "") ? ultimo : 0;
    return cerca === origen ? `por salir de ${NOMBRES_LARGOS[cerca]} (según horarios)` : `llegó a ${NOMBRES_LARGOS[cerca]} (según horarios)`;
  }
  const lugar = enEstacion ? `en ${NOMBRES_LARGOS[cerca]}` : `entre ${NOMBRES_LARGOS[Math.floor(pos)]} y ${NOMBRES_LARGOS[Math.ceil(pos)]}`;
  return `${lugar} (${porGps ? "GPS" : "estimada por horarios"})`;
}

// Renglones "📍 #3308: ahora entre Haedo y Morón (GPS)" de las formaciones con demora.
export function lineasUbicacionDemoradas(trenes, max = 4) {
  const dem = trenes.filter(esDemorado).sort((a, b) => b.demora - a.demora);
  const lineas = dem.slice(0, max).map((t) => `📍 #${t.numero ?? "?"}: ahora ${ubicacionActual(t)}`);
  if (dem.length > max) lineas.push(`…y ${dem.length - max} más con demora.`);
  return lineas.join("\n");
}

// Modos: "grave" (por defecto: el mapa va al grupo solo cuando hay demoras generalizadas;
// el resto de las veces, copia privada al admin), "grupo" (siempre al grupo), "privado" (siempre
// y solo al admin) u "off".
export function mapaDemorasModo() {
  const m = String(process.env.MAPA_DEMORAS_MODO ?? "grave").trim().toLowerCase();
  return ["off", "grupo", "privado"].includes(m) ? m : "grave";
}

// "Mucha demora": al menos MAPA_DEMORAS_GRAVE_TRENES (4) formaciones con MAPA_DEMORAS_GRAVE_MIN (20) min o más.
export function demoraGrave(trenes) {
  const min = Number(process.env.MAPA_DEMORAS_GRAVE_MIN) > 0 ? Number(process.env.MAPA_DEMORAS_GRAVE_MIN) : 20;
  const cant = Number(process.env.MAPA_DEMORAS_GRAVE_TRENES) > 0 ? Number(process.env.MAPA_DEMORAS_GRAVE_TRENES) : 4;
  return trenes.filter((t) => !t.cancelado && (t.demora || 0) >= min).length >= cant;
}

// Trenes del barrido listos para dibujar: { numero, sentido, posicion, demora, local }.
export async function trenesParaMapa() {
  const barrido = await barridoEstructurado();
  const trenes = posicionesEnVivo(barrido.todos, new Date());
  const locales = new Set();
  for (const item of barrido.todos) {
    try {
      const c = clasificarServicio(item);
      if (c.esLocal && c.numero != null) locales.add(c.numero);
    } catch {
      // si no se puede clasificar, se dibuja como común
    }
  }
  return trenes
    .filter((t) => Number.isFinite(t.posicion) && (!t.cancelado || t.fuente === "gps"))
    .map((t) => ({
      numero: t.numero,
      sentido: t.sentido,
      posicion: t.posicion,
      demora: t.demoraMax || 0,
      local: t.numero != null && locales.has(t.numero),
      cancelado: !!t.cancelado,
      fuente: t.fuente === "gps" ? "gps" : "estimada",
    }));
}

function circulo(ctx, x, y, r, relleno, borde, ancho = 1) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (relleno) { ctx.fillStyle = relleno; ctx.fill(); }
  if (borde) { ctx.strokeStyle = borde; ctx.lineWidth = ancho; ctx.stroke(); }
}

const esDemorado = (t) => !t.cancelado && t.demora >= UMBRAL_DEMORA_MIN;
const esGps = (t) => t.fuente === "gps";

function partesDeTren(t) {
  const dem = esDemorado(t);
  const partes = [{ txt: String(t.numero ?? "?"), color: dem ? C.textoDemora : C.suave }];
  if (t.local) partes.push({ txt: " local", color: dem ? C.textoDemora : C.textoLocal });
  if (dem) partes.push({ txt: ` +${t.demora} min`, color: C.textoDemora });
  return partes;
}

// Arma los elementos de UNA vía: puntos individuales + resumen de cada cabecera.
// idxOrigen = estación donde arrancan las formaciones de esa vía (0 = Once, 15 = Moreno).
// En una cabecera hay dos casos distintos: con GPS la formación está ahí de verdad
// ("en Once"); sin GPS solo sabemos por horarios que figura en esa estación (el barrido
// trae también las próximas salidas), así que en el origen se dice "por salir" y en el
// destino "llegaron".
function elementosDeVia(trenes, idxOrigen) {
  const items = [];
  const ultimo = NOMBRES.length - 1;
  const cabeceras = { 0: [], [ultimo]: [] };
  for (const t of trenes) {
    const pos = Math.min(Math.max(t.posicion, 0), ultimo);
    if (pos <= MARGEN_CABECERA) cabeceras[0].push(t);
    else if (pos >= ultimo - MARGEN_CABECERA) cabeceras[ultimo].push(t);
    else items.push({ y: Y0 + pos * PASO, demorado: esDemorado(t), local: t.local, hueco: !esGps(t), partes: partesDeTren(t), punto: true });
  }
  for (const [idx, lista] of Object.entries(cabeceras)) {
    if (!lista.length) continue;
    const n = Number(idx);
    const y = Y0 + n * PASO;
    const porSalir = n === idxOrigen;
    const conGps = lista.filter(esGps);
    const estimadas = lista.filter((t) => !esGps(t));
    const demorados = lista.filter(esDemorado).sort((a, b) => b.demora - a.demora);
    const hueco = conGps.length === 0;

    if (lista.length === 1) {
      const t = lista[0];
      const partes = partesDeTren(t);
      if (!esDemorado(t)) partes.push({ txt: esGps(t) ? ` en ${NOMBRES[n]}` : porSalir ? " por salir" : " llegó", color: C.suave });
      items.push({ y, demorado: esDemorado(t), local: t.local, hueco, partes, punto: true });
      continue;
    }

    let primero = true;
    const resumen = (txt) => {
      items.push({ y, grupo: `cab${n}`, demorado: demorados.length > 0, negrita: false, local: false, hueco, punto: primero, partes: [{ txt, color: C.suave }] });
      primero = false;
    };
    if (conGps.length) resumen(`${conGps.length} en ${NOMBRES[n]}`);
    if (estimadas.length) resumen(`${estimadas.length} ${porSalir ? "por salir" : "llegaron"}`);
    for (const t of demorados.slice(0, MAX_DEMORADOS_CABECERA)) {
      items.push({ y, grupo: `cab${n}`, demorado: true, local: t.local, punto: false, partes: partesDeTren(t) });
    }
    if (demorados.length > MAX_DEMORADOS_CABECERA) {
      items.push({ y, grupo: `cab${n}`, demorado: true, local: false, punto: false, partes: [{ txt: `+${demorados.length - MAX_DEMORADOS_CABECERA} más con demora`, color: C.textoDemora }] });
    }
  }
  items.sort((a, b) => a.y - b.y);
  let previo = -Infinity;
  for (const it of items) {
    it.yEtiqueta = Math.max(it.y, previo + SEPARACION_ETIQUETAS);
    previo = it.yEtiqueta;
  }
  return items;
}

// trenes: salida de trenesParaMapa(). Devuelve un Buffer PNG.
export function generarImagenMapaDemorasClasico(trenes, horaTexto = "") {
  const vias = [
    { x: X_VIA_ONCE, items: elementosDeVia(trenes.filter((t) => /^moreno-once$/i.test(t.sentido || "")), NOMBRES.length - 1) },
    { x: X_VIA_MORENO, items: elementosDeVia(trenes.filter((t) => !/^moreno-once$/i.test(t.sentido || "")), 0) },
  ];
  // Alto según lo que haya que dibujar (las etiquetas de las cabeceras pueden bajar del final de la vía).
  const yUltimaEtiqueta = Math.max(0, ...vias.flatMap((v) => v.items.map((i) => i.yEtiqueta)));
  const H = Math.ceil(Math.max(Y0 + (NOMBRES.length - 1) * PASO + 24, yUltimaEtiqueta + 16) + 34);
  const canvas = createCanvas(W * S, H * S);
  const ctx = canvas.getContext("2d");
  ctx.scale(S, S);
  ctx.textBaseline = "middle";

  ctx.fillStyle = C.fondo;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = "left";
  ctx.fillStyle = C.texto;
  ctx.font = fuente(14, true);
  ctx.fillText("Tren Sarmiento · formaciones", 8, 14);
  if (horaTexto) {
    ctx.textAlign = "right";
    ctx.fillStyle = C.suave;
    ctx.font = fuente(12);
    ctx.fillText(horaTexto, W - 8, 14);
  }

  ctx.textAlign = "center";
  ctx.fillStyle = C.texto;
  ctx.font = fuente(12, true);
  ctx.fillText("Sentido Once", X_VIA_ONCE, 42);
  ctx.fillText("Sentido Moreno", X_VIA_MORENO, 42);

  const yFin = Y0 + (NOMBRES.length - 1) * PASO;
  ctx.strokeStyle = C.via;
  ctx.lineWidth = 2;
  for (const x of [X_VIA_ONCE, X_VIA_MORENO]) {
    ctx.beginPath();
    ctx.moveTo(x, Y0);
    ctx.lineTo(x, yFin);
    ctx.stroke();
  }
  ctx.strokeStyle = C.tick;
  ctx.lineWidth = 1;
  ctx.textAlign = "left";
  ctx.fillStyle = C.suave;
  ctx.font = fuente(12);
  NOMBRES.forEach((nombre, i) => {
    const y = Y0 + i * PASO;
    for (const x of [X_VIA_ONCE, X_VIA_MORENO]) {
      ctx.beginPath();
      ctx.moveTo(x - 6, y);
      ctx.lineTo(x + 6, y);
      ctx.stroke();
    }
    ctx.fillText(nombre, 8, y);
  });

  // Puntos: primero los comunes, arriba los demorados para que el aro no quede tapado.
  const puntos = vias.flatMap((v) => v.items.filter((i) => i.punto).map((i) => ({ ...i, x: v.x })));
  puntos.sort((a, b) => Number(a.demorado) - Number(b.demorado));
  const punto = (x, y, r, colorTipo, hueco) => {
    if (hueco) circulo(ctx, x, y, r, C.fondo, colorTipo, 1.5);
    else circulo(ctx, x, y, r, colorTipo, null);
  };
  for (const p of puntos) {
    const colorTipo = p.local ? C.local : C.comun;
    if (p.demorado) {
      circulo(ctx, p.x, p.y, 10, C.halo, C.demora, 1);
      punto(p.x, p.y, 5, colorTipo, p.hueco);
    } else {
      punto(p.x, p.y, 4, colorTipo, p.hueco);
    }
  }

  // Etiquetas a la derecha de cada vía. Si una no entra en la imagen, se achica la letra.
  // Los renglones de una cabecera van dentro de un recuadro gris (así no se confunden con
  // el número de otra formación que quede al lado) y, cuando una etiqueta quedó corrida de
  // su punto para no pisarse, una línea fina la une con su punto.
  ctx.textAlign = "left";
  for (const v of vias) {
    const haloDeGrupo = {};
    for (const it of v.items) if (it.grupo && it.punto && it.demorado) haloDeGrupo[it.grupo] = true;
    for (const it of v.items) {
      const conHalo = it.grupo ? !!haloDeGrupo[it.grupo] : it.punto && it.demorado;
      it.x0 = v.x + (conHalo ? 15 : 12);
      it.negritaFinal = it.negrita ?? it.demorado;
      let px = 12;
      const medir = () => it.partes.reduce((sum, p) => { ctx.font = fuente(px, it.negritaFinal); return sum + ctx.measureText(p.txt).width; }, 0);
      while (px > 9 && it.x0 + medir() > W - 10) px -= 1;
      it.px = px;
      it.ancho = medir();
    }
    // recuadros de cabecera
    const grupos = {};
    for (const it of v.items) if (it.grupo) (grupos[it.grupo] ||= []).push(it);
    for (const g of Object.values(grupos)) {
      const y1 = Math.min(...g.map((i) => i.yEtiqueta)) - 9;
      const y2 = Math.max(...g.map((i) => i.yEtiqueta)) + 9;
      const x1 = g[0].x0 - 5;
      const x2 = Math.max(...g.map((i) => i.x0 + i.ancho)) + 5;
      ctx.fillStyle = C.recuadro;
      ctx.beginPath();
      ctx.roundRect(x1, y1, x2 - x1, y2 - y1, 6);
      ctx.fill();
      for (const it of g) it.bordeIzq = x1;
    }
    // líneas guía de las etiquetas corridas
    ctx.strokeStyle = C.tick;
    ctx.lineWidth = 0.75;
    for (const it of v.items) {
      if (!it.punto || Math.abs(it.yEtiqueta - it.y) <= 3) continue;
      ctx.beginPath();
      ctx.moveTo(v.x + (it.demorado ? 10 : 5), it.y);
      ctx.lineTo((it.bordeIzq ?? it.x0 - 2) - 1, it.yEtiqueta);
      ctx.stroke();
    }
  }
  // puntos otra vez por encima de las líneas guía y los recuadros
  for (const p of puntos) {
    const colorTipo = p.local ? C.local : C.comun;
    if (p.demorado) {
      circulo(ctx, p.x, p.y, 10, C.halo, C.demora, 1);
      punto(p.x, p.y, 5, colorTipo, p.hueco);
    } else {
      punto(p.x, p.y, 4, colorTipo, p.hueco);
    }
  }
  for (const v of vias) {
    for (const it of v.items) {
      let x = it.x0;
      for (const p of it.partes) {
        ctx.font = fuente(it.px, it.negritaFinal);
        ctx.fillStyle = p.color;
        ctx.fillText(p.txt, x, it.yEtiqueta);
        x += ctx.measureText(p.txt).width;
      }
    }
  }

  // Referencias
  const yLeyenda = H - 20;
  ctx.font = fuente(12);
  ctx.textAlign = "left";
  ctx.fillStyle = C.suave;
  circulo(ctx, 14, yLeyenda, 4, C.comun, null);
  ctx.fillStyle = C.suave;
  ctx.fillText("Común", 23, yLeyenda);
  circulo(ctx, 76, yLeyenda, 4, C.local, null);
  ctx.fillStyle = C.suave;
  ctx.fillText("Local", 85, yLeyenda);
  circulo(ctx, 134, yLeyenda, 7, C.halo, C.demora, 1);
  circulo(ctx, 134, yLeyenda, 3, C.comun, null);
  ctx.fillStyle = C.suave;
  ctx.fillText("Demora", 146, yLeyenda);
  circulo(ctx, 212, yLeyenda, 4, C.fondo, C.comun, 1.5);
  ctx.fillStyle = C.suave;
  ctx.fillText("Estimada (hueco)", 221, yLeyenda);

  return canvas.toBuffer("image/png");
}


// ── Mapa estilo "lite" (el mismo diseño del sitio y de la app lite) ─────────────────────────────
// Dos vías: izquierda ▲ A Once, derecha ▼ A Moreno. Cada formación es una pastilla con su número:
// verde en horario, amarillo 10+, rojo 20+, fucsia local, gris transparente cancelada; borde
// punteado y algo de transparencia si la posición es estimada. Las demoras de 10+ min llevan
// además una etiqueta "+N" para que se lea sin abrir nada.
const L = {
  W: 360, FILA: 34, X_ONCE: 26, X_MORENO: 74, X_NOMBRE: 112, TOPE_TARJETA: 118, PX: 10,
  verde: "#15803D", amarillo: "#D97706", rojo: "#DC2626", fucsia: "#C026D3", gris: "#6B7280",
  navy: "#002B5C", azul: "#0055A4", muted: "#5A7A99", texto: "#1A2C42", via: "#E1EAF3", fondo: "#F2F7FB", borde: "#CDDAEA",
};

function rectRedondo(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function colorPastilla(t) {
  if (t.cancelado) return L.gris;
  if (t.local) return L.fucsia;
  if (t.demora >= 20) return L.rojo;
  if (t.demora >= UMBRAL_DEMORA_MIN) return L.amarillo;
  return L.verde;
}

function pastilla(ctx, cx, cy, texto, color, { estimada = false, cancelado = false, demora = 0 } = {}) {
  ctx.save();
  ctx.globalAlpha = cancelado ? 0.4 : estimada ? 0.78 : 1;
  ctx.shadowColor = "rgba(0,43,92,0.35)"; ctx.shadowBlur = 6; ctx.shadowOffsetY = 2;
  rectRedondo(ctx, cx - 23, cy - 13, 46, 26, 13);
  ctx.fillStyle = color; ctx.fill();
  ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.lineWidth = 2; ctx.strokeStyle = "#fff";
  if (estimada) ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = "#fff"; ctx.font = fuente(11, true).replace(FUENTE + ", sans-serif", "monospace"); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(texto, cx, cy + 0.5);
  ctx.restore();
  if (!cancelado && demora >= UMBRAL_DEMORA_MIN) {
    const et = `+${demora}`;
    ctx.save();
    ctx.font = fuente(9.5, true);
    const w = ctx.measureText(et).width + 8;
    const bx = cx + 23 - w + 8, by = cy + 7;
    rectRedondo(ctx, bx, by, w, 13, 6.5);
    ctx.fillStyle = "#fff"; ctx.fill();
    ctx.lineWidth = 1.2; ctx.strokeStyle = color; ctx.stroke();
    ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(et, bx + w / 2, by + 7);
    ctx.restore();
  }
}

// trenes: salida de trenesParaMapa(). Devuelve un Buffer PNG.
export function generarImagenMapaDemoras(trenes, horaTexto = "") {
  const n = NOMBRES.length;
  const ultimo = n - 1;
  const alto = Math.ceil(L.TOPE_TARJETA + 12 + n * L.FILA + 12 + 92);
  const canvas = createCanvas(L.W * S, alto * S);
  const ctx = canvas.getContext("2d");
  ctx.scale(S, S);
  ctx.fillStyle = L.fondo; ctx.fillRect(0, 0, L.W, alto);

  // Título y hora
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
  ctx.fillStyle = L.navy; ctx.font = fuente(17, true);
  ctx.fillText("Tren Sarmiento · formaciones", L.PX + 2, 28);
  if (horaTexto) { ctx.textAlign = "right"; ctx.fillStyle = L.muted; ctx.font = fuente(13); ctx.fillText(horaTexto, L.W - L.PX - 2, 28); }

  // Resumen: cuántas formaciones van hacia cada lado
  const hacia = { moreno: trenes.filter((t) => !/^moreno-once$/i.test(t.sentido || "")), once: trenes.filter((t) => /^moreno-once$/i.test(t.sentido || "")) };
  [["moreno", "hacia Moreno", L.PX], ["once", "hacia Once", L.W / 2 + 4]].forEach(([k, txt, x]) => {
    const w = L.W / 2 - L.PX - 4;
    rectRedondo(ctx, x, 40, w, 52, 12); ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 1; ctx.strokeStyle = L.borde; ctx.stroke();
    ctx.textAlign = "left"; ctx.fillStyle = L.navy; ctx.font = fuente(22, true); ctx.fillText(String(hacia[k].length), x + 10, 66);
    ctx.fillStyle = L.muted; ctx.font = fuente(12); ctx.fillText(txt, x + 10, 83);
  });

  // Tarjeta del mapa
  const ty = 104, th = alto - ty - 92;
  ctx.save(); ctx.shadowColor = "rgba(0,43,92,0.09)"; ctx.shadowBlur = 12; ctx.shadowOffsetY = 2;
  rectRedondo(ctx, L.PX, ty, L.W - 2 * L.PX, th, 16); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
  rectRedondo(ctx, L.PX, ty, L.W - 2 * L.PX, th, 16); ctx.lineWidth = 1; ctx.strokeStyle = L.borde; ctx.stroke();

  const ox = L.PX, y0 = ty + 40; // y0 = tope del primer renglón
  ctx.textAlign = "center"; ctx.fillStyle = L.muted; ctx.font = fuente(9.5, true);
  // Los triángulos se dibujan (Roboto no trae ▲▼ y salen como cuadraditos).
  [[L.X_ONCE, true, "ONCE"], [L.X_MORENO, false, "MORENO"]].forEach(([x, arriba, b]) => {
    const cx = ox + x, cy = ty + 15;
    ctx.beginPath();
    if (arriba) { ctx.moveTo(cx - 12, cy + 3); ctx.lineTo(cx - 8, cy - 3); ctx.lineTo(cx - 4, cy + 3); }
    else { ctx.moveTo(cx - 12, cy - 3); ctx.lineTo(cx - 8, cy + 3); ctx.lineTo(cx - 4, cy - 3); }
    ctx.closePath(); ctx.fill();
    ctx.fillText("A", cx + 3, ty + 18); ctx.fillText(b, cx, ty + 29);
  });

  // Vías
  const yEst = (i) => y0 + i * L.FILA + L.FILA / 2;
  [L.X_ONCE, L.X_MORENO].forEach((x) => { rectRedondo(ctx, ox + x - 2, yEst(0), 4, yEst(ultimo) - yEst(0), 2); ctx.fillStyle = L.via; ctx.fill(); });

  // Estaciones
  NOMBRES.forEach((nom, i) => {
    const cab = i === 0 || i === ultimo, y = yEst(i);
    [L.X_ONCE, L.X_MORENO].forEach((x) => {
      ctx.beginPath(); ctx.arc(ox + x, y, 6, 0, Math.PI * 2);
      ctx.fillStyle = cab ? L.navy : "#fff"; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = cab ? L.navy : L.azul; ctx.stroke();
    });
    ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = cab ? L.navy : L.texto; ctx.font = fuente(14, cab);
    ctx.fillText(nom, ox + L.X_NOMBRE, y + 0.5);
  });

  // Formaciones. En cada cabecera las que están juntas se resumen en una sola pastilla "×N".
  const dibujarVia = (lista, x) => {
    const sueltas = [], cabeceras = { 0: [], [ultimo]: [] };
    for (const t of lista) {
      const pos = Math.min(Math.max(t.posicion, 0), ultimo);
      if (pos <= MARGEN_CABECERA) cabeceras[0].push(t);
      else if (pos >= ultimo - MARGEN_CABECERA) cabeceras[ultimo].push(t);
      else sueltas.push({ t, y: yEst(pos) });
    }
    for (const [idx, grupo] of Object.entries(cabeceras)) {
      if (!grupo.length) continue;
      const y = yEst(Number(idx));
      if (grupo.length === 1) { sueltas.push({ t: grupo[0], y }); continue; }
      const peor = grupo.filter((t) => !t.cancelado).sort((a, b) => b.demora - a.demora)[0] || grupo[0];
      sueltas.push({ t: peor, y, resumen: `×${grupo.length}`, estimada: grupo.every((t) => !esGps(t)) });
    }
    sueltas.sort((a, b) => a.y - b.y).forEach(({ t, y, resumen, estimada }) =>
      pastilla(ctx, ox + x, y, resumen || String(t.numero ?? "?"), colorPastilla(t), { estimada: estimada ?? !esGps(t), cancelado: !!t.cancelado, demora: t.demora || 0 }));
  };
  dibujarVia(hacia.once, L.X_ONCE);
  dibujarVia(hacia.moreno, L.X_MORENO);

  // Leyenda
  const ly = ty + th + 18;
  const items = [["En horario", L.verde], ["Demora 10+", L.amarillo], ["Demora 20+", L.rojo], ["Local", L.fucsia], ["Cancelado", L.gris]];
  ctx.font = fuente(11.5); ctx.textBaseline = "middle";
  let lx = L.PX + 4, lyy = ly;
  items.forEach(([txt, col], i) => {
    const w = ctx.measureText(txt).width + 24;
    if (lx + w > L.W - L.PX) { lx = L.PX + 4; lyy += 18; }
    ctx.globalAlpha = txt === "Cancelado" ? 0.4 : 1;
    ctx.beginPath(); ctx.arc(lx + 4, lyy, 4.5, 0, Math.PI * 2); ctx.fillStyle = col; ctx.fill();
    ctx.globalAlpha = 1; ctx.fillStyle = L.muted; ctx.textAlign = "left"; ctx.fillText(txt, lx + 13, lyy + 0.5);
    lx += w;
  });
  ctx.fillStyle = L.muted; ctx.font = fuente(10.5); ctx.textAlign = "left";
  ctx.fillText("Borde punteado: posición estimada por horario (sin GPS).", L.PX + 4, lyy + 24);
  ctx.fillText("trensarmientoenlinea.com.ar/#mapa-vivo", L.PX + 4, lyy + 40);
  return canvas.toBuffer("image/png");
}

// Atajo para el bot: barrido + dibujo. Devuelve { png, trenes, demorados, porGps, estimadas, ubicaciones }.
export async function imagenMapaDemoras({ soloSiGrave = false } = {}) {
  const trenes = await trenesParaMapa();
  // Sin demoras graves no se dibuja nada: la imagen no se va a compartir.
  if (soloSiGrave && !demoraGrave(trenes)) return null;
  const png = generarImagenMapaDemoras(trenes, hora(new Date().toISOString()));
  const porGps = trenes.filter(esGps).length;
  return { png, trenes, grave: demoraGrave(trenes), demorados: trenes.filter(esDemorado).length, porGps, estimadas: trenes.length - porGps, ubicaciones: lineasUbicacionDemoradas(trenes) };
}
