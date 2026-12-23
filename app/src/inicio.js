// ⌂ Inicio en el ordenador: Launchpad (las apps de cada rol, que cada uno ajusta) y un dashboard por rol
// (Dirección, Comercial, Operaciones, Compras). Las cifras salen de las MISMAS rutas de la API que usan las pantallas,
// llamadas en nombre de la persona: lo que no puede ver no sale (esa tarjeta simplemente no aparece).
//  · ajustes.clave = 'inicio_apps' → { por_rol: { <rol>: [href, …] } }   (lo fija quien gestiona usuarios)
//  · usuarios.inicio_apps → [href, …] o NULL (lo del rol)                    (cada persona, encima)
const { query } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const hoyMadrid = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (f, n) => { const d = new Date(`${f}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const lunes = (f) => { const d = new Date(`${f}T12:00:00Z`); return masDias(f, -((d.getUTCDay() + 6) % 7)); };
const dia = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const eur = (n) => `${Math.round(Number(n) || 0).toLocaleString('es-ES')} €`;
const pct = (n) => `${(Math.round((Number(n) || 0) * 10) / 10).toLocaleString('es-ES')} %`;
const pl = (n, s, p) => `${n} ${n === 1 ? s : p}`;
const sql = async (t, p = []) => { try { return (await query(t, p)).rows; } catch (e) { console.warn('inicio:', e.message); return []; } };
const ultMeses = (hoy, n = 6) => { const out = []; const d0 = new Date(`${hoy.slice(0, 7)}-01T12:00:00Z`); for (let i = n - 1; i >= 0; i--) { const d = new Date(d0); d.setUTCMonth(d.getUTCMonth() - i); out.push(d.toISOString().slice(0, 7)); } return out; };
const laborables = (desde, hasta) => { let n = 0; for (let f = desde; f <= hasta; f = masDias(f, 1)) { const w = new Date(`${f}T12:00:00Z`).getUTCDay(); if (w && w !== 6) n++; } return n; };
const r1 = (x) => Math.round(x * 10) / 10;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Paneles y quién los ve
const PANELES = {
  tecnico: { nombre: 'Técnico', ve: (u) => ['escandallo', 'componer'].some((k) => auth.tiene(u, k)) },
  encargado: { nombre: 'Encargado', ve: (u) => auth.tiene(u, 'asignar_equipo') && !auth.tiene(u, 'planificar') },
  rrhh: { nombre: 'RRHH', ve: (u) => ['rrhh', 'vacaciones_rrhh', 'documentos', 'vacaciones_ops'].some((k) => auth.tiene(u, k)) },
  direccion: { nombre: 'Dirección', ve: (u) => ['costes', 'certificar', 'aprobar_compras'].some((k) => auth.tiene(u, k)) },
  comercial: { nombre: 'Comercial', ve: (u) => auth.tiene(u, 'presupuestos') || auth.tiene(u, 'costes') },
  operaciones: { nombre: 'Operaciones', ve: (u) => auth.tiene(u, 'planificar') || auth.tiene(u, 'proyectos') },
  compras: { nombre: 'Compras', ve: (u) => ['compras', 'logistica', 'aprobar_compras'].some((k) => auth.tiene(u, k)) },
};
// el panel que sale primero según el rol principal
const PANEL_DE_ROL = { direccion: 'direccion', admin: 'direccion', comercial: 'comercial', tecnico: 'tecnico', operaciones: 'operaciones',
  planificador: 'operaciones', encargado: 'encargado', compras: 'compras', logistica: 'compras', rrhh: 'rrhh' };
const ORDEN_PANELES = ['direccion', 'comercial', 'operaciones', 'compras', 'tecnico', 'encargado', 'rrhh'];

// Apps por defecto de cada rol (si no lo has fijado en Ajustes › Inicio por rol)
const APPS_DEF = {
  direccion: ['/estado.html', '/costes.html', '/certificaciones.html', '/presupuestos2.html?vista=leads', '/presupuestos2.html', '/', '/gantt.html', '/contabilidad.html', '/gestor-informes.html', '/mejoras.html'],
  admin: ['/estado.html', '/', '/gantt.html', '/presupuestos2.html', '/proyectos.html', '/compras.html', '/costes.html', '/recursos.html', '/mejoras.html'],
  comercial: ['/presupuestos2.html?vista=leads', '/presupuestos2.html', '/clientes.html', '/buzon.html', '/rendimientos.html', '/tarifas.html', '/precios.html', '/obras.html'],
  tecnico: ['/presupuestos2.html', '/compositor.html', '/proyectos.html', '/obras.html', '/precios.html', '/tarifas.html', '/estado.html'],
  operaciones: ['/', '/gantt.html', '/parte.html', '/bandeja.html', '/incidencias.html', '/estado.html', '/capacidades.html', '/recursos.html?tipo=calendario', '/recursos.html'],
  planificador: ['/', '/gantt.html', '/parte.html', '/bandeja.html', '/incidencias.html', '/estado.html', '/capacidades.html'],
  encargado: ['/', '/parte.html', '/obras.html', '/incidencias.html'],
  compras: ['/compras.html', '/compras.html?vista=locales', '/compras.html?vista=proveedores', '/compras.html?vista=transportes', '/logistica.html', '/inventario.html', '/precios.html', '/compras.html?vista=costes'],
  logistica: ['/logistica.html', '/inventario.html', '/compras.html?vista=transportes', '/compras.html', '/compras.html?vista=proveedores'],
  rrhh: ['/personas.html', '/comunicados.html', '/seleccion.html', '/recursos.html?tipo=calendario', '/documentacion.html', '/gestor-informes.html'],
  consulta: ['/estado.html', '/', '/gantt.html', '/proyectos.html', '/obras.html'],
};

async function porRol() {
  const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'inicio_apps'`);
  let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
  return { ...APPS_DEF, ...(v.por_rol || {}) };
}
const listaHrefs = (l) => (Array.isArray(l) ? [...new Set(l.map((x) => String(x).slice(0, 120)).filter((x) => /^\/(?!\/)/.test(x)))].slice(0, 40) : null);

/* ---------- datos de los paneles: las rutas de la API, como la persona ---------- */
async function como(u, ruta) {
  const ia = require('./ia');
  try { return await ia.getComo(u, ruta); } catch { return null; }   // sin permiso o sin datos: esa parte no sale
}

