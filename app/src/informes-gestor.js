// 📈 Gestor de informes: un catálogo de informes (Dirección, Comercial, Operaciones, Compras, RRHH), cada uno con sus
// filtros, que se ve en pantalla y se descarga en Excel o en PDF con el formato de la empresa.
// Cada informe devuelve { titulo, subtitulo, kpis: [[texto, valor]], tablas: [{ titulo, cols, filas, total }] }.
//  · cols: [{ k, t, tipo: 'txt'|'eur'|'num'|'h'|'pct'|'fecha'|'dias' }]
//  · Las cifras salen de las MISMAS rutas de la API que las pantallas (como la persona) o de consultas con su permiso.
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const dia = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const sql = async (t, p = []) => (await query(t, p)).rows;
async function como(u, ruta) { try { return await require('./ia').getComo(u, ruta); } catch { return null; } }
const enPeriodo = (f, F) => !!f && dia(f) >= F.desde && dia(f) <= F.hasta;
const laborables = (desde, hasta) => { let n = 0; for (let f = desde; f <= hasta;) { const d = new Date(`${f}T12:00:00Z`); const w = d.getUTCDay(); if (w && w !== 6) n++; d.setUTCDate(d.getUTCDate() + 1); f = d.toISOString().slice(0, 10); } return n; };
const tiene = (u, ...k) => k.some((x) => auth.tiene(u, x));
const ESTADO_P2 = { lead: 'Lead', preparacion: 'En preparación', enviado: 'Enviado', aceptado: 'Aceptado', perdido: 'Perdido', rechazado: 'Rechazado', descartado: 'Descartado' };
const TIPOS_COSTE = { mano_obra: 'Mano de obra', material: 'Material', maquinaria: 'Maquinaria', subcontratas: 'Subcontratas', otros: 'Otros' };
const sumar = (filas, ks) => Object.fromEntries(ks.map((k) => [k, r2(filas.reduce((s, f) => s + (Number(f[k]) || 0), 0))]));

/* ---------- el catálogo ---------- */
const I = [];
const informe = (x) => I.push(x);

// ===== Dirección =====
informe({
  clave: 'resultado_proyectos', grupo: 'Dirección', nombre: 'Resultado por proyecto', permisos: ['costes'], filtros: ['estado_proyecto', 'proyecto'],
  desc: 'Venta, coste real por tipo (mano de obra, material, maquinaria, subcontratas), margen y desvío frente al presupuesto. Con un proyecto cerrado es su informe de cierre.',
  async run(u, F) {
    const d = await como(u, '/api/costes/proyectos');
    if (!d?.proyectos) throw fallo(403, 'Sin acceso al control de costes');
    const ps = d.proyectos.filter((p) => (!F.estado_proyecto || F.estado_proyecto === 'todos' || p.estado === F.estado_proyecto) && (!F.proyecto_id || p.id === F.proyecto_id));
    const filas = ps.map((p) => {
      const c = p.cifras || {}; const t = c.tipos || {};
      const venta = Number(c.pvp) || 0; const real = Number(c.real) || 0;
      return { codigo: p.codigo, nombre: p.nombre, cliente: p.cliente, estado: p.estado, venta, presup: c.presup || 0,
        mo: t.mano_obra?.real || 0, mat: t.material?.real || 0, maq: t.maquinaria?.real || 0, sub: t.subcontratas?.real || 0, otros: t.otros?.real || 0,
        real, prevision: c.prevision || 0, margen: venta && real ? venta - real : null, margen_pct: venta && real ? ((venta - real) / venta) * 100 : null,
        desvio_pct: c.desvio_pct ?? null, horas_p: c.horas_presup || 0, horas_r: c.horas_real || 0, avance: c.avance_pct ?? null };
    });
    const tot = sumar(filas, ['venta', 'presup', 'mo', 'mat', 'maq', 'sub', 'otros', 'real', 'prevision', 'horas_p', 'horas_r']);
    // el margen, solo de lo que ya tiene coste (sin coste saldría un 100 % que no es verdad)
    const conCoste = filas.filter((f) => f.venta && f.real); const vc = conCoste.reduce((s, f) => s + f.venta, 0); const rc = conCoste.reduce((s, f) => s + f.real, 0);
    tot.margen = vc ? vc - rc : null; tot.margen_pct = vc ? ((vc - rc) / vc) * 100 : null; tot.codigo = 'Total';
    return { titulo: F.proyecto_id && ps[0] ? `Resultado del proyecto ${ps[0].codigo} ${ps[0].nombre}` : 'Resultado por proyecto',
      kpis: [['Venta', tot.venta, 'eur'], ['Coste real', tot.real, 'eur'], ['Margen', tot.margen, 'eur'], ['Margen %', tot.margen_pct, 'pct']],
      tablas: [{ titulo: 'Proyectos', cols: [{ k: 'codigo', t: 'Código' }, { k: 'nombre', t: 'Proyecto' }, { k: 'cliente', t: 'Cliente' }, { k: 'estado', t: 'Estado' },
        { k: 'venta', t: 'Venta', tipo: 'eur' }, { k: 'presup', t: 'Coste presup.', tipo: 'eur' }, { k: 'mo', t: 'Mano de obra', tipo: 'eur' }, { k: 'mat', t: 'Material', tipo: 'eur' },
        { k: 'maq', t: 'Maquinaria', tipo: 'eur' }, { k: 'sub', t: 'Subcontratas', tipo: 'eur' }, { k: 'otros', t: 'Otros', tipo: 'eur' }, { k: 'real', t: 'Coste real', tipo: 'eur' },
        { k: 'margen', t: 'Margen', tipo: 'eur' }, { k: 'margen_pct', t: 'Margen %', tipo: 'pct' }, { k: 'horas_p', t: 'Horas presup.', tipo: 'h' }, { k: 'horas_r', t: 'Horas reales', tipo: 'h' },
        { k: 'avance', t: 'Avance', tipo: 'pct' }], filas, total: tot }] };
  },
});

informe({
  clave: 'centros_coste', grupo: 'Dirección', nombre: 'Cuenta de resultados por centro de coste', permisos: ['contabilidad', 'costes'], filtros: [],
  desc: 'Coste por tipo, ingresos, cobrado y margen de cada centro: proyectos, vehículos, máquinas, obras internas y estructura.',
  async run(u) {
    const d = await como(u, '/api/centros-coste/informe');
    if (!d?.centros) throw fallo(403, 'Sin acceso a los centros de coste');
    const filas = d.centros.filter((c) => c.total || c.ingresos).map((c) => ({ categoria: c.categoria, codigo: c.codigo, nombre: c.nombre, horas: c.horas,
      mo: c.tipos?.mano_obra || c.mano_obra || 0, mat: c.tipos?.material || 0, maq: c.tipos?.maquinaria || 0, sub: c.tipos?.subcontratas || 0, otros: c.tipos?.otros || 0,
      total: c.total, ingresos: c.ingresos, cobrado: c.cobrado, margen: c.ingresos ? c.ingresos - c.total : null, margen_pct: c.margen_pct }));
    const tot = { categoria: 'Total', ...sumar(filas, ['horas', 'mo', 'mat', 'maq', 'sub', 'otros', 'total', 'ingresos', 'cobrado']) };
    tot.margen = tot.ingresos ? tot.ingresos - tot.total : null;
    return { titulo: 'Cuenta de resultados por centro de coste', kpis: [['Coste', tot.total, 'eur'], ['Ingresos', tot.ingresos, 'eur'], ['Cobrado', tot.cobrado, 'eur'], ['Margen', tot.margen, 'eur']],
      tablas: [{ titulo: 'Centros', cols: [{ k: 'categoria', t: 'Tipo' }, { k: 'codigo', t: 'Código' }, { k: 'nombre', t: 'Centro' }, { k: 'horas', t: 'Horas', tipo: 'h' },
        { k: 'mo', t: 'Mano de obra', tipo: 'eur' }, { k: 'mat', t: 'Material', tipo: 'eur' }, { k: 'maq', t: 'Maquinaria', tipo: 'eur' }, { k: 'sub', t: 'Subcontratas', tipo: 'eur' },
        { k: 'otros', t: 'Otros', tipo: 'eur' }, { k: 'total', t: 'Coste', tipo: 'eur' }, { k: 'ingresos', t: 'Ingresos', tipo: 'eur' }, { k: 'cobrado', t: 'Cobrado', tipo: 'eur' },
        { k: 'margen', t: 'Margen', tipo: 'eur' }], filas, total: tot }] };
  },
});

