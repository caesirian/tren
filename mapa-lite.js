/* mapa-lite.js — el mismo mapa de formaciones de la app lite/ (mismo diseño y movimiento), para la web.
 * Expone la misma interfaz que mapa-vivo.js: MapaVivo.crear({contenedor, api, estadoEl, hooks}). */
(function (global) {
  "use strict";
  var FILA = 48, MAX_V = 0.012, HORIZ_S = 45;
  var CSS = ".ml { --fucsia:#C026D3; max-width:440px; margin:0 auto; }\n.ml-stage { isolation:isolate; }\n.ml .leyenda { display:flex; flex-wrap:wrap; gap:6px 12px; font-size:12px; color:var(--muted); padding:10px 4px 0; }\n.ml .leyenda i { display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:5px; vertical-align:-1px; }\n.mapa-resumen { display:flex; gap:8px; margin-bottom:10px; }\n.mapa-resumen div { flex:1; background:#fff; border:1px solid var(--border); border-radius:12px; padding:8px 10px; font-size:12px; color:var(--muted); }\n.mapa-resumen b { display:block; font-size:22px; color:var(--navy); }\n.mapa-wrap { background:#fff; border:1px solid var(--border); border-radius:16px; padding:6px 0 6px; box-shadow:0 2px 12px rgba(0,43,92,.07); }\n.mapa-cab { position:relative; height:34px; font-size:11px; font-weight:800; color:var(--muted); text-transform:uppercase; letter-spacing:.4px; }\n.mapa-cab span { position:absolute; top:10px; width:48px; text-align:center; line-height:1.15; font-size:10px; }\n.ml-stage { position:relative; margin:0; }\n.rail { position:absolute; width:4px; border-radius:2px; background:#E1EAF3; top:12px; }\n.m-est { position:absolute; left:0; right:0; height:48px; display:flex; align-items:center; pointer-events:none; }\n.m-est i { position:absolute; width:12px; height:12px; border-radius:50%; background:#fff; border:3px solid var(--blue); left:22px; }\n.m-est i.d2 { left:70px; } .m-est.cab i { border-color:var(--navy); background:var(--navy); }\n.m-est span { position:absolute; left:112px; font-size:14px; color:var(--text); } .m-est.cab span { font-weight:800; color:var(--navy); }\n.m-tren { position:absolute; width:46px; height:26px; margin:-13px 0 0 0; border-radius:13px; border:2px solid #fff; color:#fff; font:800 11px/22px ui-monospace,Menlo,Consolas,monospace; text-align:center; box-shadow:0 2px 6px rgba(0,43,92,.35); will-change:top; z-index:3; padding:0; }\n.m-tren.ok { background:var(--green); } .m-tren.demorado { background:var(--yellow); } .m-tren.muy-demorado { background:var(--red); } .m-tren.cancelado { background:#6B7280; }\n.m-tren.local { background:var(--fucsia); } .m-tren.est { opacity:.78; border-style:dashed; }\n.ml-stage.con-mio .m-tren:not(.mio) { opacity:.3; }\n.m-tren.mio { z-index:5; opacity:1; box-shadow:0 0 0 3px #fff, 0 0 0 6px var(--celeste), 0 3px 10px rgba(0,43,92,.45); }\n.m-tren.cancelado, .m-tren.cancelado.mio, .ml-stage.con-mio .m-tren.cancelado, #mapaStage.con-mio .m-tren.cancelado { background:#6B7280; opacity:.4; }\n.mi-barra { display:none; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px 12px; margin-bottom:10px; padding:10px 12px; background:#fff; border:1px solid var(--border); border-radius:12px; font-size:13px; font-weight:600; color:var(--navy); }\n.mi-barra.on { display:flex; }\n.mi-barra button { min-height:36px; padding:0 10px; border:0; background:transparent; color:var(--blue); font:inherit; font-weight:700; text-decoration:underline; }\n.ml-hoja button.btn-mio { position:static; width:auto; height:44px; margin-top:10px; padding:0 18px; border-radius:999px; background:var(--blue); color:#fff; font:700 14px/1 inherit; }\n.ml-hoja { position:fixed; left:0; right:0; bottom:0; margin:0 auto; max-width:520px; z-index:1200; background:#fff; border-radius:18px 18px 0 0; box-shadow:0 -8px 30px rgba(0,43,92,.25); padding:16px 18px 18px; transform:translateY(120%); visibility:hidden; pointer-events:none; transition:transform .22s ease, visibility 0s .22s; }\n.ml-hoja.abierta { transform:none; visibility:visible; pointer-events:auto; transition:transform .22s ease; }\n.ml-hoja h4 { margin:0 0 4px; font-size:18px; color:var(--navy); } .ml-hoja p { margin:3px 0; font-size:14px; color:var(--text); }\n.ml-hoja button { position:absolute; right:12px; top:10px; border:0; background:#EEF3F8; border-radius:50%; width:32px; height:32px; font-size:16px; }\n.ml-hoja button.btn-mio { position:static; width:auto; height:44px; }";
  function esc(t) { return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) { return { "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]; }); }
  function bonito(n) { return n === "Padua" ? "San A. de Padua" : n; }
  function viaDe(t) {
    var d = (t.destino || "").toLowerCase();
    if (d.indexOf("once") !== -1) return "vuelta";
    if (d.indexOf("moreno") !== -1) return "ida";
    return t.sentido === "Moreno-Once" ? "vuelta" : "ida";
  }
  function claseDemora(t) { return t.cancelado ? "cancelado" : t.demoraMax >= 20 ? "muy-demorado" : t.demoraMax >= 10 ? "demorado" : "ok"; }

  function crear(o) {
    var hooks = o.hooks || {}, raiz = o.contenedor;
    if (!document.getElementById("ml-css")) { var s = document.createElement("style"); s.id = "ml-css"; s.textContent = CSS; document.head.appendChild(s); }
    raiz.classList.add("ml");
    raiz.innerHTML = '<div class="mapa-resumen"><div><b data-n="ida">–</b>hacia Moreno</div><div><b data-n="vuelta">–</b>hacia Once</div></div>' +
      '<div class="mapa-wrap"><div class="mapa-cab"><span style="left:2px">▲ A Once</span><span style="left:50px">▼ A Moreno</span></div><div class="ml-stage"></div></div>' +
      '<div class="leyenda"><span><i style="background:#15803D"></i>En horario</span><span><i style="background:#D97706"></i>Demora 10+</span>' +
      '<span><i style="background:#DC2626"></i>Demora 20+</span><span><i style="background:#C026D3"></i>Local</span><span><i style="background:#6B7280;opacity:.4"></i>Cancelado (transparente)</span></div>' +
      '<p class="leyenda" style="padding-top:6px">Posición real por GPS cuando el tren lo informa; si no, estimada por horario (borde punteado). Tocá una formación para ver el detalle.</p>';
    var st = raiz.querySelector(".ml-stage");
    var hoja = document.createElement("div"); hoja.className = "ml-hoja"; hoja.id = "mlHoja"; hoja.setAttribute("role", "dialog");
    hoja.innerHTML = '<button type="button" aria-label="Cerrar">✕</button><div></div>';
    document.body.appendChild(hoja);
    var hojaTxt = hoja.querySelector("div"), ultimo = null, movs = {}, elMov = {}, nEstMapa = 0, mioT = null, siguiendo = true, ultimoFrame = performance.now(), timer = null, enCurso = false, arrancado = false;

    function armarMapa(nombres) {
      var n = nombres.length;
      var h = '<div class="rail" style="left:26px;height:' + (n - 1) * FILA + 'px"></div><div class="rail" style="left:74px;height:' + (n - 1) * FILA + 'px"></div>';
      nombres.forEach(function (nom, i) {
        h += '<div class="m-est' + (i === 0 || i === n - 1 ? " cab" : "") + '" style="top:' + i * FILA + 'px"><i></i><i class="d2"></i><span>' + esc(bonito(nom)) + "</span></div>";
      });
      st.style.height = n * FILA + "px"; st.innerHTML = h; elMov = {}; movs = {};
    }
    function fijarObjetivo(clave, via, t, tData) {
    var p = Math.min(Math.max(Number(t.posicion) || 0, 0), nEstMapa - 1);
    var e = movs[clave];
    if (!e) { e = movs[clave] = { via: via, pos: null, v: 0, t0: 0, tData: 0, disp: null }; }
    var dir = via === "ida" ? 1 : -1, dt = (tData - e.tData) / 1000;
    if (e.pos !== null && dt > 0.5) { // solo si es una muestra nueva (no el mismo dato en caché)
      var v = t.cancelado && t.fuente !== "gps" ? 0 : Math.min(Math.max(((p - e.pos) / dt) * dir, 0), MAX_V);
      e.v = e.v * 0.5 + v * 0.5;
    }
    if (e.pos === null || dt > 0.5) { e.pos = p; e.t0 = performance.now(); e.tData = tData; }
    if (e.disp === null || Math.abs(e.disp - p) > 1.5) e.disp = p; // primer dato o salto grande: ubicar directo
  }

    function pintar(d) {
      var nombres = d && d.estaciones;
      if (!nombres || nombres.length < 2) return { ida: 0, vuelta: 0 };
      ultimo = d;
      if (nombres.length !== nEstMapa) { nEstMapa = nombres.length; armarMapa(nombres); }
      var cuenta = { ida: 0, vuelta: 0 }, vivos = {};
      var tData = d.consultadoEn ? Date.parse(d.consultadoEn) : Date.now();
      var mio = hooks.mio ? hooks.mio(d) : null;
      mioT = mio ? mio.tren : null;
      (d.trenes || []).forEach(function (t, i) {
        var via = viaDe(t); cuenta[via]++;
        var clave = via + ":" + (t.numero != null ? t.numero : "i" + i);
        vivos[clave] = 1;
        var b = elMov[clave];
        if (!b) {
          b = document.createElement("button"); b.type = "button";
          b.style.top = (t.posicion * FILA + FILA / 2) + "px";
          st.appendChild(b); elMov[clave] = b;
        }
        b.className = "m-tren " + claseDemora(t) + (t.local ? " local" : "") + (t.fuente === "estimada" ? " est" : "") + (mioT === t ? " mio" : "");
        b.style.left = (via === "ida" ? 51 : 3) + "px";
        b.textContent = t.numero != null ? t.numero : "?";
        b.setAttribute("data-i", i);
        fijarObjetivo(clave, via, t, tData);
      });
      Object.keys(elMov).forEach(function (k) { if (!vivos[k]) { elMov[k].remove(); delete elMov[k]; delete movs[k]; } });
      st.classList.toggle("con-mio", !!mioT);
      raiz.querySelector('[data-n="ida"]').textContent = cuenta.ida;
      raiz.querySelector('[data-n="vuelta"]').textContent = cuenta.vuelta;
      if (hooks.despues) hooks.despues(d, mio);
      return cuenta;
    }
    function refrescar() { if (ultimo) pintar(ultimo); else if (hooks.despues) hooks.despues(null, null); }
    function enPantalla() { var r = st.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; }
    function cuadro(now) {
      var dt = Math.min((now - ultimoFrame) / 1000, 0.25);
      ultimoFrame = now;
      if (!document.hidden) {
        Object.keys(movs).forEach(function (k) {
          var e = movs[k], el = elMov[k];
          if (!el) return;
          var dir = e.via === "ida" ? 1 : -1, edad = Math.min((now - e.t0) / 1000, HORIZ_S);
          var pred = Math.min(Math.max(e.pos + dir * e.v * edad, 0), nEstMapa - 1);
          var p = e.disp + (pred - e.disp) * (1 - Math.exp(-dt / 1.5));
          if ((p - e.disp) * dir < 0 && Math.abs(pred - e.disp) < 0.5) p = e.disp;
          e.disp = p;
          el.style.top = (p * FILA + FILA / 2) + "px";
        });
        var m = siguiendo && mioT && enPantalla() ? st.querySelector(".m-tren.mio") : null;
        if (m) {
          var r = m.getBoundingClientRect(), dy = r.top + r.height / 2 - window.innerHeight / 2;
          if (Math.abs(dy) > 3) window.scrollBy({ top: dy * (1 - Math.exp(-dt / 0.4)), behavior: "instant" });
        }
      }
      requestAnimationFrame(cuadro);
    }
    function ubicacionTren(t, nombres) {
    var n = nombres.length, p = Math.min(Math.max(t.posicion, 0), n - 1), k = Math.floor(p), f = p - k;
    var a = bonito(nombres[k]), b = bonito(nombres[Math.min(k + 1, n - 1)]);
    return f < 0.12 ? "cerca de " + a : f > 0.88 ? "cerca de " + b : viaDe(t) === "ida" ? "entre " + a + " y " + b : "entre " + b + " y " + a;
  }

    function detalle(i) {
      var t = ultimo && ultimo.trenes[i]; if (!t) return;
      var dem = t.cancelado ? "Cancelado" : t.demoraMax ? "+" + t.demoraMax + " min de demora" : "En horario";
      var esm = hooks.esMio ? hooks.esMio(t) : false;
      hojaTxt.innerHTML = "<h4>Formación " + esc(t.numero != null ? "#" + t.numero : "") + (t.local ? " · LOCAL " + esc(t.origenLocal || "") : "") + "</h4>" +
        "<p><b>Destino:</b> " + esc(t.destino || "?") + "</p><p><b>Ubicación:</b> " + esc(ubicacionTren(t, ultimo.estaciones)) + "</p><p><b>Próxima estación:</b> " + esc(bonito(t.proximaEstacion || "–")) + "</p><p><b>Estado:</b> " + dem + "</p>" +
        "<p>" + (t.fuente === "gps" ? "📡 Posición por GPS del tren" : "≈ Posición estimada por horario") + (t.origenInusual ? " · ⚠ origen inusual" : "") + "</p>" +
        (t.numero == null ? "" : '<button type="button" class="btn-mio">' + (esm ? "✕ Dejar de seguir este tren" : "📍 Marcar como mi tren") + "</button>");
      var b = hojaTxt.querySelector(".btn-mio");
      if (b) b.addEventListener("click", function () {
        hoja.classList.remove("abierta");
        if (esm) { if (hooks.quitar) hooks.quitar(); } else { siguiendo = true; if (hooks.marcar) hooks.marcar(t, viaDe(t)); }
        refrescar();
      });
      hoja.classList.add("abierta");
    }
    st.addEventListener("click", function (e) { var b = e.target.closest(".m-tren"); if (b) detalle(+b.getAttribute("data-i")); });
    hoja.firstChild.addEventListener("click", function () { hoja.classList.remove("abierta"); });
    ["wheel", "touchstart"].forEach(function (ev) { window.addEventListener(ev, function () { siguiendo = false; }, { passive: true }); });

    var fmtH = new Intl.DateTimeFormat("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit", hour12: false });
    function estado(x) { if (o.estadoEl) o.estadoEl.textContent = x; }
    function actualizar() {
      if (enCurso || document.hidden) return;
      enCurso = true; clearTimeout(timer);
      var ctl = new AbortController(), to = setTimeout(function () { ctl.abort(); }, 12000);
      fetch(o.api, { cache: "no-store", signal: ctl.signal })
        .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
        .then(function (j) { pintar(j); estado("🕐 en vivo · " + fmtH.format(new Date())); })
        .catch(function (e) { console.error("mapa:", e); estado("🕐 sin conexión, reintentando…"); })
        .then(function () { clearTimeout(to); enCurso = false; timer = setTimeout(actualizar, 10000); });
    }
    function iniciar() {
      if (arrancado) return; arrancado = true;
      requestAnimationFrame(cuadro);
      document.addEventListener("visibilitychange", function () { if (!document.hidden) actualizar(); });
      actualizar();
    }
    function centrarMio(suave) {
      var m = st.querySelector(".m-tren.mio"); if (!m || !enPantalla()) return;
      var r = m.getBoundingClientRect();
      window.scrollBy({ top: r.top + r.height / 2 - window.innerHeight / 2, behavior: suave ? "smooth" : "auto" });
    }
    return { iniciar: iniciar, pintar: pintar, refrescar: refrescar, datos: function () { return ultimo; },
      seguir: function (v) { if (v !== undefined) siguiendo = !!v; return siguiendo; }, centrarMio: centrarMio, mio: function () { return mioT; } };
  }
  global.MapaVivo = { crear: crear, viaDe: viaDe, claseDemora: claseDemora, bonito: bonito };
})(window);