async function panelDireccion(u) {
  const hoy = hoyMadrid(); const anio = hoy.slice(0, 4);
  const [cos, cob, p2, pen] = await Promise.all([como(u, '/api/costes/proyectos'), como(u, '/api/certificaciones/cobros'), como(u, '/api/p2/presupuestos'), como(u, '/api/pendientes')]);
  const kpis = []; const graficos = []; const atencion = [];
  if (cos?.proyectos) {
    const act = cos.proyectos.filter((p) => p.estado === 'activo');
    const conPvp = act.filter((p) => Number(p.cifras?.pvp) > 0);
    // margen: solo los que tienen coste previsto (sin él saldría un 100 % que no es verdad)
    const conMargen = conPvp.filter((p) => Number(p.cifras?.prevision) > 0 && p.cifras.margen_prev != null && !p.ventas?.faltan);   // y con todos sus precios y costes puestos
    const cartera = conPvp.reduce((s, p) => s + Math.max(0, p.cifras.pvp - (p.cifras.facturado || 0)), 0);
    kpis.push({ titulo: 'Cartera por ejecutar', valor: eur(cartera), sub: `${pl(act.length, 'proyecto activo', 'proyectos activos')}${act.length > conPvp.length ? ` · ${act.length - conPvp.length} sin importe` : ''}`, href: '/costes.html' });
    const venta = conMargen.reduce((s, p) => s + p.cifras.pvp, 0);
    const coste = conMargen.reduce((s, p) => s + (p.cifras.prevision || 0), 0);
    if (venta > 0) kpis.push({ titulo: 'Margen previsto', valor: pct(((venta - coste) / venta) * 100), sub: `sobre ${eur(venta)} de venta${conPvp.length > conMargen.length ? ` · ${conPvp.length - conMargen.length} sin todos los costes o precios` : ''}`, tono: (venta - coste) / venta < 0.15 ? 'mal' : null, href: '/costes.html' });
    const mg = conMargen.map((p) => ({ nombre: p.nombre || p.codigo, v: Math.round(((p.cifras.pvp - (p.cifras.prevision || 0)) / p.cifras.pvp) * 1000) / 10, pvp: p.cifras.pvp }))
      .sort((a, b) => b.pvp - a.pvp).slice(0, 6);
    if (mg.length) graficos.push({ tipo: 'barras', titulo: 'Margen previsto por proyecto (los mayores)', unidad: ' %', href: '/costes.html',
      filas: mg.map((m) => ({ nombre: m.nombre, v: m.v, tono: m.v < 10 ? 'mal' : m.v < 18 ? 'justo' : null })) });
    for (const p of act.filter((x) => Number(x.cifras?.desvio_pct) > 10).slice(0, 2)) {
      atencion.push({ ic: '📉', texto: `${p.codigo} ${p.nombre} se desvía`, sub: `+${pct(p.cifras.desvio_pct)} sobre lo previsto`, href: `/costes.html?id=${p.id}`, accion: 'Ver' });
    }
  }
  if (cob?.certificaciones) {
    const fact = cob.certificaciones.filter((c) => c.estado === 'facturada');
    const venc = fact.filter((c) => c.vence && dia(c.vence) < hoy);
    kpis.push({ titulo: 'Facturado sin cobrar', valor: eur(fact.reduce((s, c) => s + (c.total || 0), 0)), sub: `${pl(fact.length, 'factura', 'facturas')}${venc.length ? ` · ${venc.length} vencida${venc.length === 1 ? '' : 's'}` : ''}`, tono: venc.length ? 'mal' : null, href: '/certificaciones.html' });
    for (const c of venc.slice(0, 2)) atencion.push({ ic: '⏳', texto: `Cobro vencido · ${eur(c.total)}`, sub: `${c.codigo} · ${c.proyecto_nombre || c.proyecto_codigo} · venció el ${new Date(dia(c.vence)).toLocaleDateString('es-ES')}`, href: '/certificaciones.html', accion: 'Ver' });
    const aprob = cob.certificaciones.filter((c) => c.estado === 'aprobada');
    if (aprob.length) atencion.push({ ic: '🧾', texto: `${pl(aprob.length, 'certificación aprobada', 'certificaciones aprobadas')} sin facturar`, sub: eur(aprob.reduce((s, c) => s + (c.base || 0), 0)), href: '/certificaciones.html', accion: 'Ver' });
    // últimos 6 meses: certificado (aprobado) y cobrado
    const meses = []; const d0 = new Date(`${hoy.slice(0, 7)}-01T12:00:00Z`);
    for (let i = 5; i >= 0; i--) { const d = new Date(d0); d.setUTCMonth(d.getUTCMonth() - i); meses.push(d.toISOString().slice(0, 7)); }
    const suma = (campo, fecha) => meses.map((m) => Math.round(cob.certificaciones.filter((c) => dia(c[fecha])?.startsWith(m)).reduce((s, c) => s + (c[campo] || 0), 0)));
    const cert = suma('base', 'aprobada_en'); const cobr = suma('total', 'cobrada_en');
    if (cert.some(Boolean) || cobr.some(Boolean)) graficos.unshift({ tipo: 'columnas', titulo: 'Certificado y cobrado por mes', href: '/certificaciones.html', meses: meses.map((m) => MESES[Number(m.slice(5)) - 1]),
      series: [{ nombre: 'Certificado (base)', v: cert }, { nombre: 'Cobrado', v: cobr }], unidad: '€' });
  }
  if (Array.isArray(p2)) {
    const delAnio = p2.filter((p) => String(p.anio || dia(p.creado)?.slice(0, 4)) === anio);
    const gan = delAnio.filter((p) => p.estado === 'aceptado').length; const per = delAnio.filter((p) => ['perdido', 'rechazado'].includes(p.estado)).length;
    if (gan + per) kpis.push({ titulo: `Presupuestos ${anio}`, valor: `${Math.round((gan / (gan + per)) * 100)} % aceptados`, sub: `${gan} ganados · ${per} perdidos`, href: '/presupuestos2.html' });
  }
  // margen real de lo cerrado este año, y desvío de horas de lo activo
  if (cos?.proyectos) {
    const cerr = cos.proyectos.filter((p) => p.estado === 'cerrado' && Number(p.cifras?.pvp) > 0 && Number(p.cifras?.real) > 0);
    if (cerr.length) {
      const v = cerr.reduce((s, p) => s + p.cifras.pvp, 0); const c = cerr.reduce((s, p) => s + p.cifras.real, 0);
      const pres = cerr.filter((p) => Number(p.cifras.presup) > 0); const vp = pres.reduce((s, p) => s + p.cifras.pvp, 0); const cp = pres.reduce((s, p) => s + p.cifras.presup, 0);
      kpis.push({ titulo: 'Margen real (cerrados)', valor: pct(((v - c) / v) * 100), sub: `${pl(cerr.length, 'proyecto', 'proyectos')}${vp ? ` · presupuestado ${pct(((vp - cp) / vp) * 100)}` : ''}`, tono: (v - c) / v < 0.1 ? 'mal' : null, href: '/costes.html' });
    }
    const desv = cos.proyectos.filter((p) => p.estado === 'activo' && Number(p.cifras?.horas_presup) > 0 && Number(p.cifras?.horas_real) > 0)
      .map((p) => ({ nombre: p.nombre || p.codigo, v: Math.round(((p.cifras.horas_real - p.cifras.horas_presup) / p.cifras.horas_presup) * 100) }))
      .sort((a, b) => b.v - a.v).slice(0, 5);
    if (desv.length) graficos.push({ tipo: 'barras', titulo: 'Horas reales sobre las presupuestadas (activos)', unidad: ' %', href: '/costes.html',
      filas: desv.map((d) => ({ nombre: d.nombre, v: d.v, tono: d.v > 20 ? 'mal' : d.v > 0 ? 'justo' : null })) });
  }
  if (cob?.certificaciones) {
    // días de cobro (de la factura al cobro) y previsión de cobros por vencimiento
    const cobr = cob.certificaciones.filter((c) => c.estado === 'cobrada' && c.factura_fecha && c.cobrada_en);
    if (cobr.length) {
      const dias = cobr.map((c) => (new Date(dia(c.cobrada_en)) - new Date(dia(c.factura_fecha))) / 86400000);
      kpis.push({ titulo: 'Días medios de cobro', valor: `${Math.round(dias.reduce((s, x) => s + x, 0) / dias.length)} días`, sub: `de la factura al cobro · ${pl(cobr.length, 'cobro', 'cobros')} del último año`, href: '/certificaciones.html' });
    }
    const fact = cob.certificaciones.filter((c) => c.estado === 'facturada');
    if (fact.length) {
      const tramo = (a, b) => Math.round(fact.filter((c) => { const v = dia(c.vence) || hoy; return v >= a && v <= b; }).reduce((s, c) => s + (c.total || 0), 0));
      graficos.push({ tipo: 'barras', titulo: 'Previsión de cobros', unidad: ' €', href: '/certificaciones.html', filas: [
        { nombre: 'Vencido', v: Math.round(fact.filter((c) => c.vence && dia(c.vence) < hoy).reduce((s, c) => s + (c.total || 0), 0)), tono: 'mal' },
        { nombre: 'Próximos 30 días', v: tramo(hoy, masDias(hoy, 30)) }, { nombre: '31 a 60 días', v: tramo(masDias(hoy, 31), masDias(hoy, 60)) },
        { nombre: '61 a 90 días', v: tramo(masDias(hoy, 61), masDias(hoy, 90)) }] });
    }
  }
  // venta aceptada por mes, este año y el anterior
  if (auth.tiene(u, 'presupuestos') || auth.tiene(u, 'costes')) {
    const meses = ultMeses(hoy, 6);
    const rows = await sql(`SELECT to_char(decidido_en AT TIME ZONE 'Europe/Madrid', 'YYYY-MM') AS m, sum(COALESCE(venta_cache, 0))::float AS v FROM p2_presupuestos
      WHERE estado = 'aceptado' AND decidido_en > now() - interval '19 months' AND oculto_en IS NULL GROUP BY 1`);
    const de = (m) => Math.round(rows.find((r) => r.m === m)?.v || 0);
    const ant = (m) => `${Number(m.slice(0, 4)) - 1}${m.slice(4)}`;
    const este = meses.map(de); const pasado = meses.map((m) => de(ant(m)));
    if (este.some(Boolean) || pasado.some(Boolean)) graficos.push({ tipo: 'columnas', titulo: 'Venta aceptada por mes', href: '/presupuestos2.html', unidad: '€', meses: meses.map((m) => MESES[Number(m.slice(5)) - 1]),
      series: [{ nombre: 'Este año', v: este }, { nombre: 'Año anterior', v: pasado }] });
  }
  if (pen?.pedidos_aprobar) atencion.unshift({ ic: '🛒', texto: `${pl(pen.pedidos_aprobar, 'pedido de compra', 'pedidos de compra')} por aprobar`, sub: 'Pasan del límite de compras', href: '/compras.html', accion: 'Aprobar' });
  return { kpis, graficos, atencion, titulo_atencion: 'Necesita tu decisión' };
}