informe({
  clave: 'cartera_produccion', grupo: 'Dirección', nombre: 'Cartera y producción', permisos: ['costes', 'certificar'], filtros: ['periodo'],
  desc: 'Por proyecto activo: contratado, ejecutado (avance), certificado, facturado y cobrado en el periodo, y lo que queda por ejecutar.',
  async run(u, F) {
    const [cos, cer] = await Promise.all([como(u, '/api/costes/proyectos'), como(u, '/api/certificaciones/proyectos')]);
    const cob = await sql(`SELECT c.proyecto_id, sum(c.base) FILTER (WHERE c.aprobada_en::date BETWEEN $1 AND $2)::float AS cert, sum(c.total) FILTER (WHERE c.factura_fecha BETWEEN $1 AND $2)::float AS fact,
        sum(c.total) FILTER (WHERE c.cobrada_en::date BETWEEN $1 AND $2)::float AS cobr, max(c.origen) FILTER (WHERE c.estado IN ('aprobada','facturada','cobrada'))::float AS origen
      FROM certificaciones c WHERE c.estado <> 'anulada' GROUP BY 1`, [F.desde, F.hasta]);
    const porId = new Map(cob.map((r) => [r.proyecto_id, r]));
    const contr = new Map((cer || []).map((p) => [p.id, p.contratado]));
    const ps = (cos?.proyectos || []).filter((p) => p.estado === 'activo' || porId.get(p.id)?.cert || porId.get(p.id)?.cobr);
    const filas = ps.map((p) => {
      const c = porId.get(p.id) || {}; const contratado = contr.get(p.id) ?? (Number(p.cifras?.pvp) || 0);
      const av = Number(p.cifras?.avance_pct) || 0;
      return { codigo: p.codigo, nombre: p.nombre, cliente: p.cliente, contratado, avance: av || null, ejecutado: contratado * av / 100, cert_origen: c.origen || 0,
        cert: c.cert || 0, fact: c.fact || 0, cobr: c.cobr || 0, pendiente: Math.max(0, contratado - (c.origen || 0)) };
    });
    const tot = { codigo: 'Total', ...sumar(filas, ['contratado', 'ejecutado', 'cert_origen', 'cert', 'fact', 'cobr', 'pendiente']) };
    return { titulo: 'Cartera y producción', kpis: [['Cartera pendiente', tot.pendiente, 'eur'], ['Certificado en el periodo', tot.cert, 'eur'], ['Facturado', tot.fact, 'eur'], ['Cobrado', tot.cobr, 'eur']],
      tablas: [{ titulo: 'Proyectos', cols: [{ k: 'codigo', t: 'Código' }, { k: 'nombre', t: 'Proyecto' }, { k: 'cliente', t: 'Cliente' }, { k: 'contratado', t: 'Contratado', tipo: 'eur' },
        { k: 'avance', t: 'Avance', tipo: 'pct' }, { k: 'ejecutado', t: 'Ejecutado', tipo: 'eur' }, { k: 'cert_origen', t: 'Certificado a origen', tipo: 'eur' }, { k: 'cert', t: 'Certificado periodo', tipo: 'eur' },
        { k: 'fact', t: 'Facturado periodo', tipo: 'eur' }, { k: 'cobr', t: 'Cobrado periodo', tipo: 'eur' }, { k: 'pendiente', t: 'Por certificar', tipo: 'eur' }], filas, total: tot }] };
  },
});

informe({
  clave: 'cobros', grupo: 'Dirección', nombre: 'Cobros y deuda de clientes', permisos: ['certificar', 'costes', 'proyectos'], filtros: [],
  desc: 'Lo facturado sin cobrar por cliente, con la antigüedad de la deuda (por vencer, vencido hasta 30, 60, 90 y más), y el detalle de cada factura.',
  async run(u) {
    const d = await como(u, '/api/certificaciones/cobros');
    if (!d?.certificaciones) throw fallo(403, 'Sin acceso a las certificaciones');
    const hoy = hoyMadrid(); const DAY = 86400000;
    const fact = d.certificaciones.filter((c) => c.estado === 'facturada');
    const tramo = (c) => { const v = dia(c.vence); if (!v || v >= hoy) return 'por_vencer'; const n = (new Date(hoy) - new Date(v)) / DAY; return n <= 30 ? 'v30' : n <= 60 ? 'v60' : n <= 90 ? 'v90' : 'v_mas'; };
    const cli = new Map();
    for (const c of fact) {
      const k = c.cliente || '—'; if (!cli.has(k)) cli.set(k, { cliente: k, por_vencer: 0, v30: 0, v60: 0, v90: 0, v_mas: 0, total: 0 });
      const x = cli.get(k); x[tramo(c)] += c.total || 0; x.total += c.total || 0;
    }
    const filas = [...cli.values()].sort((a, b) => b.total - a.total);
    const det = fact.map((c) => ({ codigo: c.codigo, factura: c.factura_num, fecha: dia(c.factura_fecha), vence: dia(c.vence), cliente: c.cliente, proyecto: `${c.proyecto_codigo} ${c.proyecto_nombre || ''}`,
      total: c.total, dias: c.vence && dia(c.vence) < hoy ? Math.round((new Date(hoy) - new Date(dia(c.vence))) / DAY) : null }));
    const tot = { cliente: 'Total', ...sumar(filas, ['por_vencer', 'v30', 'v60', 'v90', 'v_mas', 'total']) };
    const cobr = d.certificaciones.filter((c) => c.estado === 'cobrada' && c.factura_fecha && c.cobrada_en);
    const dm = cobr.length ? cobr.reduce((s, c) => s + (new Date(dia(c.cobrada_en)) - new Date(dia(c.factura_fecha))) / DAY, 0) / cobr.length : null;
    return { titulo: 'Cobros y deuda de clientes', kpis: [['Pendiente de cobro', tot.total, 'eur'], ['Vencido', tot.v30 + tot.v60 + tot.v90 + tot.v_mas, 'eur'], ['Días medios de cobro', dm, 'dias']],
      tablas: [{ titulo: 'Por cliente', cols: [{ k: 'cliente', t: 'Cliente' }, { k: 'por_vencer', t: 'Por vencer', tipo: 'eur' }, { k: 'v30', t: 'Vencido ≤30 d', tipo: 'eur' }, { k: 'v60', t: '31–60 d', tipo: 'eur' },
        { k: 'v90', t: '61–90 d', tipo: 'eur' }, { k: 'v_mas', t: '+90 d', tipo: 'eur' }, { k: 'total', t: 'Total', tipo: 'eur' }], filas, total: tot },
      { titulo: 'Facturas sin cobrar', cols: [{ k: 'codigo', t: 'Certificación' }, { k: 'factura', t: 'Factura' }, { k: 'fecha', t: 'Fecha', tipo: 'fecha' }, { k: 'vence', t: 'Vence', tipo: 'fecha' },
        { k: 'cliente', t: 'Cliente' }, { k: 'proyecto', t: 'Proyecto' }, { k: 'total', t: 'Importe', tipo: 'eur' }, { k: 'dias', t: 'Días vencida', tipo: 'num' }], filas: det }] };
  },
});

