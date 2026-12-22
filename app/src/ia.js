// Pasarela de IA: la única puerta por la que una IA (el asistente de la app, o Claude Code / Antigravity por MCP) usa
// el sistema. La IA no toca la base de datos: llama a «herramientas» de un catálogo, y cada herramienta llama a los
// MISMOS métodos GET de la API que usan las pantallas, en nombre de un usuario y con sus permisos.
//  · Fase 1: solo herramientas de LECTURA. Además, la API rechaza cualquier llamada interna de la IA que no sea GET.
//  · Todo queda en el registro (ia_registro): quién, por qué canal, qué herramienta, con qué datos, resultado y tiempo.
//  · Ajustes (ajustes.clave = 'ia'): IA encendida o apagada, canales, herramientas apagadas por canal, límite diario.
//  · Claves de IA (ia_claves): cada usuario con permiso «ia» se crea las suyas para conectar Claude Code / Antigravity
//    por MCP; se guardan solo con hash, se ven una vez y se pueden revocar.
const crypto = require('crypto');
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s*[×x*]\s*(?=\d)/g, 'x').trim();
const contiene = (txt, q) => !q || norm(txt).includes(norm(q));
const hh = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
const r1 = (x) => Math.round(Number(x || 0) * 10) / 10;
const fechaArg = (v, def) => { if (v == null || v === '') return def; if (v === 'hoy') return hoyMadrid(); if (v === 'mañana' || v === 'manana') return masDias(hoyMadrid(), 1); if (!FECHA.test(v)) throw fallo(400, `Fecha no válida: ${v} (usa AAAA-MM-DD)`); return v; };
const MAX = 40;
const cortar = (lista, n = MAX) => (lista.length > n ? { mostrando: n, total: lista.length, items: lista.slice(0, n) } : { total: lista.length, items: lista });

/* ---------- llamada interna a la API (solo GET), como el usuario ---------- */
let PUERTO = Number(process.env.PORT || 3000);
async function get(ctx, ruta) {
  const r = await fetch(`http://127.0.0.1:${PUERTO}${ruta}`, {
    headers: { 'x-ia-clave': auth.SECRETO_IA, 'x-ia-usuario': String(ctx.usuario.id), accept: 'application/json' },
  });
  const txt = await r.text();
  let datos; try { datos = JSON.parse(txt); } catch { datos = null; }
  if (!r.ok) throw fallo(r.status, datos?.error || `La API respondió ${r.status}`);
  return datos;
}

// Ejecutar un cambio ya confirmado por la persona (src/ia-chat.js › confirmar): la API lo comprueba con x-ia-propuesta
async function escribir(usuario, pr) {
  const r = await fetch(`http://127.0.0.1:${PUERTO}${pr.ruta}`, {
    method: pr.metodo,
    headers: { 'x-ia-clave': auth.SECRETO_IA, 'x-ia-usuario': String(usuario.id), 'x-ia-propuesta': String(pr.id), accept: 'application/json', 'content-type': 'application/json' },
    body: pr.cuerpo ? JSON.stringify(pr.cuerpo) : undefined,
  });
  const txt = await r.text();
  let datos; try { datos = JSON.parse(txt); } catch { datos = null; }
  if (!r.ok) throw fallo(r.status, datos?.error || `La API respondió ${r.status}`);
  return datos;
}

