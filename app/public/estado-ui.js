/* 🚦 Estado de los proyectos (ordenador: lista o tablero; móvil: tarjetas). window.EstadoProyectos.montar(caja, { movil }) */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const ddmm = (f) => (f ? `${f.slice(8, 10)}/${f.slice(5, 7)}` : '');
  const ESTADO = { hecha: ['✓', 'Hecha'], curso: ['▶', 'En curso'], esperando: ['⏳', 'Esperando'], bloq: ['✕', 'Bloqueada'], no: ['', 'Sin empezar'], na: ['–', 'No aplica'] };
  const CORTO = { oferta: 'Ofe', diseno: 'Dis', compras: 'Com', taller: 'Tal', obra: 'Obr', cert: 'Cer' };

  function montar(caja, { movil = false } = {}) {
    const pref = (k, v) => { try { if (v === undefined) return localStorage.getItem(`s360.est.${k}`); localStorage.setItem(`s360.est.${k}`, v); } catch { return null; } return null; };
    const est = { d: null, vista: movil ? 'movil' : pref('vista') || (window.innerWidth >= 1300 ? 'tablero' : 'lista'), filtro: pref('filtro') || 'atencion', resp: pref('resp') || '' };

    async function recargar() {
      try { est.d = await api('GET', '/api/estado-proyectos'); } catch (e) { caja.replaceChildren(el('p', { class: 'aviso' }, e.message)); return; }
      pintar();
    }

    const entregaTxt = (p) => (p.entrega ? `${ddmm(p.entrega)}${p.holgura != null ? (p.holgura < 0 ? ` · ${p.holgura} d` : p.holgura === 0 ? ' · sin holgura' : ` · +${p.holgura} d`) : ''}` : 'sin entrega');
    const entregaCls = (p) => (p.entrega && (p.entrega < est.d.hoy || (p.holgura != null && p.holgura < 0)) ? 'mal' : p.holgura === 0 ? 'justo' : '');
    const avance = (p) => el('div', { class: 'ep-av', title: [p.avance_horas != null ? `Horas: ${p.horas.hechas} de ${p.horas.total} h de tareas hechas` : null, p.coste ? `Coste: ${p.coste.pct} % del presupuesto gastado (previsión ${Math.round(p.coste.prevision)} € de ${Math.round(p.coste.presup)} €)` : null].filter(Boolean).join('\n') },
      el('span', {}, p.avance_horas != null ? `${p.avance_horas} % h` : '— h'), est.d.ve_costes ? el('span', { class: p.coste && p.avance_horas != null && p.coste.pct > p.avance_horas + 15 ? 'mal' : '' }, p.coste ? `${p.coste.pct} % €` : '— €') : null,
      el('i', { class: 'ep-barra' }, el('b', { style: `width:${Math.min(100, p.avance_horas || 0)}%` })));
    const freno = (p, corto) => {
      const f = p.freno;
      if (!f) return p.siguiente ? el('div', { class: 'ep-freno ok' }, el('span', {}, corto ? p.siguiente.texto : `Siguiente: ${p.siguiente.texto}`), p.siguiente.quien ? el('small', {}, p.siguiente.quien) : null)
        : el('div', { class: 'ep-freno ok' }, el('span', {}, 'Sin novedad'));
      return el('div', { class: `ep-freno ${f.espera ? 'espera' : f.nivel >= 3 ? 'bloq' : 'riesgo'}`, title: p.frenos.map((x) => `• ${x.texto} (${x.quien})`).join('\n') },
        el('span', {}, f.texto), el('small', {}, f.quien, ' · ', el('a', { href: f.url }, f.accion)));
    };
    const fase = (p, k) => {
      const f = p.fases[k]; const [ico, txt] = ESTADO[f.e];
      return el('span', { class: `ep-f ${f.e}`, title: `${est.d.fases.find((x) => x[0] === k)[1]}: ${txt}. ${f.t}` }, ico);
    };

    function filtrados() {
      let ps = est.d.proyectos;
      if (est.resp) ps = ps.filter((p) => (p.responsable || '—') === est.resp);
      if (est.filtro === 'atencion') ps = ps.filter((p) => p.estado !== 'bien');
      else if (['bloqueado', 'riesgo', 'bien'].includes(est.filtro)) ps = ps.filter((p) => p.estado === est.filtro);
      return ps;
    }

    function cabecera() {
      const ps = est.d.proyectos.filter((p) => !est.resp || (p.responsable || '—') === est.resp);
      const n = (e) => ps.filter((p) => p.estado === e).length;
      const kpi = (k, txt, v, cls) => el('button', { type: 'button', class: `ep-kpi ${cls}${est.filtro === k ? ' on' : ''}`, 'aria-pressed': String(est.filtro === k), onclick: () => { est.filtro = est.filtro === k ? 'atencion' : k; pref('filtro', est.filtro); pintar(); } }, el('small', {}, txt), el('b', {}, String(v)));
      const resps = [...new Set(est.d.proyectos.map((p) => p.responsable || '—'))].sort();
      return [
        el('div', { class: 'ep-kpis' },
          kpi('todos', 'Activos', ps.length, ''), kpi('bloqueado', 'Bloqueados', n('bloqueado'), 'rojo'), kpi('riesgo', 'En riesgo', n('riesgo'), 'naranja'), kpi('bien', 'A tiempo', n('bien'), 'verde')),
        movil ? null : el('div', { class: 'ep-barra' },
          el('div', { class: 'ep-seg', role: 'group', 'aria-label': 'Qué proyectos' },
            el('button', { type: 'button', class: est.filtro === 'atencion' ? 'on' : '', 'aria-pressed': String(est.filtro === 'atencion'), onclick: () => { est.filtro = 'atencion'; pref('filtro', 'atencion'); pintar(); } }, 'Lo que necesita atención'),
            el('button', { type: 'button', class: est.filtro === 'todos' ? 'on' : '', 'aria-pressed': String(est.filtro === 'todos'), onclick: () => { est.filtro = 'todos'; pref('filtro', 'todos'); pintar(); } }, 'Todos')),
          el('select', { 'aria-label': 'Responsable', onchange: (ev) => { est.resp = ev.target.value; pref('resp', est.resp); pintar(); } },
            el('option', { value: '' }, 'Todos los responsables'), resps.map((r) => el('option', { value: r, selected: r === est.resp }, r))),
          el('span', { style: 'flex:1' }),
          el('div', { class: 'ep-seg', role: 'group', 'aria-label': 'Vista' },
            el('button', { type: 'button', class: est.vista === 'lista' ? 'on' : '', 'aria-pressed': String(est.vista === 'lista'), onclick: () => { est.vista = 'lista'; pref('vista', 'lista'); pintar(); } }, '☰ Lista'),
            el('button', { type: 'button', class: est.vista === 'tablero' ? 'on' : '', 'aria-pressed': String(est.vista === 'tablero'), onclick: () => { est.vista = 'tablero'; pref('vista', 'tablero'); pintar(); } }, '▥ Tablero'))),
      ];
    }

    function lista(ps) {
      return el('div', { class: 'ep-tabla', role: 'table', 'aria-label': 'Estado de los proyectos' },
        el('div', { class: 'ep-fila ep-cab', role: 'row' }, el('span', { role: 'columnheader' }, 'Proyecto'), est.d.fases.map(([k, n]) => el('span', { role: 'columnheader', class: 'ep-fc', title: n }, k === 'cert' ? 'Certif.' : n)),
          el('span', { role: 'columnheader' }, 'Entrega'), el('span', { role: 'columnheader' }, 'Avance'), el('span', { role: 'columnheader' }, 'Qué lo frena · siguiente paso')),
        ps.map((p) => el('div', { class: `ep-fila e-${p.estado}`, role: 'row' },
          el('div', { class: 'ep-nom' }, el('a', { href: p.url, title: p.prio?.texto || '' }, el('b', {}, p.prio ? `${p.prio.icono} ` : '', p.alias)), el('small', {}, `${p.codigo}${p.responsable ? ` · ${p.responsable}` : ''}`)),
          est.d.fases.map(([k]) => el('span', { class: 'ep-fc' }, fase(p, k))),
          el('span', { class: `ep-ent ${entregaCls(p)}` }, entregaTxt(p)),
          avance(p), freno(p))));
    }

    function tablero(ps) {
      return el('div', { class: 'ep-tab' }, est.d.fases.map(([k, n]) => {
        const col = ps.filter((p) => p.actual === k);
        return el('section', { class: 'ep-col', 'aria-label': n },
          el('h3', {}, n, el('span', { class: 'ep-n' }, String(col.length))),
          col.map((p) => el('article', { class: `ep-card e-${p.estado}` },
            el('a', { href: p.url, class: 'ep-card-t', title: p.prio?.texto || '' }, p.prio ? `${p.prio.icono} ` : '', p.alias),
            el('small', {}, [p.responsable, entregaTxt(p)].filter(Boolean).join(' · ')),
            p.freno ? freno(p, true) : null,
            el('i', { class: 'ep-barra' }, el('b', { style: `width:${Math.min(100, p.avance_horas || 0)}%` })))));
      }));
    }

    function tarjetas(ps) {
      const atencion = ps.filter((p) => p.estado !== 'bien');
      const bien = ps.filter((p) => p.estado === 'bien');
      const tarjeta = (p) => el('article', { class: `ep-m e-${p.estado}` },
        el('div', { class: 'ep-m-cab' }, el('a', { href: p.url, title: p.prio?.texto || '' }, el('b', {}, p.prio ? `${p.prio.icono} ` : '', p.alias)), el('span', { class: `ep-ent ${entregaCls(p)}` }, entregaTxt(p))),
        el('small', {}, [p.responsable, p.avance_horas != null ? `${p.avance_horas} %` : null].filter(Boolean).join(' · ')),
        el('div', { class: 'ep-m-fases', 'aria-label': 'Fases' }, est.d.fases.map(([k]) => el('span', { class: `ep-mf ${p.fases[k].e}`, title: `${est.d.fases.find((x) => x[0] === k)[1]}: ${ESTADO[p.fases[k].e][1]}. ${p.fases[k].t}` }))),
        el('div', { class: 'ep-m-lab' }, est.d.fases.map(([k]) => el('span', {}, CORTO[k]))),
        p.freno ? el('div', { class: 'ep-m-acc' }, el('span', { class: p.freno.espera ? 'espera' : p.freno.nivel >= 3 ? 'bloq' : 'riesgo' }, p.freno.texto),
          el('a', { class: `boton${p.freno.nivel >= 3 && !p.freno.espera ? ' primario' : ''}`, href: p.freno.url }, p.freno.accion)) : null);
      return [atencion.map(tarjeta),
        bien.length ? el('details', { class: 'ep-m-bien' }, el('summary', {}, `y ${bien.length} proyecto(s) sin novedad`), bien.map(tarjeta)) : null];
    }

    function pintar() {
      const ps = movil && !['bloqueado', 'riesgo', 'bien'].includes(est.filtro) ? est.d.proyectos : filtrados();
      const cuerpo = !ps.length ? el('p', { class: 'ep-vacio' }, est.filtro === 'atencion' ? '✔ Ningún proyecto necesita atención ahora mismo.' : 'No hay proyectos activos.')
        : movil ? tarjetas(ps) : est.vista === 'tablero' ? tablero(ps) : lista(ps);
      caja.replaceChildren(el('div', { class: `ep${movil ? ' ep-movil' : ''}` }, cabecera(), cuerpo,
        movil ? null : el('div', { class: 'ep-ley' }, Object.entries(ESTADO).map(([k, [ico, txt]]) => el('span', {}, el('span', { class: `ep-f ${k}` }, ico), txt)))));
    }

    recargar();
    return { recargar };
  }

  window.EstadoProyectos = { montar };
})();