// ===== Comercial =====
async function p2Lista(u) {
  const d = await como(u, '/api/p2/presupuestos');
  if (!Array.isArray(d)) throw fallo(403, 'Sin acceso a los presupuestos');
  const extra = await sql(`SELECT id, lead_origen, decidido_en, decision_nota, lead_en FROM p2_presupuestos WHERE oculto_en IS NULL`);
  const m = new Map(extra.map((x) => [x.id, x]));
  return d.map((p) => ({ ...p, ...(m.get(p.id) || {}) }));
}
informe({
  clave: 'presupuestos_periodo', grupo: 'Comercial', nombre: 'Presupuestos del periodo', permisos: ['presupuestos', 'costes'], filtros: ['periodo', 'cliente'],
  desc: 'Los presupuestos creados, enviados o decididos en el periodo: estado, importe, cliente, origen y, si se perdió, por qué. Con resumen por estado y por origen.',
  async run(u, F) {
    const ps = (await p2Lista(u)).filter((p) => (enPeriodo(p.creado, F) || enPeriodo(p.enviado_en, F) || enPeriodo(p.decidido_en, F)) && (!F.cliente || String(p.cliente || '').toLowerCase().includes(F.cliente.toLowerCase())));
    const filas = ps.map((p) => ({ codigo: p.codigo, titulo: p.titulo, cliente: p.cliente, estado: ESTADO_P2[p.estado] || p.estado, origen: p.lead_origen || '', venta: Number(p.venta) || 0,
      creado: dia(p.creado), enviado: dia(p.enviado_en), decidido: dia(p.decidido_en), motivo: ['perdido', 'rechazado'].includes(p.estado) ? p.decision_nota || '' : '' }));
    const porEstado = Object.values(filas.reduce((m, f) => { (m[f.estado] ||= { estado: f.estado, n: 0, venta: 0 }); m[f.estado].n++; m[f.estado].venta += f.venta; return m; }, {}));
    const porOrigen = Object.values(filas.reduce((m, f) => { const k = f.origen || 'sin origen'; (m[k] ||= { origen: k, n: 0, aceptados: 0, venta: 0 }); m[k].n++; if (f.estado === 'Aceptado') { m[k].aceptados++; m[k].venta += f.venta; } return m; }, {}));
    const ac = filas.filter((f) => f.estado === 'Aceptado'); const dec = filas.filter((f) => ['Aceptado', 'Perdido', 'Rechazado'].includes(f.estado));
    return { titulo: 'Presupuestos del periodo', kpis: [['Presupuestos', filas.length, 'num'], ['Aceptados', ac.length, 'num'], ['Importe aceptado', ac.reduce((s, f) => s + f.venta, 0), 'eur'], ['Tasa de aceptación', dec.length ? (ac.length / dec.length) * 100 : null, 'pct']],
      tablas: [{ titulo: 'Por estado', cols: [{ k: 'estado', t: 'Estado' }, { k: 'n', t: 'Nº', tipo: 'num' }, { k: 'venta', t: 'Importe', tipo: 'eur' }], filas: porEstado },
        { titulo: 'Por origen', cols: [{ k: 'origen', t: 'Origen' }, { k: 'n', t: 'Nº', tipo: 'num' }, { k: 'aceptados', t: 'Aceptados', tipo: 'num' }, { k: 'venta', t: 'Importe aceptado', tipo: 'eur' }], filas: porOrigen },
        { titulo: 'Presupuestos', cols: [{ k: 'codigo', t: 'Código' }, { k: 'titulo', t: 'Título' }, { k: 'cliente', t: 'Cliente' }, { k: 'estado', t: 'Estado' }, { k: 'origen', t: 'Origen' },
          { k: 'venta', t: 'Importe', tipo: 'eur' }, { k: 'creado', t: 'Creado', tipo: 'fecha' }, { k: 'enviado', t: 'Enviado', tipo: 'fecha' }, { k: 'decidido', t: 'Decidido', tipo: 'fecha' }, { k: 'motivo', t: 'Motivo de pérdida' }], filas, total: { codigo: 'Total', venta: r2(filas.reduce((s, f) => s + f.venta, 0)) } }] };
  },
});

informe({
  clave: 'clientes', grupo: 'Comercial', nombre: 'Clientes: presupuestado, ganado, facturado y margen', permisos: ['presupuestos', 'costes'], filtros: ['periodo'],
  desc: 'Para cada cliente: lo presupuestado y lo aceptado en el periodo, lo facturado y cobrado, y el margen de sus proyectos.',
  async run(u, F) {
    const ps = (await p2Lista(u)).filter((p) => enPeriodo(p.creado, F) || enPeriodo(p.decidido_en, F));
    const fac = await sql(`SELECT p.cliente, sum(c.total) FILTER (WHERE c.factura_fecha BETWEEN $1 AND $2)::float AS fact, sum(c.total) FILTER (WHERE c.cobrada_en::date BETWEEN $1 AND $2)::float AS cobr
      FROM certificaciones c JOIN proyectos p ON p.id = c.proyecto_id WHERE c.estado <> 'anulada' GROUP BY 1`, [F.desde, F.hasta]);
    const cos = tiene(u, 'costes') ? await como(u, '/api/costes/proyectos') : null;
    const m = new Map(); const g = (k) => { const n = k || '—'; if (!m.has(n)) m.set(n, { cliente: n, presup_n: 0, presup: 0, acept_n: 0, acept: 0, fact: 0, cobr: 0, venta: 0, coste: 0 }); return m.get(n); };
    for (const p of ps) { const x = g(p.cliente); x.presup_n++; x.presup += Number(p.venta) || 0; if (p.estado === 'aceptado') { x.acept_n++; x.acept += Number(p.venta) || 0; } }
    for (const f of fac) if (f.fact || f.cobr) { const x = g(f.cliente); x.fact += f.fact || 0; x.cobr += f.cobr || 0; }
    for (const p of cos?.proyectos || []) if (Number(p.cifras?.pvp) > 0 && Number(p.cifras?.real) > 0) { const x = g(p.cliente); x.venta += p.cifras.pvp; x.coste += p.cifras.real; }
    const filas = [...m.values()].map((x) => ({ ...x, margen_pct: x.venta ? ((x.venta - x.coste) / x.venta) * 100 : null, tasa: x.presup_n ? (x.acept_n / x.presup_n) * 100 : null }))
      .sort((a, b) => (b.acept + b.fact) - (a.acept + a.fact));
    const tot = { cliente: 'Total', ...sumar(filas, ['presup_n', 'presup', 'acept_n', 'acept', 'fact', 'cobr']) };
    return { titulo: 'Clientes', kpis: [['Clientes', filas.length, 'num'], ['Aceptado', tot.acept, 'eur'], ['Facturado', tot.fact, 'eur']],
      tablas: [{ titulo: 'Clientes', cols: [{ k: 'cliente', t: 'Cliente' }, { k: 'presup_n', t: 'Presupuestos', tipo: 'num' }, { k: 'presup', t: 'Presupuestado', tipo: 'eur' }, { k: 'acept_n', t: 'Aceptados', tipo: 'num' },
        { k: 'acept', t: 'Aceptado', tipo: 'eur' }, { k: 'tasa', t: 'Tasa', tipo: 'pct' }, { k: 'fact', t: 'Facturado', tipo: 'eur' }, { k: 'cobr', t: 'Cobrado', tipo: 'eur' }, { k: 'margen_pct', t: 'Margen proyectos', tipo: 'pct' }], filas, total: tot }] };
  },
});

