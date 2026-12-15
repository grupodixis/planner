/* 🎙 Asistente por voz: conversación en tiempo real con Sara (Gemini Live) desde el ✨ Asistente, en la oficina y en
   el móvil. Hablas y te contesta hablando; consulta el sistema con tus permisos y lo que haya que cambiar (un
   imprevisto, un recordatorio…) sale como tarjeta: no se guarda nada hasta que pulsas ✔. */
(() => {
  'use strict';
  if (window.iaVoz) return;
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['disabled', 'hidden'].includes(k)) n[k] = !!v;
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const desB64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
  const puede = () => !!(navigator.mediaDevices?.getUserMedia && window.AudioContext && window.AudioWorkletNode && window.WebSocket);
  let activa = null;

  async function abrir({ pagina = location.pathname, alCerrar } = {}) {
    if (activa) return;
    if (!puede()) { window.s360.aviso?.('Este navegador no permite hablar con el asistente. Usa Chrome o Safari actualizados.', true); return; }
    let mic;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch { window.s360.aviso?.('Permite el micrófono para hablar con el asistente', true); return; }
    const ctx = new AudioContext(); await ctx.resume();
    await ctx.audioWorklet.addModule('/empleo-mic.js');
    const fuente = ctx.createMediaStreamSource(mic);
    const nodoMic = new AudioWorkletNode(ctx, 'empleo-mic'); fuente.connect(nodoMic);
    const salida = ctx.createGain(); const anal = ctx.createAnalyser(); anal.fftSize = 256; salida.connect(anal); salida.connect(ctx.destination);
    const st = { ws: null, listo: false, mudo: false, fin: false, inicio: Date.now(), reconexiones: 0, conv: [], buf: { ia: '', usuario: '' }, fuentes: new Set(), prox: 0, pico: 0, conversacion_id: null, props: new Map() };
    activa = st;

    // pantalla
    const orb = el('div', { class: 'em-orb' }); const estado = el('p', { class: 'iav-estado' }, 'Conectando…'); const reloj = el('span', { class: 'iav-reloj' }, '0:00');
    const subt = el('div', { class: 'iav-subt' }); const tarjetas = el('div', { class: 'iav-tarjetas' });
    const bMudo = el('button', { type: 'button', class: 'ghost', onclick: () => { st.mudo = !st.mudo; bMudo.textContent = st.mudo ? '🎙 Activar micrófono' : '🔇 Silenciar'; } }, '🔇 Silenciar');
    const bFin = el('button', { type: 'button', class: 'primario', onclick: () => terminar() }, '✕ Terminar');
    const capa = el('div', { class: 'iav', role: 'dialog', 'aria-label': 'Asistente por voz' },
      el('div', { class: 'iav-caja' },
        el('div', { class: 'iav-cab' }, el('b', {}, '🎙 Sara · asistente de Planéalo'), reloj),
        el('div', { class: 'iav-escena' }, orb), estado, subt, tarjetas,
        el('div', { class: 'iav-pie' }, bMudo, bFin),
        el('small', { class: 'iav-nota' }, 'Consulta con tus permisos. Lo que haya que cambiar sale en una tarjeta: se guarda cuando le dices «sí» o pulsas ✔.')));
    capa.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') terminar(); });
    document.body.append(capa);
    document.documentElement.classList.add('iac-bloqueo');

    const pintarSub = () => {
      const ult = st.conv.slice(-2);
      if (st.buf.usuario) ult.push({ rol: 'usuario', texto: st.buf.usuario });
      if (st.buf.ia) ult.push({ rol: 'ia', texto: st.buf.ia });
      subt.replaceChildren(...ult.slice(-3).map((x) => el('p', { class: x.rol === 'ia' ? 'q' : 'a' }, x.texto)));
    };
    const cerrarTurno = (rol) => { const t = st.buf[rol].trim(); if (t) st.conv.push({ rol, texto: t }); st.buf[rol] = ''; };
    const guardar = () => (st.conversacion_id ? fetch('/api/ia/voz/progreso', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversacion_id: st.conversacion_id, conversacion: st.conv }) }).catch(() => {}) : Promise.resolve());
    const hablando = () => st.prox > ctx.currentTime + 0.05;
    const parar = () => { for (const s of st.fuentes) { try { s.stop(); } catch { /* ya parado */ } } st.fuentes.clear(); st.prox = ctx.currentTime; };
    const reproducir = (buf, rate) => {
      const pcm = new Int16Array(buf); const ab = ctx.createBuffer(1, pcm.length, rate); const ch = ab.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
      const s = ctx.createBufferSource(); s.buffer = ab; s.connect(salida);
      st.prox = Math.max(st.prox, ctx.currentTime + 0.03); s.start(st.prox); st.prox += ab.duration;
      st.fuentes.add(s); s.onended = () => st.fuentes.delete(s);
    };
    const enviar = (o) => { if (st.ws && st.ws.readyState === 1) st.ws.send(JSON.stringify(o)); };
    const decir = (texto) => enviar({ realtimeInput: { text: texto } });
    nodoMic.port.onmessage = (ev) => { st.pico = ev.data.pico; if (st.listo && !st.mudo && !st.fin) enviar({ realtimeInput: { audio: { data: b64(ev.data.pcm), mimeType: `audio/pcm;rate=${ctx.sampleRate}` } } }); };

    // tarjeta de un cambio preparado: ✔ lo guarda (con tus permisos) y se lo cuenta a Sara
    function tarjeta(p) {
      const hecha = p.estado === 'hecha'; const cancelada = p.estado === 'cancelada';
      const t = el('div', { class: `iac-prop ${p.estado}` },
        el('div', { class: 'iac-prop-tit' }, hecha ? '✔ ' : cancelada ? '✕ ' : '✎ ', p.titulo),
        el('dl', {}, (p.campos || []).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, String(v))])),
        ...(p.avisos || []).map((a) => el('p', { class: 'iac-prop-aviso' }, `⚠ ${a}`)),
        p.error ? el('p', { class: 'iac-prop-err' }, `✕ ${p.error}`) : null);
      if (hecha) t.append(el('p', { class: 'iac-prop-ok' }, 'Guardado.', p.enlace ? [' ', el('a', { href: p.enlace, target: '_blank' }, p.enlace.startsWith('/pendientes') ? 'Ver en 📋 Mis pendientes →' : 'Abrir →')] : null));
      else if (cancelada) t.append(el('p', { class: 'iac-prop-ok' }, 'Cancelado: no se ha guardado nada.'));
      else {
        const ok = el('button', { type: 'button', class: 'primario', onclick: async () => {
          ok.disabled = true; ok.textContent = 'Guardando…';
          try { Object.assign(p, await api('POST', `/api/ia/propuestas/${p.id}/confirmar`)); decir(`(${nombre()} ha confirmado en la pantalla: «${p.titulo}». Ya está guardado; díselo en una frase.)`); }
          catch (e) { p.error = e.message; decir(`(Al confirmar «${p.titulo}» ha dado este error: ${e.message}. Explícaselo en una frase.)`); }
          pintarTarjetas();
        } }, '✔ Confirmar');
        t.append(el('div', { class: 'iac-prop-acc' }, ok,
          el('button', { type: 'button', class: 'ghost', onclick: async () => { try { await api('POST', `/api/ia/propuestas/${p.id}/cancelar`); p.estado = 'cancelada'; decir(`(${nombre()} ha cancelado «${p.titulo}»: no se guarda.)`); } catch (e) { p.error = e.message; } pintarTarjetas(); } }, '✕ Cancelar')));
      }
      return t;
    }
    const nombre = () => (window.s360.usuario?.()?.nombre || 'La persona').split(' ')[0];
    const pintarTarjetas = () => tarjetas.replaceChildren(...[...st.props.values()].slice(-3).reverse().map(tarjeta));

    // herramientas: las pide Gemini, se ejecutan en el servidor como tú, y la respuesta vuelve a Gemini
    async function herramientas(fcs) {
      estado.textContent = 'Consultando…';
      let r;
      const ultimo = st.buf.usuario.trim() || [...st.conv].reverse().find((x) => x.rol === 'usuario')?.texto || '';
      try { r = await api('POST', '/api/ia/voz/herramienta', { conversacion_id: st.conversacion_id, ultimo, llamadas: fcs.map((f) => ({ id: f.id, name: f.name, args: f.args || {} })) }); }
      catch (e) { r = { respuestas: fcs.map((f) => ({ id: f.id, name: f.name, response: { error: e.message } })) }; }
      for (const x of r.respuestas) if (x.propuesta) st.props.set(x.propuesta.id, x.propuesta);
      pintarTarjetas();
      enviar({ toolResponse: { functionResponses: r.respuestas.map((x) => ({ id: x.id, name: x.name, response: x.response })) } });
      estado.textContent = '';
    }

    const datos = new Uint8Array(anal.frequencyBinCount);
    const anim = () => {
      if (st.fin) return;
      anal.getByteFrequencyData(datos); const ag = datos.reduce((a, b) => a + b, 0) / datos.length / 255;
      const yo = st.mudo ? 0 : Math.min(1, st.pico * 2);
      orb.style.transform = `scale(${1 + Math.max(ag * 1.6, yo * 0.5)})`; orb.classList.toggle('habla', hablando()); orb.classList.toggle('escucha', !hablando() && yo > 0.08);
      if (st.listo && estado.textContent !== 'Consultando…') estado.textContent = hablando() ? 'Sara está hablando…' : st.mudo ? 'Micrófono silenciado' : 'Te escucho…';
      const sg = Math.round((Date.now() - st.inicio) / 1000); reloj.textContent = `${Math.floor(sg / 60)}:${String(sg % 60).padStart(2, '0')}`;
      if (sg > (st.minutos || 14) * 60) terminar();
      requestAnimationFrame(anim);
    };

    async function terminar() {
      if (st.fin) return; st.fin = true; activa = null;
      cerrarTurno('usuario'); cerrarTurno('ia');
      try { st.ws?.close(); } catch { /* */ }
      mic.getTracks().forEach((x) => x.stop());
      ctx.close().catch(() => {});
      await guardar();
      capa.remove(); document.documentElement.classList.remove('iac-bloqueo');
      const pend = [...st.props.values()].filter((p) => p.estado === 'pendiente').length;
      if (pend) window.s360.aviso?.(`Quedan ${pend} cambio(s) sin confirmar: están en la conversación del asistente`);
      alCerrar?.(st.conversacion_id);
    }

    async function conectar() {
      st.listo = false; estado.textContent = st.reconexiones ? 'Se ha cortado. Reconectando…' : 'Conectando…';
      const s = await api('POST', '/api/ia/voz/sesion', { pagina, conversacion_id: st.conversacion_id, conversacion: st.conv });
      st.conversacion_id = s.conversacion_id; st.minutos = s.minutos;
      for (const url of s.urls) {
        const ok = await new Promise((resolver) => {
          let abierta = false;
          const ws = new WebSocket(url); st.ws = ws;
          ws.onopen = () => ws.send(JSON.stringify({ setup: s.setup }));
          ws.onmessage = async (ev) => {
            let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
            if (m.setupComplete) { abierta = true; st.listo = true; resolver(true); decir(s.inicio); return; }
            const sc = m.serverContent;
            if (sc) {
              if (sc.interrupted) parar();
              if (sc.inputTranscription?.text) { if (st.buf.ia) cerrarTurno('ia'); st.buf.usuario += sc.inputTranscription.text; }
              if (sc.outputTranscription?.text) { if (st.buf.usuario) cerrarTurno('usuario'); st.buf.ia += sc.outputTranscription.text; }
              for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) reproducir(desB64(p.inlineData.data), Number((String(p.inlineData.mimeType || '').match(/rate=(\d+)/) || [])[1]) || 24000);
              if (sc.turnComplete) { cerrarTurno('ia'); guardar(); }
              pintarSub();
            }
            if (m.toolCall?.functionCalls?.length) herramientas(m.toolCall.functionCalls);
            if (m.goAway) { /* Gemini avisa de que cerrará: se reconecta al cerrar */ }
          };
          ws.onclose = () => {
            if (!abierta) { resolver(false); return; }
            if (st.fin) return;
            st.listo = false; cerrarTurno('usuario'); cerrarTurno('ia');
            st.reconexiones += 1;
            if (st.reconexiones > 4) { estado.textContent = 'No conseguimos reconectar.'; setTimeout(terminar, 1500); return; }
            guardar().finally(() => setTimeout(() => conectar().catch(() => terminar()), 700));
          };
        });
        if (ok) return;
      }
      throw new Error('No se pudo conectar con el asistente por voz. Inténtalo en un momento.');
    }
    requestAnimationFrame(anim);
    try { await conectar(); }
    catch (e) { window.s360.aviso?.(e.message, true); terminar(); }
  }

  window.iaVoz = { abrir, puede };
})();
