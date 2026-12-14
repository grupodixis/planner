/* 🚦 Estado de los proyectos de un vistazo: en qué fase está cada uno y qué lo frena ahora.
   Fases: oferta · diseño · compras · taller · obra · certificación, cada una hecha / en curso / esperando /
   bloqueada / sin empezar (o «no aplica»). Por proyecto: alias, responsable, entrega con su holgura, avance por horas
   y por coste (solo con permiso de costes), y lo que lo frena con quién tiene que actuar y el botón para hacerlo.
   El dinero (certificado y cobrado) va en su pantalla, no aquí. */
const { query } = require('./db');
const auth = require('./auth');

const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const sumarDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ddmm = (f) => (f ? `${String(f).slice(8, 10)}/${String(f).slice(5, 7)}` : '');
const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
const DISENO = /plano|dise[ñn]|despiece|modelo|medici[oó]n|replanteo|levantamiento|c[aá]lculo/i;
const FASES = [['oferta', 'Oferta'], ['diseno', 'Diseño'], ['compras', 'Compras'], ['taller', 'Taller'], ['obra', 'Obra'], ['cert', 'Certificación']];

async function calcular(usuario) {
  const hoy = hoyMadrid();
  const { rows: proyectos } = await query(`
    SELECT p.id, p.codigo, p.nombre, COALESCE(p.alias, p.nombre) AS alias, p.cliente, p.obra, p.responsable_id, u.nombre AS responsable
      FROM proyectos p LEFT JOIN usuarios u ON u.id = p.responsable_id
     WHERE p.estado = 'activo' AND NOT p.interno ORDER BY p.codigo`);
  if (!proyectos.length) return { hoy, fases: FASES, proyectos: [] };
  const ids = proyectos.map((p) => p.id);
  const [{ rows: tareas }, { rows: tramos }, { rows: ofertas }, { rows: ofertas1 }, { rows: planos }, { rows: mat }, { rows: certs }] = await Promise.all([
    query(`SELECT t.id, t.nombre, t.estado, t.duracion_h::float AS h, o.proyecto_id, o.fecha_entrega::text AS entrega, o.estado AS ot_estado,
                  COALESCE(l.tipo, CASE WHEN t.proveedor_id IS NOT NULL THEN 'taller' END) AS tipo, t.proveedor_id
             FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN lineas l ON l.id = t.linea_id
            WHERE o.proyecto_id = ANY($1) AND o.estado <> 'anulada' AND NOT t.baja_presupuesto`, [ids]),
    query(`SELECT tr.tarea_id, min(tr.fecha)::text AS primera, max(tr.fecha)::text AS ultima, sum(tr.duracion_h)::float AS h,
                  string_agg(DISTINCT r.nombre, ', ') AS quien
             FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
             LEFT JOIN tramo_asignaciones a ON a.tramo_id = tr.id LEFT JOIN recursos r ON r.id = a.recurso_id
            WHERE o.proyecto_id = ANY($1) GROUP BY tr.tarea_id`, [ids]),
    query(`SELECT proyecto_id, estado, codigo, id FROM p2_presupuestos WHERE proyecto_id = ANY($1) AND oculto_en IS NULL ORDER BY id DESC`, [ids]).catch(() => ({ rows: [] })),
    query(`SELECT proyecto_id, estado FROM presupuestos WHERE proyecto_id = ANY($1) ORDER BY id DESC`, [ids]).catch(() => ({ rows: [] })),
    query(`SELECT proyecto_id, count(*)::int AS n FROM planos WHERE proyecto_id = ANY($1) AND activo GROUP BY proyecto_id`, [ids]).catch(() => ({ rows: [] })),
    query(`SELECT pa.proyecto_id, e.descripcion, e.cantidad::float, e.stock::float, e.compra, e.fecha_prevista::text AS prevista,
                  (SELECT min(tr.fecha)::text FROM ordenes o JOIN tareas t ON t.orden_id = o.id JOIN tramos tr ON tr.tarea_id = t.id
                    WHERE o.partida_id = pa.id AND t.estado <> 'hecha') AS necesita
             FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id
            WHERE pa.proyecto_id = ANY($1) AND NOT COALESCE(e.baja_presupuesto, false) AND NOT COALESCE(pa.baja_presupuesto, false)`, [ids]).catch(() => ({ rows: [] })),
    query(`SELECT proyecto_id, estado, codigo, id FROM certificaciones WHERE proyecto_id = ANY($1) AND estado <> 'anulada' ORDER BY numero DESC`, [ids]).catch(() => ({ rows: [] })),
  ]);
  // partidas de solo suministro (no se fabrican): el taller no aplica
  const { rows: sumi } = await query(`SELECT proyecto_id, count(*)::int AS n, count(*) FILTER (WHERE extra->'fabricacion'->>'donde' = 'suministro')::int AS s, count(*) FILTER (WHERE extra->'fabricacion'->>'donde' = 'obra')::int AS o
       FROM partidas WHERE proyecto_id = ANY($1) AND NOT COALESCE(baja_presupuesto, false) GROUP BY proyecto_id`, [ids]).catch(() => ({ rows: [] }));
  const sumiDe = new Map(sumi.map((r) => [r.proyecto_id, r]));
  const { rows: recs } = await query('SELECT proyecto_id, estado FROM recepciones WHERE proyecto_id = ANY($1)', [ids]).catch(() => ({ rows: [] }));
  const recDe = new Map(recs.map((r) => [r.proyecto_id, r.estado]));
  const rc = await require('./ruta-critica').calcular(ids);
  let cifras = new Map();
  if (auth.tiene(usuario, 'costes')) {
    try {
      const c = require('./costes');
      const { grupos } = await c.calcular(ids);
      for (const id of ids) cifras.set(id, c.cerrar(grupos.filter((g) => g.proyecto_id === id).reduce((a, g) => c.sumar(a, g.x), c.vacio())));
    } catch (e) { console.warn('estado: costes', e.message); cifras = new Map(); }
  }
  const tramoDe = new Map(tramos.map((t) => [t.tarea_id, t]));
  const por = (rows) => { const m = new Map(); for (const r of rows) { if (!m.has(r.proyecto_id)) m.set(r.proyecto_id, []); m.get(r.proyecto_id).push(r); } return m; };
  const [tP, oP, o1P, mP, cP] = [por(tareas), por(ofertas), por(ofertas1), por(mat), por(certs)];
  const planosDe = new Map(planos.map((r) => [r.proyecto_id, r.n]));
  const estadoMat = (l) => (l.stock == null ? 'sin_revisar' : l.compra === 'recibido' || l.stock >= l.cantidad ? 'disponible' : l.compra === 'pedido' ? 'pedido' : 'por_pedir');
  const pronto = sumarDias(hoy, 5);

  const out = proyectos.map((p) => {
    const ts = tP.get(p.id) || [];
    const fases = {};
    const frenos = [];
    // ── oferta
    const of = oP.get(p.id)?.[0] || o1P.get(p.id)?.[0];
    fases.oferta = !of ? { e: 'hecha', t: 'Proyecto en marcha' }
      : of.estado === 'aceptado' ? { e: 'hecha', t: 'Presupuesto aceptado' }
        : of.estado === 'enviado' ? { e: 'esperando', t: 'Presupuesto enviado: esperando al cliente' }
          : ['lead', 'preparacion'].includes(of.estado) ? { e: 'curso', t: 'Preparando el presupuesto' } : { e: 'hecha', t: of.estado };
    if (of?.estado === 'enviado') frenos.push({ nivel: 1, espera: true, texto: 'Presupuesto enviado, sin respuesta del cliente', quien: 'Cliente', accion: 'Ver', url: oP.get(p.id)?.[0] === of ? `/presupuestos2.html?p=${of.id}` : '/presupuestos.html' });
    // ── taller y obra (por las áreas de sus tareas)
    const info = (t) => {
      const tr = tramoDe.get(t.id);
      const c = rc.get(t.id);
      return { ...t, tr, vencida: t.estado !== 'hecha' && tr && tr.ultima < hoy, sinPlan: t.estado !== 'hecha' && !tr, tarde: c?.tarde ? -c.holgura : 0, holgura: c ? c.holgura : null };
    };
    const xs = ts.map(info);
    const faseTareas = (lista, nombre) => {
      if (!lista.length) return { e: 'na', t: `Sin tareas de ${nombre}` };
      const hechas = lista.filter((t) => t.estado === 'hecha').length;
      if (hechas === lista.length) return { e: 'hecha', t: `${hechas} de ${lista.length} tareas hechas` };
      const venc = lista.filter((t) => t.vencida);
      if (venc.length || lista.some((t) => t.tarde > 0)) return { e: 'bloq', t: venc.length ? `${venc.length} tarea(s) sin cerrar` : 'Va tarde para la entrega' };
      const empezada = hechas || lista.some((t) => t.estado === 'en_curso' || (t.tr && t.tr.primera <= hoy));
      return empezada ? { e: 'curso', t: `${hechas} de ${lista.length} tareas hechas` } : { e: 'no', t: lista.some((t) => t.tr) ? `Planificado desde el ${ddmm(lista.filter((t) => t.tr).map((t) => t.tr.primera).sort()[0])}` : 'Sin planificar' };
    };
    // las tareas de oficina técnica (planos, diseño, despiece, modelo, medición) son de la fase de diseño
    const esDiseno = (t) => DISENO.test(t.nombre || '');
    const diseno = xs.filter(esDiseno);
    const taller = xs.filter((t) => !esDiseno(t) && (t.tipo === 'taller' || !t.tipo));
    const obra = xs.filter((t) => !esDiseno(t) && (t.tipo === 'obra' || t.tipo === 'transporte'));
    fases.taller = faseTareas(taller, 'taller');
    fases.obra = faseTareas(obra, 'obra');
    const sm = sumiDe.get(p.id);
    // partidas sin taller: solo en obra (demoler, reparar…) o solo suministro
    if (sm && (sm.s || sm.o)) {
      const sinTaller = sm.s + sm.o === sm.n;
      const que = sm.o && sm.s ? 'solo obra y suministro' : sm.o ? 'solo obra' : 'solo suministro';
      if (fases.taller.e === 'na') fases.taller.t = sinTaller ? `No aplica: ${que}` : `Sin tareas de taller (${sm.s + sm.o} partida(s) ${que})`;
      else if (!sinTaller) fases.taller.t += ` · ${sm.s + sm.o} sin taller`;
      if (fases.obra.e === 'na' && sm.s === sm.n) fases.obra.t = 'No aplica: solo suministro';
    }
    // ── diseño: planos del proyecto
    const np = planosDe.get(p.id) || 0;
    const fabEmpezada = [fases.taller, fases.obra].some((f) => ['curso', 'hecha', 'bloq'].includes(f.e));
    const planificado = fabEmpezada || xs.some((t) => t.tr);
    if (diseno.length) { fases.diseno = faseTareas(diseno, 'diseño'); if (np) fases.diseno.t += ` · ${np} plano(s)`; }
    else fases.diseno = np ? { e: 'hecha', t: `${np} plano(s)` } : planificado ? { e: 'na', t: 'Sin planos en Planéalo' } : { e: 'no', t: 'Sin planos todavía' };
    // ── compras: material de las partidas
    const ms = (mP.get(p.id) || []).map((l) => ({ ...l, est: estadoMat(l) }));
    // detalle para Compras en el móvil: lo que falta por pedir y lo que está pedido sin llegar
    const material = {
      sin_pedir: ms.filter((l) => l.est === 'por_pedir' || l.est === 'sin_revisar').map((l) => ({ d: l.descripcion, cantidad: l.cantidad, necesita: l.necesita, revisar: l.est === 'sin_revisar' }))
        .sort((a, b) => (a.necesita || '9999').localeCompare(b.necesita || '9999')),
      por_llegar: ms.filter((l) => l.est === 'pedido').map((l) => ({ d: l.descripcion, cantidad: l.cantidad, prevista: l.prevista, necesita: l.necesita, tarde: !!(l.prevista && l.necesita && l.prevista > l.necesita) }))
        .sort((a, b) => (b.tarde - a.tarde) || (a.prevista || '9999').localeCompare(b.prevista || '9999')),
    };
    if (!ms.length) fases.compras = { e: 'na', t: 'Sin material en el escandallo' };
    else {
      const porPedir = ms.filter((l) => l.est === 'por_pedir' || l.est === 'sin_revisar');
      const urgentes = porPedir.filter((l) => l.necesita && l.necesita <= pronto);
      const pedidos = ms.filter((l) => l.est === 'pedido');
      const tardios = pedidos.filter((l) => l.prevista && l.necesita && l.prevista > l.necesita);
      if (urgentes.length) {
        fases.compras = { e: 'bloq', t: `${urgentes.length} material(es) sin pedir y se necesitan ya` };
        frenos.push({ nivel: 3, texto: `Material sin pedir: ${urgentes.slice(0, 2).map((l) => l.descripcion).join(', ')}${urgentes.length > 2 ? '…' : ''} (se necesita el ${ddmm(urgentes.map((l) => l.necesita).sort()[0])})`, quien: 'Compras', accion: 'Pedir', url: '/logistica.html' });
      } else if (tardios.length) {
        fases.compras = { e: 'bloq', t: `${tardios.length} material(es) llegan después de cuando se necesitan` };
        frenos.push({ nivel: 2, texto: `Material que llega tarde: ${tardios[0].descripcion} (llega el ${ddmm(tardios[0].prevista)}, se necesita el ${ddmm(tardios[0].necesita)})`, quien: 'Compras', accion: 'Ver', url: '/logistica.html' });
      } else if (porPedir.length) fases.compras = { e: 'curso', t: `${porPedir.length} por revisar o pedir` };
      else if (pedidos.length) fases.compras = { e: 'esperando', t: `${pedidos.length} pedido(s) por llegar` };
      else fases.compras = { e: 'hecha', t: 'Todo el material disponible' };
    }
    // ── certificación
    const cs = cP.get(p.id) || [];
    const todoHecho = xs.length && xs.every((t) => t.estado === 'hecha');
    fases.cert = !cs.length ? { e: todoHecho ? 'curso' : 'no', t: todoHecho ? 'Trabajo terminado: falta certificar' : 'Sin certificaciones' }
      : cs.some((c) => c.estado === 'borrador') ? { e: 'curso', t: 'Certificación en preparación' }
        : cs.some((c) => ['aprobada', 'facturada'].includes(c.estado)) ? { e: 'esperando', t: 'Certificado: pendiente de cobro' }
          : todoHecho ? { e: 'hecha', t: 'Certificado y cobrado' } : { e: 'curso', t: 'Certificando por periodos' };
    // obra terminada sin acta de recepción y certificado de buena ejecución (clasificación)
    const rec = recDe.get(p.id);
    if (todoHecho && rec !== 'completa') frenos.push(rec === 'enviada'
      ? { nivel: 1, espera: true, texto: 'Esperando el acta de recepción y el certificado firmados', quien: 'Cliente / dirección de obra', accion: 'Ver', url: `/recepciones.html?p=${p.id}` }
      : { nivel: 2, texto: rec === 'revisar' ? 'Revisar el acta o el certificado firmados' : 'Terminada sin acta de recepción ni certificado de buena ejecución', quien: p.responsable || 'Responsable', accion: 'Preparar', url: `/recepciones.html?p=${p.id}` });
    if (todoHecho && !cs.length) frenos.push({ nivel: 1, texto: 'Trabajo terminado sin certificar', quien: p.responsable || 'Responsable', accion: 'Certificar', url: `/certificaciones.html?proyecto=${p.id}` });
    // ── frenos de las tareas
    const venc = xs.filter((t) => t.vencida).sort((a, b) => a.tr.ultima.localeCompare(b.tr.ultima));
    if (venc.length) frenos.push({ nivel: 4, texto: `${venc[0].nombre} sin cerrar desde el ${ddmm(venc[0].tr.ultima)}${venc.length > 1 ? ` (y ${venc.length - 1} más)` : ''}`, quien: venc[0].tr.quien || 'Planificación', accion: 'Cerrar o replanificar', url: `/?tarea=${venc[0].id}&fecha=${venc[0].tr.ultima}` });
    const tarde = xs.filter((t) => t.tarde > 0).sort((a, b) => b.tarde - a.tarde);
    if (tarde.length) frenos.push({ nivel: 4, texto: `${tarde[0].nombre}: va ${tarde[0].tarde} día(s) tarde para la entrega`, quien: tarde[0].tr?.quien || 'Planificación', accion: 'Ver en el Gantt', url: `/gantt.html?p=${p.id}` });
    // entrega: la más próxima de las OT abiertas con trabajo pendiente
    const abiertas = xs.filter((t) => t.estado !== 'hecha' && t.ot_estado === 'abierta' && t.entrega);
    const entrega = abiertas.map((t) => t.entrega).sort()[0] || null;
    const hs = xs.map((t) => t.holgura).filter((h) => h != null);
    const holgura = hs.length ? Math.min(...hs) : null;
    const sinPlanH = xs.filter((t) => t.sinPlan).reduce((a, t) => a + (t.h || 0), 0);
    if (sinPlanH && entrega && entrega <= sumarDias(hoy, 21)) frenos.push({ nivel: 2, texto: `${Math.round(sinPlanH)} h sin planificar y la entrega es el ${ddmm(entrega)}`, quien: 'Planificación', accion: 'Planificar', url: `/?fecha=${hoy}` });
    if (entrega && entrega < hoy) frenos.push({ nivel: 4, texto: `La entrega era el ${ddmm(entrega)}`, quien: p.responsable || 'Responsable', accion: 'Ver en el Gantt', url: `/gantt.html?p=${p.id}` });
    if (holgura === 0 && entrega && !frenos.some((f) => !f.espera)) frenos.push({ nivel: 2, texto: `Sin margen: cualquier retraso mueve la entrega del ${ddmm(entrega)}`, quien: p.responsable || 'Responsable', accion: 'Ver en el Gantt', url: `/gantt.html?p=${p.id}` });
    frenos.sort((a, b) => b.nivel - a.nivel);
    const fuerte = frenos.filter((f) => !f.espera);
    const estado = fuerte.some((f) => f.nivel >= 3) ? 'bloqueado'
      : fuerte.length || (holgura != null && holgura <= 0) ? 'riesgo' : 'bien';
    // fase actual: la primera que no está hecha (o la última)
    const actual = (FASES.find(([k]) => !['hecha', 'na'].includes(fases[k].e)) || FASES[FASES.length - 1])[0];
    const hTot = xs.reduce((a, t) => a + (t.h || 0), 0);
    const hHecho = xs.filter((t) => t.estado === 'hecha').reduce((a, t) => a + (t.h || 0), 0);
    const ci = cifras.get(p.id);
    // lo siguiente si no hay freno: la próxima tarea planificada
    const prox = xs.filter((t) => t.estado !== 'hecha' && t.tr && t.tr.ultima >= hoy).sort((a, b) => a.tr.primera.localeCompare(b.tr.primera))[0];
    return {
      id: p.id, codigo: p.codigo, alias: p.alias, cliente: p.cliente, responsable: p.responsable, estado, fases, actual,
      entrega, holgura, freno: frenos[0] || null, frenos: frenos.slice(0, 4),
      siguiente: prox ? { texto: `${prox.nombre} · ${ddmm(prox.tr.primera)}`, quien: prox.tr.quien || null, url: `/?tarea=${prox.id}&fecha=${prox.tr.primera >= hoy ? prox.tr.primera : hoy}` } : null,
      avance_horas: pct(hHecho, hTot), horas: { hechas: Math.round(hHecho), total: Math.round(hTot) },
      coste: ci && ci.presup ? { pct: pct(ci.real, ci.presup), real: ci.real, presup: ci.presup, prevision: ci.prevision } : null,
      url: `/proyectos.html?p=${p.id}`, material,
    };
  });
  // ⭐ por prioridad (calculada + ajuste manual); a igualdad, lo bloqueado y en riesgo primero
  const pm = await require('./prioridad').calcular(out.map((p) => p.id), { conImporte: auth.tiene(usuario, 'costes') }).catch(() => new Map());
  for (const p of out) { const x = pm.get(p.id); p.prio = x ? { nivel: x.nivel, icono: x.icono, nombre: x.nombre, texto: x.texto, orden: x.orden } : null; }
  const ORDEN = { bloqueado: 0, riesgo: 1, bien: 2 };
  out.sort((a, b) => ((b.prio?.orden ?? -1) - (a.prio?.orden ?? -1)) || ORDEN[a.estado] - ORDEN[b.estado] || (a.entrega || '9999').localeCompare(b.entrega || '9999') || a.codigo.localeCompare(b.codigo));
  return { hoy, fases: FASES, ve_costes: auth.tiene(usuario, 'costes'), proyectos: out };
}

function montar(app, asyncH) {
  app.get('/api/estado-proyectos', asyncH(async (req, res) => {
    if (req.usuario.solo_mi_dia) return res.status(403).json({ error: 'No tienes acceso' });
    const d = await calcular(req.usuario);
    res.json({ ...d, proyectos: d.proyectos.map(({ material, ...x }) => x) });
  }));
}

module.exports = { montar, calcular };