informe({
  clave: 'precision_presupuesto', grupo: 'Comercial', nombre: 'Precisión del presupuesto (rendimientos)', permisos: ['presupuestos', 'costes', 'componer', 'proyectos'], filtros: [],
  desc: 'Para cada concepto medido en los partes: el rendimiento que se usa al presupuestar frente al real, el desvío y la dispersión. Para afinar el banco de conceptos.',
  async run() {
    const filas = (await sql(`SELECT etiqueta, concepto, unidad, fase, muestras, cantidad::float AS cantidad, horas_prev::float AS hp, horas_real::float AS hr,
        rendimiento_usado::float AS ru, rendimiento_real::float AS rr, desvio_pct::float AS d, dispersion_pct::float AS disp FROM rendimientos ORDER BY abs(COALESCE(desvio_pct, 0)) DESC`))
      .map((r) => ({ concepto: r.etiqueta || r.concepto, unidad: r.unidad, fase: r.fase, muestras: r.muestras, cantidad: r.cantidad, hp: r.hp, hr: r.hr, ru: r.ru, rr: r.rr, d: r.d, disp: r.disp }));
    return { titulo: 'Precisión del presupuesto', kpis: [['Conceptos medidos', filas.length, 'num'], ['Con desvío > 25 %', filas.filter((f) => Math.abs(f.d || 0) > 25).length, 'num']],
      tablas: [{ titulo: 'Rendimientos', cols: [{ k: 'concepto', t: 'Concepto' }, { k: 'unidad', t: 'Ud' }, { k: 'fase', t: 'Fase' }, { k: 'muestras', t: 'Muestras', tipo: 'num' }, { k: 'cantidad', t: 'Cantidad', tipo: 'num' },
        { k: 'hp', t: 'Horas previstas', tipo: 'h' }, { k: 'hr', t: 'Horas reales', tipo: 'h' }, { k: 'ru', t: 'Rend. usado', tipo: 'num' }, { k: 'rr', t: 'Rend. real', tipo: 'num' }, { k: 'd', t: 'Desvío', tipo: 'pct' }, { k: 'disp', t: 'Dispersión', tipo: 'pct' }], filas }] };
  },
});

// ===== Operaciones =====
informe({
  clave: 'parte_personas', grupo: 'Operaciones', nombre: 'Parte por persona (horas, extras y ausencias)', permisos: ['informes', 'planificar', 'vacaciones_rrhh'], filtros: ['periodo', 'persona'],
  desc: 'Horas productivas y no productivas, horas extra y ausencias de cada persona en el periodo, y en qué proyectos trabajó. Sirve para nóminas.',
  async run(u, F) {
    const p = [F.desde, F.hasta]; const fr = F.recurso_id ? ` AND r.id = ${Number(F.recurso_id)}` : '';
    const rs = await sql(`SELECT r.id, r.nombre, COALESCE(sum(g.horas) FILTER (WHERE g.tipo = 'productivo'), 0)::float AS prod, COALESCE(sum(g.horas) FILTER (WHERE g.tipo <> 'productivo'), 0)::float AS noprod,
        count(DISTINCT g.fecha)::int AS dias FROM recursos r LEFT JOIN registros g ON g.recurso_id = r.id AND g.fecha BETWEEN $1 AND $2 WHERE r.tipo = 'operario' AND r.activo${fr} GROUP BY 1, 2 ORDER BY 2`, p);
    const hx = await sql(`SELECT recurso_id, sum(horas) FILTER (WHERE estado = 'autorizada')::float AS aut, sum(horas) FILTER (WHERE estado = 'pendiente')::float AS pend FROM horas_extra WHERE fecha BETWEEN $1 AND $2 GROUP BY 1`, p);
    const au = await sql(`SELECT recurso_id, tipo, GREATEST(desde, $1::date)::text AS d, LEAST(hasta, $2::date)::text AS h FROM ausencias WHERE desde <= $2 AND hasta >= $1`, p);
    const mhx = new Map(hx.map((x) => [x.recurso_id, x]));
    const filas = rs.map((r) => {
      const a = au.filter((x) => x.recurso_id === r.id); const dd = (t) => a.filter((x) => t.includes(x.tipo)).reduce((s, x) => s + laborables(x.d, x.h), 0);
      return { nombre: r.nombre, dias: r.dias, prod: r.prod, noprod: r.noprod, total: r.prod + r.noprod, utiles: r.prod + r.noprod ? (r.prod / (r.prod + r.noprod)) * 100 : null,
        extra: mhx.get(r.id)?.aut || 0, extra_pend: mhx.get(r.id)?.pend || 0, vac: dd(['vacaciones']), baja: dd(['baja']), falta: dd(['falta']), permiso: dd(['permiso', 'formacion', 'otro']) };
    });
    const pr = await sql(`SELECT r.nombre, pr.codigo || ' ' || pr.nombre AS proyecto, sum(g.horas)::float AS h FROM registros g JOIN recursos r ON r.id = g.recurso_id
        LEFT JOIN tareas t ON t.id = g.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos pr ON pr.id = o.proyecto_id
      WHERE g.fecha BETWEEN $1 AND $2${fr} GROUP BY 1, 2 ORDER BY 1, 3 DESC`, p);
    const tot = { nombre: 'Total', ...sumar(filas, ['dias', 'prod', 'noprod', 'total', 'extra', 'extra_pend', 'vac', 'baja', 'falta', 'permiso']) };
    return { titulo: 'Parte por persona', kpis: [['Horas apuntadas', tot.total, 'h'], ['Productivas', tot.prod, 'h'], ['Horas extra', tot.extra, 'h'], ['Días de baja o falta', tot.baja + tot.falta, 'num']],
      tablas: [{ titulo: 'Personas', cols: [{ k: 'nombre', t: 'Persona' }, { k: 'dias', t: 'Días con parte', tipo: 'num' }, { k: 'prod', t: 'Productivas', tipo: 'h' }, { k: 'noprod', t: 'No productivas', tipo: 'h' },
        { k: 'total', t: 'Total', tipo: 'h' }, { k: 'utiles', t: 'Útiles', tipo: 'pct' }, { k: 'extra', t: 'Extra autorizada', tipo: 'h' }, { k: 'extra_pend', t: 'Extra pendiente', tipo: 'h' },
        { k: 'vac', t: 'Vacaciones (d)', tipo: 'num' }, { k: 'baja', t: 'Baja (d)', tipo: 'num' }, { k: 'falta', t: 'Falta (d)', tipo: 'num' }, { k: 'permiso', t: 'Permisos (d)', tipo: 'num' }], filas, total: tot },
      { titulo: 'En qué trabajó cada uno', cols: [{ k: 'nombre', t: 'Persona' }, { k: 'proyecto', t: 'Proyecto' }, { k: 'h', t: 'Horas', tipo: 'h' }], filas: pr.map((x) => ({ ...x, proyecto: x.proyecto || 'Sin proyecto' })) }] };
  },
});