// Escribir en un BORRADOR de presupuesto v2 (agentes): sin tarjeta, solo en las rutas que permite auth (BORRADOR)
async function escribirBorrador(ctx, metodo, ruta, cuerpo) {
  const r = await fetch(`http://127.0.0.1:${PUERTO}${ruta}`, {
    method: metodo,
    headers: { 'x-ia-clave': auth.SECRETO_IA, 'x-ia-usuario': String(ctx.usuario.id), 'x-ia-borrador': '1', 'x-ia-agente': ctx.agente || 'ia', ...(ctx.trabajo ? { 'x-ia-trabajo': String(ctx.trabajo) } : {}),
      accept: 'application/json', 'content-type': 'application/json' },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const txt = await r.text();
  let datos; try { datos = JSON.parse(txt); } catch { datos = null; }
  if (!r.ok) throw fallo(r.status, datos?.error || `La API respondió ${r.status}`);
  return datos;
}

/* ---------- catálogo de herramientas (fase 1: lectura) ---------- */
// riesgo: leer | borrador | confirmar | nunca · permiso: el que exige la API por debajo (informativo; manda la API)
const H = [];
const herramienta = (h) => H.push({ riesgo: 'leer', canales: ['app', 'mcp'], permiso: null, ...h });

herramienta({
  nombre: 'ots_en_riesgo', grupo: 'Planificación',
  descripcion: 'OTs que no llegan a su entrega, van justas, están retrasadas o tienen horas sin planificar (lo mismo que «Solo con riesgo» del Gantt). Con todas=true devuelve todas las OTs abiertas con su riesgo.',
  entrada: { texto: { type: 'string', description: 'Filtra por código, OT, proyecto, cliente u obra' }, todas: { type: 'boolean', description: 'Todas las OTs abiertas, no solo las de riesgo' } },
  async run(ctx, a) {
    const d = await get(ctx, '/api/gantt?semanas=12');
    const riesgo = ['no_llega', 'faltan', 'sin_planificar', 'justo'];
    const l = d.ots.filter((o) => (a.todas || riesgo.includes(o.riesgo)) && contiene([o.codigo, o.titulo, o.proyecto.codigo, o.proyecto.nombre, o.proyecto.cliente, o.proyecto.obra].join(' '), a.texto))
      .map((o) => ({ ot: o.codigo, titulo: o.titulo, proyecto: `${o.proyecto.codigo} ${o.proyecto.nombre}`, cliente: o.proyecto.cliente, entrega: o.entrega, planificado: o.inicio ? `${o.inicio} → ${o.fin}` : null,
        riesgo: o.riesgo, situacion: o.riesgo_txt, horas_sin_planificar: o.falta_h, avance_pct: o.avance?.avance_pct ?? null }));
    return { hoy: d.hoy, ...cortar(l) };
  },
});

herramienta({
  nombre: 'proyectos_buscar', grupo: 'Proyectos',
  descripcion: 'Busca proyectos por ALIAS (como se le llama en el taller: «Garcia Cala Blanca», «Juzgados»), código, nombre, cliente u obra; acepta trozos y sin tildes. Devuelve estado, avance, condiciones pendientes y, si hay pocos resultados, sus OTs (código y título) para seguir con ot_detalle o crear_tarea_ot.',
  entrada: { texto: { type: 'string', description: 'Alias, código, nombre, cliente u obra (o un trozo)' }, estado: { type: 'string', enum: ['activo', 'todos'], description: 'Por defecto, solo activos' } },
  async run(ctx, a) {
    const d = await get(ctx, '/api/proyectos');
    const palabras = norm(a.texto || '').split(/\s+/).filter((w) => w.length > 1);
    const casa = (p) => { const t = norm([p.codigo, p.alias, p.nombre, p.cliente, p.cliente_ficha?.nombre, p.obra, p.obra_ficha?.nombre].join(' ')); return !palabras.length || palabras.every((w) => t.includes(w)); };
    let l = d.filter((p) => (a.estado === 'todos' || p.estado === 'activo') && casa(p));
    if (!l.length && palabras.length > 1) l = d.filter((p) => (a.estado === 'todos' || p.estado === 'activo') && palabras.some((w) => w.length > 3 && norm([p.alias, p.nombre, p.obra, p.cliente].join(' ')).includes(w)));
    const ots = l.length && l.length <= 5 ? await get(ctx, '/api/ordenes') : [];
    return cortar(l.map((p) => ({ id: p.id, codigo: p.codigo, alias: p.alias || null, nombre: p.nombre, cliente: p.cliente_ficha?.nombre || p.cliente, obra: p.obra_ficha?.nombre || p.obra, estado: p.estado,
      ots: p.ots, ots_abiertas: p.ots_abiertas, avance_pct: p.avance?.avance_pct ?? null,
      condiciones_pendientes: (p.condiciones || []).filter((c) => !c.hecha && !c.cumplida).map((c) => c.texto).slice(0, 10),
      ...(ots.length ? { lista_ots: ots.filter((o) => o.proyecto_id === p.id).map((o) => ({ codigo: o.codigo, titulo: o.titulo, partida: o.partida_nombre || null, estado: o.estado })) } : {}) })));
  },
});

herramienta({
  nombre: 'ot_detalle', grupo: 'Proyectos',
  descripcion: 'Detalle de una OT por su código (p. ej. 58.03): entrega, avance y cada tarea con horas estimadas y planificadas, área, estado, fechas planificadas y de qué tareas depende.',
  entrada: { codigo: { type: 'string', description: 'Código de la OT, p. ej. 58.03' } },
  requeridos: ['codigo'],
  async run(ctx, a) {
    const ots = await get(ctx, '/api/ordenes');
    const o = ots.find((x) => norm(x.codigo) === norm(a.codigo)) || ots.find((x) => norm(x.codigo_antiguo) === norm(a.codigo));
    if (!o) throw fallo(404, `No encuentro la OT ${a.codigo}`);
    const d = await get(ctx, `/api/ordenes/${o.id}`);
    const nom = new Map(d.lista_tareas.map((t) => [t.id, t.codigo]));
    return {
      ot: d.codigo, titulo: d.titulo, proyecto: `${d.proyecto_codigo} ${d.proyecto_nombre}`, partida: d.partida_nombre, estado: d.estado, entrega: d.fecha_entrega,
      prioridad: d.prioridad, avance_pct: d.avance?.avance_pct ?? null, horas_estimadas: r1(d.horas), horas_planificadas: r1(d.horas_planificadas),
      tareas: d.lista_tareas.map((t) => ({ tarea_id: t.id, codigo: t.codigo, nombre: t.nombre, horas: t.duracion_h, operarios: t.operarios_req, planificadas: r1(t.horas_planificadas), estado: t.estado,
        planificada: t.primera_fecha ? `${t.primera_fecha} → ${t.ultima_fecha}` : null, proveedor: t.proveedor || null,
        despues_de: (t.dependencias || []).map((x) => `${nom.get(x.id) || x.nombre || x.id}${x.espera_h ? ` (+${x.espera_h} h)` : ''}`),
        capacidades: (t.capacidades || []).map((k) => k.nombre) })),
    };
  },
});

herramienta({
  nombre: 'planificacion_dia', grupo: 'Planificación',
  descripcion: 'Lo planificado en el cuadrante un día: cada tramo con hora, tarea, OT, área y personas asignadas, más los avisos del día (falta gente, solapes…). Fecha AAAA-MM-DD, «hoy» o «mañana».',
  entrada: { fecha: { type: 'string', description: 'AAAA-MM-DD, hoy o mañana' }, area: { type: 'string', description: 'Filtra por área' } },
  async run(ctx, a) {
    const f = fechaArg(a.fecha, hoyMadrid());
    const d = await get(ctx, `/api/tablero?fecha=${f}`);
    const tarea = new Map(d.tareas.map((t) => [t.id, t])); const linea = new Map(d.lineas.map((l) => [l.id, l.nombre]));
    const l = d.tramos.filter((x) => contiene(linea.get(x.linea_id), a.area)).sort((x, y) => x.hora_inicio - y.hora_inicio).map((x) => {
      const t = tarea.get(x.tarea_id) || {};
      return { hora: `${hh(x.hora_inicio)}–${hh(x.hora_inicio + x.duracion_h)}`, tarea: `${t.codigo} ${t.nombre}`, ot: `${t.orden_codigo} ${t.orden_titulo}`, area: linea.get(x.linea_id),
        personas: (x.asignados || []).map((r) => r.nombre), cerrado: !!x.cierre };
    });
    return { fecha: f, festivo: (d.festivos || []).some((x) => (x.fecha || x) === f), tramos: cortar(l, 80), avisos: (d.conflictos || []).slice(0, 30).map((c) => c.mensaje) };
  },
});

herramienta({
  nombre: 'agenda_persona', grupo: 'Planificación',
  descripcion: 'En qué trabaja una persona (o máquina) entre dos fechas (máx. 31 días): tramos con hora, tarea, OT y área, y sus ausencias. Busca la persona por nombre.',
  entrada: { persona: { type: 'string', description: 'Nombre (o parte) de la persona o recurso' }, desde: { type: 'string', description: 'AAAA-MM-DD, hoy o mañana (por defecto hoy)' }, hasta: { type: 'string', description: 'AAAA-MM-DD (por defecto, una semana)' } },
  requeridos: ['persona'],
  async run(ctx, a) {
    const desde = fechaArg(a.desde, hoyMadrid()); const hasta = fechaArg(a.hasta, masDias(desde, 6));
    if (hasta < desde || (Date.parse(hasta) - Date.parse(desde)) / 864e5 > 31) throw fallo(400, 'Rango de fechas no válido (máx. 31 días)');
    const d = await get(ctx, `/api/tablero?desde=${desde}&hasta=${hasta}`);
    const cand = d.recursos.filter((r) => contiene(r.nombre, a.persona));
    if (!cand.length) throw fallo(404, `No encuentro a «${a.persona}»`);
    if (cand.length > 1 && !cand.some((r) => norm(r.nombre) === norm(a.persona))) return { varias_coinciden: cand.slice(0, 10).map((r) => r.nombre), pista: 'Di el nombre completo' };
    const r = cand.find((x) => norm(x.nombre) === norm(a.persona)) || cand[0];
    const tarea = new Map(d.tareas.map((t) => [t.id, t])); const linea = new Map(d.lineas.map((l) => [l.id, l.nombre]));
    const tramos = d.tramos.filter((x) => (x.asignados || []).some((y) => y.id === r.id)).sort((x, y) => (x.fecha + hh(x.hora_inicio)).localeCompare(y.fecha + hh(y.hora_inicio)))
      .map((x) => { const t = tarea.get(x.tarea_id) || {}; const asg = x.asignados.find((y) => y.id === r.id); const ini = asg?.desde ?? x.hora_inicio; const fin = asg?.hasta ?? x.hora_inicio + x.duracion_h;
        return { fecha: x.fecha, hora: `${hh(ini)}–${hh(fin)}`, tarea: `${t.codigo} ${t.nombre}`, ot: t.orden_codigo, area: linea.get(x.linea_id), obra: t.obra || null }; });
    const aus = (d.ausencias || []).filter((x) => x.recurso_id === r.id).map((x) => ({ tipo: x.tipo, desde: x.desde, hasta: x.hasta, horas: x.hora_desde != null ? `${hh(x.hora_desde)}–${hh(x.hora_hasta)}` : 'todo el día' }));
    return { persona: r.nombre, categoria: r.categoria, desde, hasta, tramos: cortar(tramos, 80), ausencias: aus };
  },
});

herramienta({
  nombre: 'personas_libres', grupo: 'Planificación',
  descripcion: 'Operarios libres un día (y opcionalmente en una franja horaria), sin ausencias ni otra tarea a esa hora. Puede filtrar por capacidad («Soldadura MIG/MAG»…).',
  entrada: { fecha: { type: 'string', description: 'AAAA-MM-DD, hoy o mañana' }, desde: { type: 'number', description: 'Hora de inicio (p. ej. 7 o 11.5)' }, hasta: { type: 'number', description: 'Hora de fin (p. ej. 15)' }, capacidad: { type: 'string', description: 'Que sepa hacer… (nombre o parte)' } },
  async run(ctx, a) {
    const f = fechaArg(a.fecha, hoyMadrid());
    const d = await get(ctx, `/api/tablero?fecha=${f}`);
    const ini = Number.isFinite(a.desde) ? a.desde : d.jornada?.inicio ?? 7; const fin = Number.isFinite(a.hasta) ? a.hasta : d.jornada?.fin ?? 15;
    const ocupado = (id) => d.tramos.some((x) => (x.asignados || []).some((y) => y.id === id && (y.desde ?? x.hora_inicio) < fin && (y.hasta ?? x.hora_inicio + x.duracion_h) > ini));
    const fuera = (id) => (d.ausencias || []).some((x) => x.recurso_id === id && x.desde <= f && x.hasta >= f && (x.hora_desde == null || (x.hora_desde < fin && x.hora_hasta > ini)));
    const l = d.recursos.filter((r) => r.tipo === 'operario' && r.activo !== false && !ocupado(r.id) && !fuera(r.id) && (!a.capacidad || contiene(r.capacidades_txt, a.capacidad)))
      .map((r) => ({ nombre: r.nombre, categoria: r.categoria || r.tipos_txt || null, sabe: r.capacidades_txt || null }));
    return { fecha: f, franja: `${hh(ini)}–${hh(fin)}`, capacidad: a.capacidad || null, ...cortar(l, 60) };
  },
});

herramienta({
  nombre: 'ausencias', grupo: 'Personas',
  descripcion: 'Ausencias (vacaciones, bajas, permisos, faltas…) entre dos fechas, opcionalmente de una persona.',
  entrada: { desde: { type: 'string', description: 'AAAA-MM-DD (por defecto hoy)' }, hasta: { type: 'string', description: 'AAAA-MM-DD (por defecto, 30 días)' }, persona: { type: 'string' } },
  async run(ctx, a) {
    const desde = fechaArg(a.desde, hoyMadrid()); const hasta = fechaArg(a.hasta, masDias(desde, 30));
    const d = await get(ctx, `/api/ausencias?desde=${desde}&hasta=${hasta}`);
    const l = d.filter((x) => contiene(x.recurso, a.persona)).map((x) => ({ persona: x.recurso, tipo: x.tipo, desde: x.desde, hasta: x.hasta,
      horas: x.hora_desde != null ? `${hh(x.hora_desde)}–${hh(x.hora_hasta)}` : 'todo el día', dias_laborables: x.dias_laborables ?? null, notas: x.notas || null }));
    return { desde, hasta, ...cortar(l) };
  },
});

herramienta({
  nombre: 'pedidos_compra', grupo: 'Compras',
  descripcion: 'Pedidos de compra a proveedores: código, proveedor, estado, fecha de entrega y total. Filtra por estado, proveedor u OT.',
  entrada: { estado: { type: 'string', description: 'borrador, pendiente_aprobacion, aprobado, enviado, recibido_parcial, recibido… o «pendientes» (lo que no está recibido ni cancelado)' }, proveedor: { type: 'string' }, texto: { type: 'string', description: 'Código de pedido, referencia u observaciones' } },
  permiso: 'compras / logística',
  async run(ctx, a) {
    const [d, provs] = await Promise.all([get(ctx, '/api/compras/pedidos'), get(ctx, '/api/proveedores').catch(() => [])]);
    const pnom = new Map((Array.isArray(provs) ? provs : provs.proveedores || []).map((p) => [p.id, p.nombre]));
    const cerrados = ['recibido', 'cancelado', 'anulado', 'cerrado'];
    const l = d.pedidos.filter((p) => (!a.estado || (a.estado === 'pendientes' ? !cerrados.includes(p.estado) : p.estado === a.estado))
      && contiene(pnom.get(p.proveedor_id), a.proveedor) && contiene([p.codigo, p.referencia, p.observaciones].join(' '), a.texto))
      .map((p) => ({ codigo: p.codigo, proveedor: pnom.get(p.proveedor_id) || p.proveedor_id, estado: p.estado, entrega: p.fecha_entrega, total: p.total != null ? Number(p.total) : null, referencia: p.referencia || null, enviado: p.enviado_en || null }));
    return cortar(l);
  },
});

herramienta({
  nombre: 'envios_transporte', grupo: 'Logística',
  descripcion: 'Envíos de transporte: código, estado, si el transportista aceptó, recogida y llegada previstas, destino.',
  entrada: { estado: { type: 'string', description: 'preparando, enviado, en_camino, entregado… o «abiertos»' } },
  permiso: 'logística / compras',
  async run(ctx, a) {
    const d = await get(ctx, '/api/transportes');
    const tnom = new Map((d.transportistas || []).map((t) => [t.id, t.nombre]));
    const l = (d.envios || []).filter((e) => !a.estado || (a.estado === 'abiertos' ? !['entregado', 'cancelado'].includes(e.estado) : e.estado === a.estado))
      .map((e) => ({ codigo: e.codigo, transportista: tnom.get(e.transportista_id) || null, estado: e.estado, aceptacion: e.aceptacion, recogida: e.recogida_prevista, llegada: e.llegada_prevista, destino: e.entregar_en, incidencia: e.incidencia && !e.incidencia_resuelta ? e.incidencia : null }));
    return { pendientes_de_enviar: (d.pendientes || []).length, ...cortar(l) };
  },
});

herramienta({
  nombre: 'incidencias', grupo: 'Incidencias',
  descripcion: 'Incidencias (material, transporte, calidad, avería, seguridad, proveedor…): código, tipo, gravedad, estado y título. Por defecto, las abiertas.',
  entrada: { todas: { type: 'boolean', description: 'Incluir cerradas' }, texto: { type: 'string' }, tipo: { type: 'string' } },
  async run(ctx, a) {
    const d = await get(ctx, '/api/incidencias');
    const l = d.incidencias.filter((i) => (a.todas || !['cerrada', 'resuelta', 'descartada'].includes(i.estado)) && (!a.tipo || norm(i.tipo) === norm(a.tipo)) && contiene([i.codigo, i.titulo, i.texto, i.area].join(' '), a.texto))
      .map((i) => ({ codigo: i.codigo, tipo: i.tipo, gravedad: i.gravedad, estado: i.estado, titulo: i.titulo, creada: i.creado, limite: i.fecha_limite || null }));
    return cortar(l);
  },
});

herramienta({
  nombre: 'clientes_buscar', grupo: 'Proyectos',
  descripcion: 'Busca clientes por nombre, CIF o código: datos de contacto, forma de pago y nº de proyectos.',
  entrada: { texto: { type: 'string', description: 'Nombre, CIF o código' } },
  requeridos: ['texto'],
  async run(ctx, a) {
    const d = await get(ctx, `/api/clientes?q=${encodeURIComponent(a.texto)}`);
    return cortar(d.map((c) => ({ id: c.id, nombre: c.nombre, cif: c.cif, codigo: c.codigo_ext, tipo: c.tipo, telefono: c.telefono || c.movil || null, email: c.email || null, forma_pago: c.forma_pago || null, proyectos: c.proyectos, activos: c.activos })), 20);
  },
});

herramienta({
  nombre: 'obras_buscar', grupo: 'Proyectos',
  descripcion: 'Obras (direcciones donde se trabaja) con sus proyectos activos e incidencias. Busca por nombre o dirección.',
  entrada: { texto: { type: 'string' }, todas: { type: 'boolean', description: 'Incluir obras sin proyecto activo' } },
  async run(ctx, a) {
    const d = await get(ctx, `/api/obras?vista=${a.todas ? 'todas' : 'activas'}&q=${encodeURIComponent(a.texto || '')}`);
    return cortar(d.obras.map((o) => ({ id: o.id, nombre: o.nombre, direccion: o.direccion, clientes: o.clientes, proyectos_activos: o.activos, incidencias: o.incidencias })));
  },
});

herramienta({
  nombre: 'capacidades_quien', grupo: 'Personas',
  descripcion: 'Quién tiene validada una capacidad (lo que sabe hacer cada persona), p. ej. «Soldadura TIG».',
  entrada: { capacidad: { type: 'string', description: 'Nombre o parte de la capacidad' } },
  requeridos: ['capacidad'],
  async run(ctx, a) {
    const d = await get(ctx, '/api/capacidades');
    const pers = new Map(d.personas.map((p) => [p.id, p.nombre]));
    const l = d.capacidades.filter((k) => contiene(`${k.familia} ${k.nombre}`, a.capacidad))
      .map((k) => ({ capacidad: k.nombre, familia: k.familia, saben: (k.personas || []).map((id) => pers.get(id)).filter(Boolean), tareas_que_la_piden: k.tareas }));
    return cortar(l, 20);
  },
});

herramienta({
  nombre: 'materiales_buscar', grupo: 'Compras',
  descripcion: 'Busca en el catálogo de materiales (perfiles, chapas, tornillería…) por nombre o familia: nombre exacto, familia y unidad.',
  entrada: { texto: { type: 'string', description: 'Palabras del material (p. ej. «tubo 40x40»)' } },
  requeridos: ['texto'],
  permiso: 'proyectos',
  async run(ctx, a) {
    const d = await get(ctx, '/api/importar/catalogo');
    const palabras = norm(a.texto).split(/\s+/).filter(Boolean);
    const l = (d.materiales || []).filter((m) => { const t = norm(`${m.familia} ${m.nombre}`); return palabras.every((p) => t.includes(p)); })
      .map((m) => ({ nombre: m.nombre, familia: m.familia, unidad: m.unidad }));
    return cortar(l, 30);
  },
});

const esquema = (h) => ({ type: 'object', properties: h.entrada || {}, required: h.requeridos || [], additionalProperties: false });

/* ---------- herramientas que PREPARAN un cambio (riesgo «confirmar», solo en la app) ----------
   run() no cambia nada: devuelve { propuesta } y la persona lo confirma en la tarjeta del asistente. */
const cambio = (h) => herramienta({ riesgo: 'confirmar', canales: ['app'], grupo: 'Cambios (con confirmación)', ...h });
const CLI = {
  nombre: { type: 'string', description: 'Razón social (nombre fiscal completo, con SL/SA…)' },
  nombre_comercial: { type: 'string', description: 'Nombre comercial, si es distinto' },
  cif: { type: 'string', description: 'CIF/NIF' },
  direccion_fiscal: { type: 'string', description: 'Dirección fiscal completa en una línea: calle y nº, código postal y localidad' },
  telefono: { type: 'string' }, movil: { type: 'string' }, email: { type: 'string' }, email_facturas: { type: 'string' },
  forma_pago: { type: 'string', description: 'Forma de pago (p. ej. «Transferencia 30 días»)' },
  tipo: { type: 'string', description: 'empresa | particular | comunidad | administracion' },
  notas: { type: 'string' },
};
const ETQ = { nombre: 'Razón social', nombre_comercial: 'Nombre comercial', cif: 'CIF', direccion_fiscal: 'Dirección fiscal', telefono: 'Teléfono', movil: 'Móvil', email: 'Correo', email_facturas: 'Correo de facturas', forma_pago: 'Forma de pago', tipo: 'Tipo', notas: 'Notas', papel: 'Papel', direccion: 'Dirección', localidad: 'Localidad', contacto: 'Contacto en obra', acceso: 'Acceso y horario' };
const soloCif = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const datosDe = (a, claves) => Object.fromEntries(claves.filter((k) => a[k] != null && String(a[k]).trim() !== '').map((k) => [k, String(a[k]).trim()]));
const filas = (d) => Object.entries(d).map(([k, v]) => [ETQ[k] || k, v]);
function validarCliente(d) {
  if (d.tipo && !['empresa', 'particular', 'comunidad', 'administracion'].includes(d.tipo)) delete d.tipo;
  for (const k of ['email', 'email_facturas']) if (d[k] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d[k])) throw fallo(400, `El ${ETQ[k].toLowerCase()} «${d[k]}» no es válido`);
  if (d.cif) d.cif = soloCif(d.cif);
}

cambio({
  nombre: 'crear_cliente',
  descripcion: 'PREPARA el alta de un cliente nuevo (no lo crea: la persona lo confirma en una tarjeta). Antes comprueba que no exista (mismo nombre o CIF). Pon la dirección fiscal completa en una línea.',
  entrada: CLI, requeridos: ['nombre'], permiso: 'proyectos',
  async run(ctx, a) {
    const d = datosDe(a, Object.keys(CLI)); validarCliente(d);
    const avisos = [];
    for (const q of [d.cif, d.nombre].filter(Boolean)) {
      const r = await get(ctx, `/api/clientes?q=${encodeURIComponent(q)}`);
      for (const c of r) {
        if (norm(c.nombre) === norm(d.nombre)) throw fallo(409, `Ya existe el cliente «${c.nombre}» (id ${c.id}). Si hay que completar sus datos, usa editar_cliente.`);
        if (d.cif && soloCif(c.cif) === d.cif) throw fallo(409, `Ya hay un cliente con el CIF ${d.cif}: «${c.nombre}» (id ${c.id}). Si hay que cambiar sus datos, usa editar_cliente.`);
        if (!avisos.some((x) => x.includes(c.nombre))) avisos.push(`Hay un cliente parecido: «${c.nombre}»${c.cif ? ` (${c.cif})` : ''}`);
      }
    }
    if (!d.cif) avisos.push('Sin CIF: hará falta para presupuestos y facturas');
    return { propuesta: { titulo: `Crear el cliente «${d.nombre}»`, campos: filas(d), avisos: avisos.slice(0, 3), metodo: 'POST', ruta: '/api/clientes', cuerpo: d, abrir: '/clientes.html?id=:id' } };
  },
});

cambio({
  nombre: 'editar_cliente',
  descripcion: 'PREPARA cambios en los datos de un cliente existente (la persona los confirma). Busca antes su id con clientes_buscar. Solo pasa los campos que cambian.',
  entrada: { cliente_id: { type: 'number', description: 'id del cliente (de clientes_buscar)' }, ...CLI },
  requeridos: ['cliente_id'], permiso: 'proyectos',
  async run(ctx, a) {
    const c = await get(ctx, `/api/clientes/${a.cliente_id}`);
    const d = datosDe(a, Object.keys(CLI)); validarCliente(d);
    const cambia = Object.fromEntries(Object.entries(d).filter(([k, v]) => String(c[k] ?? '') !== v));
    if (!Object.keys(cambia).length) throw fallo(400, 'No cambia nada: esos datos ya son los que tiene');
    return { propuesta: { titulo: `Cambiar datos del cliente «${c.nombre}»`, campos: Object.entries(cambia).map(([k, v]) => [ETQ[k] || k, c[k] ? `${c[k]} → ${v}` : v]), avisos: [],
      metodo: 'PUT', ruta: `/api/clientes/${c.id}`, cuerpo: cambia, abrir: `/clientes.html?id=${c.id}` } };
  },
});

cambio({
  nombre: 'anadir_contacto_cliente',
  descripcion: 'PREPARA añadir una persona de contacto a un cliente (la persona lo confirma). Busca antes el id del cliente con clientes_buscar.',
  entrada: { cliente_id: { type: 'number', description: 'id del cliente' }, nombre: { type: 'string' }, papel: { type: 'string', description: 'Cargo o papel: gerente, jefe de obra, administración…' },
    telefono: { type: 'string' }, email: { type: 'string' }, notas: { type: 'string' } },
  requeridos: ['cliente_id', 'nombre'], permiso: 'proyectos',
  async run(ctx, a) {
    const c = await get(ctx, `/api/clientes/${a.cliente_id}`);
    const d = datosDe(a, ['nombre', 'papel', 'telefono', 'email', 'notas']);
    if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw fallo(400, `El correo «${d.email}» no es válido`);
    const ya = (c.contactos || []).find((x) => norm(x.nombre) === norm(d.nombre));
    return { propuesta: { titulo: `Añadir a ${d.nombre} como contacto de «${c.nombre}»`, campos: filas(d), avisos: ya ? [`Ya tiene un contacto llamado ${ya.nombre}`] : [],
      metodo: 'POST', ruta: `/api/clientes/${c.id}/contactos`, cuerpo: d, abrir: `/clientes.html?id=${c.id}` } };
  },
});

cambio({
  nombre: 'crear_obra',
  descripcion: 'PREPARA el alta de una obra (dirección donde se trabaja); la persona la confirma. Comprueba antes con obras_buscar que no exista.',
  entrada: { direccion: { type: 'string', description: 'Calle y número' }, localidad: { type: 'string' }, nombre: { type: 'string', description: 'Nombre corto (si no, la calle)' },
    contacto: { type: 'string', description: 'Persona de contacto en obra' }, telefono: { type: 'string' }, acceso: { type: 'string', description: 'Acceso y horario' },
    promotor: { type: 'string' }, constructora: { type: 'string' }, notas: { type: 'string' } },
  requeridos: ['direccion'], permiso: 'proyectos',
  async run(ctx, a) {
    const d = datosDe(a, ['nombre', 'direccion', 'localidad', 'contacto', 'telefono', 'acceso', 'promotor', 'constructora', 'notas']);
    const r = await get(ctx, `/api/obras?vista=todas&q=${encodeURIComponent(d.direccion)}`);
    const lista = Array.isArray(r) ? r : (r.obras || r.items || []);
    const igual = lista.find((o) => norm(o.direccion) === norm(d.direccion));
    if (igual) throw fallo(409, `Ya hay una obra en esa dirección: «${igual.nombre}» (id ${igual.id})`);
    return { propuesta: { titulo: `Crear la obra «${d.nombre || d.direccion}»`, campos: filas(d), avisos: [], metodo: 'POST', ruta: '/api/obras', cuerpo: d, abrir: '/obras.html?id=:id' } };
  },
});

/* ---------- ⚡ imprevistos y ⏰ recordatorios (los usa sobre todo el asistente por voz) ---------- */
// Nombres → fichas (solo lectura; para enseñar la tarjeta con nombres de verdad)
async function proyectoPor(texto) {
  const t = String(texto || '').trim(); if (!t) return null;
  const { rows } = await query(`SELECT id, codigo, COALESCE(NULLIF(alias, ''), nombre) AS nombre FROM proyectos
     WHERE estado IS DISTINCT FROM 'cerrado' AND (codigo ILIKE $1 OR alias ILIKE $2 OR nombre ILIKE $2 OR obra ILIKE $2 OR cliente ILIKE $2) ORDER BY creado DESC NULLS LAST LIMIT 5`, [t, `%${t}%`]).catch(() => ({ rows: [] }));
  if (!rows.length) throw fallo(404, `No encuentro el proyecto «${t}». Pregunta el código o búscalo con proyectos_buscar.`);
  if (rows.length > 1 && !rows.some((r) => norm(r.codigo) === norm(t) || norm(r.nombre) === norm(t))) throw fallo(409, `Hay varios proyectos con «${t}»: ${rows.map((r) => `${r.codigo} ${r.nombre}`).join(', ')}. Pregunta cuál.`);
  return rows.find((r) => norm(r.codigo) === norm(t) || norm(r.nombre) === norm(t)) || rows[0];
}
async function personasPor(texto) {
  const nombres = String(texto || '').split(/,|\by\b/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const n of nombres) {
    const { rows } = await query(`SELECT id, nombre FROM recursos WHERE activo AND tipo = 'operario' AND nombre ILIKE $1 ORDER BY nombre LIMIT 4`, [`%${n}%`]);
    if (!rows.length) throw fallo(404, `No encuentro a «${n}» entre los operarios`);
    if (rows.length > 1 && !rows.some((r) => norm(r.nombre) === norm(n))) throw fallo(409, `Hay varias personas con «${n}»: ${rows.map((r) => r.nombre).join(', ')}. Pregunta cuál.`);
    out.push(rows.find((r) => norm(r.nombre) === norm(n)) || rows[0]);
  }
  return out;
}
cambio({
  nombre: 'apuntar_imprevisto', permiso: 'mi_dia',
  descripcion: 'PREPARA apuntar un IMPREVISTO o micro-tarea que no estaba planificada (reunión espontánea, revisión urgente en el taller por un fallo, una espera, ayudar en otra cosa…) como horas del parte; la persona lo confirma en una tarjeta. Por defecto es para quien habla y termina ahora («una reunión de 30 minutos» → minutos=30). Si fue de una obra o proyecto (p. ej. «reunión sobre el proyecto 16»), imputa a la obra: a una tarea concreta (tarea_id, de ot_detalle) o, si no es de ninguna tarea, a la OT (ot) y va a su tarea «Contradictorios e imprevistos»; si no hay obra, elige el motivo. El encargado puede apuntarlo a varias personas (personas) o a todos los operarios (todos_operarios).',
  entrada: {
    motivo: { type: 'string', enum: ['reunion', 'medicion', 'urgencia', 'averia', 'espera', 'desplazamiento', 'limpieza', 'mantenimiento', 'formacion', 'otro'], description: 'reunion = reunión; medicion = toma de medidas en obra (con la OT va a su «Oficina técnica»); urgencia = imprevisto urgente; averia = revisión o reparación por un fallo; los demás, lo que dicen' },
    minutos: { type: 'number', description: 'Cuánto duró, en minutos (si no se dan horas)' },
    desde: { type: 'string', description: 'Hora de inicio HH:MM (opcional)' }, hasta: { type: 'string', description: 'Hora de fin HH:MM (opcional)' },
    fecha: { type: 'string', description: 'AAAA-MM-DD, hoy o ayer (por defecto hoy)' },
    notas: { type: 'string', description: 'Qué pasó, en pocas palabras («revisión de la plegadora por fallo hidráulico»)' },
    tarea_id: { type: 'number', description: 'Tarea de una OT si fue trabajo de una tarea concreta (de ot_detalle)' },
    ot: { type: 'string', description: 'Código de la OT si fue de una obra pero no de una tarea concreta (una reunión sobre el proyecto, un contradictorio…): va a su tarea «Contradictorios e imprevistos». Busca la OT con proyectos_buscar (también por alias).' },
    personas: { type: 'string', description: 'Solo el encargado: nombres de los operarios separados por comas. Vacío = quien habla' },
    todos_operarios: { type: 'boolean', description: 'Solo el encargado: para todos los operarios activos ese día' },
  },
  async run(ctx, a) {
    const imp = require('./imprevistos');
    const recurso_ids = a.personas ? (await personasPor(a.personas)).map((r) => r.id) : [];
    let orden_id;
    if (a.ot && !a.tarea_id) {
      const o = (await get(ctx, '/api/ordenes')).find((x) => norm(x.codigo) === norm(a.ot) || norm(x.codigo_antiguo) === norm(a.ot));
      if (!o) throw fallo(404, `No encuentro la OT ${a.ot}. Busca el proyecto con proyectos_buscar para ver sus OTs.`);
      orden_id = o.id;
    }
    const cuerpo = { motivo: a.motivo, minutos: a.minutos, desde: a.desde, hasta: a.hasta, fecha: a.fecha ? fechaArg(a.fecha) : undefined, notas: a.notas, tarea_id: a.tarea_id, orden_id, recurso_ids, todos_operarios: !!a.todos_operarios };
    const p = await imp.preparar(ctx.usuario, cuerpo);
    const { NO_PRODUCTIVO } = require('./partes');
    const campos = [['Qué', p.tarea ? `${p.tarea.codigo} · ${p.tarea.nombre} (horas de la obra)` : `${NO_PRODUCTIVO[p.motivo]} (sin obra)`], ['Cuándo', `${p.fecha === hoyMadrid() ? 'Hoy' : p.fecha.split('-').reverse().join('/')} de ${imp.hh(p.desde)} a ${imp.hh(p.hasta)}`],
      ['Para', p.personas.length > 6 ? `${p.personas.length} personas: ${p.personas.slice(0, 6).map((x) => x.nombre).join(', ')}…` : p.personas.map((x) => x.nombre).join(', ')]];
    if (p.notas) campos.push(['Nota', p.notas]);
    return { propuesta: { titulo: `⚡ Apuntar imprevisto: ${p.notas || (p.tarea ? p.tarea.nombre : NO_PRODUCTIVO[p.motivo])}`, campos,
      avisos: p.encargado ? [] : ['Lo verá el encargado en el parte para darlo por bueno'], metodo: 'POST', ruta: '/api/imprevistos',
      cuerpo: { ...cuerpo, fecha: p.fecha, desde: imp.hh(p.desde), hasta: imp.hh(p.hasta), recurso_ids: p.personas.map((x) => x.id), todos_operarios: false }, abrir: null } };
  },
});
cambio({
  nombre: 'apuntar_inbox',
  descripcion: 'APUNTA algo en el 📥 INBOX de quien habla, para decidir después qué es (hecho y apuntar horas, cita, pendiente, pasarlo a otro, tarea de OT, guardar en el expediente). Es lo que toca por defecto con «apunta», «anota», «captura», «toma nota», «al inbox», con lo que ya ha hecho («hoy de 9 a 13 estuve en PK07…») y con cualquier idea o información suelta. Copia el texto tal cual lo dice la persona (con horas, fechas y nombres), sin resumirlo.',
  entrada: {
    texto: { type: 'string', description: 'Lo que hay que apuntar, con sus palabras (horas, fechas, obra, personas)' },
    proyecto: { type: 'string', description: 'Código, alias o nombre del proyecto u obra, si lo dice (opcional)' },
  },
  requeridos: ['texto'],
  async run(ctx, a) {
    const cuerpo = { texto: String(a.texto).trim().slice(0, 2000) };
    const campos = [['Qué', cuerpo.texto]];
    if (a.proyecto) {
      const p = await proyectoPor(a.proyecto).catch(() => null);
      if (p) { cuerpo.proyecto_id = p.id; campos.push(['De', `${p.codigo} · ${p.nombre}`]); } else campos.push(['De', `«${a.proyecto}»: no lo encuentro; lo eliges en el Inbox`]);
    }
    campos.push(['Dónde queda', '📥 Tu Inbox, para decidir qué hacer con ello']);
    return { propuesta: { titulo: `📥 Al inbox: ${cuerpo.texto.slice(0, 70)}`, campos, avisos: [], metodo: 'POST', ruta: '/api/inbox', cuerpo, abrir: '/pendientes.html#inbox' } };
  },
});
cambio({
  nombre: 'crear_recordatorio',
  descripcion: 'PREPARA un RECORDATORIO o pendiente SOLO cuando pide que se le recuerde algo que hay que hacer («recuérdame programar una compra para el proyecto X», «mañana a las 9 llamar a…», «ponme un pendiente de…»); la persona lo confirma. Para «apunta», «anota» o lo que ya ha hecho, usa apuntar_inbox. Queda en su Lista de pendientes y, si se da aviso, le llega un aviso al móvil a esa hora. Por defecto es para quien habla; se puede pasar a una persona o a un departamento (lo reparte su responsable).',
  entrada: {
    titulo: { type: 'string', description: 'Qué hay que hacer, corto y con verbo («Programar la compra de chapa para el proyecto 58»)' },
    nota: { type: 'string', description: 'Detalles (opcional)' },
    proyecto: { type: 'string', description: 'Código, alias o nombre del proyecto (opcional)' },
    fecha: { type: 'string', description: 'Para cuándo, AAAA-MM-DD (opcional)' },
    aviso: { type: 'string', description: 'Cuándo avisar al móvil, AAAA-MM-DDTHH:MM en hora de Madrid (opcional; si dice «mañana a las 9», calcula la fecha)' },
    persona: { type: 'string', description: 'Nombre del usuario a quien se le pasa (opcional; vacío = quien habla)' },
    departamento: { type: 'string', description: 'Departamento al que se le pasa (Compras, Oficina técnica…), opcional' },
  },
  requeridos: ['titulo'],
  async run(ctx, a) {
    const cuerpo = { titulo: a.titulo, nota: a.nota || null };
    const campos = [['Qué', a.titulo]];
    if (a.nota) campos.push(['Nota', a.nota]);
    if (a.proyecto) { const p = await proyectoPor(a.proyecto); cuerpo.proyecto_id = p.id; campos.push(['Proyecto', `${p.codigo} · ${p.nombre}`]); }
    if (a.fecha) { cuerpo.fecha = fechaArg(a.fecha); campos.push(['Para el', cuerpo.fecha.split('-').reverse().join('/')]); }
    if (a.aviso) {
      const en = require('./lista-pendientes').avisoEn(a.aviso);
      if (!en) throw fallo(400, `Hora de aviso no válida: ${a.aviso} (usa AAAA-MM-DDTHH:MM)`);
      if (new Date(en) < Date.now() - 60e3) throw fallo(400, 'La hora del aviso ya ha pasado');
      cuerpo.aviso_en = a.aviso; if (!cuerpo.fecha) cuerpo.fecha = String(a.aviso).slice(0, 10);
      campos.push(['⏰ Aviso', new Date(en).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })]);
    }
    const avisos = [];
    if (a.departamento) {
      const { rows } = await query('SELECT id, nombre FROM departamentos WHERE nombre ILIKE $1 OR clave ILIKE $1 ORDER BY orden LIMIT 2', [`%${String(a.departamento).trim()}%`]);
      if (!rows.length) throw fallo(404, `No hay ningún departamento «${a.departamento}»`);
      cuerpo.departamento_id = rows[0].id; campos.push(['Departamento', rows[0].nombre]);
      avisos.push('Solo lo puede pasar a un departamento su responsable');
    }
    if (a.persona) {
      const { rows } = await query(`SELECT id, nombre FROM usuarios WHERE activo AND nombre ILIKE $1 ORDER BY nombre LIMIT 4`, [`%${String(a.persona).trim()}%`]);
      if (!rows.length) throw fallo(404, `No encuentro al usuario «${a.persona}»`);
      if (rows.length > 1 && !rows.some((r) => norm(r.nombre) === norm(a.persona))) throw fallo(409, `Hay varios usuarios con «${a.persona}»: ${rows.map((r) => r.nombre).join(', ')}. Pregunta cuál.`);
      const u = rows.find((r) => norm(r.nombre) === norm(a.persona)) || rows[0];
      cuerpo.usuario_id = u.id; campos.push(['Para', u.nombre]);
      if (u.id !== ctx.usuario.id && !avisos.length) avisos.push('Pasar un pendiente a otra persona lo puede hacer el responsable de su departamento');
    } else if (!a.departamento) { cuerpo.usuario_id = ctx.usuario.id; campos.push(['Para', 'Ti']); }
    campos.push(['Dónde queda', `📋 Mis pendientes${cuerpo.fecha ? ', en el día que toca' : ''}${cuerpo.aviso_en ? ', y aviso al móvil a esa hora' : ''}`]);
    return { propuesta: { titulo: `${cuerpo.aviso_en ? '⏰' : '📌'} ${a.titulo}`, campos, avisos, metodo: 'POST', ruta: '/api/lista-pendientes/manual', cuerpo, abrir: '/pendientes.html' } };
  },
});

