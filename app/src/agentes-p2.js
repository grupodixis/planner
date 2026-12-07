/* Agentes de presupuestos v2 DENTRO de Planéalo (sin pasar por un chat): de momento, Despiece.
   La persona escribe qué hay que componer y Despiece lo compone con las herramientas de la pasarela (src/ia-presupuestos2.js),
   con el proveedor y modelo de Recursos › IA, en segundo plano. Cada ejecución guarda sus pasos, lo que gastó y el
   resultado; la pantalla lo va mostrando. Lo que hace queda en la partida como 🤖 Despiece, sin revisar, y el
   Interventor (controles del sistema) lo comprueba al cargarla.
   El modelo de cada agente se puede fijar en ajustes.clave = 'ia_agentes' ({ despiece: { modelo } }); si no, el del
   proveedor activo. */
const { query } = require('./db');
const auth = require('./auth');

const PASOS = 16;
const LIMITE_MS = 4 * 60 * 1000;
const MAX_RESULTADO = 20000;
const fallo = (s, m) => Object.assign(new Error(m), { status: s });
const texto = (v, n) => { const t = v == null ? '' : String(v).trim(); return t ? t.slice(0, n) : null; };

const HERRAMIENTAS = {
  despiece: ['banco_buscar', 'banco_ver', 'conceptos_buscar', 'presupuesto_v2_leer', 'partida_v2_componer', 'partida_v2_pasar_a',
    'linea_v2_cambiar', 'linea_v2_anadir', 'linea_v2_quitar', 'partida_v2_marcar', 'presupuesto_v2_controlar'],
};

function sistemaDespiece(donde) {
  return [
    'Eres DESPIECE, el agente que compone partidas de presupuesto en Planéalo para HAM Menorca (cerrajería y carpintería metálica en Menorca).',
    'Tu trabajo: convertir lo que te piden en partidas compuestas con las PLANTILLAS del banco, sus MEDIDAS, el MATERIAL y los extras. Planéalo calcula precios, kg, m² y horas: tú nunca escribes un precio.',
    'Cómo trabajar:',
    '1. banco_buscar para elegir la tipología (barandillas BAR-*, puertas PUE-*, pasamanos PAS-*, motorizaciones MOT-*, suplemento de escalera BAR-SUP-ESC, acabados ACB-*). Si dudas entre dos, banco_ver.',
    '2. partida_v2_componer con la plantilla, solo las medidas que difieren de las de serie (altura, separaciones, ancho, alto, nº…), pasar_a si el material no es el de la plantilla (s235, galvanizado, inox304 pintado, inox316 pulido, inox316p pintado), y extras (BAR-SUP-ESC si hay escalera, MOT-* si es motorizada).',
    '3. Ajustes finos con linea_v2_cambiar: cambiar el acabado (ACB-PINT-C3 → ACB-PINT-C5 según el ambiente: costa o primera línea = C5, exterior urbano = C3, interior = C1/C2), cambiar una pieza por otra del catálogo (conceptos_buscar → catalogo_id) o la medida «lateral=1» si el anclaje es al canto.',
    '4. Lo que no exista en el banco o en la lista: NO lo inventes. Déjalo dicho en la nota (partida_v2_marcar) con confianza baja, y si hace falta una línea sin precio, añádela con linea_v2_anadir.',
    '5. Siempre: confianza (alta, media, baja), una nota corta con lo que has supuesto y lo que hay que confirmar, y la fuente («encargo escrito» si no hay documento).',
    '6. Al terminar, presupuesto_v2_controlar para ver los avisos del sistema de lo que has hecho y corrige lo que sea tuyo (sin precio, texto que no cuadra, falta de acabado o anclaje).',
    'Reglas de la casa: barandillas 3 h de taller + 2 h de montaje por ml (ya en las plantillas; no las cambies). Montaje y transporte van incluidos. Normativa CTE DB-SUA: altura 1,10 m (0,90 si la caída es < 6 m), paso libre < 10 cm, horizontales escalables no aptas en vivienda ni uso público.',
    'Pasa SIEMPRE agente="despiece" en las herramientas que escriben. No marques nada como revisado: eso lo hace Pablo.',
    donde,
    'Termina con un resumen de 2-4 líneas en español: qué partidas has compuesto, con qué plantilla y medidas, y qué queda por confirmar.',
  ].join('\n');
}

