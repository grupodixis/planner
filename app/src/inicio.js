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
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Paneles y quién los ve
const PANELES = {
  direccion: { nombre: 'Dirección', ve: (u) => ['costes', 'certificar', 'aprobar_compras'].some((k) => auth.tiene(u, k)) },
  comercial: { nombre: 'Comercial', ve: (u) => auth.tiene(u, 'presupuestos') || auth.tiene(u, 'costes') },
  operaciones: { nombre: 'Operaciones', ve: (u) => auth.tiene(u, 'planificar') || auth.tiene(u, 'proyectos') },
  compras: { nombre: 'Compras', ve: (u) => ['compras', 'logistica', 'aprobar_compras'].some((k) => auth.tiene(u, k)) },
};
// el panel que sale primero según el rol principal
const PANEL_DE_ROL = { direccion: 'direccion', admin: 'direccion', comercial: 'comercial', tecnico: 'comercial', operaciones: 'operaciones',
  planificador: 'operaciones', encargado: 'operaciones', compras: 'compras', logistica: 'compras' };

// Apps por defecto de cada rol (si no lo has fijado en Ajustes › Inicio por rol)
const APPS_DEF = {
  direccion: ['/estado.html', '/costes.html', '/certificaciones.html', '/presupuestos2.html?vista=leads', '/presupuestos2.html', '/', '/gantt.html', '/contabilidad.html', '/mejoras.html'],
  admin: ['/estado.html', '/', '/gantt.html', '/presupuestos2.html', '/proyectos.html', '/compras.html', '/costes.html', '/recursos.html', '/mejoras.html'],
  comercial: ['/presupuestos2.html?vista=leads', '/presupuestos2.html', '/clientes.html', '/buzon.html', '/rendimientos.html', '/tarifas.html', '/precios.html', '/obras.html'],
  tecnico: ['/presupuestos2.html', '/compositor.html', '/proyectos.html', '/obras.html', '/precios.html', '/tarifas.html', '/estado.html'],
  operaciones: ['/', '/gantt.html', '/parte.html', '/bandeja.html', '/incidencias.html', '/estado.html', '/capacidades.html', '/recursos.html?tipo=calendario', '/recursos.html'],
  planificador: ['/', '/gantt.html', '/parte.html', '/bandeja.html', '/incidencias.html', '/estado.html', '/capacidades.html'],
  encargado: ['/', '/parte.html', '/obras.html', '/incidencias.html'],
  compras: ['/compras.html', '/compras.html?vista=locales', '/compras.html?vista=proveedores', '/compras.html?vista=transportes', '/logistica.html', '/inventario.html', '/precios.html', '/compras.html?vista=costes'],
  logistica: ['/logistica.html', '/inventario.html', '/compras.html?vista=transportes', '/compras.html', '/compras.html?vista=proveedores'],
  rrhh: ['/recursos.html?tipo=calendario', '/documentacion.html', '/recursos.html', '/informes.html'],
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
    const conMargen = conPvp.filter((p) => Number(p.cifras?.prevision) > 0);
    const cartera = conPvp.reduce((s, p) => s + Math.max(0, p.cifras.pvp - (p.cifras.facturado || 0)), 0);
    kpis.push({ titulo: 'Cartera por ejecutar', valor: eur(cartera), sub: `${pl(act.length, 'proyecto activo', 'proyectos activos')}${act.length > conPvp.length ? ` · ${act.length - conPvp.length} sin importe` : ''}`, href: '/costes.html' });
    const venta = conMargen.reduce((s, p) => s + p.cifras.pvp, 0);
    const coste = conMargen.reduce((s, p) => s + (p.cifras.prevision || 0), 0);
    if (venta > 0) kpis.push({ titulo: 'Margen previsto', valor: pct(((venta - coste) / venta) * 100), sub: `sobre ${eur(venta)} de venta${conPvp.length > conMargen.length ? ` · ${conPvp.length - conMargen.length} sin coste previsto` : ''}`, tono: (venta - coste) / venta < 0.15 ? 'mal' : null, href: '/costes.html' });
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
  return { kpis, graficos, atencion, titulo_atencion: 'Para hoy' };
}

async function panelOperaciones(u) {
  const hoy = hoyMadrid(); const lun = lunes(hoy);
  const [g, partes, aus, pen] = await Promise.all([como(u, '/api/gantt?semanas=1'), como(u, '/api/parte/pendientes'), como(u, `/api/ausencias?desde=${lun}&hasta=${masDias(lun, 6)}`), como(u, '/api/pendientes')]);
  const kpis = []; const graficos = []; const atencion = [];
  if (g) {
    const areas = (g.carga?.areas || []).filter((a) => (a.cap?.[0] || 0) > 0);
    const h = areas.reduce((s, a) => s + (a.h?.[0] || 0), 0); const cap = areas.reduce((s, a) => s + (a.cap?.[0] || 0), 0);
    if (cap) kpis.push({ titulo: 'Carga de la semana', valor: pct((h / cap) * 100), sub: `${Math.round(h)} h planificadas de ${Math.round(cap)}`, href: '/' });
    if (areas.length) graficos.push({ tipo: 'barras', titulo: 'Carga de esta semana por área', unidad: ' %', href: '/',
      filas: areas.map((a) => { const v = Math.round(((a.h[0] || 0) / a.cap[0]) * 100); return { nombre: a.nombre, v, tono: v > 100 ? 'mal' : v > 85 ? 'justo' : null }; }) });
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
  return { kpis, graficos, atencion, titulo_atencion: 'Lo que espera algo de ti' };
}
const CALC = { direccion: panelDireccion, comercial: panelComercial, operaciones: panelOperaciones, compras: panelCompras };

function montar(app, asyncH) {
  const admin = auth.permiso('usuarios');

  // Lo que necesita la pantalla: paneles que ve, el primero, y sus apps (las suyas o las de sus roles)
  app.get('/api/inicio', asyncH(async (req, res) => {
    const u = req.usuario;
    const roles = [u.rol, ...(u.roles_extra || [])].filter(Boolean);
    const paneles = Object.entries(PANELES).filter(([, p]) => p.ve(u)).map(([clave, p]) => ({ clave, nombre: p.nombre }));
    const pref = roles.map((r) => PANEL_DE_ROL[r]).find((k) => paneles.some((p) => p.clave === k)) || paneles[0]?.clave || null;
    const pr = await porRol();
    const delRol = [...new Set(roles.flatMap((r) => pr[r] || []))];
    const { rows: [m] } = await query('SELECT inicio_apps FROM usuarios WHERE id = $1', [u.id]);
    res.json({ paneles, panel: pref, apps: m?.inicio_apps || delRol, apps_rol: delRol, propias: !!m?.inicio_apps, puede_roles: auth.tiene(u, 'usuarios') });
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