herramienta({
  nombre: 'mis_recordatorios', grupo: 'Pendientes', canales: ['app'],
  descripcion: 'Los recordatorios y pendientes apuntados a mano que tiene quien habla (o los que ha pasado a otros): qué, para cuándo, aviso, proyecto y para quién. Se ven en 📋 Mis pendientes (icono 📋 de la cabecera; en el móvil, Menú › Mis pendientes).',
  entrada: { incluir_hechos: { type: 'boolean', description: 'También los ya hechos (últimos 15 días)' } },
  async run(ctx, a) {
    const { rows } = await query(`SELECT m.id, m.titulo, m.nota, m.fecha::text AS fecha, m.aviso_en, m.hecho_en, u.nombre AS para, c.nombre AS de, d.nombre AS departamento,
        COALESCE(NULLIF(p.alias, ''), p.nombre) AS proyecto
      FROM pendientes_manual m LEFT JOIN usuarios u ON u.id = m.usuario_id LEFT JOIN usuarios c ON c.id = m.creado_por LEFT JOIN departamentos d ON d.id = m.departamento_id LEFT JOIN proyectos p ON p.id = m.proyecto_id
      WHERE (m.usuario_id = $1 OR m.creado_por = $1) AND (m.hecho_en IS NULL OR ($2 AND m.hecho_en > now() - interval '15 days'))
      ORDER BY m.hecho_en NULLS FIRST, COALESCE(m.aviso_en::date, m.fecha) NULLS LAST, m.id LIMIT 40`, [ctx.usuario.id, !!a.incluir_hechos]);
    return { donde: '📋 Mis pendientes (icono 📋 de la cabecera; en el móvil, Menú › Mis pendientes)',
      items: rows.map((r) => ({ titulo: r.titulo, nota: r.nota, para_el: r.fecha, aviso: r.aviso_en ? new Date(r.aviso_en).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : null,
        proyecto: r.proyecto, para: r.para || (r.departamento ? `Dpto. ${r.departamento}` : null), lo_pidio: r.de, hecho: !!r.hecho_en })) };
  },
});
cambio({
  nombre: 'crear_tarea_ot', permiso: 'proyectos',
  descripcion: 'PREPARA añadir una TAREA a una OT (la persona la confirma): nombre, horas estimadas, operarios y área de trabajo. Si no sabes la OT, busca el proyecto con proyectos_buscar (también por alias) y mira sus OTs; si hay varias, pregunta en cuál. Luego se planifica en el cuadrante como cualquier otra.',
  entrada: {
    ot: { type: 'string', description: 'Código de la OT (p. ej. 58.03)' },
    nombre: { type: 'string', description: 'Qué hay que hacer («Soldar refuerzos de la barandilla»)' },
    horas: { type: 'number', description: 'Horas estimadas en total (en cuartos de hora; por defecto 1)' },
    operarios: { type: 'number', description: 'Personas a la vez (por defecto 1)' },
    area: { type: 'string', description: 'Área de trabajo (Taller armado, Corte, Obra…), opcional' },
  },
  requeridos: ['ot', 'nombre'],
  async run(ctx, a) {
    const ots = await get(ctx, '/api/ordenes');
    const o = ots.find((x) => norm(x.codigo) === norm(a.ot)) || ots.find((x) => norm(x.codigo_antiguo) === norm(a.ot));
    if (!o) throw fallo(404, `No encuentro la OT ${a.ot}. Busca el proyecto con proyectos_buscar para ver sus OTs.`);
    if (o.estado === 'cerrada') throw fallo(409, `La OT ${o.codigo} está cerrada`);
    const horas = Math.round((Number(a.horas) || 1) * 4) / 4;
    if (!(horas > 0 && horas <= 999)) throw fallo(400, 'Horas no válidas');
    const operarios = Math.max(1, Math.min(50, Math.round(Number(a.operarios) || 1)));
    const cuerpo = { nombre: String(a.nombre).trim().slice(0, 120), duracion_h: horas, operarios_req: operarios };
    const campos = [['OT', `${o.codigo} · ${o.titulo}`], ['Proyecto', `${o.proyecto_codigo || ''} ${o.proyecto_nombre || ''}`.trim()], ['Tarea', cuerpo.nombre], ['Horas', String(horas).replace('.', ',')], ['Operarios', String(operarios)]];
    if (a.area) {
      const { rows } = await query('SELECT id, nombre FROM lineas WHERE nombre ILIKE $1 ORDER BY orden NULLS LAST, nombre LIMIT 4', [`%${String(a.area).trim()}%`]).catch(() => ({ rows: [] }));
      if (!rows.length) throw fallo(404, `No hay ningún área «${a.area}». Pregunta cuál o déjala vacía.`);
      if (rows.length > 1 && !rows.some((r) => norm(r.nombre) === norm(a.area))) throw fallo(409, `Hay varias áreas con «${a.area}»: ${rows.map((r) => r.nombre).join(', ')}. Pregunta cuál.`);
      const l = rows.find((r) => norm(r.nombre) === norm(a.area)) || rows[0];
      cuerpo.linea_id = l.id; campos.push(['Área', l.nombre]);
    }
    const ya = (await get(ctx, `/api/ordenes/${o.id}`)).lista_tareas.find((t) => norm(t.nombre) === norm(cuerpo.nombre));
    return { propuesta: { titulo: `➕ Tarea nueva en la OT ${o.codigo}`, campos, avisos: ya ? [`La OT ya tiene una tarea «${ya.nombre}»`] : [], metodo: 'POST', ruta: `/api/ordenes/${o.id}/tareas`, cuerpo, abrir: `/proyectos.html?p=${o.proyecto_id}` } };
  },
});