informe({
  clave: 'avance_obra', grupo: 'Operaciones', nombre: 'Avance de obra (para el cliente)', permisos: ['proyectos', 'planificar', 'informes', 'certificar'], filtros: ['proyecto_req'],
  desc: 'De un proyecto: avance de cada partida, horas hechas, y las piezas (tramos, ventanas, paños) fabricadas, en obra y montadas. Para enviar al cliente con el Gantt.',
  async run(u, F) {
    if (!F.proyecto_id) throw fallo(400, 'Elige un proyecto');
    const d = await como(u, `/api/informes/proyecto/${F.proyecto_id}`);
    if (!d?.proyecto) throw fallo(404, 'Proyecto no encontrado');
    const pz = await sql(`SELECT partida_id, count(*)::int AS n, count(*) FILTER (WHERE estado IN ('soldada','tratada','en_obra','montada'))::int AS fab,
        count(*) FILTER (WHERE estado IN ('en_obra','montada'))::int AS obra, count(*) FILTER (WHERE estado = 'montada')::int AS mont,
        sum(medida) FILTER (WHERE estado = 'montada')::float AS mmont, sum(medida)::float AS mtot, max(unidad) AS ud FROM piezas WHERE proyecto_id = $1 AND activa GROUP BY 1`, [F.proyecto_id]);
    const mp = new Map(pz.map((x) => [x.partida_id, x]));
    const filas = (d.partidas || []).map((p) => { const c = p.cifras || {}; const z = mp.get(p.id);
      return { codigo: p.codigo || '', partida: p.nombre, avance: c.avance_pct ?? null, tareas: `${c.hechas ?? 0} de ${c.tareas ?? 0}`, hechas_h: c.hecho_h ?? null, prev_h: c.prev_h ?? null,
        piezas: z ? `${z.mont} de ${z.n} montadas` : '', medida: z?.mtot ? `${r2(z.mmont || 0)} de ${r2(z.mtot)} ${z.ud || ''} montados` : '', fab: z ? z.fab : null, obra: z ? z.obra : null }; });
    const t = d.total || {};
    return { titulo: `Avance de obra · ${d.proyecto.codigo} ${d.proyecto.nombre}`, subtitulo: [d.proyecto.cliente, d.proyecto.obra].filter(Boolean).join(' · '),
      kpis: [['Avance', t.avance_pct, 'pct'], ['Tareas hechas', `${t.hechas ?? 0} de ${t.tareas ?? 0}`, 'txt'], ['Horas hechas', t.hecho_h, 'h']],
      tablas: [{ titulo: 'Partidas', cols: [{ k: 'codigo', t: 'Código' }, { k: 'partida', t: 'Partida' }, { k: 'avance', t: 'Avance', tipo: 'pct' }, { k: 'tareas', t: 'Tareas' },
        { k: 'piezas', t: 'Piezas' }, { k: 'medida', t: 'Medida montada' }, { k: 'fab', t: 'Fabricadas', tipo: 'num' }, { k: 'obra', t: 'En obra', tipo: 'num' }], filas }] };
  },
});

informe({
  clave: 'plazos', grupo: 'Operaciones', nombre: 'Cumplimiento de plazos', permisos: ['planificar', 'proyectos', 'informes'], filtros: ['periodo'],
  desc: 'Las OTs con entrega en el periodo: si se terminaron a tiempo, cuántos días tarde, o si siguen abiertas.',
  async run(u, F) {
    const rows = await sql(`SELECT o.codigo, o.titulo, p.codigo AS pc, p.nombre AS pn, o.fecha_entrega::text AS entrega, max(t.hecha_en)::text AS fin, bool_and(t.estado = 'hecha') AS hecha
      FROM ordenes o JOIN proyectos p ON p.id = o.proyecto_id LEFT JOIN tareas t ON t.orden_id = o.id
      WHERE o.fecha_entrega BETWEEN $1 AND $2 GROUP BY o.id, p.id ORDER BY o.fecha_entrega`, [F.desde, F.hasta]);
    const hoy = hoyMadrid();
    const filas = rows.map((r) => { const fin = r.hecha ? dia(r.fin) : null; const ref = fin || (r.entrega < hoy ? hoy : null);
      const retraso = ref && ref > r.entrega ? Math.round((new Date(ref) - new Date(r.entrega)) / 86400000) : 0;
      return { ot: r.codigo, titulo: r.titulo, proyecto: `${r.pc} ${r.pn}`, entrega: r.entrega, fin, estado: fin ? (retraso ? 'Tarde' : 'A tiempo') : (r.entrega < hoy ? 'Abierta y vencida' : 'Abierta'), retraso: retraso || null }; });
    const term = filas.filter((f) => f.fin); const atiempo = term.filter((f) => f.estado === 'A tiempo').length;
    return { titulo: 'Cumplimiento de plazos', kpis: [['OTs con entrega', filas.length, 'num'], ['A tiempo', term.length ? (atiempo / term.length) * 100 : null, 'pct'], ['Vencidas abiertas', filas.filter((f) => f.estado === 'Abierta y vencida').length, 'num']],
      tablas: [{ titulo: 'OTs', cols: [{ k: 'ot', t: 'OT' }, { k: 'titulo', t: 'Título' }, { k: 'proyecto', t: 'Proyecto' }, { k: 'entrega', t: 'Entrega', tipo: 'fecha' }, { k: 'fin', t: 'Terminada', tipo: 'fecha' },
        { k: 'estado', t: 'Estado' }, { k: 'retraso', t: 'Días tarde', tipo: 'num' }], filas }] };
  },
});

informe({
  clave: 'incidencias', grupo: 'Operaciones', nombre: 'Incidencias del periodo', permisos: ['planificar', 'compras', 'logistica', 'proyectos'], filtros: ['periodo'],
  desc: 'Por tipo: cuántas, abiertas y días medios hasta cerrarlas; y el detalle de cada una.',
  async run(u, F) {
    const rows = await sql(`SELECT i.id, i.fecha::text AS fecha, i.tipo, i.estado, i.texto, i.resolucion, i.creado, i.resuelta_en, r.nombre AS quien
      FROM incidencias i LEFT JOIN recursos r ON r.id = i.recurso_id WHERE i.creado::date BETWEEN $1 AND $2 ORDER BY i.creado`, [F.desde, F.hasta]);
    const dias = (x) => (x.resuelta_en ? (new Date(x.resuelta_en) - new Date(x.creado)) / 86400000 : null);
    const porTipo = Object.values(rows.reduce((m, x) => { const k = x.tipo || 'otra'; (m[k] ||= { tipo: k, n: 0, abiertas: 0, d: [] }); m[k].n++; if (!x.resuelta_en) m[k].abiertas++; else m[k].d.push(dias(x)); return m; }, {}))
      .map((x) => ({ tipo: x.tipo, n: x.n, abiertas: x.abiertas, dias: x.d.length ? x.d.reduce((s, y) => s + y, 0) / x.d.length : null }));
    return { titulo: 'Incidencias del periodo', kpis: [['Incidencias', rows.length, 'num'], ['Abiertas', rows.filter((x) => !x.resuelta_en).length, 'num']],
      tablas: [{ titulo: 'Por tipo', cols: [{ k: 'tipo', t: 'Tipo' }, { k: 'n', t: 'Nº', tipo: 'num' }, { k: 'abiertas', t: 'Abiertas', tipo: 'num' }, { k: 'dias', t: 'Días hasta cerrar', tipo: 'dias' }], filas: porTipo },
        { titulo: 'Incidencias', cols: [{ k: 'fecha', t: 'Fecha', tipo: 'fecha' }, { k: 'tipo', t: 'Tipo' }, { k: 'estado', t: 'Estado' }, { k: 'quien', t: 'Quién' }, { k: 'texto', t: 'Qué pasó' }, { k: 'resolucion', t: 'Resolución' }, { k: 'dias', t: 'Días', tipo: 'dias' }],
          filas: rows.map((x) => ({ ...x, dias: dias(x) })) }] };
  },
});