async function panelComercial(u) {
  const hoy = hoyMadrid(); const lun = lunes(hoy); const mes = hoy.slice(0, 7); const anio = hoy.slice(0, 4);
  const [ld, p2, sol] = await Promise.all([como(u, '/api/p2/leads'), como(u, '/api/p2/presupuestos'), como(u, '/api/compras/solicitudes')]);
  const kpis = []; const graficos = []; const atencion = [];
  if (ld?.leads) {
    const nuevos = ld.leads.filter((l) => dia(l.lead_en || l.actualizado) >= lun);
    const sinResp = ld.leads.filter((l) => !l.responsable_id);
    const hoyToca = ld.leads.filter((l) => l.proximo_en && dia(l.proximo_en) <= hoy);
    kpis.push({ titulo: 'Leads abiertos', valor: String(ld.n?.abiertos ?? ld.leads.length), sub: `${pl(nuevos.length, 'nuevo', 'nuevos')} esta semana${sinResp.length ? ` · ${sinResp.length} sin responsable` : ''}`, href: '/presupuestos2.html?vista=leads' });
    if (hoyToca.length) atencion.push({ ic: '🎯', texto: `${pl(hoyToca.length, 'lead', 'leads')} con el próximo paso para hoy`, sub: hoyToca.slice(0, 2).map((l) => l.titulo).join(' · '), href: '/presupuestos2.html?vista=leads', accion: 'Abrir' });
    if (sinResp.length) atencion.push({ ic: '🙋', texto: `${pl(sinResp.length, 'lead', 'leads')} sin responsable`, sub: sinResp.slice(0, 2).map((l) => l.titulo).join(' · '), href: '/presupuestos2.html?vista=leads', accion: 'Asignar' });
  }
  if (Array.isArray(p2)) {
    const prep = p2.filter((p) => p.estado === 'preparacion');
    kpis.push({ titulo: 'En preparación', valor: pl(prep.length, 'presupuesto', 'presupuestos'), sub: `${eur(prep.reduce((s, p) => s + (Number(p.venta) || 0), 0))} en total`, href: '/presupuestos2.html' });
    const env = p2.filter((p) => p.estado === 'enviado');
    const viejos = env.filter((p) => p.enviado_en && dia(p.enviado_en) < masDias(hoy, -15));
    kpis.push({ titulo: 'Enviados sin respuesta', valor: String(env.length), sub: viejos.length ? `${viejos.length} hace más de 15 días` : 'ninguno de más de 15 días', tono: viejos.length ? 'mal' : null, href: '/presupuestos2.html' });
    const acMes = p2.filter((p) => p.estado === 'aceptado' && dia(p.actualizado)?.startsWith(mes));
    kpis.push({ titulo: 'Aceptado este mes', valor: eur(acMes.reduce((s, p) => s + (Number(p.venta) || 0), 0)), sub: pl(acMes.length, 'presupuesto', 'presupuestos'), href: '/presupuestos2.html' });
    if (viejos.length) atencion.push({ ic: '📞', texto: `Llamar: ${pl(viejos.length, 'presupuesto', 'presupuestos')} sin respuesta`, sub: `+15 días · ${eur(viejos.reduce((s, p) => s + (Number(p.venta) || 0), 0))}`, href: '/presupuestos2.html', accion: 'Ver' });
    const meses = []; const d0 = new Date(`${mes}-01T12:00:00Z`);
    for (let i = 5; i >= 0; i--) { const d = new Date(d0); d.setUTCMonth(d.getUTCMonth() - i); meses.push(d.toISOString().slice(0, 7)); }
    const envM = meses.map((m) => p2.filter((p) => dia(p.enviado_en)?.startsWith(m)).length);
    const acM = meses.map((m) => p2.filter((p) => p.estado === 'aceptado' && dia(p.actualizado)?.startsWith(m)).length);
    graficos.push({ tipo: 'columnas', titulo: 'Presupuestos por mes', href: '/presupuestos2.html', meses: meses.map((m) => MESES[Number(m.slice(5)) - 1]), series: [{ nombre: 'Enviados', v: envM }, { nombre: 'Aceptados', v: acM }] });
    const delAnio = p2.filter((p) => String(p.anio || dia(p.creado)?.slice(0, 4)) === anio);
    graficos.push({ tipo: 'barras', titulo: `Embudo ${anio}`, href: '/presupuestos2.html', filas: [
      ...(ld?.n ? [{ nombre: 'Leads abiertos', v: ld.n.abiertos || 0 }] : []),
      { nombre: 'Presupuestados', v: delAnio.length }, { nombre: 'Enviados', v: delAnio.filter((p) => p.enviado_en || ['enviado', 'aceptado', 'perdido', 'rechazado'].includes(p.estado)).length },
      { nombre: 'Aceptados', v: delAnio.filter((p) => p.estado === 'aceptado').length }] });
  }
  if (Array.isArray(sol)) {
    const conResp = sol.filter((s) => s.estado === 'abierta' && s.n_resp > 0 && s.motivo === 'presupuesto');
    if (conResp.length) atencion.push({ ic: '📨', texto: `${pl(conResp.length, 'petición de precio', 'peticiones de precio')} con respuesta`, sub: 'Para pasar al presupuesto', href: '/compras.html', accion: 'Ver' });
  }
  if (auth.tiene(u, 'presupuestos') || auth.tiene(u, 'costes')) {
    // tiempo de respuesta: de que entra el lead a que sale el presupuesto (último año)
    const [t] = await sql(`SELECT avg(EXTRACT(EPOCH FROM (enviado_en - COALESCE(lead_en, creado))) / 86400)::float AS d, count(*)::int AS n FROM p2_presupuestos
      WHERE enviado_en IS NOT NULL AND enviado_en > now() - interval '1 year' AND oculto_en IS NULL`);
    if (t?.n) kpis.push({ titulo: 'Tiempo de respuesta', valor: `${r1(t.d).toLocaleString('es-ES')} días`, sub: `de que entra a que se envía · ${pl(t.n, 'presupuesto', 'presupuestos')}`, tono: t.d > 10 ? 'justo' : null, href: '/presupuestos2.html' });
    // leads por origen y cuántos acaban aceptados
    const ORIG = { correo: 'Correo', captura: 'Móvil', telefono: 'Teléfono', visita: 'Visita', web: 'Web', '': 'Sin origen' };
    const og = await sql(`SELECT COALESCE(lead_origen, '') AS o, count(*)::int AS n, count(*) FILTER (WHERE estado = 'aceptado')::int AS a FROM p2_presupuestos
      WHERE creado > now() - interval '1 year' AND oculto_en IS NULL GROUP BY 1 ORDER BY 2 DESC`);
    if (og.length) graficos.push({ tipo: 'barras', titulo: 'De dónde vienen (último año) · aceptados', href: '/presupuestos2.html?vista=leads',
      filas: og.map((r) => ({ nombre: `${ORIG[r.o] || r.o} · ${r.a} aceptados`, v: r.n })) });
    // aceptación por familia de plantilla (barandillas, puertas…)
    const fam = await sql(`SELECT COALESCE(NULLIF(co.familia, ''), 'Sin plantilla') AS f, count(DISTINCT pr.id) FILTER (WHERE pr.estado = 'aceptado')::int AS a,
        count(DISTINCT pr.id) FILTER (WHERE pr.estado IN ('aceptado', 'perdido', 'rechazado'))::int AS d, avg(pr.venta_cache) FILTER (WHERE pr.estado = 'aceptado')::float AS medio
      FROM p2_presupuestos pr JOIN p2_capitulos ca ON ca.presupuesto_id = pr.id JOIN p2_partidas pa ON pa.capitulo_id = ca.id
      LEFT JOIN p2_compuestos co ON co.id = pa.compuesto_origen_id WHERE pr.creado > now() - interval '1 year' AND pr.oculto_en IS NULL GROUP BY 1 HAVING count(DISTINCT pr.id) FILTER (WHERE pr.estado IN ('aceptado', 'perdido', 'rechazado')) > 0 ORDER BY 3 DESC LIMIT 6`);
    if (fam.length) graficos.push({ tipo: 'barras', titulo: 'Aceptación por familia (último año)', unidad: ' %', href: '/presupuestos2.html',
      filas: fam.map((r) => ({ nombre: `${r.f} (${r.a}/${r.d}${r.medio ? ` · ${eur(r.medio)}` : ''})`, v: Math.round((r.a / r.d) * 100), tono: r.a / r.d < 0.25 ? 'mal' : null })) });
    // motivos de pérdida (la nota al marcar perdido)
    const mot = await sql(`SELECT lower(trim(decision_nota)) AS m, count(*)::int AS n FROM p2_presupuestos WHERE estado IN ('perdido', 'rechazado') AND decision_nota IS NOT NULL AND trim(decision_nota) <> ''
      AND COALESCE(decidido_en, actualizado) > now() - interval '1 year' GROUP BY 1 ORDER BY 2 DESC LIMIT 5`);
    if (mot.length) graficos.push({ tipo: 'barras', titulo: 'Por qué se pierden (último año)', href: '/presupuestos2.html', filas: mot.map((r) => ({ nombre: r.m, v: r.n })) });
    // precisión: conceptos donde lo real se aparta de lo que se presupuesta
    const ren = await sql(`SELECT etiqueta, concepto, desvio_pct::float AS d, muestras FROM rendimientos WHERE muestras >= 2 AND desvio_pct IS NOT NULL ORDER BY abs(desvio_pct) DESC LIMIT 5`);
    if (ren.length) graficos.push({ tipo: 'barras', titulo: 'Rendimientos que más se desvían del presupuesto', unidad: ' %', href: '/rendimientos.html',
      filas: ren.map((r) => ({ nombre: `${r.etiqueta || r.concepto} (${r.muestras})`, v: Math.round(r.d), tono: Math.abs(r.d) > 25 ? 'mal' : 'justo' })) });
  }
  return { kpis, graficos, atencion, titulo_atencion: 'Para hoy' };
}