/* ---------- 🩺 bajas médicas (seguimiento administrativo: solo fechas y trámites, nunca datos de salud) ---------- */
herramienta({
  nombre: 'bajas_abiertas', grupo: 'Personas', canales: ['app'], permiso: 'rrhh',
  descripcion: 'Las bajas médicas abiertas (incapacidad temporal): persona, desde cuándo, días, tipo, próxima revisión (y si se pasó sin apuntar), confirmaciones y cuándo llega a 365 días. Solo RRHH.',
  entrada: {},
  async run(ctx) {
    const d = await get(ctx, '/api/rrhh/bajas');
    return d.abiertas.map((b) => ({ persona: b.nombre, desde: b.inicio, dias: b.dias, tipo: b.contingencia_txt, duracion_estimada: b.duracion_txt, mutua: b.mutua,
      proxima_revision: b.proxima_revision, revision_sin_apuntar: !!b.revision_pasada, confirmaciones: b.confirmaciones, llega_a_365_el: b.dia_365 }));
  },
});
cambio({
  nombre: 'baja_medica', permiso: 'rrhh',
  descripcion: 'PREPARA (RRHH lo confirma) el seguimiento de una BAJA MÉDICA de un operario: abrirla, apuntar una confirmación (sigue de baja, con la próxima revisión) o el alta. NUNCA guardes ni preguntes diagnósticos ni datos de salud: solo fechas y trámites. «A Juan le han confirmado la baja, próxima revisión el 20» → accion=confirmacion.',
  entrada: {
    persona: { type: 'string', description: 'Nombre del operario' },
    accion: { type: 'string', enum: ['abrir', 'confirmacion', 'alta'], description: 'abrir = nueva baja; confirmacion = sigue de baja; alta = vuelve' },
    fecha: { type: 'string', description: 'AAAA-MM-DD: primer día de baja (abrir) o fecha del parte (confirmación/alta). Por defecto hoy' },
    proxima_revision: { type: 'string', description: 'AAAA-MM-DD de la próxima revisión (abrir o confirmación)' },
    contingencia: { type: 'string', enum: ['comun', 'accidente_no_laboral', 'accidente_trabajo', 'enfermedad_profesional'], description: 'Solo al abrir; por defecto enfermedad común' },
    duracion: { type: 'string', enum: ['muy_corta', 'corta', 'media', 'larga'], description: 'Duración estimada que pone el parte (solo al abrir)' },
    mutua: { type: 'string', description: 'Solo al abrir, si la lleva una mutua' },
    nota: { type: 'string', description: 'Nota administrativa, sin datos médicos' },
  },
  requeridos: ['persona', 'accion'],
  async run(ctx, a) {
    const [p] = await personasPor(a.persona);
    const f = a.fecha ? fechaArg(a.fecha) : hoyMadrid();
    const prox = a.proxima_revision ? fechaArg(a.proxima_revision) : null;
    const ddmm = (x) => x.split('-').reverse().join('/');
    if (a.accion === 'abrir') {
      const { CONTINGENCIA, DURACION } = require('./bajas-it');
      const campos = [['Persona', p.nombre], ['Primer día', ddmm(f)], ['Tipo', CONTINGENCIA[a.contingencia || 'comun']]];
      if (a.duracion) campos.push(['Duración estimada', DURACION[a.duracion]]);
      if (a.mutua) campos.push(['Mutua', a.mutua]);
      campos.push(['Próxima revisión', prox ? ddmm(prox) : 'sin fecha']);
      return { propuesta: { titulo: `🩺 Abrir la baja de ${p.nombre}`, campos, avisos: ['Sale en el cuadrante como «de baja» hasta la próxima revisión'], metodo: 'POST', ruta: `/api/rrhh/personas/${p.id}/bajas`,
        cuerpo: { inicio: f, contingencia: a.contingencia || 'comun', duracion: a.duracion || null, mutua: a.mutua || null, proxima_revision: prox, notas: a.nota || null }, abrir: `/personas.html?id=${p.id}&tab=bajas` } };
    }
    const d = await get(ctx, '/api/rrhh/bajas');
    const b = d.abiertas.find((x) => x.recurso_id === p.id);
    if (!b) throw fallo(404, `${p.nombre} no tiene ninguna baja abierta. ¿Quieres abrirla (accion=abrir)?`);
    const alta = a.accion === 'alta';
    if (!alta && !prox) throw fallo(400, 'Falta la fecha de la próxima revisión: pregúntala');
    const campos = [['Persona', p.nombre], ['De baja desde', `${ddmm(b.inicio)} (${b.dias} días)`], [alta ? 'Alta el' : 'Parte de confirmación', ddmm(f)]];
    if (alta) campos.push(['Vuelve', ddmm(new Date(Date.parse(`${f}T12:00:00Z`) + 864e5).toISOString().slice(0, 10))]);
    else campos.push(['Próxima revisión', ddmm(prox)]);
    return { propuesta: { titulo: alta ? `✅ Alta de ${p.nombre}` : `🔁 ${p.nombre} sigue de baja`, campos,
      avisos: alta ? ['Se avisa a quien planifica y le llega una entrevista de vuelta al móvil'] : [], metodo: 'POST', ruta: `/api/rrhh/bajas/${b.id}/revision`,
      cuerpo: { fecha: f, resultado: alta ? 'alta' : 'confirmacion', proxima: alta ? null : prox, notas: a.nota || null }, abrir: `/personas.html?id=${p.id}&tab=bajas` } };
  },
});

