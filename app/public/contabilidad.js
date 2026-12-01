/* Planéalo · Centros de coste y cuentas (Informes › 🧮).
   · 📊 Centros de coste: lo gastado en el periodo por categoría y centro (documentos aprobados por tipo de coste, y mano de
     obra de los partes). Ficha: por cuenta contable y por mes, sus proyectos internos (obra interna, mantenimiento,
     reparación) con «＋ Planificar…», código de Contasol y matrícula.
   · 📒 Plan de cuentas: las de Contasol (código, nombre, tipo, palabras clave para proponerla).
   · 🗂 Categorías de centro: Proyectos, Vehículos, Maquinaria, Obras internas, Estructura… (departamento de Contasol). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (['checked', 'disabled', 'hidden', 'selected'].includes(k)) n[k] = !!v;
      else if (k === 'value') n.value = v ?? '';
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  const api = (...a) => window.s360.api(...a);
  const aviso = (m) => window.s360.aviso(m);
  const eur0 = (x) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Number(x) || 0);
  const eur = (x) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(x) || 0);
  const TIPOS = { material: 'Material', maquinaria: 'Maquinaria y alquileres', subcontratas: 'Subcontratas', otros: 'Otros' };
  const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const q0 = new URLSearchParams(location.search);
  const y = new Date().getFullYear();
  const E = { vista: q0.get('vista') || 'centros', desde: q0.get('desde') || `${y}-01-01`, hasta: q0.get('hasta') || `${y}-12-31`, cat: Number(q0.get('cat')) || 0, centro: Number(q0.get('centro')) || 0, q: '', conta: null, inf: null };
  const url = () => {
    const p = new URLSearchParams({ vista: E.vista, ...(E.vista === 'centros' ? { desde: E.desde, hasta: E.hasta, ...(E.cat ? { cat: E.cat } : {}), ...(E.centro ? { centro: E.centro } : {}) } : {}) });
    history.replaceState(null, '', `?${p}`);
  };
  const panel = () => $('#panel-ctb');
  const hacer = async (fn, ok) => { try { const r = await fn(); if (ok) aviso(ok); return r ?? true; } catch (e) { aviso(e.message); return null; } };

  async function pintar() {
    url();
    try { E.conta = await api('GET', '/api/contabilidad'); } catch (e) { panel().replaceChildren(el('section', { class: 'panel' }, el('p', {}, e.message))); return; }
    const pest = (k, t) => el('button', { type: 'button', class: `ctb-pest${E.vista === k ? ' activa' : ''}`, onclick: () => { E.vista = k; pintar(); } }, t);
    const cuerpo = el('div', { class: 'ctb-cuerpo' });
    panel().replaceChildren(el('nav', { class: 'ctb-pestanas' }, pest('centros', '📊 Centros de coste'), pest('cuentas', '📒 Plan de cuentas'), pest('categorias', '🗂 Categorías de centro')), cuerpo);
    if (E.vista === 'cuentas') return pintarCuentas(cuerpo);
    if (E.vista === 'categorias') return pintarCategorias(cuerpo);
    return pintarCentros(cuerpo);
  }

  /* ---------- 📊 centros ---------- */
  async function pintarCentros(caja) {
    caja.replaceChildren(el('p', { class: 'ayuda' }, 'Cargando…'));
    try { E.inf = await api('GET', `/api/centros-coste/informe?desde=${E.desde}&hasta=${E.hasta}`); } catch (e) { caja.replaceChildren(el('p', {}, e.message)); return; }
    const { categorias } = E.conta;
    const cs = E.inf.centros;
    const desde = el('input', { type: 'date', value: E.desde }); const hasta = el('input', { type: 'date', value: E.hasta });
    const cambiar = () => { E.desde = desde.value; E.hasta = hasta.value; pintarCentros(caja); url(); };
    desde.addEventListener('change', cambiar); hasta.addEventListener('change', cambiar);
    const rap = (t, d, h) => el('button', { type: 'button', class: 'ghost mini', onclick: () => { E.desde = d; E.hasta = h; pintarCentros(caja); url(); } }, t);
    const buscar = el('input', { type: 'search', placeholder: 'Buscar centro, matrícula, código…', value: E.q });
    buscar.addEventListener('input', () => { E.q = buscar.value; pintarTabla(); });
    const totCat = (k) => cs.filter((c) => c.categoria_id === k.id).reduce((s, c) => s + c.total, 0);
    const total = cs.reduce((s, c) => s + c.total, 0);
    const chips = el('div', { class: 'ar-chips' },
      el('button', { type: 'button', class: `ar-chip${!E.cat ? ' activa' : ''}`, onclick: () => { E.cat = 0; E.centro = 0; pintarCentros(caja); url(); } }, 'Todas ', el('small', {}, eur0(total))),
      categorias.filter((k) => k.activa).map((k) => el('button', { type: 'button', class: `ar-chip${E.cat === k.id ? ' activa' : ''}`, onclick: () => { E.cat = k.id; E.centro = 0; pintarCentros(caja); url(); } }, `${k.icono || ''} ${k.nombre} `, el('small', {}, eur0(totCat(k))))));
    const tabla = el('div', { class: 'ctb-tabla-caja' });
    const ficha = el('div', { class: 'ctb-ficha' });
    const pintarTabla = () => {
      const t = E.q.toLowerCase();
      const xs = cs.filter((c) => (!E.cat || c.categoria_id === E.cat) && (!t || `${c.codigo} ${c.nombre} ${c.matricula || ''} ${c.categoria}`.toLowerCase().includes(t))
        && (c.total || c.activo || E.q)).sort((a, b) => b.total - a.total || a.codigo.localeCompare(b.codigo));
      tabla.replaceChildren(el('table', { class: 'tabla-inf ctb-tabla' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Centro de coste'), el('th', { class: 'num' }, 'Coste'), el('th', { class: 'num' }, 'Ingresos'), el('th', { class: 'num' }, 'Margen'), el('th', { class: 'num' }, 'Mano de obra'),
          Object.values(TIPOS).map((x) => el('th', { class: 'num' }, x)))),
        el('tbody', {}, xs.length ? xs.map((c) => el('tr', { class: `ctb-fila${c.id === E.centro ? ' sel' : ''}${c.activo ? '' : ' off'}`, onclick: () => { E.centro = c.id; url(); pintarTabla(); pintarFicha(); } },
          el('td', {}, el('b', {}, `${c.icono || ''} ${c.codigo}`), ' ', c.nombre, el('div', { class: 'sub' }, [c.categoria, c.matricula, c.codigo_contable ? `Contasol ${c.codigo_contable}` : null, c.activo ? null : 'inactivo'].filter(Boolean).join(' · '))),
          el('td', { class: 'num' }, el('b', {}, c.total ? eur0(c.total) : '—')),
          el('td', { class: 'num' }, c.ingresos ? [eur0(c.ingresos), c.certificaciones ? el('div', { class: 'sub' }, `${c.certificaciones} cert.`) : null] : '—'),
          el('td', { class: `num${c.margen_pct == null ? '' : c.margen_pct >= 25 ? ' ctb-ok' : c.margen_pct >= 10 ? ' ctb-ojo' : ' ctb-mal'}` },
            c.margen == null ? '—' : [el('b', {}, eur0(c.margen)), el('div', { class: 'sub' }, `${c.margen_pct} %`)]),
          el('td', { class: 'num' }, c.mano_obra ? [eur0(c.mano_obra), el('div', { class: 'sub' }, `${Math.round(c.horas)} h`)] : '—'),
          Object.keys(TIPOS).map((k) => el('td', { class: 'num' }, c.tipos[k] ? eur0(c.tipos[k]) : '—'))))
          : el('tr', {}, el('td', { colspan: 9, class: 'ayuda' }, 'Nada en este periodo.')))));
    };
    const pintarFicha = () => {
      const c = cs.find((x) => x.id === E.centro);
      if (!c) { ficha.replaceChildren(el('p', { class: 'ayuda' }, 'Pulsa un centro para ver su detalle: por cuenta contable, por mes y sus proyectos internos (obras internas, mantenimientos, reparaciones).')); return; }
      const cuentas = Object.entries(c.cuentas).map(([id, v]) => [E.conta.cuentas.find((x) => x.id === Number(id)), v]).sort((a, b) => b[1] - a[1]);
      const meses = Object.entries(c.meses).sort();
      const max = Math.max(1, ...meses.map((m) => m[1]));
      const puede = E.conta.puede;
      const campo = (k, t, ph) => { const i = el('input', { value: c[k] || '', disabled: !puede, placeholder: ph || '' }); i.addEventListener('change', async () => { if (await hacer(() => api('PUT', `/api/centros-coste/${c.id}`, { [k]: i.value }), 'Guardado')) c[k] = i.value; }); return el('label', {}, el('span', {}, t), i); };
      ficha.replaceChildren(el('div', {},
        el('h3', {}, `${c.icono || ''} ${c.codigo} · ${c.nombre}`),
        el('p', { class: 'sub' }, [c.categoria, c.recurso ? `recurso: ${c.recurso}` : null, c.proyecto_codigo ? el('a', { href: `/costes.html?proyecto=${c.proyecto_id}` }, `control de costes de ${c.proyecto_codigo} →`) : null].filter(Boolean).flatMap((x, i) => (i ? [' · ', x] : [x]))),
        el('div', { class: 'ctb-kpis' },
          el('div', {}, el('small', {}, 'Coste'), el('b', {}, eur(c.total))),
          c.ingresos ? el('div', {}, el('small', {}, 'Ingresos certificados'), el('b', {}, eur(c.ingresos)), el('small', {}, c.cobrado ? `${eur(c.cobrado)} cobrado` : 'sin cobrar aún')) : null,
          c.margen != null ? el('div', {}, el('small', {}, 'Margen'), el('b', { class: c.margen_pct >= 25 ? 'ctb-ok' : c.margen_pct >= 10 ? 'ctb-ojo' : 'ctb-mal' }, eur(c.margen)), el('small', {}, `${c.margen_pct} %`)) : null,
          el('div', {}, el('small', {}, 'Mano de obra'), el('b', {}, eur(c.mano_obra)), el('small', {}, `${Math.round(c.horas * 10) / 10} h`)),
          el('div', {}, el('small', {}, 'Gastos (documentos)'), el('b', {}, eur(c.total - c.mano_obra)))),
        cuentas.length ? [el('h4', {}, 'Por cuenta contable'), el('table', { class: 'tabla-inf' }, el('tbody', {}, cuentas.map(([k, v]) => el('tr', {}, el('td', {}, k ? `${k.codigo} ${k.nombre}` : el('span', { class: 'neg' }, 'sin cuenta')), el('td', { class: 'num' }, eur(v))))))] : null,
        meses.length ? [el('h4', {}, 'Por mes'), el('div', { class: 'ctb-meses' }, meses.map(([m, v]) => el('div', { class: 'ctb-mes', title: eur(v) }, el('i', { style: `height:${Math.max(3, v / max * 80)}px` }), el('small', {}, MES[Number(m.slice(5)) - 1]))))] : null,
        c.base !== 'proyecto' ? [el('h4', {}, c.base === 'obra' ? 'Planificación de la obra interna' : 'Mantenimientos y reparaciones'),
          el('p', { class: 'ayuda' }, 'Se planifican como un proyecto: sus OTs y tareas van al cuadrante y las horas de los partes cuentan en este centro.'),
          el('ul', { class: 'ctb-internos' }, (c.internos || []).map((p) => el('li', {}, el('a', { href: `/proyectos.html?proyecto=${p.id}` }, `🏢 ${p.codigo} · ${p.nombre}`), p.estado !== 'activo' ? el('small', { class: 'sub' }, ` (${p.estado})`) : null))),
          E.conta.puede_crear ? el('button', { type: 'button', class: 'primario mini', onclick: async () => {
            const n = prompt(c.base === 'obra' ? 'Nombre del proyecto interno:' : '¿Qué hay que hacer? (p. ej. «Cambio de rodamientos», «Revisión anual»)', c.base === 'obra' ? c.nombre : `Mantenimiento · ${c.nombre}`);
            if (!n) return;
            const p = await hacer(() => api('POST', `/api/centros-coste/${c.id}/proyecto`, { nombre: n }), 'Proyecto interno creado');
            if (p?.id) location.href = `/proyectos.html?proyecto=${p.id}`;
          } }, c.base === 'obra' ? '＋ Planificar la obra' : '＋ Planificar mantenimiento o reparación') : null] : null,
        el('h4', {}, 'Datos'),
        el('div', { class: 'ctb-form' }, campo('nombre', 'Nombre'), campo('codigo_contable', 'Subdepartamento en Contasol', 'código'),
          c.base === 'vehiculo' ? campo('matricula', 'Matrícula', '1234ABC') : null, campo('notas', 'Notas'))));
    };
    caja.replaceChildren(el('div', { class: 'ctb-cuerpo' },
      el('div', { class: 'ctb-barra' }, el('label', {}, 'Desde ', desde), el('label', {}, 'hasta ', hasta), rap('Este año', `${y}-01-01`, `${y}-12-31`), rap('Año pasado', `${y - 1}-01-01`, `${y - 1}-12-31`),
        rap('Este mes', new Date(y, new Date().getMonth(), 1).toLocaleDateString('sv-SE'), new Date(y, new Date().getMonth() + 1, 0).toLocaleDateString('sv-SE')), buscar, el('span', { class: 'esp' }),
        E.conta.puede_crear ? el('button', { type: 'button', class: 'ghost', onclick: nuevoCentro }, '＋ Centro de coste') : null),
      E.inf.sin_centro ? el('p', { class: 'neg' }, `⚠ ${eur(E.inf.sin_centro)} imputados sin centro de coste en este periodo (en Facturas y gastos, «Sin centro de coste»).`) : null,
      chips, el('div', { class: 'ctb-dos' }, tabla, ficha)));
    pintarTabla(); pintarFicha();
  }

  function nuevoCentro() {
    const cats = E.conta.categorias.filter((k) => k.activa && !['proyecto', 'vehiculo', 'maquinaria'].includes(k.base));
    const cat = el('select', {}, cats.map((k) => el('option', { value: k.id }, `${k.icono || ''} ${k.nombre}`)));
    const nom = el('input', { type: 'text', placeholder: 'Reforma de la nave, Estanterías del almacén…' });
    const cod = el('input', { type: 'text', placeholder: 'automático' });
    const d = el('dialog', { class: 'dlg ce-dlg' }, el('h3', {}, '＋ Centro de coste'),
      el('p', { class: 'ayuda' }, 'Los de proyectos, vehículos y máquinas se crean solos (con cada proyecto y con cada vehículo o máquina de Recursos). Una obra interna nace con su proyecto interno para planificarla.'),
      el('div', { class: 'ce-form' }, el('label', {}, el('span', {}, 'Categoría'), cat), el('label', {}, el('span', {}, 'Código'), cod), el('label', { class: 'ancho' }, el('span', {}, 'Nombre'), nom)),
      el('div', { class: 'acciones' }, el('button', { type: 'button', class: 'ghost', onclick: () => d.close() }, 'Cancelar'),
        el('button', { type: 'button', class: 'primario', onclick: async () => {
          const r = await hacer(() => api('POST', '/api/centros-coste', { categoria_id: cat.value, nombre: nom.value, codigo: cod.value || null }), 'Centro creado');
          if (r?.id) { d.close(); E.centro = r.id; E.cat = Number(cat.value); pintar(); }
        } }, 'Crear')));
    d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal(); nom.focus();
  }

  /* ---------- 📒 plan de cuentas ---------- */
  function pintarCuentas(caja) {
    const { cuentas, tipos_cuenta: T, puede, ajustes } = E.conta;
    const buscar = el('input', { type: 'search', placeholder: 'Buscar cuenta…', value: E.q });
    const tb = el('tbody');
    const fila = (c) => {
      const g = (k, v) => hacer(() => api('PUT', `/api/cuentas-contables/${c.id}`, { [k]: v }), 'Guardado');
      const cod = el('input', { value: c.codigo, disabled: !puede, class: 'ctb-cod', inputmode: 'numeric' }); cod.addEventListener('change', () => g('codigo', cod.value));
      const nom = el('input', { value: c.nombre, disabled: !puede }); nom.addEventListener('change', () => g('nombre', nom.value));
      const tip = el('select', { disabled: !puede }, Object.entries(T).map(([k, t]) => el('option', { value: k, selected: k === c.tipo }, t))); tip.addEventListener('change', () => g('tipo', tip.value));
      const cla = el('input', { value: c.claves || '', disabled: !puede, placeholder: c.tipo === 'gasto' ? 'palabras que la delatan, separadas por comas' : '' }); cla.addEventListener('change', () => g('claves', cla.value));
      const act = el('input', { type: 'checkbox', checked: c.activa, disabled: !puede }); act.addEventListener('change', () => g('activa', act.checked));
      return el('tr', { class: c.activa ? '' : 'off', 'data-t': `${c.codigo} ${c.nombre} ${c.claves || ''}`.toLowerCase() }, el('td', {}, cod), el('td', {}, nom), el('td', {}, tip), el('td', {}, cla), el('td', {}, act));
    };
    const filtrar = () => { const t = buscar.value.toLowerCase(); E.q = buscar.value; [...tb.children].forEach((tr) => { tr.hidden = t && !tr.dataset.t.includes(t); }); };
    buscar.addEventListener('input', filtrar);
    tb.append(...cuentas.map(fila));
    const nCod = el('input', { placeholder: 'Código (6220001)', class: 'ctb-cod', inputmode: 'numeric' }); const nNom = el('input', { placeholder: 'Nombre (Reparaciones de vehículos)' });
    const nTip = el('select', {}, Object.entries(T).map(([k, t]) => el('option', { value: k }, t)));
    const dig = el('input', { type: 'number', min: 6, max: 12, value: ajustes.digitos, disabled: !puede, class: 'ctb-cod' });
    dig.addEventListener('change', () => hacer(() => api('PUT', '/api/contabilidad/ajustes', { digitos: dig.value }), 'Guardado'));
    caja.replaceChildren(el('div', { class: 'ctb-cuerpo' },
      el('p', { class: 'ayuda' }, 'Las cuentas de Contasol que usa Planéalo. Las de gasto (6) se proponen en cada línea de Facturas y gastos: primero la de la categoría del artículo (Artículos y categorías), después la que delatan sus palabras clave («gasoil» → 628), la habitual del proveedor (su ficha) y, si no, la del tipo de coste. Añadid vuestras subcuentas (p. ej. 6220001 Reparaciones de vehículos) y desactivad las que no uséis.'),
      el('div', { class: 'ctb-barra' }, buscar, el('span', { class: 'esp' }), el('label', {}, 'Dígitos de las subcuentas en Contasol ', dig)),
      el('div', { class: 'ctb-tabla-caja' }, el('table', { class: 'tabla-inf ctb-cuentas' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Código'), el('th', {}, 'Nombre'), el('th', {}, 'Tipo'), el('th', {}, 'Palabras clave (para proponerla)'), el('th', {}, 'Activa'))), tb)),
      puede ? el('div', { class: 'ctb-barra' }, nCod, nNom, nTip, el('button', { type: 'button', class: 'primario', onclick: async () => {
        const r = await hacer(() => api('POST', '/api/cuentas-contables', { codigo: nCod.value, nombre: nNom.value, tipo: nTip.value }), 'Cuenta añadida');
        if (r?.id) pintar();
      } }, '＋ Añadir cuenta')) : el('p', { class: 'ayuda' }, 'Solo lo cambian quienes tienen el permiso «contabilidad».')));
    filtrar();
  }

  /* ---------- 🗂 categorías ---------- */
  function pintarCategorias(caja) {
    const { categorias, cuentas, puede } = E.conta;
    const BASE = { proyecto: 'uno por proyecto (solo)', vehiculo: 'uno por vehículo de Recursos (solo)', maquinaria: 'uno por máquina de Recursos (solo)', obra: 'a mano, con proyecto interno', estructura: 'a mano', otra: 'a mano' };
    const filas = categorias.map((k) => {
      const g = (b) => hacer(() => api('PUT', `/api/cc-categorias/${k.id}`, b), 'Guardado');
      const ico = el('input', { value: k.icono || '', disabled: !puede, class: 'ar-ico', maxlength: 8 }); ico.addEventListener('change', () => g({ icono: ico.value }));
      const nom = el('input', { value: k.nombre, disabled: !puede }); nom.addEventListener('change', () => g({ nombre: nom.value }));
      const des = el('input', { value: k.descripcion || '', disabled: !puede }); des.addEventListener('change', () => g({ descripcion: des.value }));
      const dep = el('input', { value: k.codigo_contable || '', disabled: !puede, class: 'ctb-cod', placeholder: 'departamento' }); dep.addEventListener('change', () => g({ codigo_contable: dep.value }));
      const act = el('input', { type: 'checkbox', checked: k.activa, disabled: !puede }); act.addEventListener('change', () => g({ activa: act.checked }));
      return el('tr', {}, el('td', {}, ico), el('td', {}, nom), el('td', { class: 'sub' }, BASE[k.base]), el('td', {}, des), el('td', {}, dep), el('td', {}, act));
    });
    const nNom = el('input', { placeholder: 'Nueva categoría (p. ej. Instalaciones)' });
    caja.replaceChildren(el('div', { class: 'ctb-cuerpo' },
      el('p', { class: 'ayuda' }, 'Cada centro de coste pertenece a una categoría. En Contasol, la categoría puede ser el departamento y el centro el subdepartamento (sus códigos van aquí y en cada centro).'),
      el('table', { class: 'tabla-inf ar-cats' }, el('thead', {}, el('tr', {}, el('th', {}, 'Icono'), el('th', {}, 'Nombre'), el('th', {}, 'Sus centros se crean'), el('th', {}, 'Qué entra'), el('th', {}, 'Departamento Contasol'), el('th', {}, 'Activa'))), el('tbody', {}, filas)),
      puede ? el('div', { class: 'ctb-barra' }, nNom, el('button', { type: 'button', class: 'primario', onclick: async () => {
        const r = await hacer(() => api('POST', '/api/cc-categorias', { nombre: nNom.value }), 'Categoría añadida'); if (r?.id) pintar();
      } }, '＋ Añadir categoría')) : null));
    void cuentas;
  }

  async function init() {
    let yo; try { yo = await api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    pintar();
  }
  init();
})();
