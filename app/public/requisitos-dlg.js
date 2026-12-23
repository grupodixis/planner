// Cuadro de requisitos de una tarea (saber hacer, tipos de recurso y recursos concretos). Lo usan Proyectos y la ficha del
// cuadrante. s360Requisitos.abrir({ t, catalogo, editar, patch }): t.requisitos son ids; patch(t, cambios) guarda.
(() => {
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v ?? '';
      else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const CLASES = [['maquina', 'Equipos y máquinas', '⚙'], ['subcontrata', 'Subcontratas y alquileres', '🤝'], ['operario', 'Categorías (oficio)', '👷']];
  const normR = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  function abrir({ t, catalogo, editar, patch }) {
    const recursosReq = catalogo.recursos.filter((r) => r.tipo !== 'operario');
    const tipos = catalogo.tipos;
    const caps = catalogo.capacidades || [];
    // copia de trabajo: se guarda todo junto al pulsar «Guardar»
    const sel = {
      cap: new Map((t.capacidades || []).map((q) => [q.id, q.cantidad])),
      tipo: new Map((t.requisitos_tipo || []).map((q) => [q.id, q.cantidad])),
      rec: new Set(t.requisitos),
    };
    let filtro = '';
    let seccion = 'cap';
    const d = el('dialog', { class: 'dlg-req', 'aria-label': `Requisitos de ${t.nombre}` });
    const cuerpo = el('div', { class: 'dreq-cuerpo' });
    const elegido = el('div', { class: 'dreq-elegido' });
    const nav = el('nav', { class: 'dreq-nav' });
    const buscar = el('input', { type: 'search', class: 'dreq-buscar', placeholder: '🔎 Buscar en todo (soldar, carretilla, grúa, oficial…)', 'aria-label': 'Buscar' });
    buscar.addEventListener('input', () => { filtro = buscar.value; pintar(); });

    const SECCIONES = [
      ['cap', 'Saber hacer', '🧠', caps.length],
      ...CLASES.map(([clase, titulo, ico]) => [clase, titulo, ico, tipos.filter((ti) => ti.clase === clase).length]),
      ['rec', 'Recurso concreto', '📌', recursosReq.length],
    ];
    const nSel = (k) => (k === 'cap' ? sel.cap.size : k === 'rec' ? sel.rec.size : tipos.filter((ti) => ti.clase === k && sel.tipo.has(ti.id)).length);

    const cantidad = (mapa, id, nombre) => el('input', {
      type: 'number', min: 1, max: 50, value: mapa.get(id), class: 'dreq-cant', disabled: !editar, 'aria-label': `Cuántos: ${nombre}`, title: 'Cuántos a la vez',
      onclick: (ev) => ev.stopPropagation(),
      onchange: (ev) => { mapa.set(id, Math.min(50, Math.max(1, Number(ev.target.value) || 1))); pintarElegido(); },
    });
    const casilla = (marcado, onCambio, texto, extra, cant) => el('label', { class: `dreq-op${marcado ? ' si' : ''}` },
      el('input', { type: 'checkbox', checked: marcado, disabled: !editar, onchange: (ev) => onCambio(ev.target.checked) }),
      el('span', { class: 'dreq-op-txt' }, texto), cant, extra);
    const cuenta = (n, txt0, txt1) => el('span', { class: `rt${n ? '' : ' sin'}` }, n ? `${n} ${txt1}` : txt0);

    function pintarElegido() {
      const chips = [
        ...[...sel.cap].map(([id, n]) => { const k = caps.find((x) => x.id === id); return k && [`🧠 ${n > 1 ? n + '× ' : ''}${k.nombre}`, () => sel.cap.delete(id)]; }),
        ...[...sel.tipo].map(([id, n]) => { const ti = tipos.find((x) => x.id === id); return ti && [`${CLASES.find((c) => c[0] === ti.clase)?.[2] || ''} ${n > 1 ? n + '× ' : ''}${ti.nombre}`, () => sel.tipo.delete(id)]; }),
        ...[...sel.rec].map((id) => { const r = recursosReq.find((x) => x.id === id); return r && [`📌 ${r.nombre}`, () => sel.rec.delete(id)]; }),
      ].filter(Boolean);
      elegido.replaceChildren(el('span', { class: 'dreq-el-tit' }, chips.length ? `Pide (${chips.length}):` : 'No pide nada todavía. Marca abajo lo que hace falta.'),
        ...chips.map(([txt, quitar]) => el('span', { class: 'dreq-chip' }, txt,
          editar ? el('button', { type: 'button', 'aria-label': `Quitar ${txt}`, onclick: () => { quitar(); pintar(); } }, '✕') : null)));
    }

    function pintar() {
      pintarElegido();
      const q = normR(filtro);
      nav.replaceChildren(...SECCIONES.map(([k, txt, ico]) => el('button', {
        type: 'button', class: `dreq-nav-b${seccion === k && !q ? ' activo' : ''}`,
        onclick: () => { seccion = k; filtro = ''; buscar.value = ''; pintar(); cuerpo.scrollTop = 0; },
      }, el('span', { 'aria-hidden': 'true' }, ico), ` ${txt}`, nSel(k) ? el('span', { class: 'dreq-n' }, String(nSel(k))) : null)));
      // con texto de búsqueda se busca en todas las secciones; sin él, solo la elegida
      const ver = (k) => (q ? true : seccion === k);
      const bloques = [];
      if (ver('cap')) {
        const fams = new Map();
        for (const k of caps) {
          if (q && !normR(`${k.nombre} ${k.familia}`).includes(q)) continue;
          if (!fams.has(k.familia)) fams.set(k.familia, []);
          fams.get(k.familia).push(k);
        }
        if (fams.size) {
          bloques.push(el('section', { class: 'dreq-sec' },
            el('h3', {}, '🧠 Saber hacer', el('span', { class: 'ayuda' }, ' · cuántas personas que lo sepan hacer a la vez')),
            el('div', { class: 'dreq-fams' }, [...fams].map(([fam, ks]) => el('div', { class: 'dreq-fam' },
              el('h4', {}, fam),
              ks.map((k) => casilla(sel.cap.has(k.id), (v) => { if (v) sel.cap.set(k.id, 1); else sel.cap.delete(k.id); pintar(); }, k.nombre,
                cuenta(k.personas, 'nadie', k.personas === 1 ? 'persona' : 'personas'), sel.cap.has(k.id) ? cantidad(sel.cap, k.id, k.nombre) : null)))))));
        }
      }
      for (const [clase, titulo, ico] of CLASES) {
        if (!ver(clase)) continue;
        const lista = tipos.filter((ti) => ti.clase === clase && (!q || normR(`${ti.nombre} ${ti.familia || ''}`).includes(q)));
        if (!lista.length) continue;
        const filaTipo = (ti) => casilla(sel.tipo.has(ti.id), (v) => { if (v) sel.tipo.set(ti.id, 1); else sel.tipo.delete(ti.id); pintar(); },
          [ti.nombre, ti.uso ? el('span', { class: `dreq-uso ${ti.uso}` }, { taller: 'taller', obra: 'obra', ambos: 'taller y obra' }[ti.uso]) : null],
          cuenta(ti.recursos, 'ninguno', 'de alta'), sel.tipo.has(ti.id) ? cantidad(sel.tipo, ti.id, ti.nombre) : null);
        // las máquinas, por familia (soldadura, corte, fijación…), como las capacidades
        const fams = new Map();
        if (clase === 'maquina') for (const ti of lista) { const f = ti.familia || 'Otras'; if (!fams.has(f)) fams.set(f, []); fams.get(f).push(ti); }
        bloques.push(el('section', { class: 'dreq-sec' },
          el('h3', {}, `${ico} ${titulo}`, clase === 'maquina' ? el('span', { class: 'ayuda' }, ' · en el cuadrante se asigna cuál') : null),
          clase === 'maquina'
            ? el('div', { class: 'dreq-fams' }, [...fams].map(([fam, ts]) => el('div', { class: 'dreq-fam' }, el('h4', {}, fam), ts.map(filaTipo))))
            : el('div', { class: 'dreq-grid' }, lista.map(filaTipo))));
      }
      if (ver('rec')) {
        const lista = recursosReq.filter((r) => !q || normR(r.nombre).includes(q));
        if (lista.length) {
          bloques.push(el('section', { class: 'dreq-sec' },
            el('h3', {}, '📌 Recurso concreto', el('span', { class: 'ayuda' }, ' · esa máquina o subcontrata en particular')),
            el('div', { class: 'dreq-grid' }, lista.map((r) => casilla(sel.rec.has(r.id), (v) => { if (v) sel.rec.add(r.id); else sel.rec.delete(r.id); pintar(); }, r.nombre,
              el('span', { class: `rt ${r.tipo}` }, r.tipo === 'maquina' ? 'máquina' : 'subcontrata'))))));
        }
      }
      cuerpo.replaceChildren(...(bloques.length ? bloques : [el('p', { class: 'ayuda dreq-vacio' }, q ? `Nada coincide con «${filtro}».` : 'No hay nada dado de alta en esta sección.')]));
    }

    const cerrar = () => { d.close(); d.remove(); };
    const guardar = async () => {
      const cuerpoPatch = {
        capacidades: [...sel.cap].map(([id, cantidad]) => ({ id, cantidad })),
        requisitos_tipo: [...sel.tipo].map(([id, cantidad]) => ({ id, cantidad })),
        requisitos: [...sel.rec],
      };
      cerrar();
      await patch(t, cuerpoPatch);
    };
    d.append(
      el('div', { class: 'dlg-cab' },
        el('div', {}, el('h2', {}, 'Requisitos de la tarea'), el('p', { class: 'ayuda' }, `${t.nombre}${t.operarios_req ? ` · ${t.operarios_req} operario(s)` : ''}`)),
        el('button', { type: 'button', class: 'ghost', 'aria-label': 'Cerrar', onclick: cerrar }, '✕')),
      elegido,
      el('div', { class: 'dreq-barra' }, buscar),
      el('div', { class: 'dreq-dos' }, nav, cuerpo),
      el('div', { class: 'dreq-pie' },
        el('a', { class: 'req-gestionar', href: '/capacidades.html' }, 'Gestionar capacidades…'),
        el('a', { class: 'req-gestionar', href: '/recursos.html?tipo=tipos' }, 'Gestionar tipos de recurso…'),
        el('span', { class: 'dreq-esp' }),
        el('button', { type: 'button', class: 'ghost', onclick: cerrar }, editar ? 'Cancelar' : 'Cerrar'),
        editar ? el('button', { type: 'button', class: 'primario', onclick: guardar }, 'Guardar') : null));
    d.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrar(); });
    document.body.append(d);
    pintar();
    d.showModal();
    buscar.focus();
  }

  window.s360Requisitos = { abrir };
})();
