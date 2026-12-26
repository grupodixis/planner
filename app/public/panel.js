/* ⌂ Inicio en el ordenador: las apps de tu rol (Launchpad, que ordenas a tu gusto) y el dashboard de tu rol.
   Las cifras salen de /api/inicio/panel/<rol>: las mismas que ves en cada pantalla, con tus permisos. */
(async () => {
  'use strict';
  let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
  window.s360.iniciar(yo);
  const { api, aviso } = window.s360;
  const caja = document.getElementById('ini');
  const el = (t, a = {}, ...h) => { const n = document.createElement(t); for (const [k, v] of Object.entries(a)) { if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (p.startsWith('--')) n.style.setProperty(p, x); else n.style[p] = x; } else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v); } n.append(...h.flat(Infinity).filter((x) => x != null && x !== false)); return n; };
  const guardado = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { return null; } return null; };

  // icono y color de cada app (si su nombre no trae ya el suyo)
  const ICONO = { '/': '📅', '/gantt.html': '📈', '/parte.html': '📋', '/bandeja.html': '📥', '/incidencias.html': '⚠', '/proyectos.html': '🗂', '/obras.html': '🏗',
    '/clientes.html': '👥', '/presupuestos2.html': '🧾', '/compras.html': '🛒', '/compras.html?vista=locales': '🏪', '/compras.html?vista=proveedores': '🏭',
    '/logistica.html': '🧱', '/recursos.html': '👷', '/recursos.html?tipo=areas': '🏭', '/recursos.html?tipo=calendario': '🌴', '/capacidades.html': '🧠', '/biblioteca.html': '📚', '/informes.html': '⏱', '/gestor-informes.html': '📈', '/personas.html': '👥', '/comunicados.html': '📣', '/seleccion.html': '🧑‍💼' };
  const COLOR = { Personas: '#2a1f33', Comercial: '#3a1d1d', Proyectos: '#1d2b3a', 'Planificación': '#16301c', Materiales: '#33270f', Compras: '#2b2140', 'Administración': '#1f2a2a', Recursos: '#262626', Otras: '#222' };
  const EMOJI = /^(\p{Extended_Pictographic}\uFE0F?(?:\u200D\p{Extended_Pictographic}\uFE0F?)*|[＋↶✉⚙])\uFE0F?\s*/u;
  const catalogo = new Map(window.s360.apps().map((a) => {
    const m = a.texto.match(EMOJI);
    return [a.href, { ...a, icono: m ? m[1] : (ICONO[a.href] || '▫'), nombre: a.texto.replace(EMOJI, '') }];
  }));

  const est = { d: null, panel: null, editando: false, apps: [] };
  const num = () => window.s360numMenu || {};

  function tile(a, editable) {
    const n = num()[a.href]?.n || 0;
    const t = el('a', { href: a.href, class: 'ini-app', title: a.desc || a.nombre, draggable: editable ? 'true' : null, 'data-href': a.href },
      el('span', { class: 'ini-ico', style: { background: COLOR[a.grupo] || 'var(--panel)' } }, a.icono, n ? el('span', { class: 'ini-num', title: num()[a.href]?.titulo || '' }, String(n)) : null),
      el('span', { class: 'nom' }, a.nombre),
      editable ? el('button', { type: 'button', class: 'ini-quitar', title: 'Quitar de mis apps', 'aria-label': `Quitar ${a.nombre}`, onclick: (ev) => { ev.preventDefault(); est.apps = est.apps.filter((h) => h !== a.href); pintarApps(); } }, '✕') : null);
    if (editable) {
      t.addEventListener('click', (ev) => ev.preventDefault());
      t.addEventListener('dragstart', (ev) => { ev.stopPropagation(); t.classList.add('arrastrando'); est.arrastre = { app: a.href, grupo: a.grupo }; ev.dataTransfer.setData('text/plain', a.href); ev.dataTransfer.effectAllowed = 'move'; });
      t.addEventListener('dragend', () => { t.classList.remove('arrastrando'); est.arrastre = null; });
      // solo se puede soltar en otra app de la misma área: las apps no salen de su grupo
      t.addEventListener('dragover', (ev) => { if (est.arrastre?.app && est.arrastre.grupo === a.grupo) { ev.preventDefault(); ev.stopPropagation(); } });
      t.addEventListener('drop', (ev) => {
        const de = est.arrastre?.app; if (!de || de === a.href || est.arrastre.grupo !== a.grupo) return;
        ev.preventDefault(); ev.stopPropagation();
        const l = est.apps.filter((h) => h !== de); l.splice(l.indexOf(a.href), 0, de); est.apps = l; est.arrastre = null; pintarApps();
      });
    }
    return t;
  }

  const secApps = el('section');
  function pintarApps() {
    const lista = est.apps.map((h) => catalogo.get(h)).filter(Boolean);
    const otras = [...catalogo.values()].filter((a) => !est.apps.includes(a.href));
    const acciones = est.editando
      ? [el('button', { type: 'button', class: 'primario', onclick: async () => { try { await api('PUT', '/api/inicio/mis-apps', { apps: est.apps, colores: est.colores }); est.d.apps = [...est.apps]; est.d.colores = { ...est.colores }; est.d.propias = true; est.editando = false; aviso('Guardado'); pintarApps(); } catch (e) { aviso(e.message); } } }, 'Guardar'),
        el('button', { type: 'button', class: 'ghost', onclick: async () => { try { await api('PUT', '/api/inicio/mis-apps', { apps: null }); est.apps = [...est.d.apps_rol]; est.d.apps = [...est.d.apps_rol]; est.d.propias = false; est.editando = false; aviso('Vuelven a ser las de tu rol'); pintarApps(); } catch (e) { aviso(e.message); } } }, 'Volver a lo del rol'),
        el('button', { type: 'button', class: 'ghost', onclick: () => { est.apps = [...est.d.apps]; est.colores = { ...(est.d.colores || {}) }; est.editando = false; pintarApps(); } }, 'Cancelar')]
      : [el('button', { type: 'button', class: 'ghost', onclick: () => { est.editando = true; pintarApps(); } }, '✎ Ordenar'),
        el('button', { type: 'button', class: 'ghost', onclick: todas }, 'Todas las apps ▸'),
        est.d.puede_roles ? el('button', { type: 'button', class: 'ghost', title: 'Las apps que ve cada rol al entrar', onclick: porRoles }, '⚙ Por rol') : null];
    secApps.replaceChildren(
      el('div', { class: 'ini-sec-cab' }, el('b', {}, 'Tus apps'),
        el('span', { class: 'ayuda' }, est.editando ? 'Arrastra un área por su título para moverla, y las apps dentro de su área; 🎨 para su color, ✕ para quitar y ＋ para añadir' : (est.d.propias ? 'ordenadas a tu gusto' : 'las de tu rol · ✎ Ordenar para ajustarlas')),
        el('span', { class: 'acciones' }, acciones)),
      !lista.length ? el('p', { class: 'ini-vacio' }, 'No tienes apps fijadas: ✎ Ordenar para añadirlas.')
        : porAreas(lista, est.editando),
      ...(est.editando && otras.length ? [el('div', { class: 'ini-mas' }, otras.map((a) => el('button', { type: 'button', class: 'ghost mini', title: a.desc || '', onclick: () => {
        const l = est.apps; let i = -1; l.forEach((h, k) => { if (catalogo.get(h)?.grupo === a.grupo) i = k; });
        if (i < 0) l.push(a.href); else l.splice(i + 1, 0, a.href); pintarApps();
      } }, `＋ ${a.icono} ${a.nombre}`)))] : []));
  }
  // Tus apps agrupadas por área: un recuadro por área con su nombre, uno detrás de otro (saltan de línea solos).
  // Las áreas salen en el orden de tu primera app de cada una; dentro, en tu orden. Pinchando el título se pliega.
  const TITULO = { Personas: '#e09ae8', Comercial: '#f08a8a', Proyectos: '#8ab4f0', 'Planificación': '#8ad69a', Materiales: '#f0c07a', Compras: '#b89af0', 'Administración': '#86d0c8', Recursos: '#cfcfcf', Otras: '#aaa' };
  // color de un área: el que elegiste o el de serie; de él salen el título, el borde, el fondo y los iconos
  const colorDe = (g) => est.colores?.[g] || null;
  const estiloArea = (g) => (colorDe(g) ? { '--c': colorDe(g), '--b': colorDe(g), '--ico': `color-mix(in srgb, ${colorDe(g)} 32%, #161616)` } : { '--c': TITULO[g] || '#aaa', '--b': COLOR[g] || '#333' });
  function selectorColor(g) {
    const inp = el('input', { type: 'color', value: colorDe(g) || TITULO[g] || '#aaaaaa', 'aria-label': `Color de ${g}`, title: 'Color del recuadro',
      oninput: (ev) => { est.colores = { ...est.colores, [g]: ev.target.value }; const s = ev.target.closest('.ini-area'); for (const [k, v] of Object.entries(estiloArea(g))) s.style.setProperty(k, v); } });
    return el('span', { class: 'ini-color' }, el('label', { title: 'Color del recuadro' }, '🎨', inp),
      colorDe(g) ? el('button', { type: 'button', class: 'ini-color-x', title: 'Volver al color de serie', onclick: () => { const c = { ...est.colores }; delete c[g]; est.colores = c; pintarApps(); } }, '↺') : null);
  }
  function porAreas(lista, editando) {
    const grupos = new Map();
    for (const a of lista) { if (!grupos.has(a.grupo)) grupos.set(a.grupo, []); grupos.get(a.grupo).push(a); }
    // la lista queda ordenada por áreas (así lo que se guarda es lo que se ve)
    if (editando) est.apps = [...grupos.values()].flat().map((a) => a.href);
    let plegadas = []; try { plegadas = JSON.parse(guardado('ini-plegadas') || '[]'); } catch { plegadas = []; }
    const moverArea = (de, a) => {
      const orden = [...grupos.keys()].filter((g) => g !== de); orden.splice(orden.indexOf(a), 0, de);
      est.apps = orden.flatMap((g) => grupos.get(g).map((x) => x.href)); pintarApps();
    };
    return el('div', { class: `ini-areas${editando ? ' ini-editando' : ''}` }, [...grupos].map(([g, apps]) => {
      const plegada = !editando && plegadas.includes(g);
      if (editando) {
        const sec = el('section', { class: 'ini-area', style: estiloArea(g), 'aria-label': g, draggable: 'true' },
          el('span', { class: 'ini-area-t ini-asa', title: 'Arrastra para mover el área' }, '⠿ ', g === 'Otras' ? 'Otros' : g, selectorColor(g)),
          el('div', { class: 'ini-apps' }, apps.map((a) => tile(a, true))));
        sec.addEventListener('dragstart', (ev) => { if (est.arrastre?.app) return; est.arrastre = { area: g }; sec.classList.add('arrastrando'); ev.dataTransfer.setData('text/plain', g); ev.dataTransfer.effectAllowed = 'move'; });
        sec.addEventListener('dragend', () => { sec.classList.remove('arrastrando'); est.arrastre = null; });
        sec.addEventListener('dragover', (ev) => { if (est.arrastre?.area && est.arrastre.area !== g) { ev.preventDefault(); sec.classList.add('soltar'); } });
        sec.addEventListener('dragleave', () => sec.classList.remove('soltar'));
        sec.addEventListener('drop', (ev) => { sec.classList.remove('soltar'); const de = est.arrastre?.area; if (!de || de === g) return; ev.preventDefault(); est.arrastre = null; moverArea(de, g); });
        return sec;
      }
      const avisos = apps.reduce((t, a) => t + (num()[a.href]?.n || 0), 0);
      return el('section', { class: `ini-area${plegada ? ' plegada' : ''}`, style: estiloArea(g), 'aria-label': g },
        el('button', { type: 'button', class: 'ini-area-t', 'aria-expanded': String(!plegada), title: plegada ? 'Desplegar' : 'Plegar', onclick: () => {
          const l = plegada ? plegadas.filter((x) => x !== g) : [...plegadas, g]; guardado('ini-plegadas', JSON.stringify(l)); pintarApps();
        } }, g === 'Otras' ? 'Otros' : g, plegada ? el('span', { class: 'ini-area-n' }, `${apps.length}${avisos ? ` · ${avisos} avisos` : ''} ▸`) : null),
        plegada ? null : el('div', { class: 'ini-apps' }, apps.map((a) => tile(a, false))));
    }));
  }
  document.addEventListener('s360:pendientes', () => { if (!est.editando && est.d) pintarApps(); });

  function todas() {
    const grupos = new Map();
    for (const a of catalogo.values()) { if (!grupos.has(a.grupo)) grupos.set(a.grupo, []); grupos.get(a.grupo).push(a); }
    const dlg = el('dialog', {}, el('h3', { style: { marginTop: 0 } }, 'Todas tus apps'),
      [...grupos].map(([g, l]) => [el('h4', { style: { margin: '14px 0 8px' } }, g), el('div', { class: 'ini-apps' }, l.map((a) => tile(a, false)))]),
      el('div', { style: { textAlign: 'right', marginTop: '14px' } }, el('button', { type: 'button', class: 'primario', onclick: () => dlg.close() }, 'Cerrar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  // ⚙ Las apps de cada rol (solo quien gestiona usuarios)
  async function porRoles() {
    let roles; try { roles = await api('GET', '/api/inicio/roles'); } catch (e) { aviso(e.message); return; }
    const todasApps = [...catalogo.values()];
    // quien configura ve las apps que él puede abrir; el resto de lo ya fijado se conserva tal cual
    const nombre = (h) => { const a = catalogo.get(h); return a ? `${a.icono} ${a.nombre}` : h; };
    const filas = roles.map((r) => {
      const caja2 = el('span', { class: 'apps' });
      const sel = el('select', { 'aria-label': `Añadir app a ${r.nombre}` }, el('option', { value: '' }, '＋ app'), todasApps.map((a) => el('option', { value: a.href }, `${a.icono} ${a.nombre}`)));
      const pintar = () => caja2.replaceChildren(...r.apps.map((h, i) => {
        const t = el('span', { class: 'ini-tag', draggable: 'true', title: 'Arrastra para ordenar' }, nombre(h), ' ',
          el('button', { type: 'button', class: 'ghost mini', 'aria-label': 'Quitar', onclick: () => { r.apps.splice(i, 1); r.cambiado = true; pintar(); } }, '✕'));
        t.addEventListener('dragstart', (ev) => ev.dataTransfer.setData('text/plain', String(i)));
        t.addEventListener('dragover', (ev) => ev.preventDefault());
        t.addEventListener('drop', (ev) => { ev.preventDefault(); const de = Number(ev.dataTransfer.getData('text/plain')); if (de === i) return; const [x] = r.apps.splice(de, 1); r.apps.splice(i, 0, x); r.cambiado = true; pintar(); });
        return t;
      }), sel);
      sel.onchange = () => { if (sel.value && !r.apps.includes(sel.value)) { r.apps.push(sel.value); r.cambiado = true; } sel.value = ''; pintar(); };
      pintar();
      return el('div', { class: 'ini-roles-fila' }, el('b', {}, r.nombre), caja2);
    });
    const dlg = el('dialog', { style: { width: 'min(980px, calc(100vw - 32px))' } },
      el('h3', { style: { marginTop: 0 } }, '⚙ Inicio por rol'),
      el('p', { class: 'ayuda' }, 'Las apps que ve cada rol al entrar en el ordenador (arrastra para ordenar). Quien tiene varios roles ve la suma, y cada persona puede ajustar las suyas con ✎ Ordenar. Solo le salen las que puede abrir con sus permisos.'),
      filas,
      el('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '14px' } },
        el('button', { type: 'button', class: 'ghost', onclick: () => dlg.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          try { for (const r of roles.filter((x) => x.cambiado)) await api('PUT', `/api/inicio/roles/${encodeURIComponent(r.clave)}`, { apps: r.apps }); aviso('Guardado'); dlg.close(); await cargar(); }
          catch (e) { aviso(e.message); }
        } }, 'Guardar')));
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
  }

  /* ---------- dashboard ---------- */
  const secPanel = el('section', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } });
  const kpi = (k) => el('a', { class: `ini-kpi ${k.tono || ''}`, href: k.href || '#' }, el('span', { class: 't' }, k.titulo), el('span', { class: 'v' }, k.valor), el('span', { class: 's' }, k.sub || ''));
  const lista = (items) => (items.length ? items.map((i) => el('a', { class: 'ini-item', href: i.href || '#' }, el('span', {}, i.ic), el('span', {}, i.texto, el('br'), el('span', { class: 'sub' }, i.sub || '')), i.accion ? el('span', { class: 'acc' }, i.accion) : el('span'))) : [el('p', { class: 'ini-vacio' }, 'Nada pendiente.')]);
  const COLS = ['var(--azul)', 'var(--verde)'];
  function grafico(g) {
    let cuerpo;
    if (g.tipo === 'barras') {
      const max = Math.max(1, ...g.filas.map((f) => f.v));
      cuerpo = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '9px' } }, g.filas.map((f) => el('div', { class: 'ini-barra' },
        el('span', { class: 'n', title: f.nombre }, f.nombre), el('span', { class: 'b' }, el('i', { class: f.tono || '', style: { width: `${Math.max(2, (f.v / max) * 100)}%` } })),
        el('span', { class: 'x' }, `${f.v.toLocaleString('es-ES')}${g.unidad || ''}`))));
    } else if (g.tipo === 'columnas') {
      const max = Math.max(1, ...g.series.flatMap((s) => s.v));
      cuerpo = [el('div', { class: 'ini-cols' }, g.meses.map((m, i) => el('div', { class: 'ini-col' },
        el('div', { class: 'zona' }, g.series.map((s, j) => el('i', { style: { height: `${(s.v[i] / max) * 110}px`, background: COLS[j] }, title: `${s.nombre} · ${m}: ${s.v[i].toLocaleString('es-ES')}${g.unidad === '€' ? ' €' : ''}` }))),
        el('small', {}, m)))),
      el('div', { class: 'ini-ley' }, g.series.map((s, j) => el('span', { style: { '--c': COLS[j] } }, s.nombre)))];
    } else cuerpo = lista(g.items || []);
    return el('div', { class: 'ini-panel' }, el('b', {}, g.titulo), cuerpo, g.href ? el('a', { class: 'pie', href: g.href }, 'Abrir →') : null);
  }
  async function pintarPanel() {
    if (!est.panel) { secPanel.replaceChildren(); return; }
    secPanel.replaceChildren(el('p', { class: 'ini-vacio' }, 'Cargando…'));
    let p; try { p = await api('GET', `/api/inicio/panel/${est.panel}`); } catch (e) { secPanel.replaceChildren(el('p', { class: 'ini-vacio' }, e.message)); return; }
    secPanel.replaceChildren(
      ...(p.kpis.length ? [el('div', { class: 'ini-kpis' }, p.kpis.map(kpi))] : []),
      el('div', { class: 'ini-fila' }, p.graficos.map(grafico),
        el('div', { class: 'ini-panel' }, el('b', {}, p.titulo_atencion || 'Lo que espera algo de ti'), lista(p.atencion))));
  }

  async function cargar() {
    est.d = await api('GET', '/api/inicio');
    est.apps = [...est.d.apps]; est.colores = { ...(est.d.colores || {}) };
    const pref = guardado('inicio_panel');
    est.panel = est.d.paneles.some((p) => p.clave === pref) ? pref : est.d.panel;
    const hora = new Date().getHours();
    const chips = est.d.paneles.length > 1 ? el('span', { class: 'ini-ver' }, el('span', { class: 'ayuda', style: { margin: 0 } }, 'Ver como'),
      est.d.paneles.map((p) => el('button', { type: 'button', class: 'ini-chip', 'aria-pressed': String(p.clave === est.panel), onclick: (ev) => {
        est.panel = p.clave; guardado('inicio_panel', p.clave);
        ev.target.parentNode.querySelectorAll('.ini-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === ev.target))); pintarPanel();
      } }, p.nombre))) : null;
    caja.replaceChildren(
      el('div', { class: 'ini-cab' }, el('div', {}, el('h2', {}, `${hora < 14 ? 'Buenos días' : hora < 21 ? 'Buenas tardes' : 'Buenas noches'}, ${(yo.nombre || '').split(' ')[0]}`),
        el('p', { class: 'ayuda' }, new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }))), chips || ''),
      secApps, secPanel);
    pintarApps(); pintarPanel();
    if (new URLSearchParams(location.search).get('roles') && est.d.puede_roles) porRoles();
  }
  cargar().catch((e) => aviso(e.message));
})();
