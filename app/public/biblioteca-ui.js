/* 📚 Biblioteca: vídeos, páginas y documentos que ayudan, con su índice (abre el vídeo en ese segundo o el documento en esa página).
   La usan /biblioteca.html (oficina) y la app móvil. window.Biblioteca = { montar(caja), abrir() (hoja a pantalla completa), enlaceEn(texto), guardar(url) } */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v; else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'open'].includes(k)) n[k] = !!v; else if (k === 'value') n.value = v;
      else if (v != null && v !== false) n.setAttribute(k, v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  async function api(metodo, url, cuerpo) {
    const r = await fetch(url, { method: metodo, credentials: 'same-origin', headers: cuerpo ? { 'Content-Type': 'application/json' } : {}, body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    if (r.status === 401) { location.replace(location.pathname === '/mi-dia.html' ? '/pin.html' : '/login.html'); throw new Error('Sesión caducada'); }
    const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `Error ${r.status}`); return d;
  }
  let tT; function toast(m, error) { const t = document.getElementById('toast'); if (!t) return; (document.querySelector('dialog[open]') || document.body).append(t); t.textContent = m; t.className = `toast ver${error ? ' error' : ''}`; clearTimeout(tT); tT = setTimeout(() => { t.className = 'toast'; document.body.append(t); }, 3600); }
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const mmss = (s) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const fecha = (f) => new Date(f).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
  const enlaceEn = (t) => (String(t || '').match(/https?:\/\/[^\s<>"']+/i) || [null])[0]?.replace(/[).,;]+$/, '') || null;
  const esYoutube = (u) => /^https?:\/\/((www|m|music)\.)?(youtube\.com\/(watch|shorts|live)|youtu\.be\/)/i.test(u || '');
  const guardar = (url, nota) => api('POST', '/api/biblioteca', { url, nota });

  /* ---------- ver: vídeo propio o página de un documento ---------- */
  function visor(titulo, ...cuerpo) {
    const d = el('dialog', { class: 'bib-visor', 'aria-label': titulo }); d.append(el('div', { class: 'bib-visor-cab' }, el('b', {}, titulo), el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: () => d.close() }, '✕')), ...cuerpo);
    d.addEventListener('close', () => { d.querySelector('video')?.pause(); const t = d.querySelector('#toast'); if (t) document.body.append(t); d.remove(); }); document.body.append(d); d.showModal(); return d;
  }
  function verVideo(f, s = 0) {
    const v = el('video', { src: `/api/biblioteca/${f.id}/archivo#t=${s}`, controls: '', playsinline: '', preload: 'metadata' }); v.addEventListener('loadedmetadata', () => { if (s) v.currentTime = s; v.play().catch(() => {}); }, { once: true });
    visor(f.titulo, v, f.indice.length ? el('ol', { class: 'bib-ind' }, f.indice.map((x) => el('li', {}, el('button', { type: 'button', onclick: () => { v.currentTime = x.s; v.play().catch(() => {}); } }, el('b', {}, mmss(x.s)), ` ${x.texto}`)))) : null);
  }
  function verPagina(f, n = 1) {
    let p = n; const img = el('img', { alt: '' }); const cual = el('span', {}); const ant = el('button', { type: 'button', onclick: () => ir(p - 1) }, '‹ Anterior'); const sig = el('button', { type: 'button', onclick: () => ir(p + 1) }, 'Siguiente ›');
    const caja = el('div', { class: 'bib-pag' }, img);
    function ir(k) { p = Math.min(Math.max(1, k), f.paginas); img.src = `/api/biblioteca/${f.id}/pagina/${p}`; img.alt = `Página ${p}`; cual.textContent = `Página ${p} de ${f.paginas}`; ant.disabled = p <= 1; sig.disabled = p >= f.paginas; caja.scrollTop = 0; }
    visor(f.titulo, el('div', { class: 'bib-pag-b' }, ant, cual, sig, el('a', { class: 'boton', href: `/api/biblioteca/${f.id}/archivo`, target: '_blank', rel: 'noopener' }, 'Abrir el PDF')), caja); ir(n);
  }
  const abre = (f, x) => { // enlace o botón que abre la ficha (o un punto de su índice)
    if (f.clase === 'youtube') return { href: `${f.url}${x ? `&t=${x.s}s` : ''}`, target: '_blank', rel: 'noopener' };
    if (f.clase === 'video') return { type: 'button', onclick: () => verVideo(f, x?.s || 0) }; if (f.clase === 'pdf') return { type: 'button', onclick: () => verPagina(f, x?.pagina || 1) };
    return { href: f.url, target: '_blank', rel: 'noopener noreferrer' };
  };
  const nodo = (a, clase, ...h) => el(a.href ? 'a' : 'button', { ...a, class: clase }, ...h);

  function montar(caja) {
    const est = { d: null, q: '', tema: null, taller: false, abiertos: new Set() }; let reloj = null; let vivo = true;
    const url = el('input', { type: 'url', placeholder: 'Pega el enlace de un vídeo o una página', 'aria-label': 'Enlace', autocomplete: 'off' });
    const fich = el('input', { type: 'file', accept: 'application/pdf,video/mp4,video/quicktime,video/webm', hidden: true, onchange: () => { const f = fich.files[0]; fich.value = ''; if (f) subir(f); } });
    const bG = el('button', { type: 'submit', class: 'primario' }, 'Guardar'); const bS = el('button', { type: 'button', onclick: () => fich.click() }, 'Subir PDF o vídeo');
    const form = el('form', { class: 'bib-nuevo', onsubmit: async (ev) => {
      ev.preventDefault(); if (!url.value.trim()) { url.focus(); return; } bG.disabled = true;
      try { const r = await guardar(url.value.trim()); url.value = ''; await tras(r); } catch (e) { toast(e.message, true); } finally { bG.disabled = false; } } }, url, bG, bS, fich);
    const busca = el('input', { type: 'search', placeholder: 'Buscar también dentro de los vídeos: «bisagra», «TIG»…', 'aria-label': 'Buscar en la Biblioteca', oninput: () => { est.q = busca.value; lista(); } });
    const chips = el('div', { class: 'bib-chips' }); const ul = el('div', { class: 'bib-lista' }); caja.classList.add('bib'); caja.replaceChildren(form, busca, chips, ul);
    async function tras(r) { if (r.repetido) { toast(r.id ? 'Ya lo tenías guardado: aquí está' : 'Ya está guardado. Falta que la oficina lo marque como útil para el taller', !r.id); if (r.id) { est.tema = null; est.taller = false; busca.value = est.q = ''; } } else toast('Guardado. La IA está preparando la ficha'); await cargar(); if (r.id) { const n = ul.querySelector(`[data-id="${r.id}"]`); n?.scrollIntoView({ block: 'center' }); n?.classList.add('nueva'); } }
    async function subir(f) {
      if (f.size > 60 * 1024 * 1024) return toast('Pasa de 60 MB', true); bS.disabled = true; bS.textContent = 'Subiendo…'; const tipo = f.type || (/\.pdf$/i.test(f.name) ? 'application/pdf' : /\.mov$/i.test(f.name) ? 'video/quicktime' : 'video/mp4');
      try { const r = await fetch('/api/biblioteca/archivo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': tipo, 'X-Nombre': encodeURIComponent(f.name) }, body: f }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `Error ${r.status}`); await tras(d); }
      catch (e) { toast(e.message, true); } finally { bS.disabled = false; bS.textContent = 'Subir PDF o vídeo'; }
    }
    async function cargar() {
      est.d = await api('GET', '/api/biblioteca'); if (!vivo) return; pintar(); clearTimeout(reloj);
      if (est.d.fichas.some((f) => f.estado === 'leyendo')) reloj = setTimeout(() => { if (caja.isConnected && !document.querySelector('dialog.bib-dlg[open]')) cargar().catch(() => {}); else if (caja.isConnected) reloj = setTimeout(() => cargar().catch(() => {}), 5000); }, 4000);
    }
    const hacer = async (fn, ok) => { try { await fn(); if (ok) toast(ok); await cargar(); } catch (e) { toast(e.message, true); } };
    function pintar() {
      const n = new Map(); for (const f of est.d.fichas) for (const e of f.etiquetas) n.set(e, (n.get(e) || 0) + 1); if (est.tema && !n.has(est.tema)) est.tema = null;
      const c = (t, on, fn) => el('button', { type: 'button', 'aria-pressed': String(on), class: on ? 'on' : '', onclick: () => { fn(); pintar(); } }, t);
      const orden = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')).slice(0, 14); if (est.tema && !orden.some(([t]) => t === est.tema)) orden.push([est.tema, n.get(est.tema)]);
      chips.replaceChildren(...[est.d.gestiona && est.d.fichas.some((f) => f.taller) ? c('Útil para el taller', est.taller, () => { est.taller = !est.taller; }) : null, ...orden.map(([t, k]) => c(`${t} ${k}`, est.tema === t, () => { est.tema = est.tema === t ? null : t; }))].filter(Boolean)); lista();
    }
    function lista() {
      const ps = norm(est.q).split(/\s+/).filter(Boolean); const hay = (t) => ps.length && ps.some((p) => norm(t).includes(p));
      const xs = est.d.fichas.filter((f) => (!est.tema || f.etiquetas.includes(est.tema)) && (!est.taller || f.taller)).filter((f) => { const t = norm([f.titulo, f.titulo_original, f.autor, f.resumen, f.nota, f.archivo_nombre, ...f.etiquetas, ...f.indice.map((x) => x.texto)].join(' ')); return ps.every((p) => t.includes(p)); });
      ul.replaceChildren(...(xs.length ? xs.map((f) => ficha(f, hay)) : [el('p', { class: 'bib-nada' }, est.d.fichas.length ? 'Nada con eso. Prueba con otra palabra.' : 'Aún no hay nada. Pega arriba el enlace de un vídeo que te haya servido, o desde el móvil usa Compartir › Planéalo.')]));
    }
    function ficha(f, hay) {
      const leyendo = f.estado === 'leyendo'; const dan = f.indice.filter((x) => hay(x.texto)); const todo = est.abiertos.has(f.id); const ver = todo ? f.indice : dan.length ? dan : f.indice.slice(0, 5); const quedan = f.indice.length - ver.length;
      const icono = { pdf: '📄', video: '🎬', web: '🌐', tiktok: '🎵', enlace: '🔗' }[f.clase];
      return el('article', { class: 'bib-f', 'data-id': f.id },
        nodo(abre(f), `bib-mini ${f.clase}`, f.clase === 'youtube' ? el('img', { src: `https://i.ytimg.com/vi/${f.video}/mqdefault.jpg`, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('span', { 'aria-hidden': 'true' }, icono), f.duracion_s ? el('i', {}, mmss(f.duracion_s)) : f.paginas ? el('i', {}, `${f.paginas} pág.`) : null, el('span', { class: 'bib-oculto' }, 'Abrir')),
        el('div', { class: 'bib-c' }, el('h3', {}, nodo(abre(f), 'bib-t', f.titulo || f.url)),
          el('p', { class: 'bib-de' }, [f.autor, `guardado por ${f.de || '—'} el ${fecha(f.creado)}`].filter(Boolean).join(' · ')),
          leyendo ? el('p', { class: 'bib-ley' }, 'La IA lo está leyendo. Puede tardar un par de minutos.') : null, f.resumen ? el('p', {}, f.resumen) : null, !leyendo && f.error ? el('p', { class: 'bib-err' }, f.error) : null, f.nota ? el('p', { class: 'bib-nota' }, f.nota) : null,
          ver.length ? el('ol', { class: 'bib-ind' }, ver.map((x) => el('li', {}, nodo(abre(f, x), hay(x.texto) ? 'da' : '', el('b', {}, x.pagina ? `pág. ${x.pagina}` : mmss(x.s)), ` ${x.texto}`)))) : null,
          quedan > 0 || (todo && f.indice.length > 5) ? el('button', { type: 'button', class: 'bib-mas', onclick: () => { if (todo) est.abiertos.delete(f.id); else est.abiertos.add(f.id); lista(); } }, todo ? 'Ver menos' : `Ver ${quedan} más`) : null,
          el('div', { class: 'bib-pie' }, f.etiquetas.map((t) => el('button', { type: 'button', class: 'bib-tag', onclick: () => { est.tema = t; pintar(); } }, t)), el('span', { class: 'bib-hueco' }),
            est.d.gestiona ? el('label', { class: 'bib-taller' }, el('input', { type: 'checkbox', checked: f.taller, onchange: (ev) => hacer(() => api('PUT', `/api/biblioteca/${f.id}`, { taller: ev.target.checked }), ev.target.checked ? 'Ya lo ven los operarios en su móvil' : 'Los operarios ya no lo ven') }), ' Útil para el taller') : null,
            f.puede ? el('button', { type: 'button', class: 'mini', onclick: () => editar(f) }, 'Editar') : null)));
    }
    function editar(f) {
      const pag = f.clase === 'pdf'; const conInd = ['youtube', 'video', 'pdf'].includes(f.clase); const linea = (x) => `${pag ? x.pagina : mmss(x.s)} ${x.texto}`;
      const ti = el('input', { type: 'text', maxlength: 200, value: f.titulo || '' }); const re = el('textarea', { rows: 3, maxlength: 600, value: f.resumen || '' }); const et = el('input', { type: 'text', value: f.etiquetas.join(', '), placeholder: 'Soldadura, Herrajes' }); const no = el('textarea', { rows: 2, maxlength: 1000, value: f.nota || '', placeholder: 'Por qué nos sirve' }); const ind = el('textarea', { rows: 7, value: f.indice.map(linea).join('\n') });
      const campo = (t, c, a) => el('label', {}, el('span', {}, t), c, a ? el('small', {}, a) : null);
      const d = el('dialog', { class: 'bib-dlg' }); d.append(el('form', { onsubmit: async (ev) => {
        ev.preventDefault(); const malas = []; const indice = !conInd ? undefined : ind.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(?:p[aá]g\.?\s*)?([\d:]+)\s+(.+)$/i); if (!m) malas.push(l); return m && (pag ? { pagina: Number(m[1]), texto: m[2] } : { tiempo: m[1], texto: m[2] }); });
        if (malas.length) return toast(`Cada línea empieza por ${pag ? 'la página' : 'el tiempo'}. Mira: «${malas[0].slice(0, 40)}»`, true); const c = { nota: no.value };
        if (ti.value !== (f.titulo || '')) c.titulo = ti.value; if (re.value !== (f.resumen || '')) c.resumen = re.value; if (et.value !== f.etiquetas.join(', ')) c.etiquetas = et.value.split(','); if (conInd && ind.value !== f.indice.map(linea).join('\n')) c.indice = indice;
        try { await api('PUT', `/api/biblioteca/${f.id}`, c); d.close(); toast('Guardado'); await cargar(); } catch (e) { toast(e.message, true); } } },
      el('h3', {}, 'Editar la ficha'), campo('Título', ti), campo('Resumen', re), campo('Etiquetas, separadas por comas', et), campo('Nota', no), conInd ? campo('Índice', ind, pag ? 'Una línea por punto: la página y qué se explica. Ejemplo: 12 Tabla de aprietes' : 'Una línea por punto: el tiempo y qué se ve. Ejemplo: 1:05 Punteado') : null,
      el('div', { class: 'bib-dlg-b' }, el('button', { type: 'button', class: 'peligro', onclick: () => { if (confirm('¿Quitar de la Biblioteca? No se puede deshacer.')) { d.close(); hacer(() => api('DELETE', `/api/biblioteca/${f.id}`), 'Quitado'); } } }, 'Quitar'),
        f.estado !== 'leyendo' && f.clase !== 'enlace' ? el('button', { type: 'button', onclick: () => { d.close(); hacer(() => api('POST', `/api/biblioteca/${f.id}/leer`), 'La IA lo vuelve a leer'); } }, 'Volver a leer') : null, el('span', { class: 'bib-hueco' }), el('button', { type: 'button', onclick: () => d.close() }, 'Cancelar'), el('button', { type: 'submit', class: 'primario' }, 'Guardar'))));
      d.addEventListener('close', () => { const t = d.querySelector('#toast'); if (t) document.body.append(t); d.remove(); }); document.body.append(d); d.showModal();
    }
    const listo = cargar().catch((e) => { ul.replaceChildren(el('p', { class: 'bib-nada' }, e.message)); });
    return { listo, tras, recargar: cargar, soltar: () => { vivo = false; clearTimeout(reloj); } };
  }
  // en la app móvil: hoja a pantalla completa
  function abrir(resultado) {
    const caja = el('div', {}); const d = el('dialog', { class: 'bib-hoja', 'aria-label': 'Biblioteca' }, el('div', { class: 'bib-hoja-cab' }, el('button', { type: 'button', class: 'ghost', 'aria-label': 'Volver', onclick: () => d.close() }, '←'), el('b', {}, '📚 Biblioteca')), caja);
    document.body.append(d); d.showModal(); const m = montar(caja); d.addEventListener('close', (ev) => { if (ev.target !== d) return; m.soltar(); const t = d.querySelector('#toast'); if (t) document.body.append(t); d.remove(); });
    if (resultado) m.listo.then(() => m.tras(resultado)); return m;
  }
  window.Biblioteca = { montar, abrir, enlaceEn, esYoutube, guardar };
})();