async function modeloDe(agente) {
  const prov = require('./ia-proveedores');
  const cfg = await prov.activo();
  if (!cfg) throw fallo(503, 'Falta la clave del proveedor de IA (Recursos › IA › Proveedor de IA)');
  const { rows: [a] } = await query(`SELECT valor FROM ajustes WHERE clave = 'ia_agentes'`).catch(() => ({ rows: [] }));
  let v = a?.valor; if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  const m = v?.[agente]?.modelo;
  return { ...cfg, ...(m ? { modelo: m } : {}) };
}

async function tablas() {
  await query(`CREATE TABLE IF NOT EXISTS p2_agentes (
    id SERIAL PRIMARY KEY, agente TEXT NOT NULL, presupuesto_id INT NOT NULL REFERENCES p2_presupuestos(id) ON DELETE CASCADE,
    capitulo_id INT, partida_id INT, usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
    encargo TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'trabajando', pasos JSONB NOT NULL DEFAULT '[]', resumen TEXT, error TEXT,
    proveedor TEXT, modelo TEXT, tokens_entrada INT, tokens_salida INT, ms INT, creado TIMESTAMPTZ NOT NULL DEFAULT now())`);
}
let listo = null;
const preparar = () => (listo ||= tablas().catch((e) => { listo = null; throw e; }));

async function trabajar(id, usuario, agente, sis, encargo) {
  const ia = require('./ia');
  const chat = require('./ia-chat');
  const pasos = []; const uso = { entrada: 0, salida: 0 }; const t0 = Date.now();
  const guardarPasos = () => query('UPDATE p2_agentes SET pasos = $2 WHERE id = $1', [id, JSON.stringify(pasos)]).catch(() => {});
  let resumen = ''; let error = null; let cfg = null;
  try {
    cfg = await modeloDe(agente);
    await query('UPDATE p2_agentes SET proveedor = $2, modelo = $3 WHERE id = $1', [id, cfg.proveedor, cfg.modelo]);
    const aj = await ia.ajustesIA();
    const herr = ia.herramientas.filter((h) => HERRAMIENTAS[agente].includes(h.nombre) && !(aj.apagadas[h.nombre] || []).includes('app'));
    const paso = chat.ADAPT[cfg.proveedor](cfg, sis, [{ rol: 'usuario', texto: encargo }], herr);
    const aviso = { texto: null };
    for (let i = 0; i <= PASOS; i++) {
      if (Date.now() - t0 > LIMITE_MS) throw fallo(504, 'Despiece ha tardado demasiado: lo hecho hasta aquí se queda en el presupuesto.');
      const r = await chat.conReintento(paso, cfg, aviso, async () => {});
      uso.entrada += r.uso.entrada; uso.salida += r.uso.salida;
      if (r.texto) resumen = r.texto;
      if (!r.llamadas.length) break;
      if (i === PASOS) { resumen = resumen || 'He necesitado demasiados pasos: revisa lo que ha quedado.'; break; }
      const res = [];
      for (const ll of r.llamadas) {
        const args = { ...ll.args, agente };   // siempre firma como el agente
        const p = { herramienta: ll.nombre, args: ll.args, ok: null };
        pasos.push(p); await guardarPasos();
        try {
          const datos = await ia.ejecutar(usuario, 'app', ll.nombre, args);
          const s = JSON.stringify(datos);
          res.push({ ...ll, datos: s.length > MAX_RESULTADO ? { aviso: 'Resultado recortado', parcial: s.slice(0, MAX_RESULTADO) } : datos });
          p.ok = true;
        } catch (e) { res.push({ ...ll, error: e.message }); p.ok = false; p.error = e.message; }
        await guardarPasos();
      }
      r.seguir(res);
    }
    if (aviso.texto) resumen = `${resumen}\n(${aviso.texto})`.trim();
  } catch (e) { error = e.message; console.error(`Agente ${agente}:`, e.message); }
  await query(`UPDATE p2_agentes SET estado = $2, resumen = $3, error = $4, pasos = $5, tokens_entrada = $6, tokens_salida = $7, ms = $8, modelo = COALESCE($9, modelo) WHERE id = $1`,
    [id, error ? 'error' : 'hecho', resumen || null, error, JSON.stringify(pasos), uso.entrada, uso.salida, Date.now() - t0, cfg?.modelo || null]);
}