// presupuestos v2: lectura y borradores para los agentes (Aparejador, Despiece, Interventor)
require('./ia-presupuestos2')({ herramienta, get, escribirBorrador, fallo, norm, cortar });

/* ---------- 💡 Mejoras y errores: tratarlos con Claude (solo por el conector, con el permiso «mejoras») ---------- */
herramienta({
  nombre: 'mejoras_listar', grupo: 'Mejoras', permiso: 'mejoras', canales: ['mcp'],
  descripcion: 'Mejoras y errores reportados en Planéalo (con captura) y fallos que la app apunta sola. Por defecto, los abiertos (nuevo, revisando, planificado), primero los de prioridad alta.',
  entrada: { estado: { type: 'string', description: 'abiertos (por defecto), nuevo, revisando, planificado, hecho, descartado o todos' }, tipo: { type: 'string', description: 'mejora, error (reportados por personas) o auto (apuntados solos)' }, texto: { type: 'string' } },
  async run(ctx, a) {
    const estado = a.estado === 'todos' ? '' : (a.estado || 'abiertos');
    const d = await get(ctx, `/api/mejoras?estado=${encodeURIComponent(estado)}&tipo=${encodeURIComponent(a.tipo || '')}`);
    if (!d.gestiona) throw fallo(403, 'Hace falta el permiso «Mejoras y errores»');
    const l = d.mejoras.filter((m) => contiene([m.codigo, m.titulo, m.texto, m.pagina, m.nombre_usuario].join(' '), a.texto))
      .map((m) => ({ id: m.id, codigo: m.codigo, tipo: m.tipo, origen: m.origen, estado: m.estado, prioridad: m.prioridad, titulo: m.titulo, texto: m.texto, pantalla: m.pagina,
        quien: m.nombre_usuario, veces: m.veces, ultima: m.ultima, capturas: m.capturas, nota: m.nota || null }));
    return cortar(l, 60);
  },
});
herramienta({
  nombre: 'mejora_ver', grupo: 'Mejoras', permiso: 'mejoras', canales: ['mcp'],
  descripcion: 'Un reporte de mejora o error entero: texto, pantalla, datos técnicos (navegador, versión, últimos errores y llamadas fallidas) y sus capturas como imágenes (con las marcas que hizo la persona).',
  entrada: { id: { type: 'string', description: 'Número o código (M-0012)' } },
  requeridos: ['id'],
  async run(ctx, a) {
    const id = Number(String(a.id).replace(/\D/g, ''));
    if (!id) throw fallo(400, 'Indica el número o el código (M-0012)');
    const m = await get(ctx, `/api/mejoras/${id}`);
    const archivos = require('./archivos');
    const imagenes = [];
    for (const c of (m.capturas || []).filter((x) => /^image\/(jpeg|png|webp)$/.test(x.tipo)).slice(0, 4)) {
      const f = await archivos.leer(c.id).catch(() => null);
      if (f?.datos) imagenes.push({ data: Buffer.from(f.datos).toString('base64'), mimeType: f.tipo });
    }
    return { id: m.id, codigo: m.codigo, tipo: m.tipo, origen: m.origen, estado: m.estado, prioridad: m.prioridad, titulo: m.titulo, texto: m.texto, pantalla: m.pagina,
      quien: m.nombre_usuario, creado: m.creado, veces: m.veces, ultima: m.ultima, nota: m.nota, contexto: m.contexto,
      capturas: (m.capturas || []).map((c) => ({ id: c.id, tipo: c.tipo, nombre: c.nombre })), _imagenes: imagenes };
  },
});
herramienta({
  nombre: 'mejora_actualizar', grupo: 'Mejoras', permiso: 'mejoras', riesgo: 'borrador', canales: ['mcp'],
  descripcion: 'Cambia un reporte de mejora o error: estado (nuevo, revisando, planificado, hecho, descartado), prioridad (baja, normal, alta), tipo (mejora, error) y la nota que verá quien lo reportó. Úsala solo cuando Pablo lo diga (p. ej. tras subir el arreglo).',
  entrada: { id: { type: 'string', description: 'Número o código (M-0012)' }, estado: { type: 'string' }, prioridad: { type: 'string' }, tipo: { type: 'string' }, nota: { type: 'string', maxLength: 4000 } },
  requeridos: ['id'],
  async run(ctx, a) {
    const id = Number(String(a.id).replace(/\D/g, ''));
    if (!id) throw fallo(400, 'Indica el número o el código (M-0012)');
    const cuerpo = {}; for (const k of ['estado', 'prioridad', 'tipo', 'nota']) if (a[k] != null) cuerpo[k] = a[k];
    return escribirBorrador(ctx, 'PATCH', `/api/mejoras/${id}`, cuerpo);
  },
});