// ===== Compras y Logística =====
informe({
  clave: 'compras_proveedor', grupo: 'Compras y Logística', nombre: 'Compras por proveedor', permisos: ['compras', 'costes', 'aprobar_compras'], filtros: ['periodo', 'proveedor'],
  desc: 'Para cada proveedor: lo facturado en el periodo, los descuentos conseguidos, los pedidos, el plazo real de entrega y los que llegaron tarde. Para negociar.',
  async run(u, F) {
    const p = [F.desde, F.hasta]; const fp = F.proveedor_id ? ` AND pv.id = ${Number(F.proveedor_id)}` : '';
    const g = await sql(`SELECT pv.id, COALESCE(pv.nombre, d.proveedor_nombre, 'Sin proveedor') AS nombre, count(DISTINCT d.id)::int AS docs, sum(d.base)::float AS base,
        (SELECT COALESCE(sum(l.importe_bruto - l.importe), 0) FROM documento_coste_lineas l JOIN documentos_coste d2 ON d2.id = l.documento_id
          WHERE d2.proveedor_id = pv.id AND d2.estado = 'aprobado' AND d2.fecha BETWEEN $1 AND $2 AND l.importe_bruto > l.importe)::float AS dto
      FROM documentos_coste d LEFT JOIN proveedores pv ON pv.id = d.proveedor_id
      WHERE d.estado = 'aprobado' AND d.tipo IN ('factura', 'ticket', 'abono') AND d.fecha BETWEEN $1 AND $2${fp} GROUP BY 1, 2 ORDER BY 4 DESC NULLS LAST`, p);
    const pz = await sql(`SELECT pc.proveedor_id AS id, count(DISTINCT pc.id)::int AS pedidos, avg(EXTRACT(EPOCH FROM (e.recibido_en - pc.enviado_en)) / 86400)::float AS plazo,
        count(DISTINCT pc.id) FILTER (WHERE pc.fecha_entrega IS NOT NULL AND e.recibido_en::date > pc.fecha_entrega)::int AS tarde
      FROM pedidos_compra pc LEFT JOIN pedido_compra_lineas l ON l.pedido_id = pc.id LEFT JOIN partida_escandallo e ON e.id = l.escandallo_id
      WHERE pc.enviado_en::date BETWEEN $1 AND $2 GROUP BY 1`, p);
    const m = new Map(pz.map((x) => [x.id, x]));
    const filas = g.map((x) => ({ nombre: x.nombre, docs: x.docs, base: x.base, dto: x.dto, dto_pct: x.dto && x.base ? (x.dto / (x.base + x.dto)) * 100 : null,
      pedidos: m.get(x.id)?.pedidos || 0, plazo: m.get(x.id)?.plazo ?? null, tarde: m.get(x.id)?.tarde || 0 }));
    const tot = { nombre: 'Total', ...sumar(filas, ['docs', 'base', 'dto', 'pedidos', 'tarde']) };
    return { titulo: 'Compras por proveedor', kpis: [['Comprado', tot.base, 'eur'], ['Descuentos conseguidos', tot.dto, 'eur'], ['Pedidos', tot.pedidos, 'num'], ['Llegaron tarde', tot.tarde, 'num']],
      tablas: [{ titulo: 'Proveedores', cols: [{ k: 'nombre', t: 'Proveedor' }, { k: 'docs', t: 'Facturas', tipo: 'num' }, { k: 'base', t: 'Comprado (base)', tipo: 'eur' }, { k: 'dto', t: 'Descuentos', tipo: 'eur' },
        { k: 'dto_pct', t: 'Dto. medio', tipo: 'pct' }, { k: 'pedidos', t: 'Pedidos', tipo: 'num' }, { k: 'plazo', t: 'Plazo real', tipo: 'dias' }, { k: 'tarde', t: 'Tarde', tipo: 'num' }], filas, total: tot }] };
  },
});

informe({
  clave: 'material_proyecto', grupo: 'Compras y Logística', nombre: 'Material por proyecto', permisos: ['compras', 'logistica', 'escandallo', 'costes'], filtros: ['proyecto'],
  desc: 'El material de cada partida: lo previsto en el escandallo, si está pedido y recibido, y lo facturado de material imputado a la partida.',
  async run(u, F) {
    const fp = F.proyecto_id ? 'AND pr.id = $1' : "AND pr.estado = 'activo'"; const pa = F.proyecto_id ? [F.proyecto_id] : [];
    const rows = await sql(`SELECT pr.codigo AS pc, pr.nombre AS pn, pa.id AS partida_id, COALESCE(pa.codigo || ' ', '') || pa.nombre AS partida, e.descripcion, e.cantidad::float AS cantidad, e.unidad,
        e.stock, e.pedido_en::text AS pedido, e.recibido_en::text AS recibido, e.fecha_prevista::text AS prevista, pv.nombre AS proveedor
      FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id JOIN proyectos pr ON pr.id = pa.proyecto_id LEFT JOIN proveedores pv ON pv.id = e.proveedor_id
      WHERE NOT COALESCE(e.baja_presupuesto, FALSE) ${fp} ORDER BY pr.codigo, pa.orden, e.orden`, pa);
    const fac = await sql(`SELECT i.partida_id, sum(i.importe)::float AS v FROM documento_coste_imputaciones i JOIN documentos_coste d ON d.id = i.documento_id
      WHERE i.tipo_coste = 'material' AND d.estado = 'aprobado' AND i.partida_id IS NOT NULL GROUP BY 1`);
    const mf = new Map(fac.map((x) => [x.partida_id, x.v]));
    const porPartida = Object.values(rows.reduce((m, r) => { const k = r.partida_id; (m[k] ||= { proyecto: `${r.pc} ${r.pn}`, partida: r.partida, lineas: 0, pedidas: 0, recibidas: 0, facturado: mf.get(k) || 0 });
      m[k].lineas++; if (r.pedido || r.stock) m[k].pedidas++; if (r.recibido) m[k].recibidas++; return m; }, {}));
    const filas = rows.map((r) => ({ proyecto: r.pc, partida: r.partida, material: r.descripcion, cantidad: r.cantidad, unidad: r.unidad, proveedor: r.proveedor || '',
      estado: r.recibido ? 'Recibido' : r.pedido ? 'Pedido' : r.stock ? 'De stock' : 'Por pedir', pedido: dia(r.pedido), prevista: dia(r.prevista), recibido: dia(r.recibido) }));
    return { titulo: 'Material por proyecto', kpis: [['Líneas de material', filas.length, 'num'], ['Por pedir', filas.filter((f) => f.estado === 'Por pedir').length, 'num'], ['Recibidas', filas.filter((f) => f.estado === 'Recibido').length, 'num']],
      tablas: [{ titulo: 'Por partida', cols: [{ k: 'proyecto', t: 'Proyecto' }, { k: 'partida', t: 'Partida' }, { k: 'lineas', t: 'Líneas', tipo: 'num' }, { k: 'pedidas', t: 'Pedidas o de stock', tipo: 'num' },
        { k: 'recibidas', t: 'Recibidas', tipo: 'num' }, { k: 'facturado', t: 'Facturado material', tipo: 'eur' }], filas: porPartida },
      { titulo: 'Material', cols: [{ k: 'proyecto', t: 'Proyecto' }, { k: 'partida', t: 'Partida' }, { k: 'material', t: 'Material' }, { k: 'cantidad', t: 'Cantidad', tipo: 'num' }, { k: 'unidad', t: 'Ud' },
        { k: 'proveedor', t: 'Proveedor' }, { k: 'estado', t: 'Estado' }, { k: 'pedido', t: 'Pedido', tipo: 'fecha' }, { k: 'prevista', t: 'Llega', tipo: 'fecha' }, { k: 'recibido', t: 'Recibido', tipo: 'fecha' }], filas }] };
  },
});

informe({
  clave: 'inventario', grupo: 'Compras y Logística', nombre: 'Inventario valorado', permisos: ['logistica', 'compras', 'costes', 'escandallo', 'planificar'], filtros: [],
  desc: 'Stock por artículo con su valor (precio medio ponderado), para el cierre contable.',
  async run(u) {
    const d = await como(u, '/api/inventario/valoracion');
    if (!d) throw fallo(403, 'Sin acceso al inventario');
    const filas = (d.filas || []).map((f) => ({ articulo: f.nombre || f.articulo || f.descripcion, categoria: f.categoria || f.familia || '', cantidad: f.cantidad ?? f.stock, unidad: f.unidad, precio: f.precio ?? f.pmp, valor: f.valor ?? f.importe }));
    return { titulo: 'Inventario valorado', kpis: [['Valor del almacén', d.total, 'eur'], ['Artículos', d.articulos, 'num'], ['Sin precio', d.sin_precio, 'num']],
      tablas: [{ titulo: 'Stock', cols: [{ k: 'articulo', t: 'Artículo' }, { k: 'categoria', t: 'Categoría' }, { k: 'cantidad', t: 'Cantidad', tipo: 'num' }, { k: 'unidad', t: 'Ud' }, { k: 'precio', t: 'Precio medio', tipo: 'eur' }, { k: 'valor', t: 'Valor', tipo: 'eur' }],
        filas, total: { articulo: 'Total', valor: d.total } }] };
  },
});