function montar(app, asyncH) {
  const ver = auth.permiso('presupuestos', 'costes');
  async function lanzar(req, { presupuestoId, capituloId = null, partidaId = null, donde }) {
    await preparar();
    if (!auth.tiene(req.usuario, 'ia') && !auth.tiene(req.usuario, 'usuarios')) throw fallo(403, 'Tu usuario no tiene permiso de IA');
    const encargo = texto(req.body?.encargo, 6000); if (!encargo) throw fallo(400, 'Escribe qué hay que componer');
    const { rows: [p] } = await query('SELECT id, estado, codigo FROM p2_presupuestos WHERE id = $1', [presupuestoId]);
    if (!p) throw fallo(404, 'Presupuesto no encontrado');
    if (p.estado !== 'preparacion') throw fallo(409, 'Este presupuesto ya no está en preparación');
    const { rows: [ya] } = await query(`SELECT id FROM p2_agentes WHERE presupuesto_id = $1 AND estado = 'trabajando' AND creado > now() - interval '6 minutes'`, [presupuestoId]);
    if (ya) throw fallo(409, 'Despiece ya está trabajando en este presupuesto: espera a que termine');
    // «rehacer»: la partida se vacía antes (sus líneas), y lo anota el historial como cambio de la persona
    if (partidaId && req.body?.rehacer) {
      await query('DELETE FROM precios WHERE p2_linea_id IN (SELECT id FROM p2_lineas WHERE partida_id = $1)', [partidaId]).catch(() => {});
      await query('DELETE FROM p2_lineas WHERE partida_id = $1', [partidaId]);
      await query(`INSERT INTO p2_historial (presupuesto_id, partida_id, usuario_id, accion, detalle) VALUES ($1,$2,$3,'partida vaciada para Despiece',NULL)`, [presupuestoId, partidaId, req.usuario.id]);
    }
    const { rows: [j] } = await query(`INSERT INTO p2_agentes (agente, presupuesto_id, capitulo_id, partida_id, usuario_id, encargo) VALUES ('despiece',$1,$2,$3,$4,$5) RETURNING id`,
      [presupuestoId, capituloId, partidaId, req.usuario.id, encargo]);
    trabajar(j.id, req.usuario, 'despiece', sistemaDespiece(donde), encargo).catch((e) => console.error('Despiece:', e));
    return j.id;
  }
  // componer UNA partida que ya existe
  app.post('/api/p2/partidas/:id/despiece', ver, asyncH(async (req, res) => {
    const { rows: [pa] } = await query(`SELECT pa.id, pa.resumen, c.presupuesto_id, c.id AS capitulo_id FROM p2_partidas pa JOIN p2_capitulos c ON c.id = pa.capitulo_id WHERE pa.id = $1`, [req.params.id]);
    if (!pa) throw fallo(404, 'Partida no encontrada');
    const id = await lanzar(req, { presupuestoId: pa.presupuesto_id, partidaId: pa.id,
      donde: `Trabajas en el presupuesto ${pa.presupuesto_id}. Compón DENTRO de la partida que ya existe: partida_v2_componer con partida_id=${pa.id} (no crees otra). Si ya tiene líneas, léela antes (presupuesto_v2_leer con partida_id) y complétala o corrígela.` });
    res.status(202).json({ id });
  }));
  // componer partidas NUEVAS en un capítulo (una o varias, de un texto)
  app.post('/api/p2/capitulos/:id/despiece', ver, asyncH(async (req, res) => {
    const { rows: [c] } = await query('SELECT id, presupuesto_id, nombre FROM p2_capitulos WHERE id = $1', [req.params.id]);
    if (!c) throw fallo(404, 'Capítulo no encontrado');
    const id = await lanzar(req, { presupuestoId: c.presupuesto_id, capituloId: c.id,
      donde: `Trabajas en el presupuesto ${c.presupuesto_id}, capítulo «${c.nombre}» (capitulo_id=${c.id}). Crea una partida por cada cosa distinta que te pidan, con partida_v2_componer y capitulo_id=${c.id}.` });
    res.status(202).json({ id });
  }));
  // cómo va (la pantalla lo pregunta cada pocos segundos)
  app.get('/api/p2/agentes/:id', ver, asyncH(async (req, res) => {
    await preparar();
    const { rows: [j] } = await query(`SELECT id, agente, presupuesto_id, partida_id, capitulo_id, encargo, pasos, resumen, modelo, tokens_entrada, tokens_salida, ms, creado,
        CASE WHEN estado = 'trabajando' AND creado < now() - interval '${Math.ceil(LIMITE_MS / 1000) + 60} seconds' THEN 'error' ELSE estado END AS estado,
        CASE WHEN estado = 'trabajando' AND creado < now() - interval '${Math.ceil(LIMITE_MS / 1000) + 60} seconds' THEN 'Se interrumpió (¿reinicio del servidor?)' ELSE error END AS error
      FROM p2_agentes WHERE id = $1`, [req.params.id]);
    if (!j) throw fallo(404, 'No encontrado');
    res.json(j);
  }));
}

module.exports = { montar };
