/* Página pública de empleo (sin sesión).
   ?o=<token>  la oferta: datos de contacto, consentimiento y CV
   ?c=<token>  su entrevista por voz con la asistente (Gemini Live en tiempo real) */
(() => {
  'use strict';
  const app = document.getElementById('app');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'value') n.value = v ?? ''; else if (k === 'checked') n.checked = !!v; else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const q = new URLSearchParams(location.search);
  const api = async (m, u, b) => { const r = await fetch(u, { method: m, headers: b ? { 'Content-Type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'No se pudo'); return j; };
  const hoja = (...h) => app.replaceChildren(el('div', { class: 'hoja em' }, ...h));
  const error = (m) => hoja(el('p', { class: 'vacio' }, m));

  async function oferta(t) {
    let d; try { d = await api('GET', `/api/empleo/o/${encodeURIComponent(t)}`); } catch (e) { return error(e.message); }
    const p = d.puesto; document.title = `${p.nombre} · ${d.empresa}`;
    const f = { nombre: el('input', { autocomplete: 'name', required: true }), telefono: el('input', { type: 'tel', autocomplete: 'tel' }), email: el('input', { type: 'email', autocomplete: 'email' }), localidad: el('input', { autocomplete: 'address-level2' }),
      consentimiento: el('input', { type: 'checkbox' }), bolsa: el('input', { type: 'checkbox' }), cv: el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp' }) };
    const msg = el('p', { class: 'error' });
    hoja(el('span', { class: 'emp' }, d.empresa), el('h1', {}, p.nombre),
      p.descripcion ? el('p', { class: 'txt' }, p.descripcion) : null,
      (p.requisitos || []).length ? [el('b', {}, 'Buscamos'), el('ul', {}, p.requisitos.map((r) => el('li', {}, r.texto)))] : null,
      el('p', {}, [p.zona && `📍 ${p.zona}`, p.jornada && `🕐 ${p.jornada}`, p.incorporacion && `📅 ${p.incorporacion}`].filter(Boolean).join('   ')),
      el('form', { onsubmit: async (e) => {
        e.preventDefault(); msg.textContent = '';
        const b = e.submitter; b.disabled = true;
        try {
          const r = await api('POST', `/api/empleo/o/${encodeURIComponent(t)}`, { nombre: f.nombre.value, telefono: f.telefono.value, email: f.email.value, localidad: f.localidad.value, consentimiento: f.consentimiento.checked, bolsa: f.bolsa.checked });
          const fi = f.cv.files[0];
          if (fi) { if (fi.size > 6e6) throw new Error('El CV pasa de 6 MB'); await fetch(`/api/empleo/c/${r.token}/cv`, { method: 'POST', headers: { 'Content-Type': fi.type }, body: fi }); }
          location.replace(`/empleo.html?c=${r.token}`);
        } catch (er) { msg.textContent = er.message; b.disabled = false; }
      } },
      el('b', {}, 'Apúntate (5 minutos)'),
      el('label', {}, 'Nombre y apellidos', f.nombre), el('label', {}, 'Teléfono', f.telefono), el('label', {}, 'Correo', f.email), el('label', {}, 'Localidad', f.localidad), el('label', {}, 'CV (opcional: PDF o foto)', f.cv),
      el('label', { class: 'check' }, f.consentimiento, el('span', {}, `Acepto que ${d.empresa} trate mis datos para este proceso de selección. Se guardan como máximo 12 meses y después se borran; puedo pedir que se borren antes.`)),
      el('label', { class: 'check' }, f.bolsa, el('span', {}, 'Quiero que me tengáis en cuenta para otros puestos (bolsa de empleo).')),
      msg, el('button', { type: 'submit' }, 'Seguir: unas preguntas'),
      el('p', { class: 'legal' }, 'Después te hacemos unas preguntas sobre tu experiencia. Las contestas por escrito, a tu ritmo; si cierras, puedes seguir luego con el mismo enlace.')));
  }

  /* ---------- 🎙 entrevista por voz en tiempo real con el agente ---------- */
  async function entrevista(t) {
    let d; try { d = await api('GET', `/api/empleo/c/${encodeURIComponent(t)}`); } catch (e) { return error(e.message); }
    document.title = `Entrevista · ${d.empresa}`;
    if (d.hecha) return hoja(el('span', { class: 'emp' }, d.empresa), el('h1', {}, '¡Gracias!'), el('p', {}, `Hemos recibido tu entrevista${d.puesto ? ` para ${d.puesto}` : ''}. El equipo la escuchará y, si encajas, te llamaremos para conocernos.`), cvBloque(t, d));
    if (!d.consentimiento) {
      const ok = el('input', { type: 'checkbox' }); const bolsa = el('input', { type: 'checkbox' });
      return hoja(el('span', { class: 'emp' }, d.empresa), el('h1', {}, `Hola, ${d.nombre.split(' ')[0]}`), el('p', {}, `Te invitamos a una entrevista${d.puesto ? ` para ${d.puesto}` : ''}.`),
        el('label', { class: 'check' }, ok, el('span', {}, `Acepto que ${d.empresa} trate mis datos para este proceso de selección. Se guardan como máximo 12 meses y después se borran; puedo pedir que se borren antes.`)),
        el('label', { class: 'check' }, bolsa, el('span', {}, 'Quiero que me tengáis en cuenta para otros puestos (bolsa de empleo).')),
        el('button', { type: 'button', onclick: async () => { try { await api('POST', `/api/empleo/c/${encodeURIComponent(t)}/consentimiento`, { acepto: ok.checked, bolsa: bolsa.checked }); entrevista(t); } catch (e) { alert(e.message); } } }, 'Seguir'));
    }
    const graba = el('input', { type: 'checkbox' });
    const msg = el('p', { class: 'error' });
    const puede = !!(navigator.mediaDevices?.getUserMedia && window.AudioContext && window.AudioWorkletNode && window.WebSocket);
    hoja(el('span', { class: 'emp' }, `${d.empresa}${d.puesto ? ` · ${d.puesto}` : ''}`),
      el('h1', {}, d.empezada ? 'Seguimos con tu entrevista' : `Hola, ${d.nombre.split(' ')[0]} 👋`),
      el('p', {}, 'La entrevista es una conversación por voz con nuestra asistente de inteligencia artificial. Te hará unas preguntas sobre tu experiencia y tú le contestas hablando, con tus palabras, como en una llamada. Dura unos 10 minutos.'),
      el('ul', {}, el('li', {}, 'Busca un sitio tranquilo; mejor con auriculares.'), el('li', {}, 'Cuando el navegador te lo pida, deja usar el micrófono.'), el('li', {}, 'Puedes pedirle que repita una pregunta o pararla cuando quieras.'), el('li', {}, 'La asistente no decide nada: el equipo escucha la entrevista y te llamamos.')),
      el('label', { class: 'check' }, graba, el('span', {}, 'Acepto que se grabe la conversación para que el equipo de selección la escuche. Se borra junto con el resto de mis datos.')),
      puede ? null : el('p', { class: 'error' }, 'Este navegador no permite la entrevista por voz. Ábrela con Chrome o Safari actualizados.'),
      msg,
      el('button', { type: 'button', class: 'em-grande', disabled: !puede, onclick: (e) => { const b = e.currentTarget; if (!graba.checked) { msg.textContent = 'Marca que aceptas la grabación para empezar'; return; } b.disabled = true; msg.textContent = ''; reunion(t, d).catch((er) => { msg.textContent = er.message; b.disabled = false; }); } }, d.empezada ? '🎙 Seguir la entrevista' : '🎙 Empezar la entrevista'),
      cvBloque(t, d));
  }

  const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const desB64 = (s) => { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };

  async function reunion(t, d) {
    let mic;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
    catch { throw new Error('Sin micrófono no se puede hacer la entrevista. Permite el micrófono en el navegador y vuelve a pulsar.'); }
    const ctx = new AudioContext(); await ctx.resume();
    await ctx.audioWorklet.addModule('/empleo-mic.js');
    const fuente = ctx.createMediaStreamSource(mic);
    const nodoMic = new AudioWorkletNode(ctx, 'empleo-mic'); fuente.connect(nodoMic);
    const salida = ctx.createGain(); const anal = ctx.createAnalyser(); anal.fftSize = 256; salida.connect(anal); salida.connect(ctx.destination);
    // grabación de toda la conversación (los dos lados)
    const mezcla = ctx.createMediaStreamDestination(); fuente.connect(mezcla); salida.connect(mezcla);
    const tipoRec = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((x) => window.MediaRecorder?.isTypeSupported?.(x)) || '';
    const trozos = []; let rec = null;
    try { rec = new MediaRecorder(mezcla.stream, tipoRec ? { mimeType: tipoRec, audioBitsPerSecond: 32000 } : {}); rec.ondataavailable = (e) => e.data.size && trozos.push(e.data); rec.start(5000); } catch { rec = null; }

    const st = { ws: null, listo: false, mudo: false, terminando: false, fin: false, inicio: Date.now(), reconexiones: 0, conv: [], buf: { agente: '', candidato: '' }, fuentes: new Set(), prox: 0, picoMic: 0, avisoTiempo: false };
    // pantalla de la reunión
    const orb = el('div', { class: 'em-orb' }); const estado = el('p', { class: 'em-estado' }, 'Conectando…'); const reloj = el('span', { class: 'em-reloj' }, '0:00');
    const subt = el('div', { class: 'em-subt' });
    const bMudo = el('button', { type: 'button', class: 'ghost', onclick: () => { st.mudo = !st.mudo; bMudo.textContent = st.mudo ? '🎙 Activar micrófono' : '🔇 Silenciar'; } }, '🔇 Silenciar');
    const bFin = el('button', { type: 'button', class: 'ghost', onclick: () => { if (!confirm('¿Terminar la entrevista ahora?')) return; pedirFin('(El candidato quiere terminar ya: despídete en una frase y llama a terminar_entrevista.)'); } }, 'Terminar');
    app.replaceChildren(el('div', { class: 'hoja em em-reunion' }, el('div', { class: 'fila', style: 'justify-content:space-between' }, el('span', { class: 'emp' }, `${d.empresa} · entrevista`), reloj),
      el('div', { class: 'em-escena' }, orb, el('b', {}, 'Sara'), el('small', { class: 'legal' }, 'asistente de IA')), estado, subt, el('div', { class: 'fila', style: 'justify-content:center' }, bMudo, bFin)));

    const pintarSub = () => {
      const ult = [...st.conv.slice(-2)];
      if (st.buf.candidato) ult.push({ rol: 'candidato', texto: st.buf.candidato }); if (st.buf.agente) ult.push({ rol: 'agente', texto: st.buf.agente });
      subt.replaceChildren(...ult.slice(-3).map((x) => el('p', { class: x.rol === 'agente' ? 'q' : 'a' }, x.texto)));
    };
    const cerrarTurno = (rol) => { const tx = st.buf[rol].trim(); if (tx) st.conv.push({ rol, texto: tx }); st.buf[rol] = ''; };
    const guardar = () => fetch(`/api/empleo/c/${encodeURIComponent(t)}/voz/progreso`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversacion: st.conv }) }).catch(() => {});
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
    nodoMic.port.onmessage = (ev) => { st.picoMic = ev.data.pico; if (st.listo && !st.mudo && !st.fin) enviar({ realtimeInput: { audio: { data: b64(ev.data.pcm), mimeType: `audio/pcm;rate=${ctx.sampleRate}` } } }); };

    // animación y reloj
    const datos = new Uint8Array(anal.frequencyBinCount);
    const anim = () => {
      if (st.fin) return;
      anal.getByteFrequencyData(datos); const ag = datos.reduce((a, b) => a + b, 0) / datos.length / 255;
      const yo = st.mudo ? 0 : Math.min(1, st.picoMic * 2);
      orb.style.transform = `scale(${1 + Math.max(ag * 1.6, yo * 0.5)})`; orb.classList.toggle('habla', hablando()); orb.classList.toggle('escucha', !hablando() && yo > 0.08);
      if (st.listo) estado.textContent = st.terminando ? 'Terminando…' : hablando() ? 'Sara está hablando…' : st.mudo ? 'Micrófono silenciado' : 'Te escucho…';
      const sg = Math.round((Date.now() - st.inicio) / 1000); reloj.textContent = `${Math.floor(sg / 60)}:${String(sg % 60).padStart(2, '0')}`;
      if (!st.avisoTiempo && sg > (d.minutos || 12) * 60) { st.avisoTiempo = true; enviar({ realtimeInput: { text: '(Se acaba el tiempo: haz la última pregunta de cierre, despídete y llama a terminar_entrevista.)' } }); }
      if (sg > ((d.minutos || 12) + 3) * 60 && !st.terminando) terminar();
      requestAnimationFrame(anim);
    };

    function pedirFin(texto) {
      if (st.terminando) return; st.terminando = true;
      if (st.listo) enviar({ realtimeInput: { text: texto } });
      setTimeout(() => terminar(), 12000);
    }
    async function terminar() {
      if (st.fin) return; st.fin = true;
      cerrarTurno('candidato'); cerrarTurno('agente');
      try { st.ws?.close(); } catch { /* */ }
      mic.getTracks().forEach((x) => x.stop());
      app.replaceChildren(el('div', { class: 'hoja em' }, el('p', { class: 'cargando' }, 'Guardando la entrevista…')));
      if (rec && rec.state !== 'inactive') { await new Promise((ok) => { rec.onstop = ok; rec.stop(); }); }
      try { if (trozos.length) { const blob = new Blob(trozos, { type: (rec?.mimeType || 'audio/webm').split(';')[0] }); await fetch(`/api/empleo/c/${encodeURIComponent(t)}/voz/audio`, { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob }); } } catch { /* la transcripción ya está guardada */ }
      try { await api('POST', `/api/empleo/c/${encodeURIComponent(t)}/voz/fin`, { conversacion: st.conv, segundos: Math.round((Date.now() - st.inicio) / 1000) }); } catch { /* */ }
      ctx.close().catch(() => {});
      entrevista(t);
    }

    async function conectar() {
      st.listo = false; estado.textContent = st.reconexiones ? 'Se ha cortado. Reconectando…' : 'Conectando…';
      const s = await api('POST', `/api/empleo/c/${encodeURIComponent(t)}/voz/sesion`, { grabacion: true });
      d.minutos = s.minutos;
      if (!st.conv.length && s.conversacion?.length) st.conv = s.conversacion.slice();
      for (const url of s.urls) {
        const ok = await new Promise((resolver) => {
          let abierta = false;
          const ws = new WebSocket(url); st.ws = ws;
          ws.onopen = () => ws.send(JSON.stringify({ setup: s.setup }));
          ws.onmessage = async (ev) => {
            let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
            if (m.setupComplete) { abierta = true; st.listo = true; resolver(true); enviar({ realtimeInput: { text: s.inicio } }); return; }
            const sc = m.serverContent;
            if (sc) {
              if (sc.interrupted) parar();
              if (sc.inputTranscription?.text) { if (st.buf.agente) cerrarTurno('agente'); st.buf.candidato += sc.inputTranscription.text; }
              if (sc.outputTranscription?.text) { if (st.buf.candidato) { cerrarTurno('candidato'); guardar(); } st.buf.agente += sc.outputTranscription.text; }
              for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) reproducir(desB64(p.inlineData.data), Number((String(p.inlineData.mimeType || '').match(/rate=(\d+)/) || [])[1]) || 24000);
              if (sc.turnComplete) { cerrarTurno('agente'); guardar(); }
              pintarSub();
            }
            if (m.toolCall) {
              const fcs = m.toolCall.functionCalls || [];
              enviar({ toolResponse: { functionResponses: fcs.map((f) => ({ id: f.id, name: f.name, response: { ok: true } })) } });
              if (fcs.some((f) => f.name === 'terminar_entrevista')) {
                st.terminando = true;
                const esperar = () => (hablando() ? setTimeout(esperar, 400) : setTimeout(terminar, 700)); esperar();
              }
            }
          };
          ws.onclose = () => {
            if (!abierta) { resolver(false); return; }
            if (st.fin) return;
            st.listo = false;
            if (st.terminando) { terminar(); return; }
            cerrarTurno('candidato'); cerrarTurno('agente');
            st.reconexiones += 1;
            if (st.reconexiones > 4) { estado.textContent = 'No conseguimos reconectar.'; terminar(); return; }
            guardar().finally(() => setTimeout(() => conectar().catch(() => { estado.textContent = 'No conseguimos reconectar.'; terminar(); }), 800));
          };
        });
        if (ok) return;
      }
      throw new Error('No se pudo conectar con la entrevista. Inténtalo de nuevo en un momento.');
    }
    window.addEventListener('beforeunload', () => { if (!st.fin) { cerrarTurno('candidato'); cerrarTurno('agente'); guardar(); } });
    requestAnimationFrame(anim);
    try { await conectar(); }
    catch (e) { st.fin = true; mic.getTracks().forEach((x) => x.stop()); try { rec?.stop(); } catch { /* */ } ctx.close().catch(() => {}); entrevista(t); throw e; }
  }
  function cvBloque(t, d) {
    if (d.cv) return el('p', { class: 'legal' }, '📄 CV recibido.');
    const f = el('input', { type: 'file', accept: 'application/pdf,image/jpeg,image/png,image/webp', onchange: async () => { const fi = f.files[0]; if (!fi) return; if (fi.size > 6e6) return alert('Pasa de 6 MB'); const r = await fetch(`/api/empleo/c/${encodeURIComponent(t)}/cv`, { method: 'POST', headers: { 'Content-Type': fi.type }, body: fi }); if (r.ok) { d.cv = true; f.replaceWith(el('span', {}, '📄 CV recibido. ¡Gracias!')); } else alert('No se pudo subir'); } });
    return el('label', {}, '¿Quieres añadir tu CV? (opcional)', f);
  }

  if (q.get('o')) oferta(q.get('o'));
  else if (q.get('c')) entrevista(q.get('c'));
  else error('Enlace no válido.');
})();
