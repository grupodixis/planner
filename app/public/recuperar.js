/* Planéalo · ⚙ Ajustes › 🛟 Copias › ♻ Recuperar desde una copia.
   1) Elegir la copia (Drive / servidor, o subir los archivos) y abrirla aparte. 2) Elegir áreas y/o registros concretos.
   3) Ver qué se haría: dependencias, diferencias (decidir ahora / copia), choques y lo que no se puede. 4) Recuperar y deshacer. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'open'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const cuando = (f) => (f ? new Date(f).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const tam = (b) => (b == null ? '' : b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
  const CLASE = { diaria: 'de la noche', actualizacion: 'antes de actualizar', manual: 'a mano' };
  const ESTADO = { no_esta: ['ya no está', 'rc-falta'], cambiado: ['ha cambiado', 'rc-cambio'], igual: ['igual que ahora', 'rc-igual'] };
  const NOMBRE_T = (t) => t.replace(/_/g, ' ');
  const panel = () => document.querySelector('#panel-rc');

  let datos = null; let rec = null; let sondeo = null;
  // selección en curso
  const sel = { areas: new Set(), registros: new Map(), decisiones: {}, por_tabla: {}, omitir: new Set(), borrar_nuevas: false, archivos: true };
  let analisis = null; let analizando = false;
  const busca = { tabla: null, q: '' };
  const seleccion = () => ({ areas: [...sel.areas], registros: [...sel.registros.values()].map((r) => ({ tabla: r.tabla, k: r.k })), decisiones: sel.decisiones,
    por_tabla: sel.por_tabla, omitir: [...sel.omitir], borrar_nuevas: sel.borrar_nuevas, archivos: sel.archivos });
  const limpiarSel = () => { sel.areas.clear(); sel.registros.clear(); sel.decisiones = {}; sel.por_tabla = {}; sel.omitir.clear(); sel.borrar_nuevas = false; sel.archivos = true; analisis = null; };

  async function cargar() {
    datos = await api('GET', '/api/recuperacion');
    rec = datos.recuperaciones.find((r) => r.abierta || r.estado === 'abriendo') || null;
    pintar();
    clearTimeout(sondeo);
    if (rec && rec.fase) sondeo = setTimeout(cargar, 1500);
  }

  /* ---------- 1) elegir la copia ---------- */
  function vistaElegir() {
    const bds = datos.copias.filter((c) => c.tipo === 'bd');
    const arch = datos.copias.filter((c) => c.tipo === 'archivos');
    let elegida = null; let conArch = true;
    const archivosDe = (c) => {   // la última completa hasta esa copia y las de «nuevos» que van detrás
      const hasta = new Date(c.inicio).getTime() + 2 * 3600000;
      const previas = arch.filter((a) => new Date(a.inicio).getTime() <= hasta).sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
      const iCompleta = previas.map((a) => a.completa).lastIndexOf(true);
      return iCompleta < 0 ? [] : previas.slice(iCompleta);
    };
    const info = el('p', { class: 'ayuda' });
    const otraClave = el('input', { type: 'password', autocomplete: 'off', placeholder: datos.clave_guardada ? 'Solo si la copia es de antes de cambiar la contraseña' : 'Contraseña de las copias' });
    const pintaInfo = () => {
      if (!elegida) { info.textContent = 'Elige una copia de la lista.'; return; }
      const a = archivosDe(elegida);
      info.replaceChildren(...[`Copia de la base de datos del ${cuando(elegida.inicio)}. `,
        a.length ? el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: conArch, onchange: (e) => { conArch = e.target.checked; } }),
          ` Abrir también sus archivos (${a.length} ${a.length === 1 ? 'copia' : 'copias'} de archivos: ${a.map((x) => (x.completa ? 'completa' : 'nuevos')).join(' + ')})`)
          : 'No hay copia de archivos de esa fecha: solo se recuperan datos.'].filter(Boolean));
    };
    const filas = bds.map((c) => el('tr', {},
      el('td', {}, el('input', { type: 'radio', name: 'rc-copia', onchange: () => { elegida = c; pintaInfo(); } })),
      el('td', {}, cuando(c.inicio)), el('td', {}, CLASE[c.clase] || c.clase),
      el('td', { class: 'num' }, tam(c.bytes)),
      el('td', {}, [c.en_drive ? '☁ Drive' : null, c.en_servidor ? '🖥 servidor' : null].filter(Boolean).join(' · '))));
    pintaInfo();
    const abrir = async () => {
      if (!elegida) return aviso('Elige una copia');
      if (!datos.clave_guardada && !otraClave.value) return aviso('Escribe la contraseña de las copias');
      try {
        await api('POST', '/api/recuperacion', { origen: 'servidor', copia_id: elegida.id, archivos: conArch ? archivosDe(elegida).map((a) => a.id) : [], clave: otraClave.value || undefined });
        limpiarSel(); cargar();
      } catch (e) { aviso(e.message); }
    };
    // subir archivos de copia (por trozos de 4 MB)
    const input = el('input', { type: 'file', multiple: true, accept: '.s360,.gz,.sql' });
    const progreso = el('p', { class: 'ayuda' });
    const subir = async () => {
      const fs = [...input.files];
      const bd = fs.find((f) => /-bd-|\.sql(\.gz)?(\.s360)?$/i.test(f.name) && !/archivos/.test(f.name));
      if (!bd) return aviso('Falta la copia de la base de datos (la que acaba en «-bd-….sql.gz.s360»)');
      if (!datos.clave_guardada && !otraClave.value) return aviso('Escribe la contraseña de las copias');
      const sid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const total = fs.reduce((s, f) => s + f.size, 0); let hecho = 0;
      try {
        for (const f of fs) {
          const T = 4 * 1024 * 1024;
          for (let i = 0, off = 0; off < f.size || (i === 0 && f.size === 0); i++, off += T) {
            const trozo = f.slice(off, off + T);
            const r = await fetch(`/api/recuperacion/subir?sid=${sid}&nombre=${encodeURIComponent(f.name)}&parte=${i}&desde=${off}`, { method: 'POST', body: trozo, headers: { 'Content-Type': 'application/octet-stream' }, credentials: 'same-origin' });
            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Error ${r.status}`);
            hecho += trozo.size; progreso.textContent = `Subiendo ${f.name}… ${Math.round((hecho / total) * 100)} %`;
            if (f.size === 0) break;
          }
        }
        progreso.textContent = 'Subido. Abriendo…';
        await api('POST', '/api/recuperacion', { origen: 'subida', sid, nombre: bd.name, archivos: fs.filter((f) => f !== bd).map((f) => f.name), clave: otraClave.value || undefined });
        limpiarSel(); cargar();
      } catch (e) { progreso.textContent = ''; aviso(e.message); }
    };
    return [
      el('form', { class: 'os-form', onsubmit: (e) => e.preventDefault() },
        el('fieldset', {}, el('legend', {}, '1 · Elige la copia'),
          bds.length ? el('div', { class: 'tabla-scroll rc-copias' }, el('table', { class: 'tabla' },
            el('thead', {}, el('tr', {}, ['', 'Cuándo', 'Cuál', 'Tamaño', 'Dónde está'].map((t) => el('th', {}, t)))), el('tbody', {}, filas)))
            : el('p', { class: 'ayuda' }, 'No hay copias en Drive ni en el servidor todavía.'),
          info,
          el('label', {}, datos.clave_guardada ? 'Otra contraseña (opcional)' : 'Contraseña de las copias', otraClave),
          el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'primario', onclick: abrir, disabled: datos.ocupado }, '📂 Abrir la copia')),
          el('p', { class: 'ayuda' }, 'Se abre aparte, en una base de datos temporal: no cambia nada hasta que pulses «Recuperar».')),
        el('fieldset', {}, el('legend', {}, '…o sube los archivos de la copia'),
          el('p', { class: 'ayuda' }, 'Por ejemplo, descargados de Drive en otro ordenador. Elige la copia de la base de datos («…-bd-….sql.gz.s360») y, si quieres los archivos, también la completa de archivos y las de «nuevos» que van detrás.'),
          input, progreso,
          el('div', { class: 'ctb-barra' }, el('button', { type: 'button', onclick: subir, disabled: datos.ocupado }, '⬆ Subir y abrir')))),
      historial(),
    ];
  }

  function historial() {
    const hechas = datos.recuperaciones.filter((r) => ['aplicada', 'deshecha'].includes(r.estado));
    if (!hechas.length) return null;
    const ultimaAplicada = hechas.find((r) => r.estado === 'aplicada');
    return el('div', {}, el('h3', {}, 'Recuperaciones hechas'),
      el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla' },
        el('thead', {}, el('tr', {}, ['Cuándo', 'Copia', 'Qué se hizo', ''].map((t) => el('th', {}, t)))),
        el('tbody', {}, hechas.map((r) => el('tr', {},
          el('td', {}, cuando(r.aplicada_en), el('small', { class: 'ayuda' }, ` · ${r.por || ''}`)),
          el('td', {}, cuando(r.copia_fecha) || r.copia),
          el('td', {}, r.estado === 'deshecha' ? `↶ deshecha (${cuando(r.deshecha_en)})` : resumenHecho(r.resultado)),
          el('td', {}, r === ultimaAplicada ? el('button', { type: 'button', class: 'ghost mini', onclick: () => deshacer(r) }, '↶ Deshacer') : null)))))));
  }
  const resumenHecho = (x = {}) => [x.insertadas ? `${x.insertadas} añadidas` : null, x.actualizadas ? `${x.actualizadas} cambiadas` : null,
    x.enlazadas ? `${x.enlazadas} vueltas a enlazar` : null, x.borradas ? `${x.borradas} borradas` : null, x.archivos ? `${x.archivos} archivos` : null].filter(Boolean).join(' · ') || 'nada';
  async function deshacer(r) {
    const t = window.prompt('Se quita lo que añadió la recuperación y se devuelve lo que cambió a como estaba. Lo que se haya tocado desde entonces en esas filas se pierde.\n\nEscribe DESHACER para confirmar:');
    if (t !== 'DESHACER') return;
    try { await api('POST', `/api/recuperacion/${r.id}/deshacer`, { confirmar: 'DESHACER' }); aviso('Deshecho'); analisis = null; cargar(); } catch (e) { aviso(e.message); }
  }

  /* ---------- 2) la copia abierta: elegir qué ---------- */
  function vistaAbierta() {
    const R = rec.resumen || { areas: {}, tablas: {} };
    const cab = el('div', { class: 'cs-estado ok rc-cab' },
      el('b', {}, '📂 Copia abierta: '), rec.copia_fecha ? `${cuando(rec.copia_fecha)} ` : null, el('small', { class: 'ayuda' }, rec.copia),
      rec.archivos.length ? el('small', { class: 'ayuda' }, ` · con ${rec.archivos.length} ${rec.archivos.length === 1 ? 'copia' : 'copias'} de archivos`) : el('small', { class: 'ayuda' }, ' · sin archivos'),
      el('span', { class: 'rc-der' }, el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
        if (!window.confirm('¿Cerrar la copia? Se borra la base de datos temporal (lo ya recuperado se queda).')) return;
        await api('DELETE', `/api/recuperacion/${rec.id}`); limpiarSel(); cargar();
      } }, '✕ Cerrar la copia')));
    if (rec.estado === 'aplicada') {
      return [cab, el('div', { class: 'cs-estado ok' }, el('b', {}, '✔ Recuperado: '), resumenHecho(rec.resultado),
        rec.resultado?.copia_antes ? el('div', { class: 'ayuda' }, `Antes se hizo la copia ${rec.resultado.copia_antes}.`) : null,
        el('div', { class: 'ctb-barra' },
          el('button', { type: 'button', class: 'primario', onclick: async () => { try { await api('POST', `/api/recuperacion/${rec.id}/otra`); limpiarSel(); cargar(); } catch (e) { aviso(e.message); } } }, '♻ Recuperar otra cosa de esta copia'),
          el('button', { type: 'button', class: 'ghost', onclick: () => deshacer(rec) }, '↶ Deshacer'))), historial()];
    }
    const areaFila = (a) => {
      const x = R.areas[a.clave]; if (!x) return null;
      const hay = x.faltan + x.cambiadas + x.nuevas;
      const det = el('tr', { class: 'rc-det', hidden: true }, el('td', { colspan: 7 }, el('table', { class: 'tabla rc-mini' },
        el('tbody', {}, x.tablas.map((t) => R.tablas[t]).map((v, i) => (v.faltan + v.cambiadas + v.nuevas ? el('tr', {}, el('td', {}, NOMBRE_T(x.tablas[i])), el('td', { class: 'num' }, `${v.copia} en la copia`),
          el('td', { class: 'num' }, `${v.ahora} ahora`), el('td', { class: 'num' }, v.faltan ? `${v.faltan} faltan` : ''), el('td', { class: 'num' }, v.cambiadas ? `${v.cambiadas} cambiadas` : ''),
          el('td', { class: 'num' }, v.nuevas ? `${v.nuevas} nuevas` : '')) : null))))));
      return [el('tr', { class: hay ? '' : 'rc-igual' },
        el('td', {}, el('input', { type: 'checkbox', checked: sel.areas.has(a.clave), onchange: (e) => { e.target.checked ? sel.areas.add(a.clave) : sel.areas.delete(a.clave); analisis = null; pintar(); } })),
        el('td', {}, el('b', {}, a.nombre), el('div', { class: 'ayuda' }, a.ayuda)),
        el('td', { class: 'num' }, String(x.copia)), el('td', { class: 'num' }, String(x.ahora)),
        el('td', { class: 'num rc-falta' }, x.faltan ? String(x.faltan) : ''), el('td', { class: 'num rc-cambio' }, x.cambiadas ? String(x.cambiadas) : ''),
        el('td', { class: 'num' }, x.nuevas ? String(x.nuevas) : '', hay ? el('button', { type: 'button', class: 'ghost mini', title: 'Ver por tablas', onclick: () => { det.hidden = !det.hidden; } }, '▾') : null)), det];
    };
    const areas = el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla rc-areas' },
      el('thead', {}, el('tr', {}, ['', 'Área', 'En la copia', 'Ahora', 'Faltan', 'Cambiadas', 'Nuevas'].map((t) => el('th', { class: t && t !== 'Área' ? 'num' : '' }, t)))),
      el('tbody', {}, datos.areas.map(areaFila))));
    // registros concretos
    const tipo = el('select', { onchange: () => { busca.tabla = tipo.value; } }, datos.raices.map((r) => el('option', { value: r.tabla }, r.nombre)));
    if (busca.tabla) tipo.value = busca.tabla;
    const q = el('input', { type: 'search', value: busca.q, placeholder: 'Buscar en la copia (código, nombre, CIF…)' });
    const res = el('div', { class: 'rc-res' });
    let t0 = null;
    const buscar = async () => {
      try {
        const l = await api('GET', `/api/recuperacion/${rec.id}/buscar?tabla=${tipo.value}&q=${encodeURIComponent(q.value)}`);
        res.replaceChildren(...(l.length ? l.map((x) => el('div', { class: 'rc-item' },
          el('span', {}, x.etiqueta), el('span', { class: `rc-chip ${ESTADO[x.estado][1]}` }, ESTADO[x.estado][0]),
          sel.registros.has(`${x.tabla}|${x.k}`) ? el('small', { class: 'ayuda' }, '✔ elegido')
            : el('button', { type: 'button', class: 'ghost mini', disabled: x.estado === 'igual', onclick: () => { sel.registros.set(`${x.tabla}|${x.k}`, x); analisis = null; pintar(); } }, '＋ Recuperar')))
          : [el('p', { class: 'ayuda' }, 'Nada con eso en la copia.')]));
      } catch (e) { aviso(e.message); }
    };
    q.addEventListener('input', () => { busca.q = q.value; clearTimeout(t0); t0 = setTimeout(buscar, 300); });
    tipo.addEventListener('change', buscar);
    setTimeout(buscar, 0);
    const elegidos = [...sel.registros.values()];
    const nAreas = sel.areas.size; const nReg = elegidos.length;
    return [cab,
      el('details', { class: 'rc-bloque', open: true }, el('summary', {}, el('b', {}, '2 · Qué recuperar')),
        el('h4', {}, 'Registros concretos'),
        el('p', { class: 'ayuda' }, 'Un proyecto, un cliente, una factura… con todo lo que cuelga de él (OTs, tareas, partes, planos, líneas…).'),
        el('div', { class: 'ctb-barra' }, tipo, q), res,
        nReg ? el('div', { class: 'rc-elegidos' }, el('b', {}, 'Elegidos: '), elegidos.map((x) => el('span', { class: 'rc-chip' }, x.etiqueta,
          el('button', { type: 'button', class: 'ghost mini', title: 'Quitar', onclick: () => { sel.registros.delete(`${x.tabla}|${x.k}`); analisis = null; pintar(); } }, '✕')))) : null,
        el('h4', {}, 'Áreas enteras'),
        el('p', { class: 'ayuda' }, 'Trae lo que falta de esas áreas y te enseña lo que ha cambiado para que decidas. Lo creado después de la copia se conserva, salvo que marques borrarlo.'),
        areas,
        el('div', { class: 'rc-opciones' },
          rec.archivos.length ? el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: sel.archivos, onchange: (e) => { sel.archivos = e.target.checked; analisis = null; } }), ' Recuperar también sus archivos (planos, fotos, PDF…) que falten en el servidor') : null,
          nAreas ? el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: sel.borrar_nuevas, onchange: (e) => { sel.borrar_nuevas = e.target.checked; analisis = null; pintar(); } }), ' Borrar lo creado después de la copia en las áreas elegidas (dejarlas como en la copia)') : null),
        el('div', { class: 'ctb-barra' }, el('button', { type: 'button', class: 'primario', disabled: !(nAreas || nReg) || analizando, onclick: analizar }, analizando ? '⏳ Calculando…' : '🔍 Ver qué se haría'))),
      analisis ? vistaAnalisis() : null, historial()];
  }

  async function analizar() {
    analizando = true; pintar();
    try { analisis = await api('POST', `/api/recuperacion/${rec.id}/analizar`, seleccion()); } catch (e) { aviso(e.message); }
    analizando = false; pintar();
    document.querySelector('#rc-analisis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- 3) qué se haría ---------- */
  function vistaAnalisis() {
    const a = analisis;
    const tablas = Object.entries(a.tablas);
    const tot = tablas.reduce((s, [, v]) => ({ i: s.i + v.insertar, u: s.u + v.actualizar, b: s.b + v.borrar, e: s.e + v.enlazar }), { i: 0, u: 0, b: 0, e: 0 });
    const nada = !tot.i && !tot.u && !tot.b && !tot.e && !a.archivos.n;
    const recalcular = () => { analisis = null; analizar(); };
    const deps = a.dependencias;
    const difTablas = Object.entries(a.diferencias.por_tabla);
    const filaDif = (d) => {
      const det = el('div', { class: 'rc-difdet', hidden: true });
      const radio = (v, txt) => el('label', { class: 'check' }, el('input', { type: 'radio', name: `dif-${d.tabla}-${d.k}`, checked: d.decision === v, onchange: () => { sel.decisiones[`${d.tabla}|${d.k}`] = v; recalcular(); } }), ` ${txt}`);
      return el('div', { class: 'rc-item' },
        el('span', {}, el('small', { class: 'ayuda' }, `${NOMBRE_T(d.tabla)} · `), d.etiqueta),
        el('span', { class: 'rc-der' }, radio('ahora', 'Dejar lo de ahora'), radio('copia', 'Poner lo de la copia'),
          el('button', { type: 'button', class: 'ghost mini', onclick: async () => {
            if (!det.hidden) { det.hidden = true; return; }
            try {
              const x = await api('GET', `/api/recuperacion/${rec.id}/diferencia?tabla=${d.tabla}&k=${encodeURIComponent(d.k)}`);
              det.replaceChildren(el('table', { class: 'tabla rc-mini' }, el('thead', {}, el('tr', {}, el('th', {}, 'Campo'), el('th', {}, 'Ahora'), el('th', {}, 'En la copia'))),
                el('tbody', {}, x.cambios.map((c) => el('tr', {}, el('td', {}, c.col), el('td', {}, c.ahora ?? '—'), el('td', {}, c.copia ?? '—'))))));
              det.hidden = false;
            } catch (e) { aviso(e.message); }
          } }, 'ver cambios')), det);
    };
    return el('div', { id: 'rc-analisis', class: 'rc-bloque' },
      el('h3', {}, '3 · Qué se haría'),
      nada ? el('p', { class: 'cs-estado' }, a.diferencias.total ? 'No falta nada: solo hay diferencias. Decide abajo, en cada tabla o fila, si pones lo de la copia.' : 'Con lo elegido no hay nada que recuperar: ya está todo como en la copia (o lo que falta no se puede recuperar, mira abajo).')
        : el('p', { class: 'cs-estado ok' }, [tot.i ? `${tot.i} filas se añaden` : null, tot.u ? `${tot.u} se cambian a como estaban` : null,
          tot.e ? `${tot.e} se vuelven a enlazar` : null, tot.b ? `${tot.b} se borran` : null, a.archivos.n ? `${a.archivos.n} archivos vuelven al servidor` : null].filter(Boolean).join(' · ')),
      tablas.length ? el('details', {}, el('summary', {}, 'Detalle por tabla'), el('div', { class: 'tabla-scroll' }, el('table', { class: 'tabla rc-mini' },
        el('thead', {}, el('tr', {}, ['Tabla', 'Se añaden', 'Se cambian', 'Se enlazan', 'Se borran'].map((t) => el('th', {}, t)))),
        el('tbody', {}, tablas.map(([t, v]) => el('tr', {}, el('td', {}, NOMBRE_T(t)), ...['insertar', 'actualizar', 'enlazar', 'borrar'].map((k) => el('td', { class: 'num' }, v[k] ? String(v[k]) : '')))))))) : null,

      deps.length ? el('div', {}, el('h4', {}, `Hace falta también (${deps.length})`),
        el('p', { class: 'ayuda' }, 'Lo que recuperas apunta a estas cosas, que ahora no están. Las obligatorias vienen sí o sí; las opcionales puedes quitarlas y ese dato se quedará vacío.'),
        deps.map((d) => el('label', { class: 'check rc-item' },
          el('input', { type: 'checkbox', checked: !d.omitida, disabled: d.obligatoria, onchange: (e) => { const mk = `${d.tabla}|${d.k}`; e.target.checked ? sel.omitir.delete(mk) : sel.omitir.add(mk); recalcular(); } }),
          el('span', {}, el('small', { class: 'ayuda' }, `${NOMBRE_T(d.tabla)} · `), d.etiqueta, el('small', { class: 'ayuda' }, ` · la necesita: ${d.para.map(NOMBRE_T).join(', ')}`)),
          d.obligatoria ? el('span', { class: 'rc-chip rc-falta' }, 'obligatoria') : el('span', { class: 'rc-chip' }, 'opcional')))) : null,

      a.diferencias.total ? el('div', {}, el('h4', {}, `Diferencias: está ahora y en la copia, pero distinto (${a.diferencias.total})`),
        el('p', { class: 'ayuda' }, 'Decide qué se queda. Por defecto, lo de ahora.'),
        difTablas.map(([t, n]) => el('div', { class: 'rc-item' }, el('span', {}, el('b', {}, NOMBRE_T(t)), ` · ${n}`),
          el('span', { class: 'rc-der' }, 'Todas: ',
            el('button', { type: 'button', class: 'ghost mini', onclick: () => { sel.por_tabla[t] = 'ahora'; for (const k of Object.keys(sel.decisiones)) if (k.startsWith(`${t}|`)) delete sel.decisiones[k]; recalcular(); } }, 'lo de ahora'),
            el('button', { type: 'button', class: 'ghost mini', onclick: () => { sel.por_tabla[t] = 'copia'; for (const k of Object.keys(sel.decisiones)) if (k.startsWith(`${t}|`)) delete sel.decisiones[k]; recalcular(); } }, 'lo de la copia')))),
        el('details', {}, el('summary', {}, a.diferencias.total > a.diferencias.filas.length ? `Una a una (las ${a.diferencias.filas.length} primeras)` : 'Una a una'),
          a.diferencias.filas.map(filaDif))) : null,

      a.choques.length ? el('div', {}, el('h4', {}, `Choques (${a.choques.length})`),
        el('p', { class: 'ayuda' }, 'Otra fila de ahora ya usa ese código o valor único: esta no se puede recuperar tal cual. Si la necesitas, cambia antes el código de la de ahora y vuelve a calcular.'),
        a.choques.map((c) => el('div', { class: 'rc-item' }, el('span', {}, el('small', { class: 'ayuda' }, `${NOMBRE_T(c.tabla)} · `), c.etiqueta), el('small', { class: 'ayuda' }, `${c.cols.join(', ')} ya lo usa: ${c.ahora || c.ahora_k}`)))) : null,

      a.fuera.length ? el('details', {}, el('summary', {}, el('b', {}, `No se puede recuperar (${a.fuera.length})`)),
        a.fuera.slice(0, 300).map((f) => el('div', { class: 'rc-item' }, el('span', {}, el('small', { class: 'ayuda' }, `${NOMBRE_T(f.tabla)} · `), f.etiqueta), el('small', { class: 'ayuda' }, f.motivo)))) : null,
      a.no_borrar.length ? el('details', {}, el('summary', {}, `No se borran porque se usan (${a.no_borrar.length})`),
        a.no_borrar.slice(0, 200).map((f) => el('div', { class: 'rc-item' }, el('span', {}, el('small', { class: 'ayuda' }, `${NOMBRE_T(f.tabla)} · `), f.etiqueta), el('small', { class: 'ayuda' }, f.motivo)))) : null,
      a.rotos.length ? el('p', { class: 'ayuda' }, `${a.rotos.length} referencias apuntan a cosas que no están ni en la copia: si el dato es opcional se queda vacío; si no, esa fila no se recupera.`) : null,
      !a.archivos.hay_copias && Object.keys(a.tablas).length ? el('p', { class: 'ayuda' }, 'Esta copia se abrió sin archivos: los planos, fotos y PDF que falten no vuelven.') : null,

      nada ? null : el('div', { class: 'ctb-barra rc-aplicar' },
        el('button', { type: 'button', class: 'primario', onclick: aplicar }, '♻ Recuperar'),
        el('span', { class: 'ayuda' }, 'Antes se hace una copia de seguridad de lo de ahora, y después se puede deshacer.')));
  }

  async function aplicar() {
    const t = window.prompt('Se van a cambiar los datos de Planéalo con lo de la copia (avisa a quien esté trabajando).\n\nEscribe RECUPERAR para confirmar:');
    if (t !== 'RECUPERAR') return;
    try { await api('POST', `/api/recuperacion/${rec.id}/aplicar`, { confirmar: 'RECUPERAR', seleccion: seleccion() }); analisis = null; cargar(); } catch (e) { aviso(e.message); }
  }

  /* ---------- pintar ---------- */
  function pintar() {
    const cab = el('div', { class: 'aj-cab' }, el('h2', {}, el('a', { href: '/ajustes.html', class: 'ud-volver' }, '⚙ Ajustes'), ' › ', el('a', { href: '/copias.html', class: 'ud-volver' }, '🛟 Copias'), ' › ♻ Recuperar desde una copia'),
      el('p', { class: 'ayuda' }, 'Recupera de una copia de seguridad lo que se haya borrado o estropeado: un proyecto con todo lo suyo, un cliente, áreas enteras… Planéalo te dice qué más hace falta traer y te enseña las diferencias para que decidas. ',
        el('a', { href: '/manual.html?doc=recuperacion' }, '📘 Documentación')));
    let cuerpo;
    if (rec?.fase) cuerpo = [el('p', { class: 'cs-estado' }, '⏳ ', rec.fase), el('p', { class: 'ayuda' }, 'Puede tardar unos minutos si la copia es grande. Puedes dejar esta pantalla y volver.')];
    else if (rec && rec.estado === 'error') cuerpo = [el('p', { class: 'cs-estado mal' }, '✕ ', rec.error), ...vistaElegir()];
    else if (rec?.abierta) cuerpo = [rec.error ? el('p', { class: 'cs-estado mal' }, '✕ ', rec.error) : null, ...vistaAbierta()];
    else {
      const ult = datos.recuperaciones[0];
      cuerpo = [ult?.estado === 'error' && !ult.cerrada_en ? el('p', { class: 'cs-estado mal' }, '✕ No se pudo abrir: ', ult.error) : null, ...vistaElegir()];
    }
    panel().replaceChildren(...[cab, ...cuerpo].flat().filter(Boolean));
  }

  (async () => {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    cargar().catch((e) => aviso(e.message));
  })();
})();