async function panelOperaciones(u) {
  const hoy = hoyMadrid(); const lun = lunes(hoy);
  const [g, partes, aus, pen] = await Promise.all([como(u, '/api/gantt?semanas=1'), como(u, '/api/parte/pendientes'), como(u, `/api/ausencias?desde=${lun}&hasta=${masDias(lun, 6)}`), como(u, '/api/pendientes')]);
  const kpis = []; const graficos = []; const atencion = [];
  if (g) {
    // el Gantt empieza la semana anterior: la de hoy es la que empieza en este lunes
    const i0 = Math.max(0, (g.semanas || []).indexOf(lun));
    const areas = (g.carga?.areas || []).filter((a) => (a.cap?.[i0] || 0) > 0);
    const h = areas.reduce((s, a) => s + (a.h?.[i0] || 0), 0); const cap = areas.reduce((s, a) => s + (a.cap?.[i0] || 0), 0);
    if (cap) kpis.push({ titulo: 'Carga de la semana', valor: pct((h / cap) * 100), sub: `${Math.round(h)} h planificadas de ${Math.round(cap)}`, href: '/' });
    if (areas.length) graficos.push({ tipo: 'barras', titulo: 'Carga de esta semana por área', unidad: ' %', href: '/',
      filas: areas.map((a) => { const v = Math.round(((a.h[i0] || 0) / a.cap[i0]) * 100); return { nombre: a.nombre, v, tono: v > 100 ? 'mal' : v > 85 ? 'justo' : null }; }) });
    const abiertas = (g.ots || []).filter((o) => o.riesgo !== 'hecha');
    const riesgo = abiertas.filter((o) => ['no_llega', 'faltan', 'sin_planificar', 'justo'].includes(o.riesgo));
    const malas = riesgo.filter((o) => ['no_llega', 'faltan', 'sin_planificar'].includes(o.riesgo)).length;
    kpis.push({ titulo: 'OTs en riesgo', valor: String(riesgo.length), sub: riesgo.length ? `${malas} no ${malas === 1 ? 'llega' : 'llegan'} · ${riesgo.length - malas} ${riesgo.length - malas === 1 ? 'va justa' : 'van justas'}` : 'todas llegan', tono: malas ? 'mal' : null, href: '/gantt.html' });
    const falta = abiertas.reduce((s, o) => s + (o.falta_h || 0), 0);
    kpis.push({ titulo: 'Horas sin planificar', valor: `${Math.round(falta)} h`, sub: `en ${pl(abiertas.filter((o) => o.falta_h > 0).length, 'OT abierta', 'OTs abiertas')}`, href: '/gantt.html' });
    graficos.push({ tipo: 'lista', titulo: 'OTs en riesgo', href: '/gantt.html', items: riesgo.slice(0, 5).map((o) => ({ ic: o.riesgo === 'justo' ? '🟠' : '🔴', texto: `${o.codigo} ${o.titulo}`,
      sub: [o.entrega ? `Entrega ${new Date(o.entrega).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' })}` : null, o.riesgo_txt].filter(Boolean).join(' · '), href: `/gantt.html?ot=${o.id}`, accion: 'Ver' })) });
  }
  if (Array.isArray(partes)) {
    const dias = partes.filter((p) => p.abiertos > 0 && p.fecha < hoy);
    kpis.push({ titulo: 'Partes sin cerrar', valor: pl(dias.length, 'día', 'días'), sub: dias.slice(0, 3).map((p) => new Date(p.fecha).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' })).join(', ') || 'todo cerrado', tono: dias.length ? 'mal' : null, href: '/parte.html' });
    if (dias.length) atencion.push({ ic: '📋', texto: 'Partes sin cerrar', sub: dias.slice(0, 4).map((p) => new Date(p.fecha).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' })).join(', '), href: '/parte.html', accion: 'Cerrar' });
  }
  if (Array.isArray(aus) && aus.length) {
    const vac = aus.filter((a) => a.tipo === 'vacaciones'); const otras = aus.filter((a) => a.tipo !== 'vacaciones');
    if (vac.length) atencion.push({ ic: '🌴', texto: `${pl(vac.length, 'persona', 'personas')} de vacaciones esta semana`, sub: vac.slice(0, 3).map((a) => a.recurso).join(' · '), href: '/recursos.html?tipo=calendario', accion: 'Ver' });
    if (otras.length) atencion.push({ ic: '🙋', texto: `${pl(otras.length, 'ausencia', 'ausencias')} más esta semana`, sub: otras.slice(0, 3).map((a) => `${a.recurso} (${a.texto || a.tipo})`).join(' · '), href: '/recursos.html?tipo=calendario', accion: 'Ver' });
  }
  if (auth.tiene(u, 'planificar') || auth.tiene(u, 'informes')) {
    const mes0 = `${hoy.slice(0, 7)}-01`;
    // productividad: horas productivas sobre las apuntadas, por semana (últimas 4)
    const pr = await sql(`SELECT to_char(date_trunc('week', fecha), 'YYYY-MM-DD') AS s, sum(horas) FILTER (WHERE tipo = 'productivo')::float AS p, sum(horas)::float AS t
      FROM registros WHERE fecha >= $1::date - 27 AND fecha <= $1::date GROUP BY 1 ORDER BY 1`, [hoy]);
    const tp = pr.reduce((s, r) => s + (r.t || 0), 0); const pp = pr.reduce((s, r) => s + (r.p || 0), 0);
    if (tp) {
      kpis.push({ titulo: 'Horas útiles (4 semanas)', valor: pct((pp / tp) * 100), sub: `${Math.round(pp)} h productivas de ${Math.round(tp)} apuntadas`, tono: pp / tp < 0.8 ? 'justo' : null, href: '/gestor-informes.html?informe=parte_personas' });
      graficos.push({ tipo: 'barras', titulo: 'Horas útiles por semana', unidad: ' %', href: '/gestor-informes.html?informe=parte_personas',
        filas: pr.map((r) => ({ nombre: `semana del ${new Date(r.s).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`, v: r.t ? Math.round(((r.p || 0) / r.t) * 100) : 0 })) });
    }
    // entregas del mes: a tiempo o tarde (fin = la última tarea hecha)
    const en = await sql(`SELECT o.fecha_entrega, max(t.hecha_en) AS fin FROM ordenes o JOIN tareas t ON t.orden_id = o.id
      WHERE o.fecha_entrega >= $1::date AND o.fecha_entrega <= $2::date GROUP BY o.id HAVING bool_and(t.estado = 'hecha')`, [mes0, hoy]);
    if (en.length) {
      const tarde = en.filter((r) => dia(r.fin) > dia(r.fecha_entrega)).length;
      kpis.push({ titulo: 'Entregas a tiempo (mes)', valor: `${en.length - tarde} de ${en.length}`, sub: tarde ? `${pl(tarde, 'llegó', 'llegaron')} tarde` : 'todas a tiempo', tono: tarde ? 'justo' : null, href: '/gantt.html' });
    }
    // horas extra del mes y por autorizar
    const [hx] = await sql(`SELECT COALESCE(sum(horas) FILTER (WHERE estado = 'autorizada'), 0)::float AS h, count(*) FILTER (WHERE estado = 'pendiente')::int AS p FROM horas_extra WHERE fecha >= $1::date`, [mes0]);
    if (hx && (hx.h || hx.p)) kpis.push({ titulo: 'Horas extra del mes', valor: `${r1(hx.h).toLocaleString('es-ES')} h`, sub: hx.p ? `${hx.p} por autorizar` : 'nada por autorizar', tono: hx.p ? 'justo' : null, href: '/recursos.html?tipo=extras' });
    // absentismo del mes: bajas y faltas sobre los días laborables de las personas
    const [np] = await sql(`SELECT count(*)::int AS n FROM recursos WHERE tipo = 'operario' AND activo`);
    const lab = laborables(mes0, hoy);
    if (np?.n && lab) {
      const ab = await sql(`SELECT GREATEST(desde, $1::date) AS d, LEAST(hasta, $2::date) AS h FROM ausencias a JOIN recursos r ON r.id = a.recurso_id
        WHERE r.tipo = 'operario' AND a.tipo IN ('baja', 'baja_accidente', 'falta', 'enfermedad') AND a.desde <= $2::date AND a.hasta >= $1::date`, [mes0, hoy]);
      const dias = ab.reduce((s, a) => s + laborables(dia(a.d), dia(a.h)), 0);
      kpis.push({ titulo: 'Absentismo del mes', valor: pct((dias / (np.n * lab)) * 100), sub: `${pl(dias, 'día', 'días')} de baja o falta`, tono: dias / (np.n * lab) > 0.05 ? 'mal' : null, href: '/recursos.html?tipo=calendario' });
    }
    // incidencias de los últimos 90 días: por tipo y días hasta cerrarlas
    const inc = await sql(`SELECT tipo, count(*)::int AS n, avg(EXTRACT(EPOCH FROM (resuelta_en - creado)) / 86400) FILTER (WHERE resuelta_en IS NOT NULL)::float AS d
      FROM incidencias WHERE creado > now() - interval '90 days' GROUP BY 1 ORDER BY 2 DESC LIMIT 6`);
    if (inc.length) graficos.push({ tipo: 'barras', titulo: 'Incidencias (90 días) · días hasta cerrarlas', href: '/incidencias.html',
      filas: inc.map((r) => ({ nombre: `${r.tipo || 'otra'}${r.d != null ? ` · ${r1(r.d).toLocaleString('es-ES')} d` : ' · abiertas'}`, v: r.n })) });
  }
  // carga de las próximas 4 semanas
  const g4 = await como(u, `/api/gantt?semanas=5`);
  const ar4 = (g4?.carga?.areas || []).filter((a) => (a.cap || []).some((c) => c > 0));
  if (ar4.length) {
    const sem = (g4.semanas || []).map((s, i) => ({ s, h: ar4.reduce((t, a) => t + (a.h?.[i] || 0), 0), c: ar4.reduce((t, a) => t + (a.cap?.[i] || 0), 0) })).filter((x) => x.s >= lun).slice(0, 4);
    graficos.push({ tipo: 'barras', titulo: 'Carga de las próximas 4 semanas', unidad: ' %', href: '/gantt.html',
      filas: sem.map((x) => { const v = x.c ? Math.round((x.h / x.c) * 100) : 0; return { nombre: `semana del ${new Date(x.s).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}`, v, tono: v > 100 ? 'mal' : v > 85 ? 'justo' : null }; }) });
  }
  if (pen?.incidencias) atencion.push({ ic: '⚠', texto: `${pl(pen.incidencias, 'incidencia', 'incidencias')} tuyas por gestionar`, sub: 'Material, averías, calidad…', href: '/incidencias.html', accion: 'Ver' });
  if (pen?.bandeja) atencion.push({ ic: '📥', texto: `${pl(pen.bandeja, 'captura', 'capturas')} por clasificar`, sub: 'En la bandeja', href: '/bandeja.html', accion: 'Ver' });
  return { kpis, graficos, atencion, titulo_atencion: 'Esta semana' };
}

async function panelCompras(u) {
  const hoy = hoyMadrid();
  const [ped, sol, pen] = await Promise.all([como(u, '/api/compras/pedidos'), como(u, '/api/compras/solicitudes'), como(u, '/api/pendientes')]);
  const kpis = []; const graficos = []; const atencion = [];
  if (ped?.pedidos) {
    const porAprobar = ped.pedidos.filter((p) => p.estado === 'por_aprobar');
    kpis.push({ titulo: 'Pedidos por aprobar', valor: String(porAprobar.length), sub: porAprobar.length ? `${eur(porAprobar.reduce((s, p) => s + (p.total || 0), 0))} en total` : 'nada pendiente', href: '/compras.html' });
    const borr = ped.pedidos.filter((p) => p.estado === 'borrador');
    if (borr.length) atencion.push({ ic: '📝', texto: `${pl(borr.length, 'pedido', 'pedidos')} en borrador`, sub: borr.slice(0, 3).map((p) => p.proveedor || p.codigo).join(' · '), href: '/compras.html', accion: 'Ver' });
    const env = ped.pedidos.filter((p) => p.estado === 'enviado');
    graficos.push({ tipo: 'barras', titulo: 'Pedidos por estado (últimos 90 días)', href: '/compras.html', filas: [
      { nombre: 'Borrador', v: borr.length }, { nombre: 'Por aprobar', v: porAprobar.length, tono: porAprobar.length ? 'justo' : null },
      { nombre: 'Aprobados', v: ped.pedidos.filter((p) => p.estado === 'aprobado').length }, { nombre: 'Enviados', v: env.length }] });
  }
  if (pen) {
    kpis.push({ titulo: 'Material por pedir', valor: String(pen.mat_comprar || 0), sub: `${pen.mat_recibir || 0} por recibir · ${pen.mat_revisar || 0} por revisar`, tono: pen.mat_comprar ? 'justo' : null, href: '/logistica.html' });
    if (pen.cl_autorizar) atencion.push({ ic: '🏪', texto: `${pl(pen.cl_autorizar, 'compra local', 'compras locales')} por autorizar`, sub: 'Las piden los operarios', href: '/compras.html?vista=locales', accion: 'Autorizar' });
    if (pen.costes_docs) atencion.push({ ic: '🧾', texto: `${pl(pen.costes_docs, 'factura o albarán', 'facturas o albaranes')} por revisar`, sub: 'Leídos por la IA', href: '/compras.html?vista=costes', accion: 'Revisar' });
    if (pen.inv_ubicar) atencion.push({ ic: '📦', texto: `${pl(pen.inv_ubicar, 'lote', 'lotes')} por ubicar y etiquetar`, sub: 'Recibido en el almacén', href: '/inventario.html', accion: 'Ubicar' });
  }
  if (Array.isArray(sol)) {
    const abiertas = sol.filter((s) => s.estado === 'abierta');
    const sinResp = abiertas.filter((s) => (s.n_resp || 0) < (s.n_prov || 0));
    const viejas = sinResp.filter((s) => dia(s.creado) < masDias(hoy, -5));
    kpis.push({ titulo: 'Peticiones de precio sin respuesta', valor: String(sinResp.length), sub: viejas.length ? `${viejas.length} hace más de 5 días` : `${abiertas.length} abiertas`, tono: viejas.length ? 'mal' : null, href: '/compras.html' });
    graficos.push({ tipo: 'lista', titulo: 'Peticiones de precio', href: '/compras.html', items: abiertas.slice(0, 5).map((s) => ({
      ic: s.n_resp >= s.n_prov ? '✔' : dia(s.creado) < masDias(hoy, -5) ? '⏳' : '📨', texto: `${s.codigo} · ${s.proyectos || s.tipo || ''}`.slice(0, 90),
      sub: `${s.n_resp || 0} de ${s.n_prov || 0} proveedores han contestado`, href: '/compras.html', accion: 'Ver' })) });
  }
  if (['compras', 'costes', 'aprobar_compras'].some((k) => auth.tiene(u, k))) {
    const anio = hoy.slice(0, 4); const mes0 = `${hoy.slice(0, 7)}-01`;
    // gasto por proveedor (facturas y tickets aprobados del año)
    const gp = await sql(`SELECT COALESCE(p.nombre, d.proveedor_nombre, 'Sin proveedor') AS n, sum(d.base)::float AS v, sum(d.base) FILTER (WHERE d.fecha >= $2::date)::float AS mes
      FROM documentos_coste d LEFT JOIN proveedores p ON p.id = d.proveedor_id
      WHERE d.estado = 'aprobado' AND d.tipo IN ('factura', 'ticket', 'abono') AND d.fecha >= $1::date GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 5`, [`${anio}-01-01`, mes0]);
    if (gp.length) graficos.push({ tipo: 'barras', titulo: `Gasto por proveedor (${anio})`, unidad: ' €', href: '/compras.html?vista=costes',
      filas: gp.map((r) => ({ nombre: r.mes ? `${r.n} · ${eur(r.mes)} este mes` : r.n, v: Math.round(r.v || 0) })) });
    // plazo real de entrega: del envío del pedido a la recepción, y cuántos llegan tarde (último año)
    const pz = await sql(`SELECT COALESCE(p.nombre, '—') AS n, avg(EXTRACT(EPOCH FROM (e.recibido_en - pc.enviado_en)) / 86400)::float AS d, count(DISTINCT pc.id)::int AS np,
        count(DISTINCT pc.id) FILTER (WHERE pc.fecha_entrega IS NOT NULL AND e.recibido_en::date > pc.fecha_entrega)::int AS tarde
      FROM pedidos_compra pc JOIN pedido_compra_lineas l ON l.pedido_id = pc.id JOIN partida_escandallo e ON e.id = l.escandallo_id
      LEFT JOIN proveedores p ON p.id = pc.proveedor_id WHERE pc.enviado_en IS NOT NULL AND e.recibido_en IS NOT NULL AND pc.enviado_en > now() - interval '1 year'
      GROUP BY 1 HAVING count(DISTINCT pc.id) >= 1 ORDER BY 3 DESC LIMIT 5`);
    if (pz.length) graficos.push({ tipo: 'barras', titulo: 'Plazo real de entrega (días, último año)', unidad: ' d', href: '/compras.html?vista=proveedores',
      filas: pz.map((r) => ({ nombre: `${r.n} · ${r.tarde}/${r.np} tarde`, v: r1(r.d), tono: r.tarde / r.np > 0.3 ? 'mal' : r.tarde ? 'justo' : null })) });
    // ahorro: descuentos conseguidos sobre tarifa o PVP en lo aprobado del año
    const [ah] = await sql(`SELECT COALESCE(sum(l.importe_bruto - l.importe), 0)::float AS a, COALESCE(sum(l.importe_bruto), 0)::float AS b FROM documento_coste_lineas l
      JOIN documentos_coste d ON d.id = l.documento_id WHERE d.estado = 'aprobado' AND d.fecha >= $1::date AND l.importe_bruto IS NOT NULL AND l.importe_bruto > l.importe`, [`${anio}-01-01`]);
    if (ah?.a > 0) kpis.push({ titulo: `Ahorro en descuentos (${anio})`, valor: eur(ah.a), sub: `${pct((ah.a / ah.b) * 100)} sobre tarifa o PVP`, href: '/compras.html?vista=costes' });
    // compras locales del mes
    const [cl] = await sql(`SELECT COALESCE(sum(importe_real), 0)::float AS v, count(*) FILTER (WHERE comprado_en IS NOT NULL)::int AS n,
        count(*) FILTER (WHERE comprado_en IS NOT NULL AND (factura IS NULL OR factura::text IN ('', 'null', '[]')))::int AS sin FROM compras_locales WHERE COALESCE(comprado_en, creado) >= $1::date`, [mes0]);
    if (cl?.n) kpis.push({ titulo: 'Compras locales del mes', valor: eur(cl.v), sub: `${pl(cl.n, 'compra', 'compras')}${cl.sin ? ` · ${cl.sin} sin ticket` : ''}`, tono: cl.sin ? 'justo' : null, href: '/compras.html?vista=locales' });
  }
  // valor del almacén y sobrantes libres
  if (['logistica', 'compras', 'costes'].some((k) => auth.tiene(u, k))) {
    const val = await como(u, '/api/inventario/valoracion');
    const total = val?.total ?? val?.valor ?? (Array.isArray(val?.lineas) ? val.lineas.reduce((s, x) => s + (Number(x.valor) || 0), 0) : null);
    if (total != null) kpis.push({ titulo: 'Valor del almacén', valor: eur(total), sub: val?.sobrante ? `${eur(val.sobrante)} de sobrantes libres` : 'a precio de compra', href: '/inventario.html' });
  }
  return { kpis, graficos, atencion, titulo_atencion: 'Lo que espera algo de ti' };
}

/* ---------- Técnico ---------- */
async function panelTecnico(u) {
  const kpis = []; const graficos = []; const atencion = [];
  const [pl1] = await sql(`SELECT count(*)::int AS n FROM planos p WHERE p.activo AND NOT EXISTS (SELECT 1 FROM plano_revisiones r WHERE r.plano_id = p.id)`);
  if (pl1) kpis.push({ titulo: 'Planos sin archivo', valor: String(pl1.n), sub: 'creados sin ninguna revisión subida', tono: pl1.n ? 'justo' : null, href: '/proyectos.html' });
  const sd = await sql(`SELECT pa.id, pa.codigo, pa.nombre, pr.codigo AS pc, pr.nombre AS pn FROM partidas pa JOIN proyectos pr ON pr.id = pa.proyecto_id
    WHERE pr.estado = 'activo' AND NOT COALESCE(pa.baja_presupuesto, FALSE) AND NOT EXISTS (SELECT 1 FROM partida_escandallo e WHERE e.partida_id = pa.id)
      AND EXISTS (SELECT 1 FROM ordenes o WHERE o.partida_id = pa.id AND o.estado = 'abierta') ORDER BY pr.codigo, pa.codigo LIMIT 50`);
  kpis.push({ titulo: 'Partidas sin despiece', valor: String(sd.length), sub: 'con OTs abiertas y sin material', tono: sd.length ? 'justo' : null, href: '/proyectos.html' });
  if (sd.length) graficos.push({ tipo: 'lista', titulo: 'Partidas sin despiece', href: '/proyectos.html', items: sd.slice(0, 6).map((x) => ({ ic: '🧱', texto: `${x.pc} · ${x.codigo || ''} ${x.nombre || ''}`.trim(), sub: x.pn, href: `/proyectos.html?partida=${x.id}`, accion: 'Abrir' })) });
  const sol = await como(u, '/api/compras/solicitudes');
  if (Array.isArray(sol)) {
    const pres = sol.filter((s) => s.estado === 'abierta' && s.motivo === 'presupuesto');
    kpis.push({ titulo: 'Peticiones para presupuestar', valor: String(pres.length), sub: `${pres.filter((s) => s.n_resp > 0).length} con respuesta`, href: '/compras.html' });
    for (const s of pres.filter((x) => x.n_resp > 0).slice(0, 3)) atencion.push({ ic: '📨', texto: `${s.codigo} tiene respuesta`, sub: `${s.n_resp} de ${s.n_prov} proveedores`, href: '/compras.html', accion: 'Ver' });
  }
  const p2 = await como(u, '/api/p2/presupuestos');
  if (Array.isArray(p2)) for (const x of p2.filter((p) => p.estado === 'preparacion').slice(0, 3)) atencion.push({ ic: '🧾', texto: `${x.codigo} en preparación`, sub: x.titulo, href: `/presupuestos2.html?id=${x.id}`, accion: 'Abrir' });
  return { kpis, graficos, atencion, titulo_atencion: 'Lo tuyo' };
}

/* ---------- Encargado: su área y sus obras ---------- */
async function panelEncargado(u) {
  const hoy = hoyMadrid(); const lun = lunes(hoy);
  const kpis = []; const graficos = []; const atencion = [];
  let amb; try { amb = await require('./equipo').ambito(u); } catch { return { kpis, graficos, atencion }; }
  const ls = amb.todas ? null : amb.lineas; const ps = amb.todas ? null : (amb.proyectos || []);
  const filtro = amb.todas ? 'TRUE' : '(tr.linea_id = ANY($3::int[]) OR o.proyecto_id = ANY($4::int[]))';
  const hs = await sql(`SELECT tr.fecha::text AS f, sum(tr.duracion_h * GREATEST(1, (SELECT count(*) FROM tramo_asignaciones a WHERE a.tramo_id = tr.id)))::float AS h,
      count(DISTINCT a2.recurso_id)::int AS p FROM tramos tr JOIN tareas t ON t.id = tr.tarea_id JOIN ordenes o ON o.id = t.orden_id
      LEFT JOIN tramo_asignaciones a2 ON a2.tramo_id = tr.id WHERE tr.fecha BETWEEN $1::date AND $2::date AND ${filtro} GROUP BY 1`, amb.todas ? [lun, masDias(lun, 6)] : [lun, masDias(lun, 6), ls, ps]);
  const hoyR = hs.find((r) => r.f === hoy);
  kpis.push({ titulo: 'Tu equipo hoy', valor: `${Math.round(hoyR?.h || 0)} h`, sub: `${pl(hoyR?.p || 0, 'persona', 'personas')} con trabajo`, href: '/mi-dia.html?vista=equipo' });
  kpis.push({ titulo: 'Esta semana', valor: `${Math.round(hs.reduce((s, r) => s + r.h, 0))} h`, sub: 'planificadas en tu área y tus obras', href: '/' });
  const partes = await como(u, '/api/parte/pendientes');
  if (Array.isArray(partes)) {
    const dias = partes.filter((p) => p.abiertos > 0 && p.fecha <= hoy);
    kpis.push({ titulo: 'Partes por confirmar', valor: pl(dias.length, 'día', 'días'), sub: dias.slice(0, 3).map((p) => new Date(p.fecha).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' })).join(', ') || 'al día', tono: dias.length ? 'mal' : null, href: '/parte.html' });
  }
  // material que llega para sus obras en los próximos 7 días
  const mat = await sql(`SELECT e.descripcion, e.fecha_prevista::text AS f, pr.codigo FROM partida_escandallo e JOIN partidas pa ON pa.id = e.partida_id JOIN proyectos pr ON pr.id = pa.proyecto_id
    WHERE e.recibido_en IS NULL AND e.fecha_prevista BETWEEN $1::date AND $2::date AND pr.estado = 'activo' ${amb.todas ? '' : 'AND pr.id = ANY($3::int[])'} ORDER BY e.fecha_prevista LIMIT 8`,
  amb.todas ? [hoy, masDias(hoy, 7)] : [hoy, masDias(hoy, 7), ps]);
  graficos.push({ tipo: 'lista', titulo: 'Material que llega (7 días)', href: '/mi-dia.html?vista=obras', items: mat.map((m) => ({ ic: '🚚', texto: m.descripcion, sub: `${m.codigo} · ${new Date(m.f).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' })}`, href: '/mi-dia.html?vista=obras' })) });
  graficos.push({ tipo: 'barras', titulo: 'Horas planificadas esta semana', unidad: ' h', href: '/', filas: [0, 1, 2, 3, 4].map((i) => { const f = masDias(lun, i); return { nombre: new Date(f).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric' }), v: Math.round(hs.find((r) => r.f === f)?.h || 0) }; }) });
  return { kpis, graficos, atencion, titulo_atencion: 'Lo que espera algo de ti' };
}

/* ---------- RRHH ---------- */
async function panelRrhh(u) {
  const hoy = hoyMadrid();
  const kpis = []; const graficos = []; const atencion = [];
  if (auth.tiene(u, 'documentos')) {
    const [d] = await sql(`SELECT count(*) FILTER (WHERE vence < $1::date)::int AS v, count(*) FILTER (WHERE vence BETWEEN $1::date AND $2::date)::int AS p FROM documentos WHERE estado = 'vigente'`, [hoy, masDias(hoy, 30)]);
    if (d) kpis.push({ titulo: 'Documentación', valor: pl(d.v, 'caducado', 'caducados'), sub: `${d.p} vencen en 30 días`, tono: d.v ? 'mal' : d.p ? 'justo' : null, href: '/documentacion.html' });
    const prox = await sql(`SELECT titulo, vence::text AS v, ambito FROM documentos WHERE estado = 'vigente' AND vence <= $1::date ORDER BY vence LIMIT 6`, [masDias(hoy, 30)]);
    if (prox.length) graficos.push({ tipo: 'lista', titulo: 'Lo que caduca', href: '/documentacion.html', items: prox.map((x) => ({ ic: x.v < hoy ? '⛔' : '⏳', texto: x.titulo || 'Documento', sub: `${x.v < hoy ? 'caducó' : 'vence'} el ${new Date(x.v).toLocaleDateString('es-ES')} · ${x.ambito}`, href: '/documentacion.html', accion: 'Ver' })) });
  }
  // vencimientos de personal (fin de contrato, periodo de prueba, aniversarios)
  if (auth.tiene(u, 'rrhh') || auth.tiene(u, 'usuarios')) {
    const v = (await require('./personal').vencimientos(30).catch(() => [])).filter((x) => x.tipo !== 'documento');
    const fc = v.filter((x) => x.tipo === 'fin_contrato');
    kpis.push({ titulo: 'Contratos que vencen', valor: String(fc.length), sub: fc.length ? fc.slice(0, 2).map((x) => x.nombre).join(', ') : 'ninguno en 30 días', tono: fc.some((x) => x.vencido) ? 'mal' : fc.length ? 'justo' : null, href: '/personas.html' });
    // firmas sin hacer, candidatos nuevos e incidencias de personal
    const [[fp], [cn]] = await Promise.all([
      sql(`SELECT count(*)::int AS n, count(*) FILTER (WHERE enviado_en < now() - interval '3 days')::int AS viejas FROM rrhh_firmas WHERE estado = 'pendiente'`).catch(() => [{ n: 0, viejas: 0 }]),
      sql(`SELECT count(*) FILTER (WHERE estado IN ('nuevo', 'entrevistado'))::int AS n, count(*) FILTER (WHERE creado > now() - interval '7 days')::int AS semana FROM rrhh_candidatos`).catch(() => [{ n: 0, semana: 0 }]),
    ]);
    kpis.push({ titulo: 'Firmas pendientes', valor: String(fp.n), sub: fp.viejas ? `${fp.viejas} de hace más de 3 días` : 'documentos enviados al móvil', tono: fp.viejas ? 'justo' : null, href: '/personas.html' });
    kpis.push({ titulo: 'Candidatos por revisar', valor: String(cn.n), sub: `${cn.semana} esta semana`, tono: null, href: '/seleccion.html' });
    // 🩺 bajas abiertas: días y próxima revisión (⚠ si pasó sin apuntar)
    for (const b of (await require('./bajas-it').abiertas().catch(() => [])).slice(0, 5)) {
      atencion.push({ ic: b.revision_pasada ? '⚠' : '🩺', texto: `${b.nombre} · de baja ${b.dias} días`, sub: b.revision_pasada ? `revisión del ${new Date(`${b.proxima_revision}T12:00:00Z`).toLocaleDateString('es-ES')} sin apuntar` : b.proxima_revision ? `revisión el ${new Date(`${b.proxima_revision}T12:00:00Z`).toLocaleDateString('es-ES')}` : 'sin fecha de revisión', href: `/personas.html?id=${b.recurso_id}&tab=bajas`, accion: 'Ver' });
    }
    for (const x of (await require('./rrhh').incidencias().catch(() => [])).slice(0, 4)) atencion.push({ ic: x.ic, texto: `${x.nombre} · ${x.texto.toLowerCase()}`, sub: x.sub, href: `/personas.html?id=${x.recurso_id}&tab=tiempo`, accion: 'Ver' });
    for (const x of v.slice(0, 5)) atencion.push({ ic: x.ic, texto: `${x.nombre} · ${x.texto.toLowerCase()}`, sub: new Date(`${x.fecha}T12:00:00Z`).toLocaleDateString('es-ES'), href: `/personas.html?id=${x.recurso_id}`, accion: 'Ver' });
  }
  if (auth.tiene(u, 'vacaciones_rrhh') || auth.tiene(u, 'vacaciones_ops')) {
    const pv = await sql(`SELECT s.estado, s.desde::text AS d, s.hasta::text AS h, s.dias::float AS dias, r.nombre FROM solicitudes_vacaciones s JOIN recursos r ON r.id = s.recurso_id
      WHERE s.estado IN ('pendiente_ops', 'pendiente_rrhh') ORDER BY s.desde LIMIT 20`);
    kpis.push({ titulo: 'Vacaciones por aprobar', valor: String(pv.length), sub: `${pv.filter((x) => x.estado === 'pendiente_rrhh').length} esperan a RRHH`, tono: pv.length ? 'justo' : null, href: '/recursos.html?tipo=calendario' });
    for (const x of pv.slice(0, 4)) atencion.push({ ic: '🌴', texto: `${x.nombre} · ${x.dias || ''} días`, sub: `${new Date(x.d).toLocaleDateString('es-ES')} – ${new Date(x.h).toLocaleDateString('es-ES')} · ${x.estado === 'pendiente_ops' ? 'espera a Operaciones' : 'espera a RRHH'}`, href: '/recursos.html?tipo=calendario', accion: 'Ver' });
    // saldo: días de vacaciones que les quedan este año (de más a menos)
    const anio = hoy.slice(0, 4);
    const sal = await sql(`SELECT r.nombre, COALESCE(r.dias_vacaciones, 22) AS t, COALESCE((SELECT sum(s.dias) FROM solicitudes_vacaciones s WHERE s.recurso_id = r.id AND s.estado = 'aprobada' AND s.desde >= $1::date), 0)::float AS usados
      FROM recursos r WHERE r.tipo = 'operario' AND r.activo ORDER BY (COALESCE(r.dias_vacaciones, 22) - COALESCE((SELECT sum(s.dias) FROM solicitudes_vacaciones s WHERE s.recurso_id = r.id AND s.estado = 'aprobada' AND s.desde >= $1::date), 0)) DESC LIMIT 8`, [`${anio}-01-01`]);
    if (sal.length) graficos.push({ tipo: 'barras', titulo: `Vacaciones que les quedan (${anio})`, unidad: ' d', href: '/recursos.html?tipo=calendario', filas: sal.map((x) => ({ nombre: x.nombre, v: r1(x.t - x.usados) })) });
  }
  return { kpis, graficos, atencion, titulo_atencion: 'Lo que espera algo de ti' };
}
const CALC = { direccion: panelDireccion, comercial: panelComercial, operaciones: panelOperaciones, compras: panelCompras, tecnico: panelTecnico, encargado: panelEncargado, rrhh: panelRrhh };

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');

  // Lo que necesita la pantalla: paneles que ve, el primero, y sus apps (las suyas o las de sus roles)
  app.get('/api/inicio', asyncH(async (req, res) => {
    const u = req.usuario;
    const roles = [u.rol, ...(u.roles_extra || [])].filter(Boolean);
    const paneles = ORDEN_PANELES.filter((k) => PANELES[k].ve(u)).map((clave) => ({ clave, nombre: PANELES[clave].nombre }));
    const pref = roles.map((r) => PANEL_DE_ROL[r]).find((k) => paneles.some((p) => p.clave === k)) || paneles[0]?.clave || null;
    const pr = await porRol();
    const delRol = [...new Set(roles.flatMap((r) => pr[r] || []))];
    const { rows: [m] } = await query('SELECT inicio_apps, inicio_colores FROM usuarios WHERE id = $1', [u.id]);
    res.json({ paneles, panel: pref, apps: m?.inicio_apps || delRol, apps_rol: delRol, propias: !!m?.inicio_apps, colores: m?.inicio_colores || {}, puede_roles: auth.tiene(u, 'usuarios') });
  }));

  app.get('/api/inicio/panel/:clave', asyncH(async (req, res) => {
    const k = req.params.clave;
    if (!CALC[k]) throw fallo(404, 'Ese panel no existe');
    if (!PANELES[k].ve(req.usuario)) throw fallo(403, 'Ese panel no es de tu rol');
    res.json({ clave: k, ...(await CALC[k](req.usuario)) });
  }));

  // Mis apps (null = volver a lo del rol)
  app.put('/api/inicio/mis-apps', asyncH(async (req, res) => {
    const l = req.body?.apps == null ? null : listaHrefs(req.body.apps);
    await query('UPDATE usuarios SET inicio_apps = $2 WHERE id = $1', [req.usuario.id, l ? JSON.stringify(l) : null]);
    // el color de cada área (solo #rrggbb; vacío = el de serie)
    if (req.body && 'colores' in req.body) {
      const c = {};
      for (const [g, v] of Object.entries(req.body.colores || {}).slice(0, 20)) if (/^#[0-9a-f]{6}$/i.test(String(v))) c[String(g).slice(0, 40)] = String(v).toLowerCase();
      await query('UPDATE usuarios SET inicio_colores = $2 WHERE id = $1', [req.usuario.id, Object.keys(c).length ? JSON.stringify(c) : null]);
    }
    res.json({ ok: true });
  }));

  // Apps de cada rol (Ajustes › Inicio por rol)
  app.get('/api/inicio/roles', admin, asyncH(async (req, res) => {
    const { rows } = await query('SELECT clave, nombre FROM roles ORDER BY orden, nombre');
    const pr = await porRol();
    res.json(rows.filter((r) => r.clave !== 'operario').map((r) => ({ ...r, apps: pr[r.clave] || [] })));
  }));
  app.put('/api/inicio/roles/:clave', admin, asyncH(async (req, res) => {
    const clave = String(req.params.clave);
    const { rows: [r] } = await query('SELECT 1 FROM roles WHERE clave = $1', [clave]);
    if (!r) throw fallo(404, 'Ese rol no existe');
    const { rows } = await query(`SELECT valor FROM ajustes WHERE clave = 'inicio_apps'`);
    let v = {}; try { v = rows.length ? (typeof rows[0].valor === 'string' ? JSON.parse(rows[0].valor) : rows[0].valor) : {}; } catch { v = {}; }
    v.por_rol = v.por_rol || {};
    if (req.body?.apps == null) delete v.por_rol[clave]; else v.por_rol[clave] = listaHrefs(req.body.apps) || [];
    await query(`INSERT INTO ajustes (clave, valor) VALUES ('inicio_apps', $1) ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor`, [JSON.stringify(v)]);
    res.json({ ok: true });
  }));
}

module.exports = { montar, APPS_DEF };
