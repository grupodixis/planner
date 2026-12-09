/* Pasar presupuestos antiguos (v1) a presupuestos v2, que es ya el único módulo.
   Se copia; no se borra ni se cambia nada del antiguo (solo se apunta a qué v2 pasó: presupuestos.p2_id).
   · lead → lead (con lo que leyó la IA y la captura); preparación → preparación. Los enviados, aceptados o
     rechazados se quedan en el archivo: ya tienen su enlace de aceptación y su historia.
   · Capítulos y partidas (la base y la opción elegida), con la medición y sus líneas: el material de la lista y
     las horas de la tarifa siguen ligados (su precio, en vivo); lo demás, con el precio que tenía.
   · Los adjuntos y los correos del antiguo se ven también desde el nuevo. */
const { query, tx } = require('./db');
const auth = require('./auth');

const fallo = (status, msg) => Object.assign(new Error(msg), { status });
const PASAN = ['lead', 'preparacion'];

async function pasar(v1Id, usuario) {
  const P = require('./presupuestos');
  const v = await P.cargar(v1Id);
  if (!v) throw fallo(404, 'Presupuesto antiguo no encontrado');
  if (v.p2_id) return { id: v.p2_id, ya: true };
  if (!PASAN.includes(v.estado)) throw fallo(409, `Está «${v.estado}»: se queda en el archivo (solo pasan los leads y los que están en preparación)`);
  const dentro = new Set(v.ids_elegidas || []);
  const nuevo = await tx(async (c) => {
    const codigo = await require('./leads-p2').nuevoCodigo(c);
    const encargo = [v.prompt, v.alcance ? `Alcance: ${v.alcance}` : null, v.notas ? `Notas: ${v.notas}` : null].filter(Boolean).join('\n\n') || null;
    const { rows: [p] } = await c.query(`INSERT INTO p2_presupuestos (codigo, titulo, cliente_id, obra_id, obra, estado, gg_pct, bi_pct, encargo, marca, lead_origen, lead_datos,
        captura_id, correo_id, creado_por, lead_en, v1_id, notas, margen_mat, margen_peq, margen_mo, margen_sub)
      VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,13),COALESCE($8,6),$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$19,$19,$19) RETURNING id`,
      [codigo, String(v.titulo || codigo).replace(/^Lead · /, ''), v.cliente_id, v.obra_id, v.obra_direccion || null, v.estado, v.gg_pct, v.bi_pct, encargo, v.marca || null,
        v.estado === 'lead' ? (v.origen === 'captura' ? 'captura' : v.origen === 'correo' ? 'correo' : 'v1') : (v.origen === 'correo' ? 'correo' : null),
        v.lead_datos ? JSON.stringify(v.lead_datos) : null, v.captura_id, v.correo_id, usuario?.id || null, v.estado === 'lead' ? v.creado : null, v.id,
        `Pasado desde ${v.codigo} (presupuestos antiguos).`,
        // el antiguo ponía gastos generales + beneficio sobre todo el coste: el mismo margen en los cuatro grupos da la misma venta
        (Number(v.gg_pct ?? 13) || 0) + (Number(v.bi_pct ?? 6) || 0)]);
    let oc = 0;
    for (const cap of v.capitulos || []) {
      const parts = (cap.partidas || []).filter((pa) => !dentro.size || dentro.has(pa.id));
      if (!parts.length) continue;
      const { rows: [nc] } = await c.query('INSERT INTO p2_capitulos (presupuesto_id, codigo, nombre, orden) VALUES ($1,$2,$3,$4) RETURNING id', [p.id, cap.codigo, cap.nombre || 'Capítulo', oc++]);
      let op = 0;
      for (const pa of parts) {
        const { rows: [np] } = await c.query(`INSERT INTO p2_partidas (capitulo_id, codigo, resumen, texto, unidad, dto_pct, orden, origen, fuente)
          VALUES ($1,$2,$3,$4,$5,$6,$7,'v1',$8) RETURNING id`, [nc.id, pa.codigo, pa.nombre || 'Partida', pa.descripcion || null, pa.unidad || 'ud', Number(pa.dto_pct) || null, op++, v.codigo]);
        await c.query('INSERT INTO p2_mediciones (partida_id, comentario, uds, orden) VALUES ($1,$2,$3,0)', [np.id, 'del presupuesto antiguo', Number(pa.medicion) || 0]);
        let ol = 0;
        for (const l of pa.lineas || []) {
          const tipo = ['material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata'].includes(l.tipo) ? l.tipo : 'otro';
          // con precio propio en el antiguo, se conserva (es el que se presupuestó); sin él, sigue ligado a la lista o la tarifa
          const vivo = l.precio == null && ((tipo === 'material' && l.catalogo_id) || ((tipo === 'mano_obra' || tipo === 'maquinaria') && l.tarifa_id));
          const rend = Number(l.cantidad_ud ?? l.por_ud) || 0;
          let precio = vivo ? null : (l.precio != null ? Number(l.precio) : null);
          if (!vivo && precio == null && Number(l.importe) > 0 && Number(l.cantidad_total) > 0) precio = Number(l.importe) / Number(l.cantidad_total);
          await c.query(`INSERT INTO p2_lineas (partida_id, tipo, catalogo_id, tarifa_id, resumen, unidad, rendimiento, precio, orden)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [np.id, tipo, tipo === 'material' ? l.catalogo_id || null : null, (tipo === 'mano_obra' || tipo === 'maquinaria') ? l.tarifa_id || null : null,
              String(l.concepto || 'Concepto').slice(0, 300), l.unidad || 'ud', rend, precio, ol++]);
        }
      }
    }
    await c.query('UPDATE presupuestos SET p2_id = $2 WHERE id = $1', [v.id, p.id]);
    await c.query('UPDATE presupuesto_adjuntos SET p2_presupuesto_id = $2 WHERE presupuesto_id = $1 AND p2_presupuesto_id IS NULL', [v.id, p.id]);
    await c.query('UPDATE correos SET p2_presupuesto_id = $2 WHERE presupuesto_id = $1 AND p2_presupuesto_id IS NULL', [v.id, p.id]);
    if (v.captura_id) await c.query('UPDATE capturas SET p2_presupuesto_id = $2 WHERE id = $1', [v.captura_id, p.id]);
    await c.query('INSERT INTO p2_historial (presupuesto_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,$4)', [p.id, usuario?.id || null, 'pasado desde v1', `${v.codigo} · ${v.estado}`]);
    return { id: p.id, codigo };
  });
  return nuevo;
}

async function candidatos() {
  const { rows } = await query(`SELECT p.id, p.codigo, p.titulo, p.estado, c.nombre AS cliente,
      (SELECT count(*) FROM presupuesto_partidas x WHERE x.presupuesto_id = p.id)::int AS partidas
    FROM presupuestos p LEFT JOIN clientes c ON c.id = p.cliente_id WHERE p.p2_id IS NULL AND p.estado = ANY($1) ORDER BY p.id`, [PASAN]);
  return rows;
}

function montar(app, asyncH) {
  const puede = auth.permiso('presupuestos', 'costes');
  app.post('/api/presupuestos/:id(\\d+)/a-v2', puede, asyncH(async (req, res) => res.json(await pasar(Number(req.params.id), req.usuario))));
  // Todos los abiertos de una vez: { simular: true } enseña cuáles pasarían; sin él, los pasa
  app.post('/api/presupuestos/a-v2', auth.permiso('usuarios', 'presupuestos'), asyncH(async (req, res) => {
    const lista = await candidatos();
    if (req.body?.simular) return res.json({ simular: true, lista });
    const hechos = []; const errores = [];
    for (const x of lista) {
      try { hechos.push({ v1: x.codigo, ...(await pasar(x.id, req.usuario)) }); } catch (e) { errores.push({ v1: x.codigo, error: e.message }); }
    }
    res.json({ hechos, errores });
  }));
}

module.exports = { montar, pasar, candidatos };