// ===== RRHH y Documentación =====
informe({
  clave: 'vacaciones', grupo: 'RRHH y Documentación', nombre: 'Vacaciones y absentismo', permisos: ['vacaciones_rrhh', 'vacaciones_ops', 'recursos'], filtros: ['anio'],
  desc: 'Por persona: días de vacaciones del año, disfrutados, pedidos sin aprobar y saldo; y días de baja y faltas.',
  async run(u, F) {
    const a = F.anio || Number(hoyMadrid().slice(0, 4)); const d0 = `${a}-01-01`; const d1 = `${a}-12-31`;
    const rs = await sql(`SELECT r.id, r.nombre, COALESCE(r.dias_vacaciones, 22)::float AS total,
        COALESCE((SELECT sum(s.dias) FROM solicitudes_vacaciones s WHERE s.recurso_id = r.id AND s.estado = 'aprobada' AND s.desde BETWEEN $1 AND $2), 0)::float AS aprob,
        COALESCE((SELECT sum(s.dias) FROM solicitudes_vacaciones s WHERE s.recurso_id = r.id AND s.estado IN ('pendiente_ops','pendiente_rrhh') AND s.desde BETWEEN $1 AND $2), 0)::float AS pend
      FROM recursos r WHERE r.tipo = 'operario' AND r.activo ORDER BY r.nombre`, [d0, d1]);
    const au = await sql(`SELECT recurso_id, tipo, GREATEST(desde, $1::date)::text AS d, LEAST(hasta, $2::date)::text AS h FROM ausencias WHERE tipo IN ('baja','falta') AND desde <= $2 AND hasta >= $1`, [d0, d1]);
    const filas = rs.map((r) => { const x = au.filter((y) => y.recurso_id === r.id); const n = (t) => x.filter((y) => y.tipo === t).reduce((s, y) => s + laborables(y.d, y.h), 0);
      return { nombre: r.nombre, total: r.total, aprob: r.aprob, pend: r.pend, saldo: r.total - r.aprob, baja: n('baja'), falta: n('falta') }; });
    const tot = { nombre: 'Total', ...sumar(filas, ['total', 'aprob', 'pend', 'saldo', 'baja', 'falta']) };
    const lab = laborables(d0, a === Number(hoyMadrid().slice(0, 4)) ? hoyMadrid() : d1);
    return { titulo: `Vacaciones y absentismo ${a}`, kpis: [['Días por disfrutar', tot.saldo, 'num'], ['Pedidos sin aprobar', tot.pend, 'num'], ['Absentismo', filas.length && lab ? ((tot.baja + tot.falta) / (filas.length * lab)) * 100 : null, 'pct']],
      tablas: [{ titulo: 'Personas', cols: [{ k: 'nombre', t: 'Persona' }, { k: 'total', t: 'Días del año', tipo: 'num' }, { k: 'aprob', t: 'Aprobados', tipo: 'num' }, { k: 'pend', t: 'Pedidos sin aprobar', tipo: 'num' },
        { k: 'saldo', t: 'Quedan', tipo: 'num' }, { k: 'baja', t: 'Días de baja', tipo: 'num' }, { k: 'falta', t: 'Faltas', tipo: 'num' }], filas, total: tot }] };
  },
});

informe({
  clave: 'documentacion', grupo: 'RRHH y Documentación', nombre: 'Estado documental (CAE)', permisos: ['documentos'], filtros: [],
  desc: 'Qué falta, qué ha caducado y qué vence pronto de la empresa, los operarios, las máquinas y las subcontratas. Para presentarlo a un cliente o una obra.',
  async run(u) {
    const d = await como(u, '/api/documentos/panel');
    if (!d?.items) throw fallo(403, 'Sin acceso a la documentación');
    const SIT = { falta: 'Falta', caducado: 'Caducado', por_vencer: 'Vence pronto', sin_fecha: 'Sin fecha', revisar: 'Por revisar', ok: 'Al día' };
    const filas = d.items.map((x) => ({ ambito: x.ambito, dueno: x.dueno, tipo: x.tipo, situacion: SIT[x.situacion] || x.situacion, vence: dia(x.vence) }));
    const t = d.totales || {};
    return { titulo: 'Estado documental', kpis: [['Faltan', t.falta, 'num'], ['Caducados', t.caducado, 'num'], ['Vencen pronto', t.por_vencer, 'num'], ['Por revisar', t.revisar, 'num']],
      tablas: [{ titulo: 'Documentos con algo pendiente', cols: [{ k: 'ambito', t: 'De' }, { k: 'dueno', t: 'Quién' }, { k: 'tipo', t: 'Documento' }, { k: 'situacion', t: 'Situación' }, { k: 'vence', t: 'Vence', tipo: 'fecha' }], filas }] };
  },
});

/* ---------- filtros ---------- */
function leerFiltros(q) {
  const hoy = hoyMadrid();
  const F = { desde: FECHA.test(q.desde || '') ? q.desde : `${hoy.slice(0, 7)}-01`, hasta: FECHA.test(q.hasta || '') ? q.hasta : hoy };
  if (F.hasta < F.desde) [F.desde, F.hasta] = [F.hasta, F.desde];
  if (Number(q.proyecto_id)) F.proyecto_id = Number(q.proyecto_id);
  if (Number(q.proveedor_id)) F.proveedor_id = Number(q.proveedor_id);
  if (Number(q.recurso_id)) F.recurso_id = Number(q.recurso_id);
  if (Number(q.anio) >= 2000 && Number(q.anio) <= 2100) F.anio = Number(q.anio);
  if (q.cliente) F.cliente = String(q.cliente).slice(0, 80);
  if (['activo', 'cerrado', 'todos'].includes(q.estado_proyecto)) F.estado_proyecto = q.estado_proyecto;
  return F;
}
const puede = (u, inf) => tiene(u, ...inf.permisos) || auth.tiene(u, 'usuarios');

