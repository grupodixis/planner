// ✅ ¿Se puede empezar? Lo que necesita una tarea para arrancar: planos válidos, material y lo que va antes.
// Solo informa (no impide planificar). Se ve en el detalle del cuadrante, en la OT del móvil y en Mi día.
const { query } = require('./db');
const DISENO = /dise[ñn]|oficina t[eé]cnica|ingenier|plano|despiece|toma de|replanteo|gesti[oó]n del proyecto/i;
const ddmm = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}`;

async function deTareas(ids) {
  const m = new Map(); if (!ids.length) return m;
  const [{ rows: ts }, { rows: mats }, { rows: previas }] = await Promise.all([
    query(`SELECT t.id, t.nombre, t.estado, o.id AS orden_id, o.titulo AS ot_titulo, o.partida_id,
        (SELECT json_agg(json_build_object('rev', k.rev_txt, 'estado', k.estado, 'ot', d.codigo, 'direccion', pr.paquete_direccion AND k.direccion_en IS NULL) ORDER BY k.n DESC) FROM paquetes k JOIN ordenes d ON d.id = k.orden_id
          WHERE k.estado <> 'sustituido' AND (k.orden_id = o.id OR diseno_llega(k.orden_id, o.id, FALSE))) AS paquetes,
        (SELECT count(*)::int FROM planos p WHERE p.activo AND p.proyecto_id = o.proyecto_id AND ((p.orden_id = o.id AND (cardinality(p.tareas) = 0 OR t.id = ANY(p.tareas))) OR (p.orden_id <> o.id AND diseno_llega(p.orden_id, o.id, p.paquete_clave IS NULL)))) AS planos,
        (SELECT json_agg(json_build_object('ot', d.codigo, 'titulo', d.titulo, 'hecha', NOT EXISTS (SELECT 1 FROM tareas x WHERE x.orden_id = d.id AND x.estado <> 'hecha' AND NOT x.baja_presupuesto)) ORDER BY d.codigo)
           FROM ordenes d WHERE d.proyecto_id = o.proyecto_id AND diseno_llega(d.id, o.id, TRUE) AND NOT COALESCE(d.baja_presupuesto, FALSE)) AS hermanas
      FROM tareas t JOIN ordenes o ON o.id = t.orden_id LEFT JOIN proyectos pr ON pr.id = o.proyecto_id WHERE t.id = ANY($1)`, [ids]),
    query(`SELECT tm.tarea_id, e.descripcion, tm.cantidad::float AS cantidad, e.stock::float AS stock, e.compra, e.recibido_en, e.fecha_prevista::text AS llega FROM tarea_material tm JOIN partida_escandallo e ON e.id = tm.escandallo_id WHERE tm.tarea_id = ANY($1) ORDER BY e.orden, e.id`, [ids]),
    query(`SELECT d.tarea_id, t.codigo, t.nombre, o.titulo AS ot_titulo FROM tarea_dependencias d JOIN tareas t ON t.id = d.depende_de_id JOIN ordenes o ON o.id = t.orden_id WHERE d.tarea_id = ANY($1) AND t.estado <> 'hecha' AND NOT t.baja_presupuesto ORDER BY o.codigo, t.orden_en_of`, [ids]),
  ]);
  for (const t of ts) {
    if (t.estado === 'hecha') continue;
    const xs = []; const esDiseno = DISENO.test(t.ot_titulo || '') || DISENO.test(t.nombre || '');
    if (!esDiseno) {
      const ks = t.paquetes || []; const val = ks.find((k) => k.estado === 'valido'); const bor = ks.find((k) => k.estado === 'borrador');
      const dis = (t.hermanas || []).filter((d) => DISENO.test(d.titulo));
      if (val) xs.push({ k: 'plano', ok: true, texto: `Planos válidos, rev. ${val.rev}`, aviso: bor ? `Hay una rev. ${bor.rev} sin aprobar` : null });
      else if (t.planos) xs.push({ k: 'plano', ok: true, texto: `${t.planos} ${t.planos === 1 ? 'plano' : 'planos'}` });
      else if (bor) xs.push({ k: 'plano', ok: false, texto: `Planos rev. ${bor.rev} sin aprobar: falta ${bor.direccion ? 'Dirección' : 'Operaciones'}` });
      else if (dis.length) xs.push({ k: 'plano', ok: false, texto: dis.every((d) => d.hecha) ? `Falta el plano: la OT ${dis[0].ot} está hecha, pero nadie lo ha subido` : `Falta el plano (OT ${dis.find((d) => !d.hecha).ot})` });
    }
    const suyos = mats.filter((x) => x.tarea_id === t.id);
    if (suyos.length) {
      const no = suyos.filter((x) => !(x.recibido_en || x.compra === 'recibido' || (x.stock != null && x.stock >= x.cantidad)));
      const de = (x) => `${x.descripcion}${x.compra === 'pedido' ? (x.llega ? ` (llega el ${ddmm(x.llega)})` : ' (pedido)') : x.stock == null ? ' (sin revisar)' : ' (sin pedir)'}`;
      xs.push(no.length ? { k: 'material', ok: false, texto: `Falta material: ${no.slice(0, 2).map(de).join(', ')}${no.length > 2 ? ` y ${no.length - 2} más` : ''}` } : { k: 'material', ok: true, texto: 'Material disponible' });
    }
    // las de diseño ya las cuenta el plano
    const antes = previas.filter((x) => x.tarea_id === t.id && (esDiseno || !DISENO.test(x.ot_titulo || '')));
    if (antes.length) xs.push({ k: 'previa', ok: false, texto: `Antes hay que terminar ${antes.slice(0, 2).map((x) => `${x.codigo || ''} ${x.nombre}`.trim()).join(', ')}${antes.length > 2 ? ` y ${antes.length - 2} más` : ''}` });
    if (xs.length) m.set(t.id, { ok: xs.every((x) => x.ok), items: xs });
  }
  return m;
}
module.exports = { deTareas };