const PORNOMBRE = new Map(H.map((h) => [h.nombre, h]));

/* ---------- ajustes ---------- */
const AJ_DEF = { activo: true, canales: { app: true, mcp: true }, apagadas: {}, limite_dia: 500 };
async function ajustes() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'ia'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { ...AJ_DEF, ...v, canales: { ...AJ_DEF.canales, ...(v.canales || {}) }, apagadas: v.apagadas || {} };
}
const disponible = (aj, h, canal) => h.canales.includes(canal === 'prueba' ? 'app' : canal) && !(aj.apagadas[h.nombre] || []).includes(canal);

/* ---------- ejecutar una herramienta (con registro) ---------- */
async function ejecutar(usuario, canal, nombre, args, extra = {}) {
  const t0 = Date.now();
  const h = PORNOMBRE.get(nombre);
  let ok = false; let error = null; let resultado = null;
  try {
    const aj = await ajustes();
    if (!aj.activo) throw fallo(503, 'La IA está apagada en Ajustes › IA');
    if (canal !== 'prueba' && !aj.canales[canal]) throw fallo(503, `El canal «${canal}» está apagado en Ajustes › IA`);
    if (!h) throw fallo(404, `No existe la herramienta «${nombre}»`);
    if (!disponible(aj, h, canal)) throw fallo(403, `La herramienta «${nombre}» no está disponible por ${canal}`);
    if (!auth.tiene(usuario, 'ia') && !auth.tiene(usuario, 'usuarios')) throw fallo(403, 'Tu usuario no tiene permiso para usar la IA');
    const { rows: n } = await query(`SELECT count(*)::int AS n FROM ia_registro WHERE usuario_id = $1 AND creado > now() - interval '1 day'`, [usuario.id]);
    if (n[0].n >= aj.limite_dia) throw fallo(429, `Límite de ${aj.limite_dia} consultas de IA en 24 h alcanzado`);
    // solo lo que el esquema conoce
    const a = {};
    for (const [k, def] of Object.entries(h.entrada || {})) {
      if (args?.[k] == null || args[k] === '') continue;
      const v = args[k];
      if (def.type === 'number') { const x = Number(v); if (!Number.isFinite(x)) throw fallo(400, `«${k}» debe ser un número`); a[k] = x; }
      else if (def.type === 'boolean') a[k] = v === true || v === 'true';
      else if (def.type === 'object' || def.type === 'array') {
        // una plantilla entera (Proyectista): objeto o su JSON en texto, con tope de tamaño
        let o = v; if (typeof o === 'string') { try { o = JSON.parse(o); } catch { throw fallo(400, `«${k}» debe ser JSON válido`); } }
        if (def.type === 'array' ? !Array.isArray(o) : (!o || typeof o !== 'object' || Array.isArray(o))) throw fallo(400, `«${k}» debe ser ${def.type === 'array' ? 'una lista' : 'un objeto'}`);
        if (JSON.stringify(o).length > 60000) throw fallo(400, `«${k}» es demasiado grande`);
        a[k] = o;
      }
      else a[k] = String(v).slice(0, def.maxLength || (h.riesgo === 'confirmar' || h.riesgo === 'borrador' ? 4000 : 200));
    }
    for (const k of h.requeridos || []) if (a[k] == null) throw fallo(400, `Falta «${k}»`);
    // el agente que trabaja (despiece, aparejador…): queda en el historial del presupuesto
    resultado = await h.run({ usuario, agente: String(args?.agente || '').toLowerCase().replace(/[^a-záéíóúñ]/g, '') || null, trabajo: extra.trabajo_id || null }, a);
    if (h.riesgo === 'confirmar' && resultado?.propuesta) {
      const p = resultado.propuesta;
      const { rows: [pr] } = await query(`INSERT INTO ia_propuestas (usuario_id, conversacion_id, mensaje_id, herramienta, titulo, campos, avisos, metodo, ruta, cuerpo, abrir)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
      [usuario.id, extra.conversacion_id || null, extra.mensaje_id || null, nombre, p.titulo, JSON.stringify(p.campos || []), JSON.stringify(p.avisos || []), p.metodo, p.ruta, p.cuerpo ? JSON.stringify(p.cuerpo) : null, p.abrir || null]);
      resultado = { preparado: true, propuesta_id: pr.id, titulo: p.titulo, datos: Object.fromEntries(p.campos || []), avisos: p.avisos || [],
        importante: 'AÚN NO ESTÁ HECHO. Ha salido una tarjeta con ✔ Confirmar: dile que revise los datos y lo confirme ahí. No digas que ya está creado o cambiado.' };
    }
    ok = true;
    return resultado;
  } catch (e) {
    error = e.message; throw e;
  } finally {
    const txt = resultado ? JSON.stringify(resultado) : '';
    await query(
      `INSERT INTO ia_registro (usuario_id, canal, herramienta, riesgo, args, ok, error, ms, bytes, resumen, clave_id, conversacion_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [usuario.id, canal, nombre, h?.riesgo || null, JSON.stringify(args || {}).slice(0, 4000), ok, error, Date.now() - t0, txt.length,
        resultado ? resumir(resultado) : null, extra.clave_id || null, extra.conversacion_id || null]).catch((e) => console.error('ia_registro:', e.message));
  }
}
function resumir(r) {
  if (r.preparado) return `Propuesta ${r.propuesta_id}: ${r.titulo}`;
  if (r.total != null) return `${r.total} resultado${r.total === 1 ? '' : 's'}`;
  if (r.tramos?.total != null) return `${r.tramos.total} tramos${r.avisos?.length ? ` · ${r.avisos.length} avisos` : ''}`;
  if (r.tareas) return `${r.tareas.length} tareas`;
  if (r.varias_coinciden) return `varias personas coinciden`;
  return 'ok';
}

/* ---------- claves de IA (para MCP) ---------- */
const hashClave = (c) => crypto.createHash('sha256').update(c).digest('hex');
async function usuarioDeClave(clave) {
  if (!/^s360ia_[A-Za-z0-9_-]{20,}$/.test(clave || '')) return null;
  const { rows } = await query(
    `SELECT k.id AS clave_id, u.id, u.email, u.nombre, u.rol, u.recurso_id, ${auth.SQL_PERMISOS} AS permisos
       FROM ia_claves k JOIN usuarios u ON u.id = k.usuario_id
      WHERE k.hash = $1 AND k.revocada IS NULL AND u.activo`, [hashClave(clave)]);
  if (!rows.length) return null;
  await query('UPDATE ia_claves SET ultimo_uso = now() WHERE id = $1', [rows[0].clave_id]);
  return rows[0];
}

/* ---------- MCP (Streamable HTTP, respuestas JSON, sin estado) ---------- */
const VERSIONES = ['2025-06-18', '2025-03-26', '2024-11-05'];
async function mcp(req, res) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  // una clave de IA (Claude Code, Antigravity) o un token del conector con OAuth (claude.ai)
  const oauth = require('./ia-oauth');
  const u = m ? (await usuarioDeClave(m[1].trim())) || (await oauth.usuarioDeToken(m[1].trim())) : null;
  if (!u) {
    res.set('WWW-Authenticate', `Bearer resource_metadata="${oauth.base(req)}/.well-known/oauth-protected-resource"`);
    return res.status(401).json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Sin acceso: conecta con tu usuario de Planéalo o usa una clave de IA (Recursos › IA)' } });
  }
  const lote = Array.isArray(req.body) ? req.body : [req.body];
  const respuestas = [];
  for (const msg of lote) {
    if (!msg || msg.jsonrpc !== '2.0' || !msg.method) { respuestas.push({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Petición no válida' } }); continue; }
    if (msg.id === undefined) continue; // notificación (p. ej. notifications/initialized)
    const ok = (result) => respuestas.push({ jsonrpc: '2.0', id: msg.id, result });
    try {
      if (msg.method === 'initialize') {
        const pv = VERSIONES.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : VERSIONES[0];
        ok({ protocolVersion: pv, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'planealo', title: 'Planéalo (HAM Menorca)', version: '1.0.0' },
          instructions: 'Herramientas de Planéalo (HAM Menorca): consulta de planificación, proyectos y OTs, personas, compras, logística e incidencias, y presupuestos v2. '
            + 'Lo que se entrega por partes (tramos de barandilla, ventanas, paños) se mide con una línea de medición por tramo y su ubicación en el comentario: cada línea será una pieza del proyecto que se planifica, se monta y se certifica por separado. '
            + 'Unidades: perfiles, tubos y pletinas en ml; chapas, rejilla y paneles en m2 (nunca ml); tornillería y herrajes en ud; galvanizado en kg; mano de obra en h. La línea va en la unidad que devuelve conceptos_buscar. '
            + 'En presupuestos v2 puedes preparar BORRADORES como agente (pasa agente=despiece, aparejador o interventor): elige siempre una plantilla del banco (banco_buscar, banco_ver) y compón con partida_v2_componer; '
            + 'el precio lo calcula Planéalo, nunca lo escribas; lo que no exista déjalo en la nota con confianza baja; no marques nada como revisado (lo hace Pablo). '
            + 'Como PROYECTISTA (agente=proyectista) diseñas plantillas nuevas del banco: tarifa_oficios y conceptos_buscar para los nombres exactos, plantilla_v2_crear (queda en borrador hasta que Pablo la aprueba), plantilla_v2_probar con varias medidas y articulo_proponer para lo que falte en la lista. '
            + 'Fechas AAAA-MM-DD. Actúas con los permisos de la persona conectada.' });
      } else if (msg.method === 'ping') ok({});
      else if (msg.method === 'tools/list') {
        const aj = await ajustes();
        ok({ tools: H.filter((h) => disponible(aj, h, 'mcp')).map((h) => ({ name: h.nombre, title: h.nombre.replace(/_/g, ' '), description: h.descripcion, inputSchema: esquema(h), annotations: { readOnlyHint: h.riesgo === 'leer' } })) });
      } else if (msg.method === 'tools/call') {
        try {
          const r = await ejecutar(u, 'mcp', msg.params?.name, msg.params?.arguments || {}, { clave_id: u.clave_id });
          // imágenes (capturas de mejoras): van como contenido de imagen, no dentro del JSON
          const imgs = r?._imagenes || []; if (r && r._imagenes) delete r._imagenes;
          ok({ content: [{ type: 'text', text: JSON.stringify(r) }, ...imgs.map((i) => ({ type: 'image', data: i.data, mimeType: i.mimeType }))], structuredContent: r, isError: false });
        } catch (e) { ok({ content: [{ type: 'text', text: e.message }], isError: true }); }
      } else if (msg.method === 'resources/list') ok({ resources: [] });
      else if (msg.method === 'prompts/list') ok({ prompts: [] });
      else respuestas.push({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Método no soportado: ${msg.method}` } });
    } catch (e) { respuestas.push({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e.message } }); }
  }
  if (!respuestas.length) return res.status(202).end();
  res.json(Array.isArray(req.body) ? respuestas : respuestas[0]);
}

/* ---------- rutas ---------- */
function montarPublico(app, express) {
  require('./ia-oauth').montarPublico(app, express);   // OAuth para los conectores de claude.ai
  app.post('/mcp', express.json({ limit: '1mb' }), (req, res, next) => mcp(req, res).catch(next));
  app.get('/mcp', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Usa POST (MCP Streamable HTTP, respuestas JSON)' }));
  app.delete('/mcp', (req, res) => res.status(405).end());
}

function montar(app, asyncH, { puerto } = {}) {
  if (puerto) PUERTO = puerto;
  const admin = auth.permiso('usuarios');
  const usar = auth.permiso('ia', 'usuarios');

  // Catálogo (lo que ve este usuario) y estado
  app.get('/api/ia', usar, asyncH(async (req, res) => {
    const aj = await ajustes();
    res.json({
      ajustes: aj, puede_admin: auth.tiene(req.usuario, 'usuarios'),
      herramientas: H.map((h) => ({ nombre: h.nombre, grupo: h.grupo, descripcion: h.descripcion, riesgo: h.riesgo, permiso: h.permiso, canales: h.canales,
        apagada_en: aj.apagadas[h.nombre] || [], entrada: h.entrada || {}, requeridos: h.requeridos || [] })),
      mcp_url: `${req.protocol === 'http' && req.get('x-forwarded-proto') === 'https' ? 'https' : req.get('x-forwarded-proto') || req.protocol}://${req.get('host')}/mcp`,
    });
  }));
  app.put('/api/ia/ajustes', admin, asyncH(async (req, res) => {
    const b = req.body || {}; const aj = await ajustes();
    if (b.activo != null) aj.activo = !!b.activo;
    if (b.canales) for (const k of ['app', 'mcp']) if (b.canales[k] != null) aj.canales[k] = !!b.canales[k];
    if (b.limite_dia != null) { const n = Math.trunc(Number(b.limite_dia)); if (!(n >= 10 && n <= 100000)) throw fallo(400, 'Límite entre 10 y 100000'); aj.limite_dia = n; }
    if (b.herramienta && PORNOMBRE.has(b.herramienta) && b.canal) {
      const l = new Set(aj.apagadas[b.herramienta] || []);
      if (b.apagada) l.add(b.canal); else l.delete(b.canal);
      aj.apagadas[b.herramienta] = [...l];
    }
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('ia', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(aj)]);
    res.json(aj);
  }));

  // Probar una herramienta a mano (canal «prueba», queda en el registro)
  app.post('/api/ia/probar/:nombre', usar, asyncH(async (req, res) => {
    res.json(await ejecutar(req.usuario, 'prueba', req.params.nombre, req.body?.args || {}));
  }));

  // Registro
  app.get('/api/ia/registro', usar, asyncH(async (req, res) => {
    const todos = auth.tiene(req.usuario, 'usuarios');
    const w = []; const p = [];
    if (!todos) { p.push(req.usuario.id); w.push(`r.usuario_id = $${p.length}`); }
    if (req.query.canal) { p.push(req.query.canal); w.push(`r.canal = $${p.length}`); }
    if (req.query.herramienta) { p.push(req.query.herramienta); w.push(`r.herramienta = $${p.length}`); }
    if (req.query.usuario && todos) { p.push(Number(req.query.usuario)); w.push(`r.usuario_id = $${p.length}`); }
    if (req.query.errores === '1') w.push('NOT r.ok');
    const { rows } = await query(
      `SELECT r.id, r.creado, r.canal, r.herramienta, r.riesgo, r.args, r.ok, r.error, r.ms, r.bytes, r.resumen, u.nombre AS usuario, k.nombre AS clave
         FROM ia_registro r LEFT JOIN usuarios u ON u.id = r.usuario_id LEFT JOIN ia_claves k ON k.id = r.clave_id
        ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY r.id DESC LIMIT 300`, p);
    const { rows: hoy } = await query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE NOT ok)::int AS errores FROM ia_registro WHERE creado > now() - interval '1 day' ${todos ? '' : 'AND usuario_id = $1'}`, todos ? [] : [req.usuario.id]);
    res.json({ registro: rows, ultimas_24h: hoy[0], todos });
  }));

  // Claves de IA del propio usuario (para conectar Claude Code / Antigravity por MCP)
  app.get('/api/ia/claves', usar, asyncH(async (req, res) => {
    const todos = auth.tiene(req.usuario, 'usuarios') && req.query.todas === '1';
    const { rows } = await query(
      `SELECT k.id, k.nombre, k.prefijo, k.creado, k.ultimo_uso, k.revocada, u.nombre AS usuario, k.usuario_id = $1 AS mia
         FROM ia_claves k JOIN usuarios u ON u.id = k.usuario_id ${todos ? '' : 'WHERE k.usuario_id = $1'} ORDER BY k.revocada NULLS FIRST, k.id DESC`, [req.usuario.id]);
    res.json(rows);
  }));
  app.post('/api/ia/claves', usar, asyncH(async (req, res) => {
    const nombre = String(req.body?.nombre || '').trim().slice(0, 60) || 'Claude Code';
    const clave = `s360ia_${crypto.randomBytes(24).toString('base64url')}`;
    await query('INSERT INTO ia_claves (usuario_id, nombre, hash, prefijo) VALUES ($1,$2,$3,$4)', [req.usuario.id, nombre, hashClave(clave), clave.slice(0, 12)]);
    res.status(201).json({ clave, nombre, aviso: 'Cópiala ahora: no se vuelve a mostrar.' });
  }));
  app.delete('/api/ia/claves/:id', usar, asyncH(async (req, res) => {
    const todos = auth.tiene(req.usuario, 'usuarios');
    const { rowCount } = await query(`UPDATE ia_claves SET revocada = now() WHERE id = $1 AND revocada IS NULL ${todos ? '' : 'AND usuario_id = $2'}`, todos ? [Number(req.params.id)] : [Number(req.params.id), req.usuario.id]);
    if (!rowCount) throw fallo(404, 'Clave no encontrada');
    res.json({ ok: true });
  }));
}

// leer una ruta GET de la API como una persona (lo usa el Inicio para sus cifras: mismos permisos que en las pantallas)
const getComo = (usuario, ruta) => get({ usuario }, ruta);
module.exports = { montar, montarPublico, ejecutar, escribir, getComo, herramientas: H, ajustesIA: ajustes };