/* ---------- formatos ---------- */
function fmt(v, tipo) {
  if (v == null || v === '') return '';
  if (tipo === 'eur') return `${(Math.round(Number(v) * 100) / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
  if (tipo === 'pct') return `${(Math.round(Number(v) * 10) / 10).toLocaleString('es-ES')} %`;
  if (tipo === 'h') return `${(Math.round(Number(v) * 10) / 10).toLocaleString('es-ES')} h`;
  if (tipo === 'dias') return `${(Math.round(Number(v) * 10) / 10).toLocaleString('es-ES')} d`;
  if (tipo === 'num') return typeof v === 'number' ? (Math.round(v * 100) / 100).toLocaleString('es-ES') : String(v);
  if (tipo === 'fecha') return new Date(`${dia(v)}T12:00:00Z`).toLocaleDateString('es-ES');
  return String(v);
}
const textoFiltros = (inf, F) => [inf.filtros.some((f) => f === 'periodo') ? `Del ${fmt(F.desde, 'fecha')} al ${fmt(F.hasta, 'fecha')}` : null, F.anio ? `Año ${F.anio}` : null,
  F.cliente ? `Cliente: ${F.cliente}` : null, F.estado_proyecto && F.estado_proyecto !== 'todos' ? `Proyectos: ${F.estado_proyecto}s` : null].filter(Boolean).join(' · ');

async function excel(inf, r, F) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook(); wb.creator = 'Planéalo';
  const ws0 = wb.addWorksheet('Resumen');
  ws0.addRow([r.titulo]).font = { bold: true, size: 14 };
  if (r.subtitulo) ws0.addRow([r.subtitulo]);
  const tf = textoFiltros(inf, F); if (tf) ws0.addRow([tf]);
  ws0.addRow([`Generado el ${new Date().toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}`]);
  ws0.addRow([]);
  for (const [t, v, tipo] of r.kpis || []) ws0.addRow([t, typeof v === 'number' ? Math.round(v * 100) / 100 : v, tipo === 'eur' ? '€' : tipo === 'pct' ? '%' : tipo === 'h' ? 'h' : '']);
  ws0.getColumn(1).width = 34; ws0.getColumn(2).width = 18;
  const NUM = { eur: '#,##0.00 "€"', pct: '0.0 "%"', h: '0.0 "h"', dias: '0.0', num: '#,##0.##' };
  for (const t of r.tablas || []) {
    const ws = wb.addWorksheet(String(t.titulo).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    ws.addRow(t.cols.map((c) => c.t)).font = { bold: true };
    for (const f of t.filas) ws.addRow(t.cols.map((c) => { const v = f[c.k]; if (v == null || v === '') return null; if (c.tipo === 'fecha') return new Date(`${dia(v)}T12:00:00Z`); return NUM[c.tipo] && typeof v === 'number' ? Math.round(v * 100) / 100 : v; }));
    if (t.total) { const row = ws.addRow(t.cols.map((c) => { const v = t.total[c.k]; return v == null ? null : NUM[c.tipo] && typeof v === 'number' ? Math.round(v * 100) / 100 : v; })); row.font = { bold: true }; }
    t.cols.forEach((c, i) => { const col = ws.getColumn(i + 1); col.width = Math.min(48, Math.max(10, c.t.length + 2, ...t.filas.slice(0, 200).map((f) => String(f[c.k] ?? '').length + 1))); if (NUM[c.tipo]) col.numFmt = NUM[c.tipo]; if (c.tipo === 'fecha') col.numFmt = 'dd/mm/yyyy'; });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.cols.length } };
  }
  return wb.xlsx.writeBuffer();
}

async function pdf(inf, r, F) {
  const PDFDocument = require('pdfkit');
  const U = require('./presupuestos-pdf').util; const L = U.latin;
  const aj = await require('./compras').ajustes(); const E = U.empresa(aj);
  const logo = await U.logoDe(E).catch(() => null);
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, bufferPages: true, info: { Title: r.titulo, Producer: 'Planéalo' } });
  const trozos = []; doc.on('data', (b) => trozos.push(b)); const fin = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(trozos))));
  const x0 = 28; const W = doc.page.width - 56; const BAJO = doc.page.height - 40;
  let y = U.cabecera(doc, E, x0, W, { logo });
  doc.font('Helvetica-Bold').fontSize(14).fillColor(U.C.osc).text(L(r.titulo), x0, y, { width: W }); y = doc.y + 2;
  const sub = [r.subtitulo, textoFiltros(inf, F), `Generado el ${new Date().toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' })}`].filter(Boolean).join(' · ');
  doc.font('Helvetica').fontSize(9).fillColor('#555').text(L(sub), x0, y, { width: W }); y = doc.y + 10;
  // cifras clave
  const ks = r.kpis || [];
  if (ks.length) {
    const kw = W / ks.length;
    ks.forEach(([t, v, tipo], i) => {
      doc.roundedRect(x0 + i * kw + 2, y, kw - 4, 40, 4).strokeColor('#d0d0d0').stroke();
      doc.font('Helvetica').fontSize(8).fillColor('#666').text(L(t), x0 + i * kw + 9, y + 6, { width: kw - 18 });
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#111').text(L(tipo === 'txt' ? String(v ?? '') : fmt(v, tipo) || '—'), x0 + i * kw + 9, y + 19, { width: kw - 18 });
    });
    y += 52;
  }
  for (const t of r.tablas || []) {
    if (y > BAJO - 60) { doc.addPage(); y = 36; }
    doc.font('Helvetica-Bold').fontSize(11).fillColor(U.C.osc).text(L(t.titulo), x0, y); y = doc.y + 4;
    // anchos: números estrechos, textos el resto
    const CORTOS = ['codigo', 'estado', 'ot', 'unidad', 'ambito', 'fase'];
    const pesos = t.cols.map((c) => (['eur'].includes(c.tipo) ? 1.15 : ['pct', 'h', 'num', 'dias'].includes(c.tipo) ? 0.85 : c.tipo === 'fecha' ? 0.9 : CORTOS.includes(c.k) ? 0.9 : 1.8));
    const sp = pesos.reduce((s, p) => s + p, 0); const ws = pesos.map((p) => (p / sp) * W);
    const fs = t.cols.length > 12 ? 6.6 : t.cols.length > 9 ? 7.4 : 8.2;
    const cab = () => {
      const alto = Math.max(16, ...t.cols.map((c, i) => doc.font('Helvetica-Bold').fontSize(fs).heightOfString(L(c.t), { width: ws[i] - 6 }) + 7));
      doc.rect(x0, y, W, alto).fill('#eef1f4');
      let x = x0; t.cols.forEach((c, i) => { doc.font('Helvetica-Bold').fontSize(fs).fillColor('#333').text(L(c.t), x + 3, y + 4, { width: ws[i] - 6, align: c.tipo && c.tipo !== 'txt' && c.tipo !== 'fecha' ? 'right' : 'left' }); x += ws[i]; });
      y += alto + 1;
    };
    cab();
    const fila = (f, negrita) => {
      const txts = t.cols.map((c) => L(fmt(f[c.k], c.tipo)));
      const alto = Math.max(12, ...txts.map((s, i) => doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).heightOfString(s, { width: ws[i] - 6 }) + 4));
      if (y + alto > BAJO) { doc.addPage(); y = 36; cab(); }
      let x = x0; t.cols.forEach((c, i) => { doc.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).fillColor('#111').text(txts[i], x + 3, y + 2, { width: ws[i] - 6, align: c.tipo && c.tipo !== 'txt' && c.tipo !== 'fecha' ? 'right' : 'left' }); x += ws[i]; });
      y += alto; doc.moveTo(x0, y).lineTo(x0 + W, y).strokeColor('#e3e3e3').lineWidth(0.5).stroke();
    };
    if (!t.filas.length) { doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#777').text(L('Sin datos en este periodo.'), x0, y + 2); y = doc.y + 6; }
    for (const f of t.filas) fila(f, false);
    if (t.total) fila(t.total, true);
    y += 12;
  }
  U.pies(doc, E, x0, W, r.titulo, true);
  doc.end();
  return fin;
}

/* ---------- rutas ---------- */
function montar(app, asyncH) {
  app.get('/api/gestor-informes', asyncH(async (req, res) => {
    res.json({ informes: I.filter((x) => puede(req.usuario, x)).map(({ clave, grupo, nombre, desc, filtros }) => ({ clave, grupo, nombre, desc, filtros })) });
  }));
  app.get('/api/gestor-informes/:clave', asyncH(async (req, res) => {
    const inf = I.find((x) => x.clave === req.params.clave);
    if (!inf) throw fallo(404, 'Ese informe no existe');
    if (!puede(req.usuario, inf)) throw fallo(403, 'No tienes permiso para este informe');
    const F = leerFiltros(req.query || {});
    const r = await inf.run(req.usuario, F);
    const nombre = `${inf.clave}-${F.desde || ''}${inf.filtros.includes('periodo') ? `_${F.hasta}` : ''}`.replace(/[^\w.-]+/g, '_');
    if (req.query.formato === 'xlsx') {
      const b = await excel(inf, r, F);
      res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${nombre}.xlsx"` });
      return res.send(Buffer.from(b));
    }
    if (req.query.formato === 'pdf') {
      const b = await pdf(inf, r, F);
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${nombre}.pdf"` });
      return res.send(b);
    }
    res.json({ ...r, filtros_txt: textoFiltros(inf, F), filtros: F });
  }));
}

module.exports = { montar, INFORMES: I };
