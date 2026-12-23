// Migraciones idempotentes que se aplican al arrancar.
// Permiten actualizar una base de datos ya creada sin perder datos.
const { query } = require('./db');
const { jornada } = require('./config');

const MIGRACIONES = [
  // 2026-11 · Áreas de trabajo (antes "líneas" fijas del calendario)
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'taller'`,
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS ubicacion TEXT`,
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS activo BOOLEAN NOT NULL DEFAULT TRUE`,
  `UPDATE lineas SET tipo = 'transporte' WHERE nombre = 'Transporte' AND tipo = 'taller'`,
  `UPDATE lineas SET tipo = 'obra' WHERE nombre = 'Obra montaje' AND tipo = 'taller'`,

  // 2026-11 · OF y OM se unifican en OT (orden de trabajo), con color propio
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS color TEXT`,
  `DO $$ BEGIN
     IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'ordenes' AND column_name = 'tipo') THEN
       UPDATE ordenes SET color = CASE WHEN tipo = 'OM' THEN '#e08a2a' ELSE '#5aa9f0' END
        WHERE color IS NULL;
       -- OF-1565 -> OT-1565 (solo si el número no choca con otra orden)
       UPDATE ordenes o SET codigo = 'OT-' || substring(o.codigo FROM 4)
        WHERE o.codigo ~ '^(OF|OM)-'
          AND (SELECT count(*) FROM ordenes y
                WHERE y.codigo ~ '^(OF|OM|OT)-' AND substring(y.codigo FROM 4) = substring(o.codigo FROM 4)) = 1;
       ALTER TABLE ordenes DROP COLUMN tipo;
     END IF;
   END $$`,
  `UPDATE ordenes SET color = '#5aa9f0' WHERE color IS NULL`,
  `ALTER TABLE ordenes ALTER COLUMN color SET DEFAULT '#5aa9f0'`,
  `ALTER TABLE ordenes ALTER COLUMN color SET NOT NULL`,
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS descripcion TEXT`,
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS fecha_entrega DATE`,
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS creado TIMESTAMPTZ NOT NULL DEFAULT now()`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS nombre TEXT`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS notas TEXT`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS creado TIMESTAMPTZ NOT NULL DEFAULT now()`,
  `UPDATE proyectos SET nombre = COALESCE(cliente, codigo) WHERE nombre IS NULL`,

  // 2026-11 · Tramos: una tarea larga se planifica en varios tramos (días / turnos),
  // cada uno con sus propios recursos asignados
  `CREATE TABLE IF NOT EXISTS tramos (
     id               SERIAL PRIMARY KEY,
     tarea_id         INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     fecha            DATE NOT NULL,
     hora_inicio      NUMERIC(4,2) NOT NULL,
     duracion_h       NUMERIC(4,1) NOT NULL CHECK (duracion_h > 0),
     linea_id         INT REFERENCES lineas(id),
     creado           TIMESTAMPTZ NOT NULL DEFAULT now(),
     actualizado_por  INT REFERENCES usuarios(id)
   )`,
  `CREATE INDEX IF NOT EXISTS tramos_fecha_idx ON tramos (fecha)`,
  `CREATE INDEX IF NOT EXISTS tramos_tarea_idx ON tramos (tarea_id)`,
  `CREATE TABLE IF NOT EXISTS tramo_asignaciones (
     tramo_id      INT NOT NULL REFERENCES tramos(id) ON DELETE CASCADE,
     recurso_id    INT NOT NULL REFERENCES recursos(id),
     asignado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     asignado_por  INT REFERENCES usuarios(id),
     PRIMARY KEY (tramo_id, recurso_id)
   )`,
  // Pasa la planificación antigua (fecha/hora en la tarea) a un primer tramo que acaba
  // como tarde al fin de jornada; lo que no cabe queda pendiente de planificar.
  `DO $$ BEGIN
     IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'tareas' AND column_name = 'fecha') THEN
       INSERT INTO tramos (tarea_id, fecha, hora_inicio, duracion_h, linea_id)
       SELECT id, fecha, hora_inicio,
              LEAST(duracion_h, GREATEST(floor((${jornada.fin} - hora_inicio) * 2) / 2, 0.5)), linea_id
         FROM tareas WHERE fecha IS NOT NULL AND hora_inicio IS NOT NULL;
       INSERT INTO tramo_asignaciones (tramo_id, recurso_id, asignado, asignado_por)
       SELECT tr.id, a.recurso_id, a.asignado, a.asignado_por
         FROM asignaciones a JOIN tramos tr ON tr.tarea_id = a.tarea_id;
       UPDATE tareas SET estado = 'pendiente' WHERE estado = 'planificada';
       ALTER TABLE tareas DROP COLUMN fecha, DROP COLUMN hora_inicio;
       DROP TABLE asignaciones;
     END IF;
   END $$`,
  `DROP INDEX IF EXISTS tareas_fecha_idx`,

  // 2026-11 · Franja de cada recurso dentro del tramo (NULL = todo el tramo)
  `ALTER TABLE tramo_asignaciones ADD COLUMN IF NOT EXISTS desde NUMERIC(4,2)`,
  `ALTER TABLE tramo_asignaciones ADD COLUMN IF NOT EXISTS hasta NUMERIC(4,2)`,

  // 2026-11 · Fichas de recursos (operarios, maquinaria, subcontratas / alquileres)
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS codigo TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS categoria TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS empresa TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS telefono TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS email TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS coste_hora NUMERIC(8,2)`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS linea_id INT REFERENCES lineas(id)`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS notas TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS creado TIMESTAMPTZ NOT NULL DEFAULT now()`,

  // 2026-11 · Partidas: nivel propio entre proyecto y OT (antes, texto libre en la OT)
  `CREATE TABLE IF NOT EXISTS partidas (
     id           SERIAL PRIMARY KEY,
     proyecto_id  INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     codigo       TEXT,                     -- código del presupuesto (p. ej. C4.001)
     nombre       TEXT NOT NULL,
     orden        INT NOT NULL DEFAULT 0,
     ref_externa  TEXT,                     -- id. en el compositor (importación)
     creado       TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS partidas_proyecto_idx ON partidas (proyecto_id)`,
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS partida_id INT REFERENCES partidas(id) ON DELETE SET NULL`,
  // Los textos de partida de cada OT pasan a ser partidas reales de su proyecto
  // (las que se escriben igual, sin distinguir mayúsculas ni espacios, se juntan)
  `DO $$ BEGIN
     IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'ordenes' AND column_name = 'partida') THEN
       INSERT INTO partidas (proyecto_id, nombre, orden)
       SELECT proyecto_id, min(btrim(partida)), row_number() OVER (PARTITION BY proyecto_id ORDER BY min(id))
         FROM ordenes
        WHERE proyecto_id IS NOT NULL AND btrim(COALESCE(partida, '')) <> ''
        GROUP BY proyecto_id, lower(regexp_replace(btrim(partida), '\\s+', ' ', 'g'));
       UPDATE ordenes o SET partida_id = pa.id
         FROM partidas pa
        WHERE pa.proyecto_id = o.proyecto_id
          AND lower(regexp_replace(btrim(pa.nombre), '\\s+', ' ', 'g')) = lower(regexp_replace(btrim(o.partida), '\\s+', ' ', 'g'));
       ALTER TABLE ordenes DROP COLUMN partida;
     END IF;
   END $$`,

  // 2026-11 · Tipos de recurso (oficios, tipos de máquina, tipos de subcontrata/alquiler).
  // Una tarea puede requerir un tipo («una Soldadora MIG») aunque no estén todas las
  // máquinas dadas de alta; un recurso puede tener varios tipos (un operario, varios oficios).
  `CREATE TABLE IF NOT EXISTS tipos_recurso (
     id      SERIAL PRIMARY KEY,
     clase   TEXT NOT NULL CHECK (clase IN ('operario', 'maquina', 'subcontrata')),
     nombre  TEXT NOT NULL,
     creado  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tipos_recurso_nombre_idx ON tipos_recurso (clase, lower(nombre))`,
  `CREATE TABLE IF NOT EXISTS recurso_tipos (
     recurso_id      INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     tipo_recurso_id INT NOT NULL REFERENCES tipos_recurso(id) ON DELETE CASCADE,
     PRIMARY KEY (recurso_id, tipo_recurso_id)
   )`,
  `CREATE TABLE IF NOT EXISTS tarea_requisitos_tipo (
     tarea_id        INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     tipo_recurso_id INT NOT NULL REFERENCES tipos_recurso(id),
     cantidad        INT NOT NULL DEFAULT 1 CHECK (cantidad BETWEEN 1 AND 50),
     PRIMARY KEY (tarea_id, tipo_recurso_id)
   )`,
  // Las categorías escritas en las fichas de operarios y máquinas pasan a ser tipos
  // («Administrativo · Resp. Administrativa» → dos oficios). En subcontratas la categoría
  // sigue siendo la clase (Subcontrata / Alquiler) y no se convierte.
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM tipos_recurso) AND NOT EXISTS (SELECT 1 FROM recurso_tipos) THEN
       INSERT INTO tipos_recurso (clase, nombre)
       SELECT DISTINCT ON (r.tipo, lower(btrim(x))) r.tipo, btrim(x)
         FROM recursos r, regexp_split_to_table(r.categoria, '\\s*·\\s*') AS x
        WHERE r.tipo IN ('operario', 'maquina') AND btrim(COALESCE(x, '')) <> ''
        ORDER BY r.tipo, lower(btrim(x)), btrim(x);
       INSERT INTO recurso_tipos (recurso_id, tipo_recurso_id)
       SELECT DISTINCT r.id, t.id
         FROM recursos r, regexp_split_to_table(r.categoria, '\\s*·\\s*') AS x, tipos_recurso t
        WHERE r.tipo IN ('operario', 'maquina') AND t.clase = r.tipo AND lower(t.nombre) = lower(btrim(x));
     END IF;
   END $$`,

  // 2026-11 · Importación de proyectos (formato s360-import/1, ver docs/importacion)
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS ref_externa TEXT`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS extra JSONB`,
  `ALTER TABLE partidas  ADD COLUMN IF NOT EXISTS extra JSONB`,
  `ALTER TABLE partidas  ADD COLUMN IF NOT EXISTS baja_presupuesto BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE ordenes   ADD COLUMN IF NOT EXISTS ref_externa TEXT`,
  `ALTER TABLE ordenes   ADD COLUMN IF NOT EXISTS extra JSONB`,
  `ALTER TABLE ordenes   ADD COLUMN IF NOT EXISTS baja_presupuesto BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE tareas    ADD COLUMN IF NOT EXISTS ref_externa TEXT`,
  `ALTER TABLE tareas    ADD COLUMN IF NOT EXISTS notas TEXT`,
  `ALTER TABLE tareas    ADD COLUMN IF NOT EXISTS extra JSONB`,
  `ALTER TABLE tareas    ADD COLUMN IF NOT EXISTS baja_presupuesto BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE UNIQUE INDEX IF NOT EXISTS proyectos_ref_idx ON proyectos (ref_externa) WHERE ref_externa IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS partidas_ref_idx  ON partidas  (ref_externa) WHERE ref_externa IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ordenes_ref_idx   ON ordenes   (ref_externa) WHERE ref_externa IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tareas_ref_idx    ON tareas    (ref_externa) WHERE ref_externa IS NOT NULL`,
  // Dependencias entre tareas: "tarea_id va después de depende_de_id (+ espera_h de calendario)"
  `CREATE TABLE IF NOT EXISTS tarea_dependencias (
     tarea_id       INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     depende_de_id  INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     espera_h       NUMERIC(5,1) NOT NULL DEFAULT 0,
     PRIMARY KEY (tarea_id, depende_de_id),
     CHECK (tarea_id <> depende_de_id)
   )`,
  `CREATE INDEX IF NOT EXISTS tarea_dependencias_prev_idx ON tarea_dependencias (depende_de_id)`,
  // Condiciones previas del proyecto (pago, RAL, pilares…), pendientes hasta que se marcan
  `CREATE TABLE IF NOT EXISTS proyecto_condiciones (
     id           SERIAL PRIMARY KEY,
     proyecto_id  INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
     texto        TEXT NOT NULL,
     orden        INT NOT NULL DEFAULT 0,
     cumplida     BOOLEAN NOT NULL DEFAULT FALSE,
     cumplida_por INT REFERENCES usuarios(id),
     cumplida_en  TIMESTAMPTZ
   )`,
  `CREATE INDEX IF NOT EXISTS proyecto_condiciones_idx ON proyecto_condiciones (proyecto_id)`,
  // Asociaciones recordadas: nombre del compositor → área / tipo / recurso del planificador
  `CREATE TABLE IF NOT EXISTS import_alias (
     clase       TEXT NOT NULL,          -- area | tipo:operario | tipo:maquina | tipo:subcontrata | recurso
     nombre      TEXT NOT NULL,          -- normalizado (minúsculas, sin acentos ni espacios dobles)
     destino_id  INT NOT NULL,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (clase, nombre)
   )`,
  `CREATE TABLE IF NOT EXISTS importaciones (
     id           SERIAL PRIMARY KEY,
     proyecto_id  INT REFERENCES proyectos(id) ON DELETE SET NULL,
     ref_externa  TEXT NOT NULL,
     usuario_id   INT REFERENCES usuarios(id),
     origen       JSONB,
     resumen      JSONB,
     archivo      JSONB,
     creado       TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  // 2026-11 · Vínculo del operario: de plantilla o subcontratado (personas de otra empresa o
  // autónomos que trabajan como operarios: cuentan como operarios, tienen oficio y suman horas)
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS vinculo TEXT NOT NULL DEFAULT 'plantilla'`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'recursos_vinculo_check') THEN
       ALTER TABLE recursos ADD CONSTRAINT recursos_vinculo_check CHECK (vinculo IN ('plantilla', 'subcontratado'));
     END IF;
   END $$`,

  // 2026-11 · Las obras son áreas de un proyecto: se ven en el tablero mientras el proyecto está
  // activo y no aparecen entre las áreas fijas (taller, cabina, oficina…)
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS lineas_proyecto_idx ON lineas (proyecto_id)`,
  // Enlaza las obras que ya existían con su proyecto (por nombre, código, dirección u «Obra · …»)
  `UPDATE lineas l SET proyecto_id = p.id
     FROM proyectos p
    WHERE l.tipo = 'obra' AND l.proyecto_id IS NULL
      AND (lower(l.nombre) IN (lower(p.nombre), lower(p.codigo))
           OR (p.obra IS NOT NULL AND (lower(l.ubicacion) = lower(p.obra) OR lower(l.nombre) = lower('Obra · ' || p.obra))))`,
  // …y las que solo usan tareas de un mismo proyecto
  `UPDATE lineas l SET proyecto_id = x.pid
     FROM (SELECT t.linea_id, min(o.proyecto_id) AS pid, count(DISTINCT o.proyecto_id) AS n
             FROM tareas t JOIN ordenes o ON o.id = t.orden_id
            WHERE o.proyecto_id IS NOT NULL AND t.linea_id IS NOT NULL GROUP BY t.linea_id) x
    WHERE l.id = x.linea_id AND x.n = 1 AND l.tipo = 'obra' AND l.proyecto_id IS NULL`,

  // 2026-11 · Semillero: departamentos, puestos de un solo trabajo a la vez y referencias estables
  `CREATE TABLE IF NOT EXISTS departamentos (
     id     SERIAL PRIMARY KEY,
     clave  TEXT NOT NULL UNIQUE,
     nombre TEXT NOT NULL,
     orden  INT NOT NULL DEFAULT 0
   )`,
  `ALTER TABLE lineas   ADD COLUMN IF NOT EXISTS departamento_id INT REFERENCES departamentos(id) ON DELETE SET NULL`,
  `ALTER TABLE lineas   ADD COLUMN IF NOT EXISTS exclusiva BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE lineas   ADD COLUMN IF NOT EXISTS descripcion TEXT`,
  `ALTER TABLE lineas   ADD COLUMN IF NOT EXISTS ref_semilla TEXT`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS departamento_id INT REFERENCES departamentos(id) ON DELETE SET NULL`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS ref_semilla TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lineas_semilla_idx   ON lineas (ref_semilla) WHERE ref_semilla IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS recursos_semilla_idx ON recursos (ref_semilla) WHERE ref_semilla IS NOT NULL`,
  // 2026-11 · Usuarios: roles configurables con permisos, enlaces de activación / recuperación
  `CREATE TABLE IF NOT EXISTS roles (
     clave        TEXT PRIMARY KEY,
     nombre       TEXT NOT NULL,
     descripcion  TEXT,
     permisos     TEXT[] NOT NULL DEFAULT '{}',
     sistema      BOOLEAN NOT NULL DEFAULT FALSE,
     orden        INT NOT NULL DEFAULT 0
   )`,
  `INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
     ('admin', 'Administrador', 'Todo, incluidos usuarios y roles', '{planificar,proyectos,recursos,usuarios}', TRUE, 1),
     ('planificador', 'Planificador', 'Planifica en el tablero y gestiona proyectos y OTs', '{planificar,proyectos}', FALSE, 2),
     ('consulta', 'Consulta', 'Solo ve, no cambia nada', '{}', FALSE, 3)
   ON CONFLICT (clave) DO NOTHING`,
  // el rol pasa de una lista fija a la tabla de roles
  `ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'usuarios_rol_fk') THEN
       ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_fk FOREIGN KEY (rol) REFERENCES roles(clave) ON UPDATE CASCADE;
     END IF;
   END $$`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS recurso_id INT REFERENCES recursos(id) ON DELETE SET NULL`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ultimo_acceso TIMESTAMPTZ`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_cambiada TIMESTAMPTZ`,
  `ALTER TABLE sesiones ADD COLUMN IF NOT EXISTS creada TIMESTAMPTZ NOT NULL DEFAULT now()`,
  // Enlaces de un solo uso para activar la cuenta o restablecer la contraseña (se guarda el hash)
  `CREATE TABLE IF NOT EXISTS enlaces_acceso (
     id          SERIAL PRIMARY KEY,
     usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     token_hash  TEXT NOT NULL UNIQUE,
     tipo        TEXT NOT NULL CHECK (tipo IN ('activar', 'recuperar')),
     expira      TIMESTAMPTZ NOT NULL,
     usado       TIMESTAMPTZ,
     pedido_por_usuario BOOLEAN NOT NULL DEFAULT FALSE,   -- «¿Has olvidado tu contraseña?»
     enviado     BOOLEAN NOT NULL DEFAULT FALSE,          -- se mandó por correo
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL
   )`,
  `CREATE INDEX IF NOT EXISTS enlaces_acceso_usuario_idx ON enlaces_acceso (usuario_id)`,
  // 2026-11 · Ausencias (vacaciones, bajas, averías…) y festivos
  `CREATE TABLE IF NOT EXISTS festivos (
     fecha   DATE PRIMARY KEY,
     nombre  TEXT NOT NULL,
     ambito  TEXT NOT NULL DEFAULT 'general' CHECK (ambito IN ('general', 'local', 'empresa'))
   )`,
  `CREATE TABLE IF NOT EXISTS ausencias (
     id          SERIAL PRIMARY KEY,
     recurso_id  INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     tipo        TEXT NOT NULL CHECK (tipo IN ('vacaciones', 'baja', 'permiso', 'formacion', 'averia', 'mantenimiento', 'itv', 'otro')),
     desde       DATE NOT NULL,
     hasta       DATE NOT NULL,
     hora_desde  NUMERIC(4,2),            -- solo en ausencias de unas horas (un único día)
     hora_hasta  NUMERIC(4,2),
     notas       TEXT,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     CHECK (hasta >= desde),
     CHECK ((hora_desde IS NULL) = (hora_hasta IS NULL)),
     CHECK (hora_desde IS NULL OR (desde = hasta AND hora_hasta > hora_desde))
   )`,
  `CREATE INDEX IF NOT EXISTS ausencias_recurso_idx ON ausencias (recurso_id, desde, hasta)`,
  // tipo «falta sin avisar» (se rehace la comprobación con la lista completa)
  // Faltas: justificante pendiente / presentado (si) / no presentado (no)
  `ALTER TABLE ausencias ADD COLUMN IF NOT EXISTS justificante TEXT CHECK (justificante IN ('pendiente', 'si', 'no'))`,
  `UPDATE ausencias SET justificante = 'pendiente' WHERE tipo = 'falta' AND justificante IS NULL`,
  `ALTER TABLE ausencias DROP CONSTRAINT IF EXISTS ausencias_tipo_check`,
  `ALTER TABLE ausencias ADD CONSTRAINT ausencias_tipo_check
     CHECK (tipo IN ('vacaciones', 'baja', 'permiso', 'formacion', 'falta', 'averia', 'mantenimiento', 'itv', 'otro'))`,
  `CREATE INDEX IF NOT EXISTS ausencias_fechas_idx ON ausencias (desde, hasta)`,
  // días de vacaciones al año de cada persona (vacío = los de convenio, VACACIONES_DIAS)
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS dias_vacaciones NUMERIC(4,1)`,
  // Festivos de Illes Balears + locales de Sant Lluís (BOIB). Solo se cargan si ese año no tiene ninguno.
  `INSERT INTO festivos (fecha, nombre, ambito)
   SELECT v.fecha::date, v.nombre, v.ambito FROM (VALUES
     ('2026-01-01', 'Año Nuevo', 'general'), ('2026-01-06', 'Epifanía del Señor', 'general'),
     ('2026-01-17', 'Sant Antoni', 'local'), ('2026-03-02', 'Día siguiente al Día de les Illes Balears', 'general'),
     ('2026-04-02', 'Jueves Santo', 'general'), ('2026-04-03', 'Viernes Santo', 'general'),
     ('2026-04-06', 'Lunes de Pascua', 'general'), ('2026-05-01', 'Fiesta del Trabajo', 'general'),
     ('2026-08-15', 'Asunción de la Virgen', 'general'), ('2026-09-08', 'Mare de Déu de Gràcia', 'local'),
     ('2026-10-12', 'Fiesta Nacional', 'general'), ('2026-12-08', 'Inmaculada Concepción', 'general'),
     ('2026-12-25', 'Navidad', 'general'), ('2026-12-26', 'Segunda fiesta de Navidad', 'general')
   ) AS v(fecha, nombre, ambito)
   WHERE NOT EXISTS (SELECT 1 FROM festivos WHERE fecha BETWEEN '2026-01-01' AND '2026-12-31')`,
  `INSERT INTO festivos (fecha, nombre, ambito)
   SELECT v.fecha::date, v.nombre, v.ambito FROM (VALUES
     ('2027-01-01', 'Año Nuevo', 'general'), ('2027-01-06', 'Epifanía del Señor', 'general'),
     ('2027-01-07', 'Fiesta local de Sant Lluís', 'local'), ('2027-03-01', 'Día de les Illes Balears', 'general'),
     ('2027-03-25', 'Jueves Santo', 'general'), ('2027-03-26', 'Viernes Santo', 'general'),
     ('2027-03-29', 'Lunes de Pascua', 'general'), ('2027-05-01', 'Fiesta del Trabajo', 'general'),
     ('2027-09-08', 'Mare de Déu de Gràcia', 'local'), ('2027-10-12', 'Fiesta Nacional', 'general'),
     ('2027-11-01', 'Todos los Santos', 'general'), ('2027-12-06', 'Día de la Constitución', 'general'),
     ('2027-12-08', 'Inmaculada Concepción', 'general'), ('2027-12-25', 'Navidad', 'general')
   ) AS v(fecha, nombre, ambito)
   WHERE NOT EXISTS (SELECT 1 FROM festivos WHERE fecha BETWEEN '2027-01-01' AND '2027-12-31')`,
  // 2026-11 · Parte del día: lo real frente a lo planificado
  `ALTER TABLE tramos ADD COLUMN IF NOT EXISTS cierre TEXT CHECK (cierre IN ('hecho', 'corregido'))`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS duracion_inicial_h NUMERIC(6,2)`,   // estimación antes de reestimar
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS hecha_en TIMESTAMPTZ`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS hecha_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  // horas reales de cada recurso (persona, máquina, subcontrata) con su coste/hora de ese momento
  `CREATE TABLE IF NOT EXISTS registros (
     id          SERIAL PRIMARY KEY,
     fecha       DATE NOT NULL,
     recurso_id  INT NOT NULL REFERENCES recursos(id),
     tarea_id    INT REFERENCES tareas(id),
     tramo_id    INT REFERENCES tramos(id) ON DELETE SET NULL,
     desde       NUMERIC(4,2),
     hasta       NUMERIC(4,2),
     horas       NUMERIC(5,2) NOT NULL CHECK (horas > 0),
     tipo        TEXT NOT NULL DEFAULT 'productivo' CHECK (tipo IN ('productivo', 'no_productivo')),
     motivo      TEXT,
     notas       TEXT,
     coste_hora  NUMERIC(8,2),
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL
   )`,
  `CREATE INDEX IF NOT EXISTS registros_fecha_idx ON registros (fecha)`,
  `CREATE INDEX IF NOT EXISTS registros_tarea_idx ON registros (tarea_id)`,
  `CREATE INDEX IF NOT EXISTS registros_recurso_idx ON registros (recurso_id, fecha)`,
  `CREATE INDEX IF NOT EXISTS registros_tramo_idx ON registros (tramo_id)`,
  // cada cierre de tramo, con lo que estaba planificado (para la fiabilidad y las desviaciones)
  `CREATE TABLE IF NOT EXISTS tramo_cierres (
     id          SERIAL PRIMARY KEY,
     tramo_id    INT REFERENCES tramos(id) ON DELETE SET NULL,
     tarea_id    INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     fecha       DATE NOT NULL,
     hora_inicio NUMERIC(4,2) NOT NULL,
     duracion_h  NUMERIC(5,2) NOT NULL,
     linea_id    INT REFERENCES lineas(id) ON DELETE SET NULL,
     cierre      TEXT NOT NULL CHECK (cierre IN ('hecho', 'corregido', 'no_hecho')),
     motivo      TEXT,
     notas       TEXT,
     plan        JSONB,
     plan_h      NUMERIC(6,2),     -- horas-persona planificadas
     real_h      NUMERIC(6,2),     -- horas reales registradas (todas las clases de recurso)
     cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cerrado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS tramo_cierres_fecha_idx ON tramo_cierres (fecha)`,
  // para «Deshacer»: cómo estaba la tarea antes del cierre y los tramos que se quitaron al terminarla
  `ALTER TABLE tramo_cierres ADD COLUMN IF NOT EXISTS tarea_antes JSONB`,
  `ALTER TABLE tramo_cierres ADD COLUMN IF NOT EXISTS quitados JSONB`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tramo_cierres_tramo_idx ON tramo_cierres (tramo_id) WHERE tramo_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS dias_cerrados (
     fecha       DATE PRIMARY KEY,
     cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cerrado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // 👤 parte por personas (23/12/2026): qué se decidió de la tarea, quién dio por bueno el día de cada uno y con qué se cerró
  `ALTER TABLE tramo_cierres ADD COLUMN IF NOT EXISTS como TEXT`,
  `ALTER TABLE dias_cerrados ADD COLUMN IF NOT EXISTS sin_explicar JSONB`,
  `CREATE TABLE IF NOT EXISTS parte_revisiones (
     fecha      DATE NOT NULL,
     recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     horas      NUMERIC(6,2) NOT NULL DEFAULT 0,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     en         TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (fecha, recurso_id)
   )`,
  // permiso nuevo: ver informes de horas y costes (el Administrador lo tiene)
  `UPDATE roles SET permisos = array_append(permisos, 'informes') WHERE clave = 'admin' AND NOT ('informes' = ANY(permisos))`,

  /* ---------- Operarios: entrada con PIN y «Mi día» ---------- */
  // usuarios que solo entran con PIN (sin email ni contraseña)
  `ALTER TABLE usuarios ALTER COLUMN email DROP NOT NULL`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS pin_hash TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS usuarios_pin_recurso_idx ON usuarios (recurso_id) WHERE pin_hash IS NOT NULL`,
  `INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
     ('operario', 'Operario', 'Entra con PIN y solo apunta su propio día (Mi día)', '{mi_dia}', FALSE, 90)
   ON CONFLICT (clave) DO NOTHING`,
  // cómo se abrió la sesión (pin en tablet común = sesión corta)
  `ALTER TABLE sesiones ADD COLUMN IF NOT EXISTS via TEXT`,
  // móviles y tablets autorizados para entrar con PIN
  `CREATE TABLE IF NOT EXISTS dispositivos (
     id          SERIAL PRIMARY KEY,
     token_hash  TEXT NOT NULL UNIQUE,
     nombre      TEXT NOT NULL,
     tipo        TEXT NOT NULL CHECK (tipo IN ('comun', 'personal')),
     usuario_id  INT REFERENCES usuarios(id) ON DELETE CASCADE,   -- personal: el operario dueño del móvil
     activo      BOOLEAN NOT NULL DEFAULT TRUE,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ultimo_uso  TIMESTAMPTZ
   )`,
  // enlaces de un solo uso para dar de alta el móvil de un operario
  `CREATE TABLE IF NOT EXISTS altas_movil (
     token_hash  TEXT PRIMARY KEY,
     usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     expira      TIMESTAMPTZ NOT NULL,
     usado       TIMESTAMPTZ,
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  // lo que declara cada operario de su día (lo confirma el encargado en el parte)
  `CREATE TABLE IF NOT EXISTS declaraciones (
     id             SERIAL PRIMARY KEY,
     fecha          DATE NOT NULL,
     recurso_id     INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     tipo           TEXT NOT NULL CHECK (tipo IN ('tramo', 'productivo', 'no_productivo')),
     tramo_id       INT REFERENCES tramos(id) ON DELETE CASCADE,
     tarea_id       INT REFERENCES tareas(id) ON DELETE CASCADE,
     estado         TEXT CHECK (estado IN ('hecho', 'parcial', 'no')),
     desde          NUMERIC(4,2),
     hasta          NUMERIC(4,2),
     terminada      BOOLEAN,
     motivo         TEXT,
     notas          TEXT,
     usuario_id     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     actualizado    TIMESTAMPTZ NOT NULL DEFAULT now(),
     resuelto       TEXT CHECK (resuelto IN ('confirmado', 'descartado')),
     resuelto_en    TIMESTAMPTZ,
     resuelto_por   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     registro_id    INT REFERENCES registros(id) ON DELETE SET NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS declaraciones_tramo_idx ON declaraciones (tramo_id, recurso_id) WHERE tramo_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS declaraciones_fecha_idx ON declaraciones (fecha, recurso_id)`,
  /* ---------- App del operario: fotos, vacaciones, avisos, incidencias ---------- */
  // fotos y documentos (justificantes, incidencias…) guardados en la base de datos
  `CREATE TABLE IF NOT EXISTS archivos (
     id          SERIAL PRIMARY KEY,
     tipo        TEXT NOT NULL,                  -- image/jpeg, application/pdf…
     bytes       INT NOT NULL,
     nombre      TEXT,
     datos       BYTEA NOT NULL,
     ref_tipo    TEXT,                           -- ausencia | incidencia (NULL = aún sin usar)
     ref_id      INT,
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS archivos_ref_idx ON archivos (ref_tipo, ref_id)`,
  // permisos para aprobar vacaciones (dos pasos) y roles de partida
  `UPDATE roles SET permisos = permisos || ARRAY['vacaciones_ops','vacaciones_rrhh']
    WHERE clave = 'admin' AND NOT ('vacaciones_ops' = ANY(permisos))`,
  `INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
     ('operaciones', 'Operaciones', 'Planifica, gestiona proyectos y recursos; primer visto bueno de vacaciones', '{planificar,proyectos,recursos,informes,vacaciones_ops}', FALSE, 4),
     ('rrhh', 'RRHH', 'Personas, ausencias y aprobación final de vacaciones', '{recursos,informes,vacaciones_rrhh}', FALSE, 5)
   ON CONFLICT (clave) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS solicitudes_vacaciones (
     id          SERIAL PRIMARY KEY,
     recurso_id  INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     desde       DATE NOT NULL,
     hasta       DATE NOT NULL,
     dias        NUMERIC(5,2) NOT NULL,
     notas       TEXT,
     estado      TEXT NOT NULL DEFAULT 'pendiente_ops'
                 CHECK (estado IN ('pendiente_ops', 'pendiente_rrhh', 'aprobada', 'rechazada', 'anulada')),
     ops_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ops_en      TIMESTAMPTZ,
     ops_nota    TEXT,
     rrhh_por    INT REFERENCES usuarios(id) ON DELETE SET NULL,
     rrhh_en     TIMESTAMPTZ,
     rrhh_nota   TEXT,
     ausencia_id INT REFERENCES ausencias(id) ON DELETE SET NULL,
     usuario_id  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     CHECK (hasta >= desde)
   )`,
  // ausencias avisadas por el propio operario desde su móvil
  `ALTER TABLE ausencias ADD COLUMN IF NOT EXISTS avisado_en TIMESTAMPTZ`,
  `ALTER TABLE ausencias ADD COLUMN IF NOT EXISTS aviso_motivo TEXT`,
  `CREATE TABLE IF NOT EXISTS incidencias (
     id           SERIAL PRIMARY KEY,
     fecha        DATE NOT NULL,
     recurso_id   INT REFERENCES recursos(id) ON DELETE SET NULL,     -- quien la avisa
     usuario_id   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     tipo         TEXT NOT NULL CHECK (tipo IN ('material', 'averia', 'calidad', 'seguridad', 'otro')),
     texto        TEXT NOT NULL,
     tramo_id     INT REFERENCES tramos(id) ON DELETE SET NULL,
     tarea_id     INT REFERENCES tareas(id) ON DELETE SET NULL,
     maquina_id   INT REFERENCES recursos(id) ON DELETE SET NULL,
     estado       TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'resuelta')),
     resuelta_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     resuelta_en  TIMESTAMPTZ,
     resolucion   TEXT,
     creado       TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS incidencias_estado_idx ON incidencias (estado, fecha)`,
  /* ---------- Bandeja de capturas (GTD): texto, audio, foto, vídeo → tarea / asunto / información ---------- */
  `ALTER TABLE archivos ADD COLUMN IF NOT EXISTS ruta TEXT`,
  `ALTER TABLE archivos ALTER COLUMN datos DROP NOT NULL`,
  `CREATE TABLE IF NOT EXISTS capturas (
     id              SERIAL PRIMARY KEY,
     creado          TIMESTAMPTZ NOT NULL DEFAULT now(),
     usuario_id      INT REFERENCES usuarios(id) ON DELETE SET NULL,     -- quien la capturó
     recurso_id      INT REFERENCES recursos(id) ON DELETE SET NULL,     -- su ficha (si es operario)
     texto           TEXT,
     categoria       TEXT CHECK (categoria IN ('material', 'averia', 'calidad', 'seguridad', 'mejora', 'otro')),
     proyecto_id     INT REFERENCES proyectos(id) ON DELETE SET NULL,
     orden_id        INT REFERENCES ordenes(id) ON DELETE SET NULL,
     tramo_id        INT REFERENCES tramos(id) ON DELETE SET NULL,
     tarea_id        INT REFERENCES tareas(id) ON DELETE SET NULL,
     maquina_id      INT REFERENCES recursos(id) ON DELETE SET NULL,
     estado          TEXT NOT NULL DEFAULT 'bandeja'
                     CHECK (estado IN ('bandeja', 'asunto', 'tarea', 'info', 'resuelta', 'descartada')),
     prioridad       TEXT NOT NULL DEFAULT 'normal' CHECK (prioridad IN ('alta', 'normal', 'baja')),
     responsable_id  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     fecha_limite    DATE,
     tarea_creada_id INT REFERENCES tareas(id) ON DELETE SET NULL,
     nota            TEXT,                                               -- del supervisor
     clasificada_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     clasificada_en  TIMESTAMPTZ,
     resuelta_por    INT REFERENCES usuarios(id) ON DELETE SET NULL,
     resuelta_en     TIMESTAMPTZ,
     resolucion      TEXT,
     origen_incidencia_id INT UNIQUE
   )`,
  `CREATE INDEX IF NOT EXISTS capturas_estado_idx ON capturas (estado, creado)`,
  // las incidencias pasan a ser capturas (una sola bandeja)
  `INSERT INTO capturas (creado, usuario_id, recurso_id, texto, categoria, proyecto_id, orden_id, tramo_id, tarea_id, maquina_id,
                         estado, resuelta_por, resuelta_en, resolucion, origen_incidencia_id)
   SELECT i.creado, i.usuario_id, i.recurso_id, i.texto, i.tipo, o.proyecto_id, t.orden_id, i.tramo_id, i.tarea_id, i.maquina_id,
          CASE WHEN i.estado = 'abierta' THEN 'bandeja' ELSE 'resuelta' END, i.resuelta_por, i.resuelta_en, i.resolucion, i.id
     FROM incidencias i LEFT JOIN tareas t ON t.id = i.tarea_id LEFT JOIN ordenes o ON o.id = t.orden_id
    WHERE NOT EXISTS (SELECT 1 FROM capturas c WHERE c.origen_incidencia_id = i.id)`,
  `UPDATE archivos a SET ref_tipo = 'captura', ref_id = c.id FROM capturas c
    WHERE a.ref_tipo = 'incidencia' AND a.ref_id = c.origen_incidencia_id`,
  /* ---------- Avisos al móvil (notificaciones push) ---------- */
  `CREATE TABLE IF NOT EXISTS ajustes (clave TEXT PRIMARY KEY, valor JSONB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS push_suscripciones (
     id          SERIAL PRIMARY KEY,
     usuario_id  INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     endpoint    TEXT NOT NULL UNIQUE,
     p256dh      TEXT NOT NULL,
     auth        TEXT NOT NULL,
     agente      TEXT,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     ultimo_ok   TIMESTAMPTZ
   )`,
  // qué avisos quiere cada uno y sus horas de silencio (NULL = los de por defecto)
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS avisos JSONB`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS roles_extra TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS tema TEXT`,
  // permisos a mano por persona, encima de sus roles (los roles son plantillas)
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS permisos_mas TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS permisos_menos TEXT[] NOT NULL DEFAULT '{}'`,
  // memoria de los avisos programados (firma del plan, último resumen, recordatorios enviados)
  `CREATE TABLE IF NOT EXISTS push_estado (clave TEXT PRIMARY KEY, valor TEXT, actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS dias_enviados (
     fecha       DATE NOT NULL,
     recurso_id  INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     enviado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
     usuario_id  INT REFERENCES usuarios(id) ON DELETE SET NULL,
     PRIMARY KEY (fecha, recurso_id)
   )`,

  // 2026-11 · Se retira el primer módulo de materiales (BOM, corte, almacén): se empieza por lo simple.
  // Sus tablas estaban vacías. Los proveedores (importados de Notion) se conservan para más adelante.
  `DROP TABLE IF EXISTS material_grupos`,
  `DROP TABLE IF EXISTS materiales`,
  `ALTER TABLE ordenes DROP COLUMN IF EXISTS bom_en`,
  `ALTER TABLE ordenes DROP COLUMN IF EXISTS bom_por`,
  `UPDATE roles SET permisos = array_remove(array_remove(permisos, 'materiales'), 'almacen')
    WHERE permisos && ARRAY['materiales','almacen']`,
  `DELETE FROM roles r WHERE r.clave = 'almacen' AND NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.rol = r.clave)`,
  `CREATE TABLE IF NOT EXISTS proveedores (
     id           SERIAL PRIMARY KEY,
     nombre       TEXT NOT NULL,
     email        TEXT,
     telefono     TEXT,
     contacto     TEXT,
     localidad    TEXT,
     zona         TEXT NOT NULL DEFAULT 'menorca',
     transporte   TEXT NOT NULL DEFAULT 'proveedor',
     materiales   TEXT[] NOT NULL DEFAULT '{}',
     web          TEXT,
     notas        TEXT,
     activo       BOOLEAN NOT NULL DEFAULT TRUE,
     ref_notion   TEXT UNIQUE,
     creado       TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,

  // 2026-11 · Materiales y herramientas: catálogo (con sugerencias) y lista por OT, cada línea en
  // una o varias tareas de la OT
  `CREATE TABLE IF NOT EXISTS catalogo (
     id          SERIAL PRIMARY KEY,
     tipo        TEXT NOT NULL CHECK (tipo IN ('material', 'herramienta')),
     familia     TEXT NOT NULL DEFAULT 'Otros',
     nombre      TEXT NOT NULL,
     unidad      TEXT,
     detalle     TEXT,
     origen      TEXT NOT NULL DEFAULT 'usuario' CHECK (origen IN ('base', 'usuario')),
     activo      BOOLEAN NOT NULL DEFAULT TRUE,
     creado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por  INT REFERENCES usuarios(id) ON DELETE SET NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS catalogo_nombre_idx ON catalogo (tipo, lower(nombre))`,
  `DROP TABLE IF EXISTS ot_llevar_tareas`,
  `DROP TABLE IF EXISTS ot_llevar`,
  `DROP TABLE IF EXISTS tarea_llevar`,

  // 2026-11 · Circuito de material:
  //   Técnico (Sofía) define el ESCANDALLO de la partida → Logística (Sergio) dice qué hay en stock →
  //   lo que falta lo pide Compras → Logística lo recibe → aviso a los operarios de la tarea.
  //   Operaciones (Adrián) ASIGNA el material del escandallo y las herramientas a las tareas de las OTs.
  `CREATE TABLE IF NOT EXISTS partida_escandallo (
     id             SERIAL PRIMARY KEY,
     partida_id     INT NOT NULL REFERENCES partidas(id) ON DELETE CASCADE,
     catalogo_id    INT REFERENCES catalogo(id) ON DELETE SET NULL,
     descripcion    TEXT NOT NULL,
     cantidad       NUMERIC(12,3) NOT NULL CHECK (cantidad > 0),
     unidad         TEXT,
     nota           TEXT,
     orden          INT NOT NULL DEFAULT 0,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     -- logística: cuánto hay en stock (NULL = sin revisar)
     stock          NUMERIC(12,3),
     stock_por      INT REFERENCES usuarios(id) ON DELETE SET NULL,
     stock_en       TIMESTAMPTZ,
     -- compra de lo que falta: por_pedir → pedido → recibido
     compra         TEXT CHECK (compra IN ('por_pedir', 'pedido', 'recibido')),
     proveedor_id   INT REFERENCES proveedores(id) ON DELETE SET NULL,
     fecha_prevista DATE,
     pedido_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     pedido_en      TIMESTAMPTZ,
     recibido_por   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     recibido_en    TIMESTAMPTZ,
     nota_logistica TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS partida_escandallo_idx ON partida_escandallo (partida_id, orden)`,
  `ALTER TABLE partidas ADD COLUMN IF NOT EXISTS escandallo_enviado TIMESTAMPTZ`,
  // enlaces (web del fabricante, ficha técnica…) del material; las fotos y PDF van en «archivos» (ref_tipo = 'escandallo')
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS enlaces TEXT[] NOT NULL DEFAULT '{}'`,
  `CREATE TABLE IF NOT EXISTS tarea_material (
     id             SERIAL PRIMARY KEY,
     escandallo_id  INT NOT NULL REFERENCES partida_escandallo(id) ON DELETE CASCADE,
     tarea_id       INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     cantidad       NUMERIC(12,3) NOT NULL CHECK (cantidad > 0),
     creado         TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     UNIQUE (escandallo_id, tarea_id)
   )`,
  `CREATE INDEX IF NOT EXISTS tarea_material_tarea_idx ON tarea_material (tarea_id)`,
  `CREATE TABLE IF NOT EXISTS tarea_herramienta (
     id           SERIAL PRIMARY KEY,
     tarea_id     INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     catalogo_id  INT REFERENCES catalogo(id) ON DELETE SET NULL,
     descripcion  TEXT NOT NULL,
     cantidad     NUMERIC(12,3),
     nota         TEXT,
     creado       TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por   INT REFERENCES usuarios(id) ON DELETE SET NULL
   )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS tarea_herramienta_unica ON tarea_herramienta (tarea_id, lower(descripcion))`,
  // Equipamiento fijo de un área: máquinas (recursos con «fijo_area») y otros elementos (texto).
  // Lo que se planifica en el área lo lleva solo (requisitos cumplidos, detalle, Mi día)
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS equipamiento TEXT[] NOT NULL DEFAULT '{}'`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS fijo_area BOOLEAN NOT NULL DEFAULT FALSE`,
  // Importación s360-import/2: material del escandallo con ref del compositor, desglose de tiempos de la tarea,
  // y marca de lo que vino importado (para reimportar sin pisar lo añadido a mano)
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS ref_externa TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS partida_escandallo_ref ON partida_escandallo (ref_externa) WHERE ref_externa IS NOT NULL`,
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS baja_presupuesto BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS desglose JSONB`,
  `ALTER TABLE tarea_herramienta ADD COLUMN IF NOT EXISTS importada BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE tarea_material ADD COLUMN IF NOT EXISTS importada BOOLEAN NOT NULL DEFAULT FALSE`,
  // Nº de pedido al proveedor (al marcar «pedido») y nº de albarán (al recibir)
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS num_pedido TEXT`,
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS num_albaran TEXT`,
  // Incidencias del material (llegó una parte, dañado, equivocado, no llegó…): comentario + fotos
  `CREATE TABLE IF NOT EXISTS escandallo_incidencias (
     id SERIAL PRIMARY KEY,
     escandallo_id INT NOT NULL REFERENCES partida_escandallo(id) ON DELETE CASCADE,
     texto TEXT NOT NULL,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     resuelta_en TIMESTAMPTZ,
     resuelta_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  // Mi día: el operario marca que ha cogido cada equipo (máquina) asignado a su tramo
  `CREATE TABLE IF NOT EXISTS equipo_check (
     recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     tramo_id INT NOT NULL REFERENCES tramos(id) ON DELETE CASCADE,
     maquina_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     marcado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (recurso_id, tramo_id, maquina_id))`,
  // Mi día: cada operario marca el material que ha recibido y las herramientas que ha preparado
  `CREATE TABLE IF NOT EXISTS llevar_check (
     recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     tipo TEXT NOT NULL CHECK (tipo IN ('material', 'herramienta')),
     item_id INT NOT NULL,
     marcado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
     PRIMARY KEY (recurso_id, tipo, item_id))`,
  // Tipos de máquina por naturaleza (familia) y uso (taller / obra / taller y obra): sustituye al tipo comodín
  // «Equipo portátil para obra». Se rellena una vez por nombre; luego se edita en Recursos › Tipos.
  `ALTER TABLE tipos_recurso ADD COLUMN IF NOT EXISTS familia TEXT`,
  `ALTER TABLE tipos_recurso ADD COLUMN IF NOT EXISTS uso TEXT`,
  `UPDATE tipos_recurso t SET familia = m.familia, uso = COALESCE(t.uso, m.uso) FROM (VALUES
     ('soldadora mig/mag', 'Soldadura', 'ambos'), ('soldadora mma (electrodo)', 'Soldadura', 'ambos'), ('soldadora tig', 'Soldadura', 'taller'),
     ('soldadora láser', 'Soldadura', 'taller'),
     ('sierra semi automatica', 'Corte y mecanizado', 'taller'), ('cortadora de disco (aluminio)', 'Corte y mecanizado', 'taller'),
     ('fresadora de cerraduras', 'Corte y mecanizado', 'taller'), ('punzonadora de lamas y troqueles', 'Corte y mecanizado', 'taller'),
     ('taladro magnético', 'Fijación y montaje', 'ambos'), ('llave de impacto', 'Fijación y montaje', 'ambos'),
     ('remachadora', 'Fijación y montaje', 'ambos'), ('remachadora de tuercas', 'Fijación y montaje', 'ambos'),
     ('andamio', 'Elevación y acceso', 'obra'), ('carretilla elevadora (toro)', 'Elevación y acceso', 'taller'),
     ('camión', 'Vehículos y transporte', 'ambos'), ('furgón / furgoneta', 'Vehículos y transporte', 'ambos'),
     ('kit de medición', 'Medición', 'ambos'), ('equipo de pintura (airless / pistola)', 'Pintura', 'taller'),
     ('impresora 3d', 'Oficina técnica', 'taller')
   ) AS m(nombre, familia, uso) WHERE t.clase = 'maquina' AND t.familia IS NULL AND lower(t.nombre) = m.nombre`,
  // Capacidades (saber hacer) de las personas: lo que pide una tarea es una capacidad, no una categoría
  `CREATE TABLE IF NOT EXISTS capacidades (
     id SERIAL PRIMARY KEY,
     familia TEXT NOT NULL DEFAULT 'Otras',
     nombre TEXT NOT NULL,
     orden INT NOT NULL DEFAULT 0,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS capacidades_nombre ON capacidades (lower(nombre))`,
  `CREATE TABLE IF NOT EXISTS recurso_capacidades (
     recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     capacidad_id INT NOT NULL REFERENCES capacidades(id) ON DELETE CASCADE,
     PRIMARY KEY (recurso_id, capacidad_id))`,
  // lo que el operario dice que sabe hacer (desde Mi día) queda «propuesta» hasta que un supervisor la valida
  `ALTER TABLE recurso_capacidades ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'validada'`,
  `ALTER TABLE recurso_capacidades ADD COLUMN IF NOT EXISTS propuesta_en TIMESTAMPTZ`,
  `ALTER TABLE recurso_capacidades ADD COLUMN IF NOT EXISTS validada_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE recurso_capacidades ADD COLUMN IF NOT EXISTS validada_en TIMESTAMPTZ`,
  // Mi perfil: datos personales que rellena el propio operario (DNI, dirección, contacto de emergencia, tallas…)
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS perfil JSONB NOT NULL DEFAULT '{}'`,
  `CREATE TABLE IF NOT EXISTS tarea_capacidades (
     tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     capacidad_id INT NOT NULL REFERENCES capacidades(id) ON DELETE CASCADE,
     cantidad INT NOT NULL DEFAULT 1 CHECK (cantidad BETWEEN 1 AND 50),
     PRIMARY KEY (tarea_id, capacidad_id))`,
  `INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
     ('tecnico', 'Técnico', 'Define el escandallo de las partidas', '{escandallo,informes}', FALSE, 6),
     ('logistica', 'Logística', 'Revisa el stock y recibe el material', '{logistica}', FALSE, 7),
     ('compras', 'Compras', 'Pide a proveedores lo que falta', '{compras}', FALSE, 8)
   ON CONFLICT (clave) DO NOTHING`,
  `UPDATE roles SET permisos = permisos || ARRAY['escandallo','logistica','compras']
    WHERE clave = 'admin' AND NOT ('escandallo' = ANY(permisos))`,
  // 2026-11 · Control de costes: PVP y presupuesto de coste por partida (los trae el compositor o se escriben)
  `ALTER TABLE partidas ADD COLUMN IF NOT EXISTS pvp NUMERIC(12,2)`,
  `ALTER TABLE partidas ADD COLUMN IF NOT EXISTS presupuesto JSONB NOT NULL DEFAULT '{}'`,
  `UPDATE partidas SET pvp = (extra->>'importe_eur')::numeric
    WHERE pvp IS NULL AND jsonb_typeof(extra->'importe_eur') = 'number'`,
  // permiso «costes»: solo Administrador, Operaciones y Dirección (una sola vez: luego se gestiona en Usuarios)
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_costes') THEN
       INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
         ('direccion', 'Dirección', 'Informes y control de costes', '{informes,costes}', FALSE, 9)
       ON CONFLICT (clave) DO NOTHING;
       UPDATE roles SET permisos = array_append(permisos, 'costes')
        WHERE clave IN ('admin', 'operaciones', 'direccion') AND NOT ('costes' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_costes', 'true');
     END IF;
   END $$`,
  // 2026-11 · Compras: ficha de proveedor completa, pedidos de compra con aprobación y envío por correo
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS cif TEXT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS email_admin TEXT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS forma_pago TEXT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS plazo_dias INT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS portes TEXT`,
  `CREATE TABLE IF NOT EXISTS pedidos_compra (
     id             SERIAL PRIMARY KEY,
     codigo         TEXT NOT NULL UNIQUE,
     proveedor_id   INT REFERENCES proveedores(id) ON DELETE SET NULL,
     estado         TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador','por_aprobar','aprobado','enviado','anulado')),
     fecha_entrega  DATE,
     entregar_en    TEXT,
     referencia     TEXT,
     forma_pago     TEXT,
     observaciones  TEXT,
     total          NUMERIC(12,2) NOT NULL DEFAULT 0,
     creado_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now(),
     aprobacion_pedida_en TIMESTAMPTZ,
     aprobado_por   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     aprobado_en    TIMESTAMPTZ,
     rechazo        TEXT,
     enviado_por    INT REFERENCES usuarios(id) ON DELETE SET NULL,
     enviado_en     TIMESTAMPTZ,
     enviado_a      TEXT,
     enviado_correo BOOLEAN NOT NULL DEFAULT FALSE
   )`,
  `CREATE TABLE IF NOT EXISTS pedido_compra_lineas (
     id             SERIAL PRIMARY KEY,
     pedido_id      INT NOT NULL REFERENCES pedidos_compra(id) ON DELETE CASCADE,
     escandallo_id  INT REFERENCES partida_escandallo(id) ON DELETE SET NULL,
     descripcion    TEXT NOT NULL,
     cantidad       NUMERIC(12,3) NOT NULL DEFAULT 0,
     unidad         TEXT,
     precio         NUMERIC(12,4),
     orden          INT NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS pedido_compra_lineas_idx ON pedido_compra_lineas (pedido_id, orden)`,
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS pedido_compra_id INT REFERENCES pedidos_compra(id) ON DELETE SET NULL`,
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS precio_pedido NUMERIC(12,4)`,
  // permiso «aprobar_compras»: Dirección y Administrador (una vez)
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_aprobar_compras') THEN
       UPDATE roles SET permisos = array_append(permisos, 'aprobar_compras')
        WHERE clave IN ('admin', 'direccion') AND NOT ('aprobar_compras' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_aprobar_compras', 'true');
     END IF;
   END $$`,
  // 2026-11 · Peticiones de precio a proveedores (SOL-AAAA-NNNN): ofertas, comparativo y pedidos
  `CREATE TABLE IF NOT EXISTS solicitudes_precio (
     id             SERIAL PRIMARY KEY,
     codigo         TEXT NOT NULL UNIQUE,
     estado         TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','cerrada','anulada')),
     responder_antes DATE,
     necesario_el   DATE,
     notas          TEXT,
     creado_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now(),
     cerrado_en     TIMESTAMPTZ
   )`,
  `CREATE TABLE IF NOT EXISTS solicitud_lineas (
     id             SERIAL PRIMARY KEY,
     solicitud_id   INT NOT NULL REFERENCES solicitudes_precio(id) ON DELETE CASCADE,
     escandallo_id  INT REFERENCES partida_escandallo(id) ON DELETE SET NULL,
     descripcion    TEXT NOT NULL,
     cantidad       NUMERIC(12,3) NOT NULL DEFAULT 0,
     unidad         TEXT,
     orden          INT NOT NULL DEFAULT 0,
     elegido        INT
   )`,
  `CREATE TABLE IF NOT EXISTS solicitud_proveedores (
     id             SERIAL PRIMARY KEY,
     solicitud_id   INT NOT NULL REFERENCES solicitudes_precio(id) ON DELETE CASCADE,
     proveedor_id   INT NOT NULL REFERENCES proveedores(id) ON DELETE CASCADE,
     estado         TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','enviada','respondida','no_oferta')),
     enviado_en     TIMESTAMPTZ,
     enviado_correo BOOLEAN NOT NULL DEFAULT FALSE,
     enviado_a      TEXT,
     recordado_en   TIMESTAMPTZ,
     respondido_en  TIMESTAMPTZ,
     fecha_entrega  DATE,
     portes         NUMERIC(12,2),
     ref_oferta     TEXT,
     notas          TEXT,
     UNIQUE (solicitud_id, proveedor_id)
   )`,
  `CREATE TABLE IF NOT EXISTS solicitud_precios (
     sp_id          INT NOT NULL REFERENCES solicitud_proveedores(id) ON DELETE CASCADE,
     linea_id       INT NOT NULL REFERENCES solicitud_lineas(id) ON DELETE CASCADE,
     precio         NUMERIC(12,4) NOT NULL,
     PRIMARY KEY (sp_id, linea_id)
   )`,
  `ALTER TABLE partida_escandallo ADD COLUMN IF NOT EXISTS solicitud_id INT REFERENCES solicitudes_precio(id) ON DELETE SET NULL`,
  // 2026-11 · El proveedor responde la petición de precio en la plataforma (enlace sin sesión)
  `ALTER TABLE solicitud_proveedores ADD COLUMN IF NOT EXISTS portal_nonce TEXT,
     ADD COLUMN IF NOT EXISTS portal_visto_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS portal_respondido_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS contacto TEXT,
     ADD COLUMN IF NOT EXISTS lineas_info JSONB NOT NULL DEFAULT '{}'::jsonb`,
  // 2026-11 · Se retira el primer planteamiento de «fabricación externa» (pedidos FE con recorridos)
  `DROP TABLE IF EXISTS fab_eventos, fab_enlaces, fab_partes, fab_pedidos CASCADE`,
  `DELETE FROM ajustes WHERE clave = 'fab_plantillas'`,
  `DELETE FROM archivos WHERE ref_tipo IN ('fab_plano', 'fab_evento', 'fab_pend')`,
  // 2026-11 · Talleres externos: una tarea de una OT la hace un taller de fuera (un proveedor). Cada taller
  // tiene su área en el tablero (tipo 'externo'), que solo sale mientras tiene tareas activas, como las obras.
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS lineas_externo_idx ON lineas (proveedor_id) WHERE tipo = 'externo'`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS ext_avance INT CHECK (ext_avance BETWEEN 0 AND 100),
     ADD COLUMN IF NOT EXISTS ext_nota TEXT,
     ADD COLUMN IF NOT EXISTS ext_actualizado TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS tareas_proveedor_idx ON tareas (proveedor_id) WHERE proveedor_id IS NOT NULL`,

  // 2026-11 · Códigos jerárquicos: proyecto P-2026-0061 → «61»; sus OTs 61.01, 61.02…; sus tareas 61.02.1, 61.02.2…
  // Automáticos (también al importar o al cambiar una OT de proyecto). El código anterior queda en codigo_antiguo.
  // Si otro proyecto más antiguo ya usa el mismo número (p. ej. P-2027-0061), se antepone el año: «27-61».
  `CREATE OR REPLACE FUNCTION planea_num_proyecto(pid INT) RETURNS TEXT LANGUAGE sql STABLE AS $f$
     WITH p AS (SELECT id, codigo, COALESCE(substring(codigo FROM '(\\d+)\\D*$')::int, id) AS n, substring(codigo FROM '20(\\d\\d)') AS yy
                  FROM proyectos WHERE id = pid)
     SELECT CASE WHEN p.codigo ~ '^\\d\\d-\\d+$' THEN p.codigo   -- código de expediente (26-049): las OT son 26-049.01
                 WHEN EXISTS (SELECT 1 FROM proyectos q WHERE q.id < p.id
                                AND COALESCE(substring(q.codigo FROM '(\\d+)\\D*$')::int, q.id) = p.n)
                 THEN COALESCE(p.yy, p.id::text) || '-' || p.n ELSE p.n::text END
       FROM p $f$`,
  `ALTER TABLE ordenes ADD COLUMN IF NOT EXISTS codigo_antiguo TEXT`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS numero INT, ADD COLUMN IF NOT EXISTS codigo TEXT`,
  // una vez: renumerar lo que hay (OTs por partida y código anterior; tareas por su orden en la OT)
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_codigos_v1') THEN
       UPDATE ordenes SET codigo_antiguo = codigo WHERE codigo_antiguo IS NULL;
       UPDATE ordenes SET codigo = 'tmp-' || id WHERE proyecto_id IS NOT NULL;
       WITH x AS (SELECT o.id, planea_num_proyecto(o.proyecto_id) AS pn,
                         row_number() OVER (PARTITION BY o.proyecto_id ORDER BY pa.orden NULLS LAST, pa.id NULLS LAST, o.codigo_antiguo, o.id) AS rn
                    FROM ordenes o LEFT JOIN partidas pa ON pa.id = o.partida_id WHERE o.proyecto_id IS NOT NULL)
       UPDATE ordenes o SET codigo = x.pn || '.' || lpad(x.rn::text, 2, '0') FROM x WHERE x.id = o.id;
       WITH x AS (SELECT t.id, row_number() OVER (PARTITION BY t.orden_id ORDER BY t.orden_en_of, t.id) AS rn FROM tareas t)
       UPDATE tareas t SET numero = x.rn FROM x WHERE x.id = t.id;
       UPDATE tareas t SET codigo = o.codigo || '.' || t.numero FROM ordenes o WHERE o.id = t.orden_id;
       INSERT INTO ajustes (clave, valor) VALUES ('migr_codigos_v1', 'true'::jsonb);
     END IF;
   END $m$`,
  // OT: código según su proyecto (al crearla, al cambiarla de proyecto o si el proyecto cambia de número)
  `CREATE OR REPLACE FUNCTION planea_codigo_ot() RETURNS trigger LANGUAGE plpgsql AS $f$
   DECLARE pn TEXT; seq INT;
   BEGIN
     IF NEW.proyecto_id IS NULL THEN RETURN NEW; END IF;
     pn := planea_num_proyecto(NEW.proyecto_id);
     IF TG_OP = 'UPDATE' AND NEW.proyecto_id = OLD.proyecto_id THEN
       IF OLD.codigo ~ ('^' || pn || '\\.\\d+$') THEN
         -- el código es automático: lo que llegue (p. ej. el del compositor al reimportar) queda como referencia
         IF NEW.codigo IS DISTINCT FROM OLD.codigo THEN
           IF NEW.codigo !~ '^[0-9-]+\\.\\d+$' THEN NEW.codigo_antiguo := NEW.codigo; END IF;
           NEW.codigo := OLD.codigo;
         END IF;
         RETURN NEW;
       ELSIF OLD.codigo ~ '^[0-9-]+\\.\\d+$' THEN
         -- el proyecto cambió de número: se conserva la secuencia
         NEW.codigo := pn || '.' || split_part(OLD.codigo, '.', 2);
         RETURN NEW;
       END IF;
     END IF;
     IF NEW.codigo IS NOT NULL AND NEW.codigo !~ '^[0-9-]+\\.\\d+$' AND NEW.codigo !~ '^tmp-' AND NEW.codigo_antiguo IS NULL THEN
       NEW.codigo_antiguo := NEW.codigo;
     END IF;
     SELECT COALESCE(max(split_part(codigo, '.', 2)::int), 0) + 1 INTO seq FROM ordenes
      WHERE proyecto_id = NEW.proyecto_id AND codigo ~ ('^' || pn || '\\.\\d+$') AND id <> COALESCE(NEW.id, 0);
     NEW.codigo := pn || '.' || lpad(seq::text, 2, '0');
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS planea_codigo_ot ON ordenes`,
  `CREATE TRIGGER planea_codigo_ot BEFORE INSERT OR UPDATE OF codigo, proyecto_id ON ordenes FOR EACH ROW EXECUTE FUNCTION planea_codigo_ot()`,
  // al cambiar el código de la OT, sus tareas lo siguen
  `CREATE OR REPLACE FUNCTION planea_codigo_ot_tareas() RETURNS trigger LANGUAGE plpgsql AS $f$
   BEGIN
     IF NEW.codigo IS DISTINCT FROM OLD.codigo THEN
       UPDATE tareas SET codigo = NEW.codigo || '.' || numero WHERE orden_id = NEW.id;
     END IF;
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS planea_codigo_ot_tareas ON ordenes`,
  `CREATE TRIGGER planea_codigo_ot_tareas AFTER UPDATE ON ordenes FOR EACH ROW WHEN (NEW.codigo IS DISTINCT FROM OLD.codigo) EXECUTE FUNCTION planea_codigo_ot_tareas()`,
  // tarea: el siguiente número de su OT (no cambia al reordenar: el código es estable)
  `CREATE OR REPLACE FUNCTION planea_codigo_tarea() RETURNS trigger LANGUAGE plpgsql AS $f$
   BEGIN
     IF TG_OP = 'INSERT' OR NEW.orden_id IS DISTINCT FROM OLD.orden_id OR NEW.numero IS NULL THEN
       SELECT COALESCE(max(numero), 0) + 1 INTO NEW.numero FROM tareas WHERE orden_id = NEW.orden_id AND id <> COALESCE(NEW.id, 0);
     END IF;
     NEW.codigo := (SELECT codigo FROM ordenes WHERE id = NEW.orden_id) || '.' || NEW.numero;
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS planea_codigo_tarea ON tareas`,
  `CREATE TRIGGER planea_codigo_tarea BEFORE INSERT OR UPDATE OF orden_id ON tareas FOR EACH ROW EXECUTE FUNCTION planea_codigo_tarea()`,
  // al cambiar el código de un proyecto, sus OTs se renumeran (conservando su secuencia)
  `CREATE OR REPLACE FUNCTION planea_codigo_proyecto() RETURNS trigger LANGUAGE plpgsql AS $f$
   BEGIN
     IF NEW.codigo IS DISTINCT FROM OLD.codigo THEN
       UPDATE ordenes o SET codigo = planea_num_proyecto(NEW.id) || '.' || split_part(o.codigo, '.', 2)
        WHERE o.proyecto_id = NEW.id AND o.codigo ~ '^[0-9-]+\\.\\d+$';
     END IF;
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS planea_codigo_proyecto ON proyectos`,
  `CREATE TRIGGER planea_codigo_proyecto AFTER UPDATE OF codigo ON proyectos FOR EACH ROW EXECUTE FUNCTION planea_codigo_proyecto()`,

  // 2026-11 · Seguimiento de talleres externos: cada taller de una OT tiene su enlace (sin cuenta) para decir
  // cómo van sus tareas (estado, avance, fecha prevista, comentario, fotos, a quién lo entrega). Se envía al pulsar
  // «Comenzar seguimiento». Si pasa su fecha sin terminar, recordatorio por correo una vez al día.
  `CREATE TABLE IF NOT EXISTS ext_seguimientos (
     id              SERIAL PRIMARY KEY,
     orden_id        INT NOT NULL REFERENCES ordenes(id) ON DELETE CASCADE,
     proveedor_id    INT NOT NULL REFERENCES proveedores(id) ON DELETE CASCADE,
     nonce           TEXT NOT NULL,
     email           TEXT,
     activo          BOOLEAN NOT NULL DEFAULT TRUE,
     iniciado_por    INT REFERENCES usuarios(id) ON DELETE SET NULL,
     iniciado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
     enviado_en      TIMESTAMPTZ,
     visto_en        TIMESTAMPTZ,
     actualizado_en  TIMESTAMPTZ,
     recordatorio_en DATE,
     n_recordatorios INT NOT NULL DEFAULT 0,
     UNIQUE (orden_id, proveedor_id)
   )`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS ext_estado TEXT CHECK (ext_estado IN ('sin_empezar','en_curso','terminado','entregado')),
     ADD COLUMN IF NOT EXISTS ext_fin_prevista DATE,
     ADD COLUMN IF NOT EXISTS ext_entregado_a TEXT,
     ADD COLUMN IF NOT EXISTS ext_entregado_proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS ext_entrega_fecha DATE,
     ADD COLUMN IF NOT EXISTS ext_entrega_nota TEXT,
     ADD COLUMN IF NOT EXISTS ext_recibido DATE`,
  `CREATE TABLE IF NOT EXISTS ext_novedades (
     id              SERIAL PRIMARY KEY,
     tarea_id        INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     seguimiento_id  INT REFERENCES ext_seguimientos(id) ON DELETE SET NULL,
     texto           TEXT NOT NULL,
     creado          TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS ext_novedades_tarea_idx ON ext_novedades (tarea_id, creado DESC)`,

  // 2026-11 · Subcontratación: petición de presupuesto y pedido a un taller externo con tareas de una OT (+ transporte…).
  // Usan las mismas peticiones de precio y pedidos de compra, con tipo 'subcontratacion', su OT y líneas enlazadas a tareas.
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'material' CHECK (tipo IN ('material','subcontratacion')),
     ADD COLUMN IF NOT EXISTS orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL`,
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS tipo TEXT NOT NULL DEFAULT 'material' CHECK (tipo IN ('material','subcontratacion')),
     ADD COLUMN IF NOT EXISTS orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL`,
  `ALTER TABLE pedido_compra_lineas ADD COLUMN IF NOT EXISTS tarea_id INT REFERENCES tareas(id) ON DELETE SET NULL`,
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS tarea_id INT REFERENCES tareas(id) ON DELETE SET NULL`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS ext_pedido_id INT REFERENCES pedidos_compra(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS ext_solicitud_id INT REFERENCES solicitudes_precio(id) ON DELETE SET NULL`,

  // 2026-11 · Transportes península → Menorca: envíos (ENV-AAAA-NNNN) con un transportista (Ydica, Tragina…) que llevan
  // piezas de OTs (lo que un taller deja listo para el transporte) y pedidos de material de proveedores de península.
  // El transportista dice cómo va en su enlace (sin cuenta). El coste se reparte entre las OTs (por kg o a mano).
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS transportista BOOLEAN NOT NULL DEFAULT FALSE`,
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_transportistas_v1') THEN
       UPDATE proveedores SET transportista = true WHERE nombre ~* '(ydica|tragina)';
       INSERT INTO ajustes (clave, valor) VALUES ('migr_transportistas_v1', 'true');
     END IF;
   END $m$`,
  `CREATE TABLE IF NOT EXISTS envios (
     id                SERIAL PRIMARY KEY,
     codigo            TEXT NOT NULL UNIQUE,
     transportista_id  INT REFERENCES proveedores(id) ON DELETE SET NULL,
     estado            TEXT NOT NULL DEFAULT 'preparando' CHECK (estado IN ('preparando','recogido','en_barco','en_mao','entregado','anulado')),
     recogida_prevista DATE,
     llegada_prevista  DATE,
     fechas            JSONB NOT NULL DEFAULT '{}'::jsonb,
     entregar_en       TEXT,
     ref_transportista TEXT,
     coste             NUMERIC(12,2),
     reparto           TEXT NOT NULL DEFAULT 'kg' CHECK (reparto IN ('kg','manual')),
     notas             TEXT,
     nota_transportista TEXT,
     nonce             TEXT NOT NULL,
     email             TEXT,
     enviado_en        TIMESTAMPTZ,
     visto_en          TIMESTAMPTZ,
     actualizado_en    TIMESTAMPTZ,
     recordatorio_en   DATE,
     n_recordatorios   INT NOT NULL DEFAULT 0,
     creado_por        INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado            TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS envio_lineas (
     id            SERIAL PRIMARY KEY,
     envio_id      INT NOT NULL REFERENCES envios(id) ON DELETE CASCADE,
     orden_id      INT REFERENCES ordenes(id) ON DELETE SET NULL,
     tarea_id      INT REFERENCES tareas(id) ON DELETE SET NULL,
     pedido_id     INT REFERENCES pedidos_compra(id) ON DELETE SET NULL,
     descripcion   TEXT NOT NULL,
     origen        TEXT,
     bultos        INT,
     kg            NUMERIC(10,1),
     coste_manual  NUMERIC(12,2),
     recogido      BOOLEAN NOT NULL DEFAULT FALSE,
     orden         INT NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS envio_lineas_envio_idx ON envio_lineas (envio_id, orden)`,
  `CREATE INDEX IF NOT EXISTS envio_lineas_tarea_idx ON envio_lineas (tarea_id) WHERE tarea_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS envio_lineas_pedido_idx ON envio_lineas (pedido_id) WHERE pedido_id IS NOT NULL`,

  // 2026-11 · Compras locales (ferretería…): el operario pide desde el móvil, Operaciones autoriza, compra a cuenta
  // (cuenta de crédito de la tienda), sube el ticket y compras lo cuadra con la factura mensual.
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS cuenta_credito BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE TABLE IF NOT EXISTS compras_locales (
     id             SERIAL PRIMARY KEY,
     codigo         TEXT NOT NULL UNIQUE,
     usuario_id     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     proveedor_id   INT REFERENCES proveedores(id) ON DELETE SET NULL,
     tienda         TEXT,
     que            TEXT NOT NULL,
     importe_aprox  NUMERIC(10,2),
     para           TEXT NOT NULL DEFAULT 'ahora' CHECK (para IN ('ahora','manana')),
     tarea_id       INT REFERENCES tareas(id) ON DELETE SET NULL,
     estado         TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','autorizada','rechazada','comprada','cuadrada','anulada')),
     decidido_por   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     decidido_en    TIMESTAMPTZ,
     nota_decision  TEXT,
     importe_real   NUMERIC(10,2),
     num_albaran    TEXT,
     comprado_en    TIMESTAMPTZ,
     factura        TEXT,
     cuadrado_por   INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cuadrado_en    TIMESTAMPTZ,
     recordatorio_en DATE,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS compras_locales_estado_idx ON compras_locales (estado, creado DESC)`,
  `CREATE INDEX IF NOT EXISTS compras_locales_usuario_idx ON compras_locales (usuario_id, creado DESC)`,
  // 2026-11 · Recibir en el móvil: envíos (por línea y bultos, albarán, incidencia) y piezas que trae un taller
  `ALTER TABLE envio_lineas ADD COLUMN IF NOT EXISTS recibido_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS bultos_recibidos INT,
     ADD COLUMN IF NOT EXISTS recibido_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE envios ADD COLUMN IF NOT EXISTS num_albaran TEXT, ADD COLUMN IF NOT EXISTS incidencia TEXT,
     ADD COLUMN IF NOT EXISTS incidencia_resuelta BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS ext_recibido_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS ext_recibido_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS ext_recepcion_nota TEXT`,
  // permiso «pedir_compras_locales»: solo los roles que lo tengan (de inicio, Administrador, Operaciones y Encargado si existe)
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_pedir_cl') THEN
       UPDATE roles SET permisos = array_append(permisos, 'pedir_compras_locales')
        WHERE (clave IN ('admin', 'operaciones') OR lower(nombre) LIKE 'encargad%') AND NOT ('pedir_compras_locales' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_pedir_cl', 'true');
     END IF;
   END $m$`,
  // código de autorización: aleatorio y único, se genera al autorizar; el operario lo da en la tienda
  `ALTER TABLE compras_locales ADD COLUMN IF NOT EXISTS codigo_aut TEXT`,
  // comprada sin pedir antes autorización (escaneando el albarán al pedirla): la autorizan después en Facturas y gastos
  `ALTER TABLE compras_locales ADD COLUMN IF NOT EXISTS sin_autorizar BOOLEAN NOT NULL DEFAULT FALSE`,
  // compra local para una OT entera o para un centro de coste (vehículo, máquina, taller…), no solo para una tarea
  `ALTER TABLE compras_locales ADD COLUMN IF NOT EXISTS orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL`,   // (centro_id, tras crear centros_coste)
  // presupuesto vinculado a un proyecto hecho antes (proyecto-presupuesto.js)
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS compras_locales_codigo_aut_idx ON compras_locales (codigo_aut) WHERE codigo_aut IS NOT NULL`,
  // permiso «autorizar_compras_locales»: Operaciones y Administrador (una vez)
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_compras_locales') THEN
       UPDATE roles SET permisos = array_append(permisos, 'autorizar_compras_locales')
        WHERE clave IN ('admin', 'operaciones') AND NOT ('autorizar_compras_locales' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_compras_locales', 'true');
     END IF;
   END $m$`,
  // Turnos: cada persona tiene el suyo (de inicio «Normal» 07:00–15:00); lo de fuera de su turno son horas extra
  `CREATE TABLE IF NOT EXISTS turnos (
     id SERIAL PRIMARY KEY, nombre TEXT NOT NULL UNIQUE,
     inicio NUMERIC(4,2) NOT NULL, fin NUMERIC(4,2) NOT NULL CHECK (fin > inicio),
     por_defecto BOOLEAN NOT NULL DEFAULT FALSE, activo BOOLEAN NOT NULL DEFAULT TRUE,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `INSERT INTO turnos (nombre, inicio, fin, por_defecto)
     SELECT 'Normal', 7, 15, TRUE WHERE NOT EXISTS (SELECT 1 FROM turnos)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS turnos_por_defecto_idx ON turnos ((true)) WHERE por_defecto`,
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS turno_id INT REFERENCES turnos(id) ON DELETE SET NULL`,
  // Excedente: al alargar un tramo por encima de lo estimado, la tarea crece (queda registrado)
  `CREATE TABLE IF NOT EXISTS tarea_excedentes (
     id SERIAL PRIMARY KEY, tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     tramo_id INT REFERENCES tramos(id) ON DELETE SET NULL,
     horas NUMERIC(6,2) NOT NULL, antes NUMERIC(6,2) NOT NULL, despues NUMERIC(6,2) NOT NULL,
     deshecho BOOLEAN NOT NULL DEFAULT FALSE,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS tarea_excedentes_tarea_idx ON tarea_excedentes (tarea_id)`,
  // Horas extra: por persona y tramo (planificadas) o por persona y día (hechas sin pedir, origen parte)
  `CREATE TABLE IF NOT EXISTS horas_extra (
     id SERIAL PRIMARY KEY,
     tramo_id INT REFERENCES tramos(id) ON DELETE CASCADE,
     recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
     fecha DATE NOT NULL, desde NUMERIC(4,2), hasta NUMERIC(4,2), horas NUMERIC(5,2) NOT NULL,
     origen TEXT NOT NULL DEFAULT 'plan' CHECK (origen IN ('plan', 'parte')),
     estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'autorizada', 'rechazada')),
     motivo TEXT, avisado BOOLEAN NOT NULL DEFAULT FALSE,
     pedido_por INT REFERENCES usuarios(id) ON DELETE SET NULL, pedido_en TIMESTAMPTZ NOT NULL DEFAULT now(),
     decidido_por INT REFERENCES usuarios(id) ON DELETE SET NULL, decidido_en TIMESTAMPTZ, nota TEXT)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS horas_extra_tramo_idx ON horas_extra (tramo_id, recurso_id) WHERE tramo_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS horas_extra_fecha_idx ON horas_extra (fecha, recurso_id)`,
  `CREATE INDEX IF NOT EXISTS horas_extra_pend_idx ON horas_extra (estado) WHERE estado = 'pendiente'`,
  // El excedente ya no sube la estimación (se ve rayado como «sin estimar»): se deshace lo que se sumó (una vez)
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_deshacer_excedentes') THEN
       UPDATE tareas t SET duracion_h = GREATEST(0.5, t.duracion_h - x.h)
         FROM (SELECT tarea_id, sum(horas) AS h FROM tarea_excedentes WHERE NOT deshecho GROUP BY 1) x WHERE x.tarea_id = t.id;
       UPDATE tarea_excedentes SET deshecho = TRUE WHERE NOT deshecho;
       INSERT INTO ajustes (clave, valor) VALUES ('migr_deshacer_excedentes', 'true');
     END IF;
   END $m$`,
  // permiso «autorizar_horas_extra»: Dirección y Administrador (una vez)
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_horas_extra') THEN
       UPDATE roles SET permisos = array_append(permisos, 'autorizar_horas_extra')
        WHERE clave IN ('admin', 'direccion') AND NOT ('autorizar_horas_extra' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_horas_extra', 'true');
     END IF;
   END $m$`,
  // ===== Incidencias (sistema unificado): material, transporte, calidad, avería, seguridad, proveedor… =====
  `CREATE TABLE IF NOT EXISTS gestion_incidencias (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE,
     tipo TEXT NOT NULL CHECK (tipo IN ('material','transporte','calidad','averia','seguridad','proveedor','otro')),
     gravedad TEXT NOT NULL DEFAULT 'importante' CHECK (gravedad IN ('leve','importante','critica')),
     estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','en_curso','esperando','resuelta','cerrada')),
     titulo TEXT NOT NULL, texto TEXT,
     -- de qué es
     escandallo_id INT REFERENCES partida_escandallo(id) ON DELETE SET NULL,
     envio_id INT REFERENCES envios(id) ON DELETE SET NULL,
     pedido_id INT REFERENCES pedidos_compra(id) ON DELETE SET NULL,
     proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL,
     orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL,
     tarea_id INT REFERENCES tareas(id) ON DELETE SET NULL,
     recurso_id INT REFERENCES recursos(id) ON DELETE SET NULL,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     -- quién
     area TEXT NOT NULL DEFAULT 'planificar',
     responsable_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     fecha_limite DATE,
     -- reclamación al proveedor
     pedimos TEXT CHECK (pedimos IN ('reponer','cambiar','abono')), abono_pedido NUMERIC(12,2), necesario_el DATE,
     reclamado_en TIMESTAMPTZ, plazo_respuesta DATE, email_reclamacion TEXT,
     nonce TEXT, visto_en TIMESTAMPTZ,
     prov_accion TEXT, prov_fecha DATE, prov_comentario TEXT, prov_importe NUMERIC(12,2), prov_respondido_en TIMESTAMPTZ,
     fecha_acordada DATE, aceptada_en TIMESTAMPTZ, aceptada_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     recordatorio_en DATE, n_recordatorios INT NOT NULL DEFAULT 0, aviso_fecha_en DATE, aviso_vencida_en DATE,
     -- resolución y cierre
     decision TEXT, abono_importe NUMERIC(12,2),
     resuelta_en TIMESTAMPTZ, resuelta_por INT REFERENCES usuarios(id) ON DELETE SET NULL, resolucion TEXT,
     causa TEXT, accion_preventiva TEXT,
     cerrada_resp_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cerrada_resp_en TIMESTAMPTZ,
     cerrada_ops_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cerrada_ops_en TIMESTAMPTZ,
     cerrada_en TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS gi_estado_idx ON gestion_incidencias (estado)`,
  `CREATE INDEX IF NOT EXISTS gi_escandallo_idx ON gestion_incidencias (escandallo_id) WHERE escandallo_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS gi_tarea_idx ON gestion_incidencias (tarea_id) WHERE tarea_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS gestion_incidencia_eventos (
     id SERIAL PRIMARY KEY, incidencia_id INT NOT NULL REFERENCES gestion_incidencias(id) ON DELETE CASCADE,
     tipo TEXT NOT NULL, texto TEXT, datos JSONB,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, externo TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS gie_inc_idx ON gestion_incidencia_eventos (incidencia_id, creado)`,
  // pasar las de antes (material desde logística, envíos al recibir) al sistema nuevo (una vez)
  `DO $m$ DECLARE r RECORD; n INT := 0; nid INT; BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_incidencias_unificadas') THEN
       FOR r IN SELECT i.*, e.descripcion, e.proveedor_id, pa.proyecto_id FROM escandallo_incidencias i
                  JOIN partida_escandallo e ON e.id = i.escandallo_id JOIN partidas pa ON pa.id = e.partida_id ORDER BY i.creado LOOP
         n := n + 1;
         INSERT INTO gestion_incidencias (codigo, tipo, estado, titulo, texto, escandallo_id, proyecto_id, proveedor_id, area, creado_por, creado,
                                  resuelta_en, resuelta_por, cerrada_en, resolucion)
         VALUES ('INC-' || to_char(r.creado, 'YYYY') || '-' || lpad(n::text, 4, '0'), 'material',
                 CASE WHEN r.resuelta_en IS NULL THEN 'abierta' ELSE 'cerrada' END,
                 left(r.descripcion || ': ' || r.texto, 200), r.texto, r.escandallo_id, r.proyecto_id, r.proveedor_id, 'compras', r.creado_por, r.creado,
                 r.resuelta_en, r.resuelta_por, r.resuelta_en, CASE WHEN r.resuelta_en IS NOT NULL THEN 'Resuelta (antes del sistema de incidencias)' END)
         RETURNING id INTO nid;
         INSERT INTO gestion_incidencia_eventos (incidencia_id, tipo, texto, usuario_id, creado) VALUES (nid, 'abierta', r.texto, r.creado_por, r.creado);
       END LOOP;
       FOR r IN SELECT e.* FROM envios e WHERE e.incidencia IS NOT NULL LOOP
         n := n + 1;
         INSERT INTO gestion_incidencias (codigo, tipo, estado, titulo, texto, envio_id, proveedor_id, area, creado, cerrada_en)
         VALUES ('INC-' || to_char(now(), 'YYYY') || '-' || lpad(n::text, 4, '0'), 'transporte',
                 CASE WHEN r.incidencia_resuelta THEN 'cerrada' ELSE 'abierta' END,
                 left(r.codigo || ': ' || r.incidencia, 200), r.incidencia, r.id, r.transportista_id, 'logistica', now(),
                 CASE WHEN r.incidencia_resuelta THEN now() END)
         RETURNING id INTO nid;
         INSERT INTO gestion_incidencia_eventos (incidencia_id, tipo, texto) VALUES (nid, 'abierta', r.incidencia);
       END LOOP;
       INSERT INTO ajustes (clave, valor) VALUES ('migr_incidencias_unificadas', 'true');
     END IF;
   END $m$`,
  // ===== Transporte de cada pedido: lo trae el proveedor / lo vamos a buscar / al almacén del transportista =====
  `CREATE TABLE IF NOT EXISTS transportista_almacenes (
     id SERIAL PRIMARY KEY, transportista_id INT NOT NULL REFERENCES proveedores(id) ON DELETE CASCADE,
     nombre TEXT NOT NULL, direccion TEXT, telefono TEXT, email TEXT, horario TEXT, leyenda TEXT,
     activo BOOLEAN NOT NULL DEFAULT TRUE, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE pedidos_compra
     ADD COLUMN IF NOT EXISTS entrega_modo TEXT CHECK (entrega_modo IN ('proveedor','recogida','almacen')),
     ADD COLUMN IF NOT EXISTS transportista_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS almacen_id INT REFERENCES transportista_almacenes(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS fecha_almacen DATE,
     ADD COLUMN IF NOT EXISTS agencia TEXT, ADD COLUMN IF NOT EXISTS agencia_otra TEXT, ADD COLUMN IF NOT EXISTS tracking TEXT,
     ADD COLUMN IF NOT EXISTS fecha_salida DATE,
     ADD COLUMN IF NOT EXISTS recogida_direccion TEXT, ADD COLUMN IF NOT EXISTS recogida_contacto TEXT,
     ADD COLUMN IF NOT EXISTS recogida_telefono TEXT, ADD COLUMN IF NOT EXISTS recogida_horario TEXT, ADD COLUMN IF NOT EXISTS recogida_fecha DATE,
     ADD COLUMN IF NOT EXISTS bultos INT, ADD COLUMN IF NOT EXISTS kg NUMERIC(10,2),
     ADD COLUMN IF NOT EXISTS seg_nonce TEXT, ADD COLUMN IF NOT EXISTS seg_activo BOOLEAN NOT NULL DEFAULT FALSE,
     ADD COLUMN IF NOT EXISTS seg_visto_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS prov_confirmado_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS prov_actualizado_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS prov_comentario TEXT,
     ADD COLUMN IF NOT EXISTS entregado_almacen DATE, ADD COLUMN IF NOT EXISTS listo_recogida DATE,
     ADD COLUMN IF NOT EXISTS recordatorio_trp DATE, ADD COLUMN IF NOT EXISTS aviso_recogida_en DATE,
     ADD COLUMN IF NOT EXISTS incidencia_trp_id INT`,
  `CREATE TABLE IF NOT EXISTS pedido_eventos (
     id SERIAL PRIMARY KEY, pedido_id INT NOT NULL REFERENCES pedidos_compra(id) ON DELETE CASCADE,
     texto TEXT NOT NULL, usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, externo TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS pedido_eventos_idx ON pedido_eventos (pedido_id, creado)`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS entrega_modo_def TEXT,
     ADD COLUMN IF NOT EXISTS transportista_def_id INT REFERENCES proveedores(id) ON DELETE SET NULL`,
  // transportistas: Menorca Tragina (recibe en Idyca, Gavà) y Luchana Logística (Sant Feliu de Llobregat). Ydica deja de
  // ser transportista: es el almacén de Tragina en Gavà (una vez)
  `DO $m$ DECLARE tr INT; yd INT; lu INT; BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_transportistas_almacenes') THEN
       SELECT id INTO tr FROM proveedores WHERE nombre ILIKE '%tragina%' ORDER BY id LIMIT 1;
       SELECT id INTO yd FROM proveedores WHERE nombre ILIKE '%ydica%' OR nombre ILIKE '%idyca%' ORDER BY id LIMIT 1;
       IF tr IS NULL AND yd IS NOT NULL THEN
         UPDATE proveedores SET nombre = 'Menorca Tragina', transportista = TRUE, zona = 'menorca',
                localidad = COALESCE(NULLIF(localidad, ''), 'Sant Lluís'),
                notas = trim(both from COALESCE(notas, '') || ' Polígono de Sant Lluís. Recibe en la península en Idyca (Gavà).') WHERE id = yd;
         UPDATE lineas SET nombre = 'Menorca Tragina' WHERE proveedor_id = yd AND tipo = 'externo';
         tr := yd; yd := NULL;
       ELSIF tr IS NULL THEN
         INSERT INTO proveedores (nombre, transportista, zona, localidad, notas, activo)
         VALUES ('Menorca Tragina', TRUE, 'menorca', 'Sant Lluís', 'Polígono de Sant Lluís. Recibe en la península en Idyca (Gavà).', TRUE) RETURNING id INTO tr;
       ELSE
         UPDATE proveedores SET transportista = TRUE WHERE id = tr;
       END IF;
       IF yd IS NOT NULL AND yd <> tr THEN
         UPDATE envios SET transportista_id = tr WHERE transportista_id = yd;
         UPDATE tareas SET proveedor_id = tr WHERE proveedor_id = yd;
         UPDATE proveedores SET transportista = FALSE,
                notas = trim(both from COALESCE(notas, '') || ' Es el almacén de Menorca Tragina en Gavà (Idyca).') WHERE id = yd;
       END IF;
       SELECT id INTO lu FROM proveedores WHERE nombre ILIKE '%luchana%' ORDER BY id LIMIT 1;
       IF lu IS NULL THEN
         INSERT INTO proveedores (nombre, transportista, zona, localidad, telefono, email, web, notas, activo)
         VALUES ('Luchana Logística', TRUE, 'menorca', 'Maó', '971 351 531', 'mah@luchanalogistica.com', 'https://www.luchanalogistica.com',
                 'Pol. Ind. Poima, C/ S''era Alta 64-D, 07701 Maó. Recogidas Menorca: recogidasmah@luchanalogistica.com', TRUE) RETURNING id INTO lu;
       ELSE
         UPDATE proveedores SET transportista = TRUE WHERE id = lu;
       END IF;
       INSERT INTO transportista_almacenes (transportista_id, nombre, direccion, telefono, email, leyenda)
       VALUES (tr, 'Idyca · Gavà', 'C/ Energia 9-13, Pol. Ind. Barnasud, 08850 Gavà (Barcelona)', '93 638 40 40', 'info@idyca.com', 'Para Dixis Menorca'),
              (lu, 'Luchana · Sant Feliu de Llobregat', 'Pol. Ind. El Pla, C/ Industria 31-33, 08980 Sant Feliu de Llobregat (Barcelona)', '932 230 303',
               'recogidasbcn@luchanalogistica.com', NULL);
       INSERT INTO ajustes (clave, valor) VALUES ('migr_transportistas_almacenes', 'true');
     END IF;
   END $m$`,
  // Aceptación del transportista: acepta las condiciones de la recogida (o propone otra fecha / precio, o no puede)
  `ALTER TABLE envios ADD COLUMN IF NOT EXISTS aceptacion TEXT, ADD COLUMN IF NOT EXISTS aceptado_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS aceptado_por TEXT, ADD COLUMN IF NOT EXISTS propuesta JSONB, ADD COLUMN IF NOT EXISTS rechazo_motivo TEXT`,
  `UPDATE envios SET aceptacion = CASE WHEN estado IN ('preparando') THEN 'pendiente' ELSE 'aceptada' END WHERE aceptacion IS NULL`,
  `ALTER TABLE envios ALTER COLUMN aceptacion SET DEFAULT 'pendiente'`,
  // Subcontratas en obra: la tarea la hace un proveedor aquí (obra o nuestras áreas), con su área propia. Su enlace de
  // seguimiento le pide confirmar los días planificados (firma del plan para saber si cambió) y el parte de cada día.
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS ext_en_obra BOOLEAN NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS ext_conf TEXT, ADD COLUMN IF NOT EXISTS ext_conf_firma TEXT, ADD COLUMN IF NOT EXISTS ext_conf_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS ext_conf_por TEXT, ADD COLUMN IF NOT EXISTS ext_conf_propuesta JSONB, ADD COLUMN IF NOT EXISTS ext_conf_motivo TEXT,
     ADD COLUMN IF NOT EXISTS ext_conf_aviso_firma TEXT, ADD COLUMN IF NOT EXISTS ext_recordado_dia DATE`,
  `CREATE TABLE IF NOT EXISTS ext_partes (
     id SERIAL PRIMARY KEY,
     tarea_id INT NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
     seguimiento_id INT REFERENCES ext_seguimientos(id) ON DELETE SET NULL,
     fecha DATE NOT NULL,
     personas INT, desde NUMERIC(4,2), hasta NUMERIC(4,2), avance INT, nota TEXT,
     terminado BOOLEAN NOT NULL DEFAULT false,
     estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','validado','rechazado')),
     validado_por INT REFERENCES usuarios(id), validado_en TIMESTAMPTZ, nota_val TEXT, incidencia_id INT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(), actualizado TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (tarea_id, fecha))`,
  `ALTER TABLE solicitud_proveedores ADD COLUMN IF NOT EXISTS dias_trabajo NUMERIC(5,1), ADD COLUMN IF NOT EXISTS personas INT,
     ADD COLUMN IF NOT EXISTS inicio_posible DATE`,
  // Obras y clientes como fichas propias. La obra es una dirección que reúne proyectos (uno o varios clientes) y tiene
  // UNA fila en el tablero (lineas tipo 'obra' con obra_id). El cliente lleva sus datos y sus personas de contacto.
  // proyectos.cliente / proyectos.obra quedan como texto copiado de la ficha (para listados, correos e informes).
  `CREATE TABLE IF NOT EXISTS clientes (
     id SERIAL PRIMARY KEY, nombre TEXT NOT NULL, nombre_comercial TEXT, cif TEXT,
     tipo TEXT NOT NULL DEFAULT 'empresa' CHECK (tipo IN ('empresa','particular','comunidad','administracion')),
     direccion_fiscal TEXT, telefono TEXT, email TEXT, email_facturas TEXT, forma_pago TEXT, anticipo_pct NUMERIC(5,2), notas TEXT,
     activo BOOLEAN NOT NULL DEFAULT true, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS cliente_contactos (
     id SERIAL PRIMARY KEY, cliente_id INT NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
     nombre TEXT NOT NULL, papel TEXT, telefono TEXT, email TEXT,
     aprueba TEXT[] NOT NULL DEFAULT '{}', avisos_correo BOOLEAN NOT NULL DEFAULT true, avisos_whatsapp BOOLEAN NOT NULL DEFAULT false,
     resumen TEXT NOT NULL DEFAULT 'hitos' CHECK (resumen IN ('semanal','hitos','no')), notas TEXT,
     activo BOOLEAN NOT NULL DEFAULT true, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS obras (
     id SERIAL PRIMARY KEY, nombre TEXT NOT NULL, direccion TEXT NOT NULL, localidad TEXT,
     contacto TEXT, telefono TEXT, acceso TEXT, promotor TEXT, direccion_facultativa TEXT, constructora TEXT, notas TEXT,
     activo BOOLEAN NOT NULL DEFAULT true, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE lineas ADD COLUMN IF NOT EXISTS obra_id INT REFERENCES obras(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS lineas_obra_idx ON lineas (obra_id)`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS obra_id INT REFERENCES obras(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS proyectos_obra_idx ON proyectos (obra_id)`,
  `CREATE INDEX IF NOT EXISTS proyectos_cliente_idx ON proyectos (cliente_id)`,
  // Código del cliente en el programa de facturación y su móvil (importación de clientes)
  `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS codigo_ext TEXT, ADD COLUMN IF NOT EXISTS movil TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS clientes_codigo_ext_idx ON clientes (codigo_ext) WHERE codigo_ext IS NOT NULL`,
  // 2026-11 · El tablero pasa a llamarse «Cuadrante»
  `UPDATE roles SET descripcion = replace(replace(descripcion, 'el tablero', 'el cuadrante'), 'Tablero', 'Cuadrante') WHERE descripcion ILIKE '%tablero%'`,
  // 2026-11 · Planificar / mover una OT de una vez, con su deshacer
  `CREATE TABLE IF NOT EXISTS planificaciones (
     id SERIAL PRIMARY KEY,
     tipo TEXT NOT NULL CHECK (tipo IN ('planificar', 'mover')),
     orden_id INTEGER REFERENCES ordenes(id) ON DELETE CASCADE,
     usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     resumen TEXT,
     detalle JSONB NOT NULL DEFAULT '{}',
     deshecha_en TIMESTAMPTZ,
     deshecha_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
     deshecha_detalle JSONB)`,
  `CREATE INDEX IF NOT EXISTS planificaciones_orden ON planificaciones (orden_id, creado DESC)`,
  // Planificar una partida o un proyecto entero: una planificación puede abarcar varias OTs
  `ALTER TABLE planificaciones ADD COLUMN IF NOT EXISTS ordenes INTEGER[]`,
  `ALTER TABLE planificaciones ADD COLUMN IF NOT EXISTS alcance JSONB`,
  `UPDATE planificaciones SET ordenes = ARRAY[orden_id] WHERE ordenes IS NULL AND orden_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS planificaciones_ordenes ON planificaciones USING gin (ordenes)`,
  // Observación libre en una dependencia («secado de pintura», «curado»…)
  `ALTER TABLE tarea_dependencias ADD COLUMN IF NOT EXISTS nota TEXT`,
  // ===== Pasarela de IA: registro de auditoría, claves para MCP y permiso «ia» =====
  `CREATE TABLE IF NOT EXISTS ia_claves (
     id SERIAL PRIMARY KEY,
     usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     nombre TEXT NOT NULL,
     hash TEXT NOT NULL UNIQUE,
     prefijo TEXT NOT NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     ultimo_uso TIMESTAMPTZ,
     revocada TIMESTAMPTZ)`,
  `CREATE TABLE IF NOT EXISTS ia_registro (
     id BIGSERIAL PRIMARY KEY,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
     canal TEXT NOT NULL,
     herramienta TEXT NOT NULL,
     riesgo TEXT,
     args JSONB,
     ok BOOLEAN NOT NULL,
     error TEXT,
     ms INTEGER,
     bytes INTEGER,
     resumen TEXT,
     clave_id INTEGER REFERENCES ia_claves(id) ON DELETE SET NULL)`,
  `CREATE INDEX IF NOT EXISTS ia_registro_usuario ON ia_registro (usuario_id, creado DESC)`,
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_ia') THEN
       UPDATE roles SET permisos = array_append(permisos, 'ia') WHERE clave = 'admin' AND NOT ('ia' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_ia', 'true');
     END IF;
   END $m$`,
  // ===== Asistente de la app: conversaciones =====
  `CREATE TABLE IF NOT EXISTS ia_conversaciones (
     id SERIAL PRIMARY KEY,
     usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     titulo TEXT NOT NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now(),
     archivada BOOLEAN NOT NULL DEFAULT false)`,
  `CREATE INDEX IF NOT EXISTS ia_conversaciones_usuario ON ia_conversaciones (usuario_id, actualizado DESC)`,
  `CREATE TABLE IF NOT EXISTS ia_mensajes (
     id BIGSERIAL PRIMARY KEY,
     conversacion_id INTEGER NOT NULL REFERENCES ia_conversaciones(id) ON DELETE CASCADE,
     rol TEXT NOT NULL,
     texto TEXT NOT NULL DEFAULT '',
     pagina TEXT,
     herramientas JSONB,
     error TEXT,
     proveedor TEXT,
     modelo TEXT,
     tokens_entrada INTEGER,
     tokens_salida INTEGER,
     ms INTEGER,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS ia_mensajes_conv ON ia_mensajes (conversacion_id, id)`,
  `ALTER TABLE ia_registro ADD COLUMN IF NOT EXISTS conversacion_id INTEGER REFERENCES ia_conversaciones(id) ON DELETE SET NULL`,
  `ALTER TABLE ia_mensajes ADD COLUMN IF NOT EXISTS estado TEXT`,
  `ALTER TABLE ia_mensajes ADD COLUMN IF NOT EXISTS fase TEXT`,
  // respuestas que se quedaron a medias con la versión anterior
  `UPDATE ia_mensajes SET estado = 'hecho' WHERE estado IS NULL`,
  `ALTER TABLE ia_mensajes ADD COLUMN IF NOT EXISTS aviso TEXT`,
  // ===== Correo entrante: buzones (IMAP), correos recibidos y lo que la IA entiende de ellos =====
  `CREATE TABLE IF NOT EXISTS buzones (
     id SERIAL PRIMARY KEY,
     nombre TEXT NOT NULL,
     direccion TEXT NOT NULL,
     host TEXT NOT NULL,
     puerto INT NOT NULL DEFAULT 993,
     tls BOOLEAN NOT NULL DEFAULT TRUE,
     usuario TEXT NOT NULL,
     clave TEXT,
     carpeta_entrada TEXT NOT NULL DEFAULT 'INBOX',
     carpeta_raiz TEXT NOT NULL DEFAULT 'Planéalo',
     archivar TEXT NOT NULL DEFAULT 'auto' CHECK (archivar IN ('auto','al_revisar','nunca')),
     tipo TEXT NOT NULL DEFAULT 'empresa' CHECK (tipo IN ('empresa','personal')),
     usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
     activo BOOLEAN NOT NULL DEFAULT TRUE,
     estado TEXT, ultimo_error TEXT, conectado_en TIMESTAMPTZ, ultimo_correo TIMESTAMPTZ,
     ultimo_uid BIGINT, uid_validez TEXT,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS correos (
     id SERIAL PRIMARY KEY,
     buzon_id INT NOT NULL REFERENCES buzones(id) ON DELETE CASCADE,
     uid BIGINT,
     message_id TEXT NOT NULL,
     en_respuesta_a TEXT,
     referencias TEXT[] NOT NULL DEFAULT '{}',
     de_email TEXT, de_nombre TEXT, para TEXT, asunto TEXT, fecha TIMESTAMPTZ,
     texto TEXT, bytes INT, ruta TEXT,
     estado TEXT NOT NULL DEFAULT 'nuevo',
     tipo TEXT, confianza NUMERIC(4,3), resumen TEXT, alertas JSONB, extraccion JSONB,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     sp_id INT REFERENCES solicitud_proveedores(id) ON DELETE SET NULL,
     pedido_id INT REFERENCES pedidos_compra(id) ON DELETE SET NULL,
     asociado_por TEXT,
     error TEXT, modelo TEXT, analizado_en TIMESTAMPTZ,
     carpeta TEXT, archivado_en TIMESTAMPTZ, archivo_error TEXT,
     resultado TEXT, revisado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, revisado_en TIMESTAMPTZ,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (buzon_id, message_id))`,
  `CREATE INDEX IF NOT EXISTS correos_estado ON correos (estado, creado DESC)`,
  // 🔄 parte automático por actividad (src/reparto-actividad.js)
  `ALTER TABLE recursos ADD COLUMN IF NOT EXISTS parte_auto TEXT`,
  `ALTER TABLE registros ADD COLUMN IF NOT EXISTS auto TEXT`,
  `CREATE TABLE IF NOT EXISTS reparto_dias (recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE, fecha DATE NOT NULL, calculado_en TIMESTAMPTZ,
     bloqueado BOOLEAN NOT NULL DEFAULT FALSE, detalle JSONB, PRIMARY KEY (recurso_id, fecha))`,
  // 🩺 seguimiento de bajas (src/bajas-it.js; aquí también porque el cuadrante las lee en las ausencias)
  `CREATE TABLE IF NOT EXISTS rrhh_bajas (id SERIAL PRIMARY KEY, recurso_id INT NOT NULL REFERENCES recursos(id) ON DELETE CASCADE,
      ausencia_id INT REFERENCES ausencias(id) ON DELETE SET NULL, inicio DATE NOT NULL, contingencia TEXT NOT NULL DEFAULT 'comun', duracion TEXT,
      mutua TEXT, proxima_revision DATE, alta DATE, notas TEXT, aviso_revision DATE, aviso_365 BOOLEAN NOT NULL DEFAULT FALSE,
      creado TIMESTAMPTZ NOT NULL DEFAULT now(), creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  // 🛡 control de seguridad del correo entrante (src/correo-seguridad.js)
  `ALTER TABLE correos ADD COLUMN IF NOT EXISTS riesgo TEXT, ADD COLUMN IF NOT EXISTS seguridad JSONB,
     ADD COLUMN IF NOT EXISTS liberado_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS liberado_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE correo_adjuntos ADD COLUMN IF NOT EXISTS bloqueado TEXT, ADD COLUMN IF NOT EXISTS aviso TEXT, ADD COLUMN IF NOT EXISTS virus TEXT`,
  `CREATE TABLE IF NOT EXISTS correo_adjuntos (
     id SERIAL PRIMARY KEY,
     correo_id INT NOT NULL REFERENCES correos(id) ON DELETE CASCADE,
     nombre TEXT, tipo TEXT, bytes INT, ruta TEXT NOT NULL, sha256 TEXT)`,
  `CREATE INDEX IF NOT EXISTS correo_adjuntos_correo ON correo_adjuntos (correo_id)`,
  // lo que enviamos (peticiones de precio, pedidos): para reconocer las respuestas por «In-Reply-To»
  `CREATE TABLE IF NOT EXISTS correo_enviados (
     message_id TEXT PRIMARY KEY,
     tipo TEXT NOT NULL,
     ref_id INT NOT NULL,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     enviado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE solicitud_proveedores ADD COLUMN IF NOT EXISTS correo_id INT REFERENCES correos(id) ON DELETE SET NULL`,
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS correo_conf_id INT REFERENCES correos(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS prov_num_confirmacion TEXT`,
  // Cuentas de correo: la misma cuenta sirve para ENTRADA (IMAP, la lee la IA) y SALIDA (SMTP, pedidos y avisos)
  `ALTER TABLE buzones ADD COLUMN IF NOT EXISTS entrada BOOLEAN NOT NULL DEFAULT TRUE,
     ADD COLUMN IF NOT EXISTS smtp_host TEXT,
     ADD COLUMN IF NOT EXISTS smtp_puerto INT NOT NULL DEFAULT 587,
     ADD COLUMN IF NOT EXISTS smtp_seguridad TEXT NOT NULL DEFAULT 'starttls',
     ADD COLUMN IF NOT EXISTS smtp_usuario TEXT,
     ADD COLUMN IF NOT EXISTS clave_smtp TEXT,
     ADD COLUMN IF NOT EXISTS remitente TEXT,
     ADD COLUMN IF NOT EXISTS principal BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE UNIQUE INDEX IF NOT EXISTS buzones_principal ON buzones (principal) WHERE principal`,
  // Ofertas en PDF subidas al portal del proveedor sin rellenar el formulario: las lee la IA (correos.origen = 'portal')
  `ALTER TABLE correos ALTER COLUMN buzon_id DROP NOT NULL`,
  `ALTER TABLE correos ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'correo'`,
  `ALTER TABLE solicitud_proveedores ADD COLUMN IF NOT EXISTS portal_pdf_en TIMESTAMPTZ`,
  // Conversación con el proveedor: de lo que enviamos se guarda también el texto (antes solo el Message-ID)
  `ALTER TABLE correo_enviados ADD COLUMN IF NOT EXISTS para TEXT, ADD COLUMN IF NOT EXISTS asunto TEXT,
     ADD COLUMN IF NOT EXISTS texto TEXT, ADD COLUMN IF NOT EXISTS adjuntos JSONB`,
  `CREATE INDEX IF NOT EXISTS correo_enviados_ref ON correo_enviados (tipo, ref_id)`,
  `CREATE INDEX IF NOT EXISTS correos_sp ON correos (sp_id)`,
  // ===== Lista de precios del sistema y lo que aprende la IA de cada proveedor =====
  `CREATE TABLE IF NOT EXISTS precios (
     id SERIAL PRIMARY KEY,
     catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL,
     descripcion TEXT NOT NULL,
     desc_norm TEXT NOT NULL,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL,
     precio NUMERIC(12,4) NOT NULL,          -- sin IVA
     unidad TEXT, cantidad NUMERIC(12,3),
     fecha DATE NOT NULL,
     origen TEXT NOT NULL CHECK (origen IN ('oferta','pedido','albaran','factura','manual')),
     via TEXT,                               -- portal | correo | pdf_portal | manual | pedido
     sp_id INT REFERENCES solicitud_proveedores(id) ON DELETE CASCADE,
     sol_linea_id INT REFERENCES solicitud_lineas(id) ON DELETE CASCADE,
     pedido_id INT REFERENCES pedidos_compra(id) ON DELETE CASCADE,
     pedido_linea_id INT REFERENCES pedido_compra_lineas(id) ON DELETE CASCADE,
     correo_id INT REFERENCES correos(id) ON DELETE SET NULL,
     validez DATE,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS precios_oferta ON precios (sp_id, sol_linea_id) WHERE sp_id IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS precios_pedido ON precios (pedido_linea_id) WHERE pedido_linea_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS precios_cat ON precios (catalogo_id, fecha DESC)`,
  `CREATE INDEX IF NOT EXISTS precios_norm ON precios (desc_norm, fecha DESC)`,
  `CREATE TABLE IF NOT EXISTS ia_correcciones (
     id SERIAL PRIMARY KEY,
     correo_id INT REFERENCES correos(id) ON DELETE SET NULL,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE CASCADE,
     campo TEXT NOT NULL, linea_id INT, catalogo_id INT, descripcion TEXT,
     valor_ia TEXT, valor_final TEXT,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS ia_correcciones_prov ON ia_correcciones (proveedor_id, id DESC)`,
  `CREATE TABLE IF NOT EXISTS proveedor_alias (
     id SERIAL PRIMARY KEY,
     proveedor_id INT NOT NULL REFERENCES proveedores(id) ON DELETE CASCADE,
     su_texto TEXT NOT NULL, su_norm TEXT NOT NULL,
     catalogo_id INT REFERENCES catalogo(id) ON DELETE CASCADE, descripcion TEXT,
     veces INT NOT NULL DEFAULT 1, ultimo TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (proveedor_id, su_norm))`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS notas_ia TEXT, ADD COLUMN IF NOT EXISTS notas_ia_auto TEXT`,
  // otras direcciones desde las que escribe un proveedor (se aprenden al asignarle un correo a mano)
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS emails_extra TEXT[] NOT NULL DEFAULT '{}'`,
  // Peticiones de precio «para presupuestar» (Presupuestos): líneas del catálogo sin escandallo y sin pedido al final
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL`,
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS motivo TEXT NOT NULL DEFAULT 'compra'`,
  // ===== Unidades y equivalencias de los materiales (todo el sistema) =====
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS unidad_base TEXT, ADD COLUMN IF NOT EXISTS equiv JSONB,
     ADD COLUMN IF NOT EXISTS equiv_origen TEXT, ADD COLUMN IF NOT EXISTS equiv_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS equiv_en TIMESTAMPTZ`,
  `ALTER TABLE solicitud_precios ADD COLUMN IF NOT EXISTS precio_cotizado NUMERIC(14,6), ADD COLUMN IF NOT EXISTS unidad_cotizada TEXT`,
  `ALTER TABLE precios ADD COLUMN IF NOT EXISTS unidad_base TEXT, ADD COLUMN IF NOT EXISTS precio_base NUMERIC(14,6),
     ADD COLUMN IF NOT EXISTS precio_orig NUMERIC(14,6), ADD COLUMN IF NOT EXISTS unidad_orig TEXT`,
  // pedido hecho por teléfono (se registra como pedido de compra ya enviado; lo completa la confirmación que llega a compras@)
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS por_telefono BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS anulado_en TIMESTAMPTZ`,
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS anulado_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS anulado_motivo TEXT`,
  // Tarifa de mano de obra y maquinaria: precio de venta estipulado; el coste sale de las fichas y del rendimiento real
  `CREATE TABLE IF NOT EXISTS tarifa (
     id           SERIAL PRIMARY KEY,
     clase        TEXT NOT NULL CHECK (clase IN ('mano_obra', 'maquinaria')),
     clave        TEXT NOT NULL,              -- categoría del operario (mano de obra) o id del tipo de máquina
     nombre       TEXT NOT NULL,
     unidad       TEXT NOT NULL DEFAULT 'h',
     precio_venta NUMERIC(10,2),
     coste_manual NUMERIC(10,2),              -- si se fija a mano (p. ej. €/km de la furgoneta); si no, el calculado
     notas        TEXT,
     activo       BOOLEAN NOT NULL DEFAULT TRUE,
     orden        INT NOT NULL DEFAULT 0,
     cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cambiado_en  TIMESTAMPTZ,
     UNIQUE (clase, clave)
   )`,
  // Presupuestos (fase 1): capítulos › partidas (descripción comercial) › descomposición con el estado de cada precio
  `CREATE TABLE IF NOT EXISTS presupuestos (
     id            SERIAL PRIMARY KEY,
     codigo        TEXT NOT NULL UNIQUE,
     titulo        TEXT NOT NULL,
     cliente_id    INT REFERENCES clientes(id) ON DELETE SET NULL,
     obra_id       INT REFERENCES obras(id) ON DELETE SET NULL,
     estado        TEXT NOT NULL DEFAULT 'preparacion' CHECK (estado IN ('preparacion', 'enviado', 'aceptado', 'rechazado', 'anulado')),
     gg_pct        NUMERIC(5,2) NOT NULL DEFAULT 12,
     bi_pct        NUMERIC(5,2) NOT NULL DEFAULT 16,
     validez_dias  INT NOT NULL DEFAULT 30,
     condiciones   TEXT,
     notas         TEXT,
     creado_por    INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado        TIMESTAMPTZ NOT NULL DEFAULT now(),
     cambiado      TIMESTAMPTZ NOT NULL DEFAULT now(),
     enviado_en    TIMESTAMPTZ,
     decidido_en   TIMESTAMPTZ,
     decision_nota TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS presupuesto_capitulos (
     id             SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     codigo         TEXT,
     nombre         TEXT NOT NULL,
     orden          INT NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS presupuesto_partidas (
     id             SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     capitulo_id    INT REFERENCES presupuesto_capitulos(id) ON DELETE CASCADE,
     codigo         TEXT,
     nombre         TEXT NOT NULL,              -- interno
     descripcion    TEXT,                       -- comercial: la que ve el cliente
     unidad         TEXT NOT NULL DEFAULT 'ud',
     medicion       NUMERIC(12,3) NOT NULL DEFAULT 1,
     orden          INT NOT NULL DEFAULT 0
   )`,
  `CREATE TABLE IF NOT EXISTS presupuesto_lineas (
     id            SERIAL PRIMARY KEY,
     partida_id    INT NOT NULL REFERENCES presupuesto_partidas(id) ON DELETE CASCADE,
     tipo          TEXT NOT NULL CHECK (tipo IN ('material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata')),
     concepto      TEXT NOT NULL,
     catalogo_id   INT REFERENCES catalogo(id) ON DELETE SET NULL,
     tarifa_id     INT REFERENCES tarifa(id) ON DELETE SET NULL,
     unidad        TEXT NOT NULL DEFAULT 'ud',
     por_ud        NUMERIC(14,4) NOT NULL DEFAULT 1,   -- cantidad por unidad de partida (rendimiento)
     calculo       TEXT CHECK (calculo IN ('kg_perfiles', 'm2_perfiles')),   -- la cantidad sale de los perfiles de la partida
     precio        NUMERIC(12,4),                       -- coste €/unidad de la línea
     estado_precio TEXT NOT NULL DEFAULT 'estimado' CHECK (estado_precio IN ('real', 'tarifa', 'estimado', 'solicitado')),
     fuente        TEXT,                                -- lista | tarifa | manual | oferta
     precio_info   JSONB,
     sol_linea_id  INT REFERENCES solicitud_lineas(id) ON DELETE SET NULL,
     nota          TEXT,
     orden         INT NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS presupuesto_lineas_partida_idx ON presupuesto_lineas (partida_id)`,
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL`,
  // Presupuestos (fase 2): crear con IA desde un texto y adjuntos, Skills de presupuestación (.md) y el rol Comercial
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS prompt TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS origen TEXT NOT NULL DEFAULT 'pantalla'`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS correo_id INT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS skills INT[]`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_estado TEXT`,          // creando | listo | error
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_fase TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_error TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_resumen TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_dudas JSONB`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_borrador JSONB`,       // lo que devolvió la IA (para aprender de las correcciones)
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_modelo TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_ms INT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_avisos JSONB`,
  `CREATE TABLE IF NOT EXISTS presupuesto_adjuntos (
     id             SERIAL PRIMARY KEY,
     presupuesto_id INT REFERENCES presupuestos(id) ON DELETE CASCADE,
     nombre         TEXT NOT NULL,
     tipo           TEXT NOT NULL,
     bytes          INT NOT NULL,
     ruta           TEXT NOT NULL,               -- relativa a ARCHIVOS_DIR
     origen         TEXT NOT NULL DEFAULT 'pantalla',
     creado_por     INT REFERENCES usuarios(id) ON DELETE SET NULL,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS presupuesto_skills (
     id           SERIAL PRIMARY KEY,
     nombre       TEXT NOT NULL UNIQUE,
     contenido    TEXT NOT NULL DEFAULT '',
     siempre      BOOLEAN NOT NULL DEFAULT FALSE,   -- se usa en todos los presupuestos (Reglas generales)
     activo       BOOLEAN NOT NULL DEFAULT TRUE,
     version      INT NOT NULL DEFAULT 1,
     cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cambiado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS presupuesto_skill_versiones (
     id          SERIAL PRIMARY KEY,
     skill_id    INT NOT NULL REFERENCES presupuesto_skills(id) ON DELETE CASCADE,
     version     INT NOT NULL,
     contenido   TEXT NOT NULL,
     cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     cambiado_en TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `INSERT INTO roles (clave, nombre, descripcion, permisos) VALUES ('comercial', 'Comercial', 'Prepara presupuestos y recibe las peticiones que llegan a presupuestos@', ARRAY['presupuestos'])
     ON CONFLICT (clave) DO NOTHING`,
  `UPDATE roles SET permisos = permisos || ARRAY['presupuestos'] WHERE clave IN ('admin', 'direccion') AND NOT ('presupuestos' = ANY(permisos))`,
  // presupuestos@: el buzón tiene un uso; lo que llega de clientes crea presupuestos (acuse de recibo y alta del cliente)
  `ALTER TABLE buzones ADD COLUMN IF NOT EXISTS uso TEXT NOT NULL DEFAULT 'compras'`,
  `ALTER TABLE correos ADD COLUMN IF NOT EXISTS presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS datos_pedidos JSONB`,
  `CREATE TABLE IF NOT EXISTS presupuesto_eventos (
     id             SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     clase          TEXT NOT NULL,
     texto          TEXT NOT NULL,
     correo_id      INT,
     creado         TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `ALTER TABLE presupuesto_skills ADD COLUMN IF NOT EXISTS claves TEXT`,
  `ALTER TABLE presupuesto_skills ADD COLUMN IF NOT EXISTS comodin BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS ia_skills TEXT[]`,
  `ALTER TABLE precios ADD COLUMN IF NOT EXISTS nota TEXT`,
  `ALTER TABLE precios DROP CONSTRAINT IF EXISTS precios_origen_check`,
  `ALTER TABLE precios ADD CONSTRAINT precios_origen_check CHECK (origen IN ('oferta','pedido','albaran','factura','manual','estimado','tarifa'))`,
  `ALTER TABLE presupuestos DROP CONSTRAINT IF EXISTS presupuestos_estado_check`,
  `ALTER TABLE presupuestos ADD CONSTRAINT presupuestos_estado_check CHECK (estado IN ('lead', 'preparacion', 'enviado', 'aceptado', 'rechazado', 'anulado'))`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS captura_id INT REFERENCES capturas(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS lead_datos JSONB`,
  `ALTER TABLE capturas ADD COLUMN IF NOT EXISTS presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL`,
  `ALTER TABLE capturas DROP CONSTRAINT IF EXISTS capturas_categoria_check`,
  `ALTER TABLE capturas ADD CONSTRAINT capturas_categoria_check CHECK (categoria IN ('material', 'averia', 'calidad', 'seguridad', 'mejora', 'otro', 'lead'))`,
  `ALTER TABLE capturas DROP CONSTRAINT IF EXISTS capturas_estado_check`,
  `ALTER TABLE capturas ADD CONSTRAINT capturas_estado_check CHECK (estado IN ('bandeja', 'asunto', 'tarea', 'info', 'resuelta', 'descartada', 'lead'))`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS alcance TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS exclusiones TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS plazo TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS forma_pago TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS atencion TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS calidad TEXT`,
  `ALTER TABLE presupuesto_lineas ADD COLUMN IF NOT EXISTS unidad_ver TEXT`,
  // la IA llegó a poner «Σ kg de los perfiles» en los propios perfiles (salía 0 y no se podía editar): pasan a cantidad a mano
  `UPDATE presupuesto_lineas SET calculo = NULL WHERE tipo = 'material' AND calculo IS NOT NULL`,
  `ALTER TABLE tarifa ADD COLUMN IF NOT EXISTS coste_presupuesto NUMERIC(10,2)`,
  `ALTER TABLE precios ADD COLUMN IF NOT EXISTS presupuesto_id INT`,
  `ALTER TABLE precios ADD COLUMN IF NOT EXISTS presupuesto_linea_id INT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS precios_pres_linea ON precios (presupuesto_linea_id) WHERE presupuesto_linea_id IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS presupuesto_aprendizajes (
     id SERIAL PRIMARY KEY, presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL, skill_id INT REFERENCES presupuesto_skills(id) ON DELETE SET NULL,
     skill_nombre TEXT, titulo TEXT NOT NULL, texto TEXT NOT NULL, motivo TEXT, estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aceptada','descartada')),
     creado TIMESTAMPTZ NOT NULL DEFAULT now(), decidido_por INT REFERENCES usuarios(id), decidido_en TIMESTAMPTZ)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS aprendido_en TIMESTAMPTZ`,
  // pintura por componentes: litros = Σ m² de pintura de la partida × consumo (l/m², en por_ud)
  `ALTER TABLE presupuesto_lineas DROP CONSTRAINT IF EXISTS presupuesto_lineas_calculo_check`,
  `ALTER TABLE presupuesto_lineas ADD CONSTRAINT presupuesto_lineas_calculo_check CHECK (calculo IN ('kg_perfiles', 'm2_perfiles', 'l_pintura', 'x_m2'))`,
  // Asistente: cambios que prepara la IA y la persona confirma (tarjeta ✔ Confirmar / ✕ Cancelar)
  `CREATE TABLE IF NOT EXISTS ia_propuestas (
     id SERIAL PRIMARY KEY,
     usuario_id INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
     conversacion_id INT, mensaje_id INT,
     herramienta TEXT NOT NULL,
     titulo TEXT NOT NULL,
     campos JSONB NOT NULL DEFAULT '[]',     -- [[etiqueta, valor]] lo que se enseña en la tarjeta
     avisos JSONB NOT NULL DEFAULT '[]',
     metodo TEXT NOT NULL, ruta TEXT NOT NULL, cuerpo JSONB,
     abrir TEXT,                             -- plantilla de enlace al resultado (:id)
     estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'ejecutando', 'hecha', 'cancelada')),
     error TEXT, resultado_id INT, enlace TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(), decidido_en TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS ia_propuestas_mensaje ON ia_propuestas (mensaje_id)`,
  // Descuentos: general (% o importe: «dejarlo en X €») y por partida; por encima del límite (ajustes.presupuestos.dto_limite) los aprueba quien tiene «aprobar_descuentos»
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_pct NUMERIC(7,3)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_importe NUMERIC(12,2)`,   // sin uso: se guarda el precio objetivo
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_objetivo NUMERIC(12,2)`,   // «dejarlo en X €» (base imponible): el descuento general es lo que falta hasta ahí
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_motivo TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_aprobado_pct NUMERIC(7,3)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_aprobado_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_aprobado_en TIMESTAMPTZ`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_pedido_en TIMESTAMPTZ`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_pedido_por INT REFERENCES usuarios(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS dto_respuesta TEXT`,
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS dto_pct NUMERIC(7,3)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS reenvio_de JSONB`,
  // Hierro de obra: «factor × Σ m² de pintura» también en mano de obra y maquinaria (h/m²); piezas y kg en el PDF
  `ALTER TABLE presupuesto_lineas DROP CONSTRAINT IF EXISTS presupuesto_lineas_calculo_check`,
  `ALTER TABLE presupuesto_lineas ADD CONSTRAINT presupuesto_lineas_calculo_check CHECK (calculo IN ('kg_perfiles', 'm2_perfiles', 'l_pintura', 'x_m2'))`,
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS desglose_kg BOOLEAN NOT NULL DEFAULT FALSE`,
  // Compositor de proyectos: presupuesto (o petición suelta) → borrador s360-import/2 editable → proyecto
  `CREATE TABLE IF NOT EXISTS composiciones (
     id SERIAL PRIMARY KEY,
     titulo TEXT NOT NULL,
     presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL,
     prompt TEXT,
     estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'creada', 'descartada')),
     ia_estado TEXT CHECK (ia_estado IN ('creando', 'listo', 'error')), ia_fase TEXT, ia_error TEXT,
     ia_resumen TEXT, ia_dudas JSONB NOT NULL DEFAULT '[]', ia_avisos JSONB NOT NULL DEFAULT '[]', ia_skills TEXT[],
     ia_borrador JSONB, ia_modelo TEXT, ia_ms INT,
     datos JSONB,                       -- el borrador s360-import/2, tal como se edita
     al_crear JSONB,                    -- lo que se importó (para aprender: IA ↔ editado ↔ real)
     proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cambiado TIMESTAMPTZ NOT NULL DEFAULT now(), creada_en TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS composiciones_pres ON composiciones (presupuesto_id)`,
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS composicion_id INT REFERENCES composiciones(id) ON DELETE SET NULL`,
  // Skills: las de presupuestar y las de componer, en la misma tabla
  `ALTER TABLE presupuesto_skills ADD COLUMN IF NOT EXISTS ambito TEXT NOT NULL DEFAULT 'presupuesto'`,
  // permiso nuevo «componer»: jefe de operaciones y administrador
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_componer') THEN
       UPDATE roles SET permisos = array_append(permisos, 'componer') WHERE clave IN ('admin', 'operaciones') AND NOT ('componer' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_componer', 'true');
     END IF;
   END $$`,   // petición reenviada por alguien de la casa con «presupuestar»: {email, nombre, por} del cliente original
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_aprobar_descuentos') THEN
       UPDATE roles SET permisos = array_append(permisos, 'aprobar_descuentos') WHERE clave IN ('admin', 'direccion') AND NOT ('aprobar_descuentos' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_aprobar_descuentos', 'true');
     END IF;
   END $$`,
  // Carga de costes (fase 1a): facturas, albaranes, abonos y tickets → documentos de coste (DC-AAAA-NNNN)
  `CREATE TABLE IF NOT EXISTS documentos_coste (
     id SERIAL PRIMARY KEY, codigo TEXT UNIQUE NOT NULL,
     tipo TEXT NOT NULL DEFAULT 'otro' CHECK (tipo IN ('factura', 'albaran', 'abono', 'ticket', 'otro')), tipo_fijo BOOLEAN NOT NULL DEFAULT FALSE,
     origen TEXT NOT NULL DEFAULT 'subido' CHECK (origen IN ('correo', 'subido', 'recepcion', 'movil', 'compra_local')),
     correo_id INT REFERENCES correos(id) ON DELETE SET NULL,
     archivo_nombre TEXT, archivo_tipo TEXT, archivo_ruta TEXT,
     proveedor_id INT REFERENCES proveedores(id) ON DELETE SET NULL, proveedor_fijo BOOLEAN NOT NULL DEFAULT FALSE, proveedor_por TEXT,
     proveedor_nombre TEXT, cif TEXT, numero TEXT, fecha DATE, vencimiento DATE, forma_pago TEXT,
     impuestos JSONB NOT NULL DEFAULT '[]', base NUMERIC(12,2), iva NUMERIC(12,2), retencion NUMERIC(12,2), total NUMERIC(12,2),
     rectifica TEXT, albaranes TEXT[], referencias TEXT[],
     estado TEXT NOT NULL DEFAULT 'leyendo' CHECK (estado IN ('leyendo', 'por_revisar', 'diferencias', 'aprobado', 'exportado', 'descartado', 'duplicado', 'error')),
     ia_datos JSONB, ia_resumen TEXT, ia_avisos JSONB NOT NULL DEFAULT '[]', ia_modelo TEXT, ia_error TEXT, confianza REAL, leido_en TIMESTAMPTZ,
     dif_total NUMERIC(12,2), dif_necesita BOOLEAN NOT NULL DEFAULT FALSE, sin_imputar INT NOT NULL DEFAULT 0,
     duplicado_de INT REFERENCES documentos_coste(id) ON DELETE SET NULL,
     nota TEXT, decision TEXT, decision_nota TEXT, incidencia_id INT,
     aprobado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, aprobado_en TIMESTAMPTZ,
     exportado_lote TEXT, exportado_en TIMESTAMPTZ,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), cambiado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS documentos_coste_estado ON documentos_coste (estado)`,
  `CREATE INDEX IF NOT EXISTS documentos_coste_prov ON documentos_coste (proveedor_id, numero)`,
  `CREATE INDEX IF NOT EXISTS documentos_coste_correo ON documentos_coste (correo_id)`,
  `CREATE TABLE IF NOT EXISTS documento_coste_lineas (
     id SERIAL PRIMARY KEY, documento_id INT NOT NULL REFERENCES documentos_coste(id) ON DELETE CASCADE, orden INT NOT NULL DEFAULT 0,
     concepto TEXT NOT NULL DEFAULT '—', cantidad NUMERIC(14,3), unidad TEXT, precio NUMERIC(14,4), importe NUMERIC(12,2),
     albaran TEXT, es_portes BOOLEAN NOT NULL DEFAULT FALSE, general BOOLEAN NOT NULL DEFAULT FALSE,
     pedido_linea_id INT REFERENCES pedido_compra_lineas(id) ON DELETE SET NULL,
     envio_id INT REFERENCES envios(id) ON DELETE SET NULL,
     albaran_linea_id INT REFERENCES documento_coste_lineas(id) ON DELETE SET NULL,
     importe_pedido NUMERIC(12,2), diferencia NUMERIC(12,2), cuadre TEXT, recibido TEXT)`,
  `CREATE INDEX IF NOT EXISTS documento_coste_lineas_doc ON documento_coste_lineas (documento_id)`,
  `CREATE INDEX IF NOT EXISTS documento_coste_lineas_ped ON documento_coste_lineas (pedido_linea_id)`,
  `CREATE TABLE IF NOT EXISTS documento_coste_imputaciones (
     id SERIAL PRIMARY KEY, documento_id INT NOT NULL REFERENCES documentos_coste(id) ON DELETE CASCADE,
     linea_id INT NOT NULL REFERENCES documento_coste_lineas(id) ON DELETE CASCADE,
     tipo_coste TEXT NOT NULL DEFAULT 'material' CHECK (tipo_coste IN ('material', 'maquinaria', 'subcontratas', 'otros')),
     proyecto_id INT REFERENCES proyectos(id) ON DELETE SET NULL, partida_id INT REFERENCES partidas(id) ON DELETE SET NULL,
     orden_id INT REFERENCES ordenes(id) ON DELETE SET NULL, tarea_id INT REFERENCES tareas(id) ON DELETE SET NULL,
     importe NUMERIC(12,2) NOT NULL DEFAULT 0, propuesta BOOLEAN NOT NULL DEFAULT FALSE, por TEXT)`,
  `CREATE INDEX IF NOT EXISTS documento_coste_imput_proy ON documento_coste_imputaciones (proyecto_id)`,
  `CREATE INDEX IF NOT EXISTS documento_coste_imput_linea ON documento_coste_imputaciones (linea_id)`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS cuenta_contable TEXT`,
  // Escáner, compras locales y artículo único (fase 1a+)
  `ALTER TABLE documentos_coste DROP CONSTRAINT IF EXISTS documentos_coste_tipo_check`,
  `ALTER TABLE documentos_coste ADD CONSTRAINT documentos_coste_tipo_check CHECK (tipo IN ('factura', 'albaran', 'abono', 'ticket', 'pedido', 'otro'))`,
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS huella TEXT, ADD COLUMN IF NOT EXISTS compra_local_id INT REFERENCES compras_locales(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS paginas INT, ADD COLUMN IF NOT EXISTS aviso_repetido TEXT`,
  `CREATE INDEX IF NOT EXISTS documentos_coste_huella ON documentos_coste (huella)`,
  `CREATE INDEX IF NOT EXISTS documentos_coste_cl ON documentos_coste (compra_local_id)`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS albaran_doc_id INT REFERENCES documentos_coste(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS catalogo_por TEXT,
     ADD COLUMN IF NOT EXISTS no_articulo BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS no_autorizado BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE INDEX IF NOT EXISTS documento_coste_lineas_alb ON documento_coste_lineas (albaran_doc_id)`,
  // artículos repetidos del catálogo: el que se fusiona apunta al que se queda; las parejas que NO son el mismo, para no volver a proponerlas
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS fusionado_en INT REFERENCES catalogo(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS fusionado_por INT, ADD COLUMN IF NOT EXISTS fusionado_fecha TIMESTAMPTZ`,
  // Certificaciones de proyecto (diseño: claude/diseno-certificaciones.md)
  `CREATE TABLE IF NOT EXISTS cert_plantillas (
     id SERIAL PRIMARY KEY, nombre TEXT NOT NULL UNIQUE, criterio TEXT NOT NULL DEFAULT 'fases' CHECK (criterio IN ('fases', 'medicion', 'entrega', 'avance')),
     fases JSONB NOT NULL DEFAULT '[]', claves TEXT, orden INT NOT NULL DEFAULT 0, activo BOOLEAN NOT NULL DEFAULT TRUE, cambiado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS responsable_id INT REFERENCES usuarios(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS comercial_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS cert_periodicidad TEXT NOT NULL DEFAULT 'mensual', ADD COLUMN IF NOT EXISTS cert_dia_corte INT NOT NULL DEFAULT 31,
     ADD COLUMN IF NOT EXISTS cert_aprueba_tipo TEXT NOT NULL DEFAULT 'cliente', ADD COLUMN IF NOT EXISTS cert_aprueba_contacto_id INT REFERENCES cliente_contactos(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS cert_aprueba_nombre TEXT, ADD COLUMN IF NOT EXISTS retencion_pct NUMERIC(5,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS retencion_devolver TEXT,
     ADD COLUMN IF NOT EXISTS anticipo_importe NUMERIC(12,2) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS anticipo_modo TEXT NOT NULL DEFAULT 'primeras', ADD COLUMN IF NOT EXISTS cert_iva_pct NUMERIC(5,2) NOT NULL DEFAULT 21`,
  `ALTER TABLE partidas ADD COLUMN IF NOT EXISTS cert_criterio TEXT, ADD COLUMN IF NOT EXISTS cert_plantilla_id INT REFERENCES cert_plantillas(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS cert_unidad TEXT, ADD COLUMN IF NOT EXISTS cert_medicion NUMERIC(14,3), ADD COLUMN IF NOT EXISTS cert_precio NUMERIC(14,4),
     ADD COLUMN IF NOT EXISTS modificado BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS modificado_fecha DATE, ADD COLUMN IF NOT EXISTS modificado_nota TEXT`,
  `CREATE TABLE IF NOT EXISTS certificaciones (
     id SERIAL PRIMARY KEY, proyecto_id INT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE, numero INT NOT NULL, codigo TEXT NOT NULL,
     periodo_desde DATE, periodo_hasta DATE NOT NULL,
     estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'aprobada', 'facturada', 'cobrada', 'anulada')),
     contratado NUMERIC(14,2), origen NUMERIC(14,2), anterior NUMERIC(14,2), esta NUMERIC(14,2), retencion NUMERIC(14,2), anticipo NUMERIC(14,2),
     base NUMERIC(14,2), iva_pct NUMERIC(5,2), iva NUMERIC(14,2), total NUMERIC(14,2), nota TEXT,
     aprobada_por INT REFERENCES usuarios(id) ON DELETE SET NULL, aprobada_en TIMESTAMPTZ, aprueba_txt TEXT,
     factura_num TEXT, factura_fecha DATE, vence DATE, cobrada_en DATE,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(), cambiado TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (proyecto_id, numero))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS certificaciones_un_borrador ON certificaciones (proyecto_id) WHERE estado = 'borrador'`,
  `CREATE TABLE IF NOT EXISTS certificacion_lineas (
     id SERIAL PRIMARY KEY, certificacion_id INT NOT NULL REFERENCES certificaciones(id) ON DELETE CASCADE, partida_id INT REFERENCES partidas(id) ON DELETE SET NULL,
     orden INT NOT NULL DEFAULT 0, codigo TEXT, nombre TEXT, criterio TEXT, unidad TEXT, contratado_med NUMERIC(14,3), precio NUMERIC(14,4), contratado_imp NUMERIC(14,2),
     propuesto NUMERIC(14,3), origen NUMERIC(14,3) NOT NULL DEFAULT 0, anterior NUMERIC(14,3) NOT NULL DEFAULT 0,
     importe_origen NUMERIC(14,2), importe_anterior NUMERIC(14,2), importe_esta NUMERIC(14,2), motivo TEXT, detalle JSONB)`,
  `CREATE INDEX IF NOT EXISTS certificacion_lineas_cert ON certificacion_lineas (certificacion_id)`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_certificar') THEN
       UPDATE roles SET permisos = array_append(permisos, 'certificar') WHERE clave IN ('admin', 'operaciones') AND NOT ('certificar' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_certificar', 'true');
     END IF;
   END $$`,
  `CREATE TABLE IF NOT EXISTS catalogo_distintos (a INT NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE, b INT NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE,
     por INT, creado TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (a, b))`,
  // categorías de los artículos: para qué se usan (materia prima de proyectos, ferretería, consumibles, repuestos de nuestras máquinas…)
  `CREATE TABLE IF NOT EXISTS articulo_categorias (
     id SERIAL PRIMARY KEY, clave TEXT UNIQUE, nombre TEXT NOT NULL UNIQUE, icono TEXT, descripcion TEXT,
     imputar TEXT NOT NULL DEFAULT 'proyecto' CHECK (imputar IN ('proyecto', 'general', 'maquinaria')),
     orden INT NOT NULL DEFAULT 0, activo BOOLEAN NOT NULL DEFAULT TRUE, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS categoria_id INT REFERENCES articulo_categorias(id) ON DELETE SET NULL`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS categoria_manual BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS maquinas INT[] NOT NULL DEFAULT '{}'`,
  `CREATE INDEX IF NOT EXISTS catalogo_categoria ON catalogo (categoria_id)`,
  // subcategorías (p. ej. Ferretería › Aire comprimido y engrase): heredan de su categoría a dónde va el coste, la cuenta y el centro
  `ALTER TABLE articulo_categorias ADD COLUMN IF NOT EXISTS padre_id INT REFERENCES articulo_categorias(id) ON DELETE SET NULL`,
  // descuentos: albaranes valorados a PVP (tarifa) que la factura rebaja; descuentos por línea y al pie de la factura
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS precio_bruto NUMERIC(14,4)`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS dto_pct NUMERIC(6,2)`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS importe_bruto NUMERIC(14,2)`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS dto_origen TEXT`,
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS dto_global NUMERIC(14,2)`,
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS dto_global_pct NUMERIC(6,2)`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS alb_dto_pct NUMERIC(6,2)`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS alb_dto_manual BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS alb_dto_muestras JSONB NOT NULL DEFAULT '[]'`,
  // cláusulas de los presupuestos: biblioteca editable (con versiones) y las de cada presupuesto (copia editable)
  `CREATE TABLE IF NOT EXISTS clausulas (
     id SERIAL PRIMARY KEY, titulo TEXT NOT NULL, texto TEXT NOT NULL DEFAULT '', grupo TEXT, por_defecto BOOLEAN NOT NULL DEFAULT FALSE,
     activa BOOLEAN NOT NULL DEFAULT TRUE, orden INT NOT NULL DEFAULT 0, version INT NOT NULL DEFAULT 1,
     cambiado TIMESTAMPTZ NOT NULL DEFAULT now(), cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  `CREATE TABLE IF NOT EXISTS clausula_versiones (
     id SERIAL PRIMARY KEY, clausula_id INT NOT NULL REFERENCES clausulas(id) ON DELETE CASCADE, version INT NOT NULL,
     titulo TEXT, texto TEXT, cambiado TIMESTAMPTZ NOT NULL DEFAULT now(), cambiado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  `CREATE TABLE IF NOT EXISTS presupuesto_clausulas (
     id SERIAL PRIMARY KEY, presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     clausula_id INT REFERENCES clausulas(id) ON DELETE SET NULL, version_base INT, titulo TEXT NOT NULL, texto TEXT NOT NULL DEFAULT '',
     especial BOOLEAN NOT NULL DEFAULT FALSE, orden INT NOT NULL DEFAULT 0, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS presupuesto_clausulas_p ON presupuesto_clausulas (presupuesto_id)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS clausulas_ok BOOLEAN NOT NULL DEFAULT FALSE`,
  // aceptación del cliente con su firma por un enlace (firma electrónica simple con código por correo)
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_nonce TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_pdf TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_sha TEXT`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_datos JSONB`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_en TIMESTAMPTZ`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS acept_visto_en TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS presupuesto_aceptaciones (
     id SERIAL PRIMARY KEY, presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     estado TEXT NOT NULL DEFAULT 'codigo' CHECK (estado IN ('codigo', 'aceptado', 'rechazado', 'caducado')),
     nombre TEXT, dni TEXT, cargo TEXT, email TEXT, motivo TEXT,
     codigo_hash TEXT, codigo_en TIMESTAMPTZ, intentos INT NOT NULL DEFAULT 0, verificado_en TIMESTAMPTZ,
     firma_ruta TEXT, pdf_sha TEXT, pdf_ruta TEXT, clausulas JSONB, importes JSONB, ip TEXT, ua TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(), decidido_en TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS presupuesto_aceptaciones_p ON presupuesto_aceptaciones (presupuesto_id)`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_clausulas') THEN
       UPDATE roles SET permisos = array_append(permisos, 'clausulas') WHERE clave IN ('admin', 'direccion') AND NOT ('clausulas' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_clausulas', 'true');
     END IF;
   END $$`,
  // contabilidad: plan de cuentas (las de Contasol) y centros de coste con su categoría
  `CREATE TABLE IF NOT EXISTS cuentas_contables (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL,
     tipo TEXT NOT NULL DEFAULT 'gasto' CHECK (tipo IN ('gasto', 'ingreso', 'proveedor', 'acreedor', 'cliente', 'impuesto', 'inmovilizado', 'otra')),
     claves TEXT, notas TEXT, activa BOOLEAN NOT NULL DEFAULT TRUE, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS cc_categorias (
     id SERIAL PRIMARY KEY, nombre TEXT NOT NULL UNIQUE, icono TEXT, base TEXT NOT NULL DEFAULT 'otra'
       CHECK (base IN ('proyecto', 'vehiculo', 'maquinaria', 'obra', 'estructura', 'otra')),
     descripcion TEXT, codigo_contable TEXT, cuenta_id INT REFERENCES cuentas_contables(id) ON DELETE SET NULL,
     orden INT NOT NULL DEFAULT 0, activa BOOLEAN NOT NULL DEFAULT TRUE)`,
  `CREATE TABLE IF NOT EXISTS centros_coste (
     id SERIAL PRIMARY KEY, categoria_id INT NOT NULL REFERENCES cc_categorias(id), codigo TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL,
     proyecto_id INT UNIQUE REFERENCES proyectos(id) ON DELETE SET NULL, recurso_id INT UNIQUE REFERENCES recursos(id) ON DELETE SET NULL,
     matricula TEXT, codigo_contable TEXT, notas TEXT, activo BOOLEAN NOT NULL DEFAULT TRUE, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `ALTER TABLE compras_locales ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS interno BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE documento_coste_imputaciones ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS dci_centro ON documento_coste_imputaciones (centro_id)`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS cuenta_id INT REFERENCES cuentas_contables(id) ON DELETE SET NULL`,
  `ALTER TABLE documento_coste_lineas ADD COLUMN IF NOT EXISTS cuenta_por TEXT`,
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS matricula TEXT`,
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS separado_de INT REFERENCES documentos_coste(id) ON DELETE SET NULL`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS cuenta_gasto_id INT REFERENCES cuentas_contables(id) ON DELETE SET NULL`,

  // 2026-12 · Ficha rellenada desde internet: razón social y domicilio del proveedor, y de dónde sale cada dato
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS razon_social TEXT, ADD COLUMN IF NOT EXISTS direccion_fiscal TEXT`,
  // datos de identificacion que trae «Buscar datos» y que antes no se podian guardar en ninguna de las dos fichas
  // La bandeja no se vacía sola: las cuentas nuevas nacen en «al revisar» (el correo se queda en INBOX)
  `ALTER TABLE buzones ALTER COLUMN archivar SET DEFAULT 'al_revisar'`,
  /* Conversación con el cliente: lo que enviamos tiene que poder leerse después y enlazarse con lo recibido.
     Faltaban la cuenta desde la que salió, el hilo y quién lo mandó. */
  `ALTER TABLE correo_enviados ADD COLUMN IF NOT EXISTS buzon_id INT REFERENCES buzones(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS en_respuesta_a TEXT,
     ADD COLUMN IF NOT EXISTS referencias TEXT[],
     ADD COLUMN IF NOT EXISTS usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS correo_id INT REFERENCES correos(id) ON DELETE SET NULL`,
  `CREATE INDEX IF NOT EXISTS correo_enviados_resp_idx ON correo_enviados (en_respuesta_a) WHERE en_respuesta_a IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS correo_enviados_correo_idx ON correo_enviados (correo_id) WHERE correo_id IS NOT NULL`,
  /* Precios unificados (fase 1): un solo árbol de categorías para TODO lo que se presupuesta, no solo materiales.
     «clase» son los cinco tipos de línea de un presupuesto, así que cada categoría cae en la pestaña donde se usará. */
  `ALTER TABLE articulo_categorias ADD COLUMN IF NOT EXISTS clase TEXT NOT NULL DEFAULT 'material'`,
  `ALTER TABLE articulo_categorias DROP CONSTRAINT IF EXISTS articulo_categorias_clase_chk`,
  `ALTER TABLE articulo_categorias ADD CONSTRAINT articulo_categorias_clase_chk
     CHECK (clase IN ('material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata'))`,
  // las filas de la tarifa (mano de obra y maquinaria) cuelgan del mismo árbol
  `ALTER TABLE tarifa ADD COLUMN IF NOT EXISTS categoria_id INT REFERENCES articulo_categorias(id) ON DELETE SET NULL`,
  // los servicios que se subcontratan (galvanizado, lacado, corte láser) no tenían dónde vivir
  `INSERT INTO articulo_categorias (clave, nombre, icono, descripcion, clase, imputar, orden)
     VALUES ('tratamientos', 'Tratamientos y acabados', '🛡', 'Galvanizado, lacado, pintura industrial y demás tratamientos que se mandan fuera', 'subcontrata', 'proyecto', 20)
     ON CONFLICT (nombre) DO NOTHING`,
  // Cierre de proyecto: las cifras quedan congeladas (src/costes.js)
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS cerrado_en TIMESTAMPTZ,
     ADD COLUMN IF NOT EXISTS cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS cierre_nota TEXT,
     ADD COLUMN IF NOT EXISTS cierre_datos JSONB`,
  // Abono ↔ la factura que rectifica y la reclamación que lo pidió (costes, fase 1b)
  `ALTER TABLE documentos_coste ADD COLUMN IF NOT EXISTS rectifica_id INT REFERENCES documentos_coste(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS rectifica_por TEXT`,
  `CREATE INDEX IF NOT EXISTS doc_coste_rectifica_idx ON documentos_coste (rectifica_id) WHERE rectifica_id IS NOT NULL`,
  // Rendimientos reales: lo que cuesta cada concepto del desglose medido en los partes (src/rendimientos.js)
  `CREATE TABLE IF NOT EXISTS rendimientos (
     id SERIAL PRIMARY KEY,
     concepto TEXT NOT NULL,              -- normalizado, es la clave de agrupacion
     etiqueta TEXT NOT NULL,              -- como se escribe normalmente
     unidad TEXT NOT NULL DEFAULT 'ud',
     fase TEXT,
     muestras INT NOT NULL DEFAULT 0,     -- tareas terminadas que lo miden
     exactas INT NOT NULL DEFAULT 0,      -- de esas, las que tenian un solo concepto (sin repartir)
     cantidad NUMERIC(12,2), horas_prev NUMERIC(12,2), horas_real NUMERIC(12,2),
     rendimiento_usado NUMERIC(10,3), rendimiento_real NUMERIC(10,3),
     desvio_pct INT, dispersion_pct INT,
     calculado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
     UNIQUE (concepto, unidad)
   )`,
  `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cp TEXT, ADD COLUMN IF NOT EXISTS localidad TEXT, ADD COLUMN IF NOT EXISTS provincia TEXT,
     ADD COLUMN IF NOT EXISTS web TEXT, ADD COLUMN IF NOT EXISTS cnae TEXT, ADD COLUMN IF NOT EXISTS actividad TEXT,
     ADD COLUMN IF NOT EXISTS fecha_constitucion TEXT, ADD COLUMN IF NOT EXISTS situacion TEXT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS cp TEXT, ADD COLUMN IF NOT EXISTS provincia TEXT, ADD COLUMN IF NOT EXISTS cnae TEXT,
     ADD COLUMN IF NOT EXISTS actividad TEXT, ADD COLUMN IF NOT EXISTS fecha_constitucion TEXT, ADD COLUMN IF NOT EXISTS situacion TEXT`,
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS origen_datos JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS origen_datos JSONB NOT NULL DEFAULT '{}'`,
  `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cuenta_contable TEXT`,
  `ALTER TABLE articulo_categorias ADD COLUMN IF NOT EXISTS cuenta_id INT REFERENCES cuentas_contables(id) ON DELETE SET NULL`,
  `ALTER TABLE articulo_categorias ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_contabilidad') THEN
       UPDATE roles SET permisos = array_append(permisos, 'contabilidad') WHERE clave IN ('admin', 'direccion') AND NOT ('contabilidad' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_contabilidad', 'true');
     END IF;
   END $$`,
  // foto de cada artículo (archivos, ref_tipo = 'articulo'): de la tarifa del proveedor o subida a mano
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS foto_id INT REFERENCES archivos(id) ON DELETE SET NULL`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS foto_quitada BOOLEAN NOT NULL DEFAULT FALSE`,
  // IVA del presupuesto. Hasta ahora el PDF ponia siempre 21 %, aunque el proyecto certificara a otro tipo:
  //   general   21 %
  //   reducido  10 % · obras de renovacion y reparacion en vivienda (art. 91.Uno.2.10.o LIVA): vivienda de mas de
  //             dos anos, quien encarga no es empresario y el material que aportamos no pasa del 40 % de la base
  //   isp        0 % · inversion del sujeto pasivo (art. 84.Uno.2.o f): ejecucion de obra para promotor o contratista
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS iva_regimen TEXT NOT NULL DEFAULT 'general'`,
  `ALTER TABLE presupuestos DROP CONSTRAINT IF EXISTS presupuestos_iva_regimen_chk`,
  `ALTER TABLE presupuestos ADD CONSTRAINT presupuestos_iva_regimen_chk CHECK (iva_regimen IN ('general', 'reducido', 'isp'))`,
  // «por que recomendamos esta solucion»: lo escribe la IA y sale en el PDF del cliente
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS recomendacion TEXT`,
  // Fotos y planos del cliente que salen en el PDF: cuales, en que orden, con que pie y, en un PDF, que pagina
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS en_pdf BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS pie TEXT`,
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS pagina INT`,
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS orden INT NOT NULL DEFAULT 0`,
  /* Opciones del presupuesto: en vez de un precio, varios.
       suplemento = false → ALTERNATIVA excluyente (aluminio o PVC): se elige una
       suplemento = true  → SUPLEMENTO opcional (3 ventanas): se suma a la que se elija
     Las partidas sin opcion_id son la BASE y van siempre. */
  `CREATE TABLE IF NOT EXISTS presupuesto_opciones (
     id SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES presupuestos(id) ON DELETE CASCADE,
     nombre      TEXT NOT NULL,
     descripcion TEXT,
     suplemento  BOOLEAN NOT NULL DEFAULT FALSE,
     recomendada BOOLEAN NOT NULL DEFAULT FALSE,
     orden       INT NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS presupuesto_opciones_pres_idx ON presupuesto_opciones (presupuesto_id, orden, id)`,
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS opcion_id INT REFERENCES presupuesto_opciones(id) ON DELETE SET NULL`,
  // qué eligió el cliente al aceptar (si no eligió, manda la recomendada)
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS opcion_elegida_id INT REFERENCES presupuesto_opciones(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS suplementos_elegidos INT[] NOT NULL DEFAULT '{}'`,
  // con que marca de la casa sale el presupuesto (HAM, ALUFAC...); null = la de serie de Ajustes
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS marca TEXT`,
  // los archivos que salieron de un zip se guardaron sin tipo (bug): se deduce del nombre
  `UPDATE presupuesto_adjuntos SET tipo = CASE
     WHEN nombre ILIKE '%.png'  THEN 'image/png'
     WHEN nombre ILIKE '%.jpg'  THEN 'image/jpeg'
     WHEN nombre ILIKE '%.jpeg' THEN 'image/jpeg'
     WHEN nombre ILIKE '%.webp' THEN 'image/webp'
     WHEN nombre ILIKE '%.pdf'  THEN 'application/pdf'
     WHEN nombre ILIKE '%.csv'  THEN 'text/csv'
     WHEN nombre ILIKE '%.txt'  THEN 'text/plain'
     WHEN nombre ILIKE '%.xlsx' THEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
     WHEN nombre ILIKE '%.zip'  THEN 'application/zip'
     ELSE tipo END
   WHERE tipo IS NULL OR tipo = '' OR tipo = 'application/octet-stream'`,
  // lo que una persona corrige a mano en la descomposición (unidad, cantidad, material): de ahí aprende
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS correcciones JSONB NOT NULL DEFAULT '[]'::jsonb`,
  // de qué adjunto (y qué página) dice la IA que salió cada partida: para verlo al lado, no para fiarse
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS origen_adjunto_id INT REFERENCES presupuesto_adjuntos(id) ON DELETE SET NULL`,
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS origen_pagina INT`,
  `ALTER TABLE presupuesto_partidas ADD COLUMN IF NOT EXISTS origen_nota TEXT`,
  /* Reglas de pedido por familia: cómo se compra lo que se mide de otra manera (barras de 6 ml, chapas de
     2500×1250). Se hereda de la categoría madre; la del artículo manda sobre la de su familia. */
  `ALTER TABLE articulo_categorias ADD COLUMN IF NOT EXISTS reglas_pedido JSONB`,
  `ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS reglas_pedido JSONB`,
  // lo que de verdad se le pide al proveedor (137 barras), al lado de lo que se necesita (818 ml)
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS pedido_cantidad NUMERIC(14,3)`,
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS pedido_unidad TEXT`,
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS pedido_nota TEXT`,
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS pedido_texto TEXT`,
  // de serie, lo que se compra así en la casa (solo donde no haya nada puesto a mano)
  `UPDATE articulo_categorias SET reglas_pedido = '{"formato":"barra","largos_ml":[6.5,6],"sobrante":"cobrar"}'::jsonb
    WHERE reglas_pedido IS NULL AND padre_id IS NOT NULL AND nombre ILIKE '%aluminio%'`,
  `UPDATE articulo_categorias SET reglas_pedido = '{"formato":"barra","largos_ml":[6],"sobrante":"retal"}'::jsonb
    WHERE reglas_pedido IS NULL AND padre_id IS NOT NULL
      AND (nombre IN ('Tubos acero', 'Tubos inox', 'Pletinas y macizos', 'Perfiles laminados', 'Perfiles inox', 'Correas')
           OR nombre ILIKE 'tubo%' OR nombre ILIKE 'perfil%' OR nombre ILIKE 'pletina%')`,
  `UPDATE articulo_categorias SET reglas_pedido = '{"formato":"chapa","formatos_chapa":[[2500,1250],[2000,1000],[3000,1500]],"sobrante":"retal"}'::jsonb
    WHERE reglas_pedido IS NULL AND padre_id IS NOT NULL AND (nombre = 'Chapas' OR nombre ILIKE 'chapa%')`,
  `UPDATE articulo_categorias SET reglas_pedido = '{"formato":"m2","sobrante":"merma"}'::jsonb
    WHERE reglas_pedido IS NULL AND padre_id IS NOT NULL AND (nombre = 'Vidrio' OR nombre ILIKE 'vidrio%')`,
  /* Despiece de la partida: la lista de piezas que hay que fabricar, igual que el estado de mediciones del
     proyecto (uds × longitud → kg). Es el nivel que faltaba: sin él, una partida medida en kg tenía que meter
     perfiles «por kg» y salía «1 ml por kg», que no significa nada. El peso NO se teclea: sale del perfil. */
  `CREATE TABLE IF NOT EXISTS presupuesto_despiece (
     id            SERIAL PRIMARY KEY,
     partida_id    INT NOT NULL REFERENCES presupuesto_partidas(id) ON DELETE CASCADE,
     tipo          TEXT NOT NULL DEFAULT 'pieza' CHECK (tipo IN ('pieza', 'merma')),
     grupo         TEXT,                        -- «Forjados», «Lucernario»… como en el estado de mediciones
     catalogo_id   INT REFERENCES catalogo(id) ON DELETE SET NULL,
     concepto      TEXT NOT NULL,
     uds           NUMERIC(12,3) NOT NULL DEFAULT 1,
     longitud      NUMERIC(12,4),               -- m (perfiles) o el largo de la chapa
     ancho         NUMERIC(12,4),               -- m (chapa: uds × longitud × ancho = m²)
     merma_pct     NUMERIC(6,2),                -- solo en las líneas de tipo «merma» (recortes y despuntes)
     nota          TEXT,
     orden         INT NOT NULL DEFAULT 0,
     creado        TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS ix_despiece_partida ON presupuesto_despiece(partida_id, orden, id)`,
  /* A veces el estado de mediciones del proyecto da solo el peso, sin medidas: las chapas de los nudos del
     CAP_05 son «Tipo 1 · 8 uds · 87,20 kg» y nada más. Para poder transcribirlo tal cual, el peso de la pieza
     se puede escribir a mano; mientras no se escriba, sale del perfil como siempre. */
  `ALTER TABLE presupuesto_despiece ADD COLUMN IF NOT EXISTS kg_pieza NUMERIC(12,4)`,
  `ALTER TABLE presupuesto_despiece ADD COLUMN IF NOT EXISTS m2_pieza NUMERIC(12,4)`,
  /* ---------- Presupuestos v2 (diseño: claude/diseno-presupuestos-v2.md) ----------
     Modelo de Presto/Arquímedes: banco de conceptos → capítulos → partidas → mediciones + descomposición.
     Va AL LADO del módulo actual, que sigue intacto; se migrará cuando convenza.
     Del banco solo son filas nuevas los COMPUESTOS: los materiales son `catalogo` y la mano de obra y la
     maquinaria son `tarifa`, que ya existen y no se duplican. */
  `CREATE TABLE IF NOT EXISTS p2_compuestos (
     id SERIAL PRIMARY KEY,
     codigo TEXT UNIQUE,
     resumen TEXT NOT NULL,
     texto TEXT,
     unidad TEXT NOT NULL DEFAULT 'ud',
     notas TEXT,
     activo BOOLEAN NOT NULL DEFAULT TRUE,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS p2_presupuestos (
     id SERIAL PRIMARY KEY,
     codigo TEXT UNIQUE NOT NULL,
     cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL,
     titulo TEXT NOT NULL,
     obra TEXT,
     estado TEXT NOT NULL DEFAULT 'preparacion' CHECK (estado IN ('preparacion', 'enviado', 'aceptado', 'perdido')),
     gg_pct NUMERIC(6,2) NOT NULL DEFAULT 13,
     bi_pct NUMERIC(6,2) NOT NULL DEFAULT 6,
     iva_pct NUMERIC(6,2) NOT NULL DEFAULT 21,
     notas TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     actualizado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS p2_capitulos (
     id SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES p2_presupuestos(id) ON DELETE CASCADE,
     codigo TEXT, nombre TEXT NOT NULL, orden INT NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS p2_partidas (
     id SERIAL PRIMARY KEY,
     capitulo_id INT NOT NULL REFERENCES p2_capitulos(id) ON DELETE CASCADE,
     codigo TEXT, resumen TEXT NOT NULL, texto TEXT,
     unidad TEXT NOT NULL DEFAULT 'ud',
     dto_pct NUMERIC(6,2),
     margen_pct NUMERIC(6,2),                                  -- excepción al GG+BI del presupuesto
     compuesto_origen_id INT REFERENCES p2_compuestos(id) ON DELETE SET NULL,
     orden INT NOT NULL DEFAULT 0)`,
  // de dónde sale la cantidad: uds × largo × ancho × alto, o kg cuando la partida se mide en kg
  `CREATE TABLE IF NOT EXISTS p2_mediciones (
     id SERIAL PRIMARY KEY,
     partida_id INT NOT NULL REFERENCES p2_partidas(id) ON DELETE CASCADE,
     comentario TEXT,
     uds NUMERIC(14,4), largo NUMERIC(14,4), ancho NUMERIC(14,4), alto NUMERIC(14,4), kg NUMERIC(14,4),
     orden INT NOT NULL DEFAULT 0)`,
  /* De dónde sale el precio. La misma tabla sirve para la descomposición de una partida y para la de un
     compuesto del banco, porque el cálculo es idéntico; cada línea cuelga de una de las dos.
     Un compuesto insertado va CERRADO (una línea ligada al banco) o ABIERTO (sus hijos cuelgan de padre_id). */
  `CREATE TABLE IF NOT EXISTS p2_lineas (
     id SERIAL PRIMARY KEY,
     compuesto_id INT REFERENCES p2_compuestos(id) ON DELETE CASCADE,
     partida_id INT REFERENCES p2_partidas(id) ON DELETE CASCADE,
     padre_id INT REFERENCES p2_lineas(id) ON DELETE CASCADE,
     tipo TEXT NOT NULL CHECK (tipo IN ('material', 'mano_obra', 'maquinaria', 'otro', 'compuesto')),
     catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL,
     tarifa_id INT REFERENCES tarifa(id) ON DELETE SET NULL,
     compuesto_ref_id INT REFERENCES p2_compuestos(id) ON DELETE SET NULL,
     resumen TEXT NOT NULL,
     unidad TEXT NOT NULL DEFAULT 'ud',
     rendimiento NUMERIC(14,4) NOT NULL DEFAULT 1,
     precio NUMERIC(14,4),
     abierto BOOLEAN NOT NULL DEFAULT FALSE,
     orden INT NOT NULL DEFAULT 0,
     CHECK (compuesto_id IS NOT NULL OR partida_id IS NOT NULL))`,
  `CREATE INDEX IF NOT EXISTS ix_p2_cap ON p2_capitulos(presupuesto_id, orden, id)`,
  `CREATE INDEX IF NOT EXISTS ix_p2_par ON p2_partidas(capitulo_id, orden, id)`,
  `CREATE INDEX IF NOT EXISTS ix_p2_med ON p2_mediciones(partida_id, orden, id)`,
  `CREATE INDEX IF NOT EXISTS ix_p2_lin_par ON p2_lineas(partida_id, orden, id)`,
  `CREATE INDEX IF NOT EXISTS ix_p2_lin_cmp ON p2_lineas(compuesto_id, orden, id)`,
  /* En una partida también entran auxiliares (grúa, plataforma, andamio, herramienta especial, consumibles) y
     subcontratas (galvanizado, lacado, transporte), que no están ni en la lista de materiales ni en la tarifa:
     se escriben a mano con su precio. */
  `ALTER TABLE p2_lineas DROP CONSTRAINT IF EXISTS p2_lineas_tipo_check`,
  `ALTER TABLE p2_lineas ADD CONSTRAINT p2_lineas_tipo_check CHECK (tipo IN ('material', 'mano_obra', 'maquinaria', 'auxiliar', 'subcontrata', 'otro', 'compuesto'))`,
  // los compuestos del banco se agrupan por familia: barandillas, escaleras, puertas, estructura…
  `ALTER TABLE p2_compuestos ADD COLUMN IF NOT EXISTS familia TEXT`,
  // un precio corregido a mano en el banco o en un presupuesto v2 sube a la lista de precios, como en el v1
  `ALTER TABLE precios ADD COLUMN IF NOT EXISTS p2_linea_id INT`,
  `CREATE INDEX IF NOT EXISTS ix_precios_p2 ON precios(p2_linea_id) WHERE p2_linea_id IS NOT NULL`,

  // Presupuestos v2: la obra deja de ser un texto suelto y pasa a ser la ficha de obra de verdad
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS obra_id integer REFERENCES obras(id) ON DELETE SET NULL`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS contacto_id integer REFERENCES cliente_contactos(id) ON DELETE SET NULL`,
  // los que ya tenían el nombre de una obra escrito a mano se enganchan a la ficha si el nombre coincide
  `UPDATE p2_presupuestos p SET obra_id = o.id FROM obras o
     WHERE p.obra_id IS NULL AND p.obra IS NOT NULL AND lower(trim(o.nombre)) = lower(trim(p.obra))`,

  // Presupuestos v2: una línea de mano de obra es categoría (lo que cuesta, de la tarifa) + capacidad (lo que
  // tiene que saber hacer). «Oficial 1ª soldador» no existe: existe un Oficial que sabe soldar TIG.
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS capacidad_id integer REFERENCES capacidades(id) ON DELETE SET NULL`,

  /* Presupuestos v2: margen por tipo de concepto, SOBRE COSTE (decisión 7-12-2026): material grande 30 %,
     tornillería y pequeño material 50 %, mano de obra 50 %, subcontratas y auxiliares editable (30-50 %).
     Se añaden sin valor y luego se pone el defecto: los presupuestos que ya existían se quedan con su GG + BI
     de siempre (vacíos) y solo los nuevos nacen con la regla nueva. Cada partida puede subirlos. */
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS margen_mat numeric(6,2)`,
  // importe de venta, guardado cada vez que se abre o cambia el presupuesto: para la lista (ordenar, filtrar, sumar por año)
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS venta_cache numeric(14,2)`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS margen_peq numeric(6,2)`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS margen_mo numeric(6,2)`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS margen_sub numeric(6,2)`,
  `ALTER TABLE p2_presupuestos ALTER COLUMN margen_mat SET DEFAULT 30`,
  `ALTER TABLE p2_presupuestos ALTER COLUMN margen_peq SET DEFAULT 50`,
  `ALTER TABLE p2_presupuestos ALTER COLUMN margen_mo SET DEFAULT 50`,
  `ALTER TABLE p2_presupuestos ALTER COLUMN margen_sub SET DEFAULT 40`,
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS margen_mat numeric(6,2)`,
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS margen_peq numeric(6,2)`,
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS margen_mo numeric(6,2)`,
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS margen_sub numeric(6,2)`,

  /* Banco por componentes: cada línea dice qué pieza es (Montante, Pasamanos, Barrotillo…), con qué merma va
     su cantidad, y el acabado puede calcular su cantidad EN VIVO de las piezas de al lado (m² a pintar, kg a
     galvanizar), de modo que al cambiar un perfil cambia también el acabado. */
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS pieza text`,
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS merma numeric(6,4)`,
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS rend_auto text`,
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS sup_m2 numeric(10,4)`,
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS peso_kg numeric(10,4)`,
  // el precio a mano tal como se escribió, si fue en otra unidad (4,20 €/kg en un tubo que va por ml)
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS precio_cot numeric(14,6), ADD COLUMN IF NOT EXISTS unidad_cot text`,
  // parámetros de las plantillas (altura, separación…) y fórmulas de cantidad con ellos
  `ALTER TABLE p2_compuestos ADD COLUMN IF NOT EXISTS parametros jsonb`,
  `ALTER TABLE p2_lineas ADD COLUMN IF NOT EXISTS formula text, ADD COLUMN IF NOT EXISTS formula_prev text,
     ADD COLUMN IF NOT EXISTS parametros jsonb, ADD COLUMN IF NOT EXISTS param_valores jsonb`,
  // origen de cada partida (a mano o un agente: aparejador, despiece…), su confianza, de dónde sale y si está revisada
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS origen text, ADD COLUMN IF NOT EXISTS confianza text,
     ADD COLUMN IF NOT EXISTS agente_nota text, ADD COLUMN IF NOT EXISTS fuente text,
     ADD COLUMN IF NOT EXISTS revisada boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS revisada_por int REFERENCES usuarios(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS revisada_en timestamptz`,
  // historial de cambios de un presupuesto v2: quién (persona o agente), qué y cuándo
  `CREATE TABLE IF NOT EXISTS p2_historial (
     id SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES p2_presupuestos(id) ON DELETE CASCADE,
     partida_id INT REFERENCES p2_partidas(id) ON DELETE SET NULL,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     agente TEXT,
     accion TEXT NOT NULL,
     detalle TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS ix_p2_historial ON p2_historial (presupuesto_id, creado DESC)`,
  // Interventor: la venta por unidad de cada partida (para comparar con lo habitual de la misma plantilla)
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS venta_ud_ref numeric(14,4)`,
  // observaciones del Interventor (o de una persona) sobre una partida: qué falla, gravedad, propuesta y para quién
  `CREATE TABLE IF NOT EXISTS p2_observaciones (
     id SERIAL PRIMARY KEY,
     presupuesto_id INT NOT NULL REFERENCES p2_presupuestos(id) ON DELETE CASCADE,
     partida_id INT REFERENCES p2_partidas(id) ON DELETE CASCADE,
     agente TEXT, usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL,
     gravedad TEXT NOT NULL DEFAULT 'aviso', texto TEXT NOT NULL, propuesta TEXT, para TEXT NOT NULL DEFAULT 'aparejador',
     estado TEXT NOT NULL DEFAULT 'abierta', respuesta TEXT, resuelta_por TEXT, resuelta_en TIMESTAMPTZ, vuelta INT NOT NULL DEFAULT 1,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE INDEX IF NOT EXISTS ix_p2_obs ON p2_observaciones (presupuesto_id, estado)`,
  // la plantilla de origen de las partidas que ya existían: la primera tipología (BAR/PUE/PAS) cerrada que llevan
  `UPDATE p2_partidas pa SET compuesto_origen_id = x.ref FROM (
     SELECT DISTINCT ON (l.partida_id) l.partida_id, l.compuesto_ref_id AS ref FROM p2_lineas l JOIN p2_compuestos c ON c.id = l.compuesto_ref_id
      WHERE l.padre_id IS NULL AND c.codigo ~ '^(BAR|PUE|PAS)-' AND c.codigo <> 'BAR-SUP-ESC' ORDER BY l.partida_id, l.orden, l.id) x
    WHERE pa.id = x.partida_id AND pa.compuesto_origen_id IS NULL`,
  // expediente de un presupuesto v2: lo que pide el cliente (encargo) y sus adjuntos (la misma tabla que v1)
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS encargo text`,
  // Proyectista: plantillas en borrador hasta que Pablo las aprueba, con sus fuentes; y los artículos que propone
  `ALTER TABLE p2_compuestos ADD COLUMN IF NOT EXISTS estado text NOT NULL DEFAULT 'aprobada',
     ADD COLUMN IF NOT EXISTS agente text, ADD COLUMN IF NOT EXISTS agente_nota text, ADD COLUMN IF NOT EXISTS fuentes jsonb,
     ADD COLUMN IF NOT EXISTS aprobada_por int REFERENCES usuarios(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS aprobada_en timestamptz`,
  // la acción siguiente que propone un agente (o Planéalo): pedir precio, recomponer, preguntar al cliente…
  `ALTER TABLE p2_observaciones ADD COLUMN IF NOT EXISTS accion jsonb`,
  `ALTER TABLE p2_partidas ADD COLUMN IF NOT EXISTS siguiente jsonb`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS preguntas jsonb`,
  // Redactor: marca y formato del documento, lo redactado (resumen, condiciones, correo…) y el envío/aceptación
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS marca text, ADD COLUMN IF NOT EXISTS formato text, ADD COLUMN IF NOT EXISTS redaccion jsonb,
     ADD COLUMN IF NOT EXISTS acept_nonce text, ADD COLUMN IF NOT EXISTS acept_pdf text, ADD COLUMN IF NOT EXISTS acept_sha text, ADD COLUMN IF NOT EXISTS acept_datos jsonb,
     ADD COLUMN IF NOT EXISTS acept_en timestamptz, ADD COLUMN IF NOT EXISTS acept_visto_en timestamptz, ADD COLUMN IF NOT EXISTS enviado_en timestamptz,
     ADD COLUMN IF NOT EXISTS decidido_en timestamptz, ADD COLUMN IF NOT EXISTS decision_nota text`,
  `ALTER TABLE presupuesto_aceptaciones ALTER COLUMN presupuesto_id DROP NOT NULL`,
  // correo y presupuestos v2: a qué presupuesto v2 va un correo, y si estamos esperando al cliente o ya ha contestado
  `ALTER TABLE correos ADD COLUMN IF NOT EXISTS p2_presupuesto_id int`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS cliente_estado text, ADD COLUMN IF NOT EXISTS cliente_estado_en timestamptz, ADD COLUMN IF NOT EXISTS datos_pedidos jsonb`,
  `ALTER TABLE presupuesto_aceptaciones ADD COLUMN IF NOT EXISTS p2_presupuesto_id int REFERENCES p2_presupuestos(id) ON DELETE CASCADE`,
  // peticiones de precio desde presupuestos v2: a qué presupuesto, partida o línea vuelve la oferta
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS p2_presupuesto_id int`,
  `ALTER TABLE solicitud_lineas ADD COLUMN IF NOT EXISTS p2_partida_id int, ADD COLUMN IF NOT EXISTS p2_linea_id int, ADD COLUMN IF NOT EXISTS p2_aplicado numeric`,
  // pedir precio desde una plantilla del banco (sin presupuesto): para dejar sus precios reales
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS p2_compuesto_id int`,
  `CREATE TABLE IF NOT EXISTS p2_articulos_propuestos (
     id SERIAL PRIMARY KEY, nombre text NOT NULL, unidad text, precio_ref numeric, kg_unidad numeric, fuente text, motivo text,
     plantilla text, estado text NOT NULL DEFAULT 'propuesto', agente text, usuario_id int REFERENCES usuarios(id) ON DELETE SET NULL,
     catalogo_id int, creado timestamptz NOT NULL DEFAULT now())`,
  `ALTER TABLE presupuesto_adjuntos ADD COLUMN IF NOT EXISTS p2_presupuesto_id INT REFERENCES p2_presupuestos(id) ON DELETE CASCADE`,
  `CREATE INDEX IF NOT EXISTS ix_adj_p2 ON presupuesto_adjuntos (p2_presupuesto_id)`,
  /* 2026-12 · Presupuestos v2 como único módulo: los leads (correo, móvil, teléfono…) son presupuestos v2 en estado «lead»
     con responsable y próximo paso; los antiguos se pueden pasar a v2 (p2_presupuestos.v1_id ↔ presupuestos.p2_id);
     capturas y composiciones apuntan también a v2 */
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS lead_origen text, ADD COLUMN IF NOT EXISTS lead_datos jsonb,
     ADD COLUMN IF NOT EXISTS responsable_id int REFERENCES usuarios(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS proximo_paso text,
     ADD COLUMN IF NOT EXISTS proximo_en date, ADD COLUMN IF NOT EXISTS captura_id int, ADD COLUMN IF NOT EXISTS correo_id int,
     ADD COLUMN IF NOT EXISTS creado_por int REFERENCES usuarios(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS lead_en timestamptz,
     ADD COLUMN IF NOT EXISTS v1_id int`,
  `ALTER TABLE p2_presupuestos DROP CONSTRAINT IF EXISTS p2_presupuestos_estado_check`,
  `ALTER TABLE p2_presupuestos ADD CONSTRAINT p2_presupuestos_estado_check CHECK (estado IN ('lead', 'preparacion', 'enviado', 'aceptado', 'perdido', 'descartado'))`,
  `CREATE INDEX IF NOT EXISTS ix_p2_estado ON p2_presupuestos (estado)`,
  `ALTER TABLE presupuestos ADD COLUMN IF NOT EXISTS p2_id int`,
  `ALTER TABLE capturas ADD COLUMN IF NOT EXISTS p2_presupuesto_id int`,
  `ALTER TABLE composiciones ADD COLUMN IF NOT EXISTS p2_presupuesto_id int REFERENCES p2_presupuestos(id) ON DELETE SET NULL`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS proyecto_id int REFERENCES proyectos(id) ON DELETE SET NULL`,
  // Compositor sin presupuesto (p. ej. migrar una obra de Notion): el cliente, la obra y las notas del proyecto
  `ALTER TABLE composiciones ADD COLUMN IF NOT EXISTS cliente_id int REFERENCES clientes(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS obra text, ADD COLUMN IF NOT EXISTS notas text, ADD COLUMN IF NOT EXISTS ref_origen text`,
  // 🎯 Leads: importe estimado por la IA (rango, confianza, plazo de oferta, obra), ⭐ prioridad y grupo de «misma obra»
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS lead_estim jsonb, ADD COLUMN IF NOT EXISTS lead_prioridad boolean NOT NULL DEFAULT false,
     ADD COLUMN IF NOT EXISTS lead_grupo text`,
  // ↶ Deshacer borrados: la foto de lo que se borró (con lo que cae en cascada), 24 horas
  `CREATE TABLE IF NOT EXISTS papelera (
    id serial PRIMARY KEY, creado timestamptz NOT NULL DEFAULT now(), usuario_id int, tabla text NOT NULL, registro_id bigint,
    titulo text NOT NULL, url text, permiso text, filas int NOT NULL DEFAULT 0, datos jsonb NOT NULL, restaurado_en timestamptz, restaurado_por int)`,
  `CREATE INDEX IF NOT EXISTS papelera_creado ON papelera (creado DESC)`,
  // 🗑 Presupuesto borrado que tenía algo asociado (proyecto, correos, envío al cliente…): se oculta en lugar de borrarse
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS oculto_en TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS oculto_por INT, ADD COLUMN IF NOT EXISTS oculto_motivo TEXT`,
  // 💬 Conversación con la IA dentro de una composición (mensajes, cambios aplicados, reglas propuestas)
  `ALTER TABLE composiciones ADD COLUMN IF NOT EXISTS chat JSONB NOT NULL DEFAULT '[]'`,
  // 💬 la conversación trabaja en segundo plano (dividir un proyecto tarda) y su último cambio se puede deshacer
  `ALTER TABLE composiciones ADD COLUMN IF NOT EXISTS chat_pendiente JSONB, ADD COLUMN IF NOT EXISTS chat_error TEXT, ADD COLUMN IF NOT EXISTS chat_antes JSONB`,
  // 📌 tarea fijada: nada la corre en cadena (fecha pactada con el cliente, taller externo confirmado…)
  `ALTER TABLE tareas ADD COLUMN IF NOT EXISTS fijada BOOLEAN NOT NULL DEFAULT false`,
  /* «Equivale a»: otro nombre con el que se busca un artículo de la lista (lo que propone un agente y se sustituye por uno
     que ya existía, o lo que alguien añade a mano). Lo usan el buscador de conceptos y los agentes. */
  `CREATE TABLE IF NOT EXISTS p2_equivalencias (
     id SERIAL PRIMARY KEY, alias TEXT NOT NULL, alias_norm TEXT NOT NULL UNIQUE,
     catalogo_id INT NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE, origen TEXT,
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE p2_articulos_propuestos ADD COLUMN IF NOT EXISTS parecidos JSONB, ADD COLUMN IF NOT EXISTS nombre_norm TEXT`,
  // ✉ hasta cuándo ha mirado cada usuario el correo (para el sobre con el número de la cabecera)
  `CREATE TABLE IF NOT EXISTS webmail_visto (usuario_id INT PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE, visto TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // 🎉 programar en festivo: con autorización de Dirección
  `CREATE TABLE IF NOT EXISTS festivo_autorizaciones (
     tramo_id INT PRIMARY KEY REFERENCES tramos(id) ON DELETE CASCADE, fecha DATE NOT NULL,
     estado TEXT NOT NULL CHECK (estado IN ('pendiente', 'autorizada', 'rechazada')), motivo TEXT,
     pedido_por INT REFERENCES usuarios(id) ON DELETE SET NULL, decidido_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     decidido_en TIMESTAMPTZ, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // Tipos de área: los del sistema (la lógica usa taller, obra, pintura…) se pueden renombrar; los propios se añaden y borran
  // 👷 rol Encargado (móvil: repartir el trabajo de su área) y «ver obras» para el Técnico (una sola vez)
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_rol_encargado') THEN
       INSERT INTO roles (clave, nombre, descripcion, permisos, sistema, orden) VALUES
         ('encargado', 'Encargado', 'Apunta su día y, en el móvil, reparte y cambia el trabajo de su área (avisa a Operaciones)', '{mi_dia,asignar_equipo,ver_obras}', FALSE, 5)
       ON CONFLICT (clave) DO NOTHING;
       UPDATE roles SET permisos = array_append(permisos, 'ver_obras') WHERE clave IN ('tecnico') AND NOT ('ver_obras' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_rol_encargado', 'true');
     END IF;
   END $$`,
  `CREATE TABLE IF NOT EXISTS area_tipos (clave TEXT PRIMARY KEY, nombre TEXT NOT NULL, sistema BOOLEAN NOT NULL DEFAULT false, orden INT NOT NULL DEFAULT 0)`,
  `INSERT INTO area_tipos (clave, nombre, sistema, orden) VALUES ('taller','Taller',true,1),('oficina','Oficina',true,2),('pintura','Pintura',true,3),
     ('transporte','Transporte',true,4),('otro','Otro',true,9),('obra','Obra',true,10) ON CONFLICT (clave) DO NOTHING`,
  `CREATE TABLE IF NOT EXISTS mejoras (
     id SERIAL PRIMARY KEY,
     tipo TEXT NOT NULL DEFAULT 'mejora',          -- mejora | error
     origen TEXT NOT NULL DEFAULT 'usuario',       -- usuario | navegador | servidor (los dos últimos, apuntados solos)
     titulo TEXT NOT NULL, texto TEXT, pagina TEXT, contexto JSONB NOT NULL DEFAULT '{}',
     estado TEXT NOT NULL DEFAULT 'nuevo',         -- nuevo | revisando | planificado | hecho | descartado
     prioridad TEXT NOT NULL DEFAULT 'normal', nota TEXT,
     firma TEXT UNIQUE, veces INT NOT NULL DEFAULT 1, ultima TIMESTAMPTZ NOT NULL DEFAULT now(),
     usuario_id INT REFERENCES usuarios(id) ON DELETE SET NULL, nombre_usuario TEXT,
     creado TIMESTAMPTZ NOT NULL DEFAULT now(), actualizado TIMESTAMPTZ NOT NULL DEFAULT now(), resuelto TIMESTAMPTZ)`,
  `CREATE INDEX IF NOT EXISTS mejoras_estado ON mejoras (estado, ultima DESC)`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_mejoras') THEN
       UPDATE roles SET permisos = array_append(permisos, 'mejoras') WHERE 'usuarios' = ANY(permisos) AND NOT ('mejoras' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_mejoras', 'true');
     END IF;
   END $$`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS inicio_apps JSONB`,
  `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS inicio_colores JSONB`,
  // talleres externos: solo los proveedores marcados como tal salen en «Área / taller» (Pablo, 15/12/2026)
  `ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS taller_externo BOOLEAN NOT NULL DEFAULT FALSE`,
  // pedidos y peticiones de precio para un centro de coste o para stock (centro EST-ALMACEN), sin obra (15/12/2026)
  `ALTER TABLE pedidos_compra ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `ALTER TABLE solicitudes_precio ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_talleres_externos') THEN
       UPDATE proveedores SET taller_externo = TRUE WHERE nombre ILIKE '%ferros%puig%' OR nombre ILIKE '%galvaniza%tenas%';
       INSERT INTO ajustes (clave, valor) VALUES ('migr_talleres_externos', 'true');
     END IF;
   END $$`,
  `DO $$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_rrhh') THEN
       UPDATE roles SET permisos = array_append(permisos, 'rrhh') WHERE ('vacaciones_rrhh' = ANY(permisos) OR 'usuarios' = ANY(permisos)) AND NOT ('rrhh' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_rrhh', 'true');
     END IF;
   END $$`,
  /* 📁 Expediente (16/12/2026): el mismo código del lead al presupuesto y al proyecto. Lo pone Planéalo y nadie lo toca.
     Un expediente: un alias, varios presupuestos (versiones, opciones, ampliaciones) y como mucho un proyecto.
     Los de antes conservan su código (el del proyecto o el del presupuesto). */
  `CREATE TABLE IF NOT EXISTS expedientes (id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, alias TEXT, creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `ALTER TABLE p2_presupuestos ADD COLUMN IF NOT EXISTS expediente_id INT REFERENCES expedientes(id) ON DELETE SET NULL`,
  `ALTER TABLE proyectos ADD COLUMN IF NOT EXISTS expediente_id INT REFERENCES expedientes(id) ON DELETE SET NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS proyectos_expediente ON proyectos (expediente_id) WHERE expediente_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS p2_expediente ON p2_presupuestos (expediente_id)`,
  // un proyecto nuevo entra en el expediente de su código (si está libre) o en uno nuevo con su código
  `CREATE OR REPLACE FUNCTION expediente_proyecto() RETURNS trigger LANGUAGE plpgsql AS $f$
   BEGIN
     IF NEW.expediente_id IS NULL THEN
       SELECT e.id INTO NEW.expediente_id FROM expedientes e WHERE e.codigo = NEW.codigo
          AND NOT EXISTS (SELECT 1 FROM proyectos q WHERE q.expediente_id = e.id AND q.id <> NEW.id);
       IF NEW.expediente_id IS NULL THEN
         INSERT INTO expedientes (codigo, alias) VALUES (NEW.codigo, NEW.alias) ON CONFLICT (codigo) DO NOTHING RETURNING id INTO NEW.expediente_id;
       END IF;
       IF NEW.expediente_id IS NULL THEN
         INSERT INTO expedientes (codigo, alias) VALUES (NEW.codigo || '#' || NEW.id, NEW.alias) RETURNING id INTO NEW.expediente_id;
       END IF;
     END IF;
     IF NEW.alias IS NULL THEN SELECT alias INTO NEW.alias FROM expedientes WHERE id = NEW.expediente_id; END IF;
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS expediente_proyecto ON proyectos`,
  `CREATE TRIGGER expediente_proyecto BEFORE INSERT ON proyectos FOR EACH ROW EXECUTE FUNCTION expediente_proyecto()`,
  // el alias del proyecto es el del expediente
  `CREATE OR REPLACE FUNCTION expediente_alias() RETURNS trigger LANGUAGE plpgsql AS $f$
   BEGIN UPDATE expedientes SET alias = NEW.alias WHERE id = NEW.expediente_id AND alias IS DISTINCT FROM NEW.alias; RETURN NEW; END $f$`,
  `DROP TRIGGER IF EXISTS expediente_alias ON proyectos`,
  `CREATE TRIGGER expediente_alias AFTER UPDATE OF alias ON proyectos FOR EACH ROW WHEN (NEW.expediente_id IS NOT NULL) EXECUTE FUNCTION expediente_alias()`,
  // un presupuesto nuevo: el expediente de su proyecto, o el de su código (26-049 o 26-049-2), o uno nuevo
  `CREATE OR REPLACE FUNCTION expediente_p2() RETURNS trigger LANGUAGE plpgsql AS $f$
   DECLARE pe INT;
   BEGIN
     IF TG_OP = 'INSERT' THEN
       IF NEW.expediente_id IS NULL AND NEW.proyecto_id IS NOT NULL THEN SELECT expediente_id INTO NEW.expediente_id FROM proyectos WHERE id = NEW.proyecto_id; END IF;
       IF NEW.expediente_id IS NULL THEN
         SELECT id INTO NEW.expediente_id FROM expedientes WHERE NEW.codigo = codigo OR NEW.codigo LIKE codigo || '-%' ORDER BY length(codigo) DESC LIMIT 1;
       END IF;
       IF NEW.expediente_id IS NULL THEN
         INSERT INTO expedientes (codigo) VALUES (NEW.codigo) ON CONFLICT (codigo) DO UPDATE SET codigo = EXCLUDED.codigo RETURNING id INTO NEW.expediente_id;
       END IF;
     ELSIF NEW.proyecto_id IS NOT NULL AND NEW.proyecto_id IS DISTINCT FROM OLD.proyecto_id THEN
       -- se enlaza con un proyecto: los dos acaban en el mismo expediente
       SELECT expediente_id INTO pe FROM proyectos WHERE id = NEW.proyecto_id;
       IF pe IS DISTINCT FROM NEW.expediente_id THEN
         IF NEW.expediente_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM proyectos WHERE expediente_id = NEW.expediente_id) THEN
           UPDATE proyectos SET expediente_id = NEW.expediente_id WHERE id = NEW.proyecto_id;
           IF pe IS NOT NULL THEN UPDATE p2_presupuestos SET expediente_id = NEW.expediente_id WHERE expediente_id = pe AND id <> NEW.id; END IF;
         ELSIF pe IS NOT NULL THEN
           NEW.expediente_id := pe;
         END IF;
       END IF;
     END IF;
     RETURN NEW;
   END $f$`,
  `DROP TRIGGER IF EXISTS expediente_p2 ON p2_presupuestos`,
  `CREATE TRIGGER expediente_p2 BEFORE INSERT OR UPDATE OF proyecto_id ON p2_presupuestos FOR EACH ROW EXECUTE FUNCTION expediente_p2()`,
  // una vez: los de antes (cada proyecto con sus presupuestos; cada presupuesto o lead suelto, el suyo), con sus códigos de siempre
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_expedientes_v1') THEN
       INSERT INTO expedientes (codigo, alias, creado) SELECT codigo, alias, COALESCE(creado, now()) FROM proyectos WHERE expediente_id IS NULL ON CONFLICT (codigo) DO NOTHING;
       UPDATE proyectos p SET expediente_id = e.id FROM expedientes e WHERE e.codigo = p.codigo AND p.expediente_id IS NULL;
       UPDATE p2_presupuestos x SET expediente_id = p.expediente_id FROM proyectos p WHERE p.id = x.proyecto_id AND x.expediente_id IS NULL;
       INSERT INTO expedientes (codigo, creado) SELECT codigo, creado FROM p2_presupuestos WHERE expediente_id IS NULL ON CONFLICT (codigo) DO NOTHING;
       UPDATE p2_presupuestos x SET expediente_id = e.id FROM expedientes e WHERE e.codigo = x.codigo AND x.expediente_id IS NULL;
       INSERT INTO ajustes (clave, valor) VALUES ('migr_expedientes_v1', 'true'::jsonb);
     END IF;
   END $m$`,
  // 📜 log de actividad (src/actividad-log.js): un gesto por línea (quién, qué, de qué proyecto/OT/presupuesto)
  `CREATE TABLE IF NOT EXISTS actividad (id BIGSERIAL PRIMARY KEY, usuario_id INT REFERENCES usuarios(id) ON DELETE CASCADE,
     en TIMESTAMPTZ NOT NULL DEFAULT now(), hasta TIMESTAMPTZ NOT NULL DEFAULT now(), n INT NOT NULL DEFAULT 1,
     metodo TEXT, ruta TEXT, modulo TEXT, area TEXT, objeto_id INT, proyecto_id INT, orden_id INT, p2_id INT, presupuesto_id INT, via TEXT)`,
  `CREATE INDEX IF NOT EXISTS actividad_usuario ON actividad (usuario_id, en)`,
  `CREATE INDEX IF NOT EXISTS actividad_proyecto ON actividad (proyecto_id, en DESC) WHERE proyecto_id IS NOT NULL`,
  // parte de oficina: lo que no es de una obra va a su centro de Estructura, y la preventa a su presupuesto o lead
  `ALTER TABLE registros ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS p2_id INT REFERENCES p2_presupuestos(id) ON DELETE SET NULL,
     ADD COLUMN IF NOT EXISTS presupuesto_id INT REFERENCES presupuestos(id) ON DELETE SET NULL`,
  // «Quitar PIN» desactivaba la cuenta entera aunque tuviera email: quien administra usuarios y quedó fuera así vuelve
  // a entrar con su email (sin PIN). Solo toca cuentas con email, desactivadas y con PIN, que administran usuarios.
  `UPDATE usuarios u SET activo = TRUE, pin_hash = NULL
    WHERE NOT u.activo AND u.email IS NOT NULL AND u.pin_hash IS NOT NULL
      AND EXISTS (SELECT 1 FROM roles rr WHERE (rr.clave = u.rol OR rr.clave = ANY(u.roles_extra)) AND 'usuarios' = ANY(rr.permisos))`,
  // Capturar: también de un presupuesto (y su obra) o de un área de Estructura (oficina, taller…)
  `ALTER TABLE capturas ADD COLUMN IF NOT EXISTS expediente_id INT REFERENCES expedientes(id) ON DELETE SET NULL`,
  `ALTER TABLE capturas ADD COLUMN IF NOT EXISTS centro_id INT REFERENCES centros_coste(id) ON DELETE SET NULL`,
  // Hueco dibujado en el cuadrante: lo que pasa de la bolsa de la tarea es extra sobre lo estimado, con su motivo
  `ALTER TABLE tramos ADD COLUMN IF NOT EXISTS extra_h NUMERIC, ADD COLUMN IF NOT EXISTS extra_motivo TEXT, ADD COLUMN IF NOT EXISTS extra_nota TEXT`,
  // Mostrador de la herrería: ventas rápidas cobradas en el momento, caja del día y lotes para pasar a Factusol
  `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS origen TEXT`,
  `CREATE TABLE IF NOT EXISTS mostrador_lotes (id SERIAL PRIMARY KEY, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  `CREATE TABLE IF NOT EXISTS mostrador_ventas (
     id SERIAL PRIMARY KEY, codigo TEXT NOT NULL UNIQUE, fecha DATE NOT NULL, creado TIMESTAMPTZ NOT NULL DEFAULT now(),
     cliente_id INT REFERENCES clientes(id) ON DELETE SET NULL,
     estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','cobrada','anulada')),
     para TEXT NOT NULL DEFAULT 'ahora' CHECK (para IN ('ahora','recoger')), recoger_el DATE, nota TEXT, archivos JSONB NOT NULL DEFAULT '[]',
     base NUMERIC(12,2), iva_pct NUMERIC(5,2), iva NUMERIC(12,2), total NUMERIC(12,2), coste NUMERIC(12,2),
     forma_pago TEXT, operacion TEXT, factura_completa BOOLEAN NOT NULL DEFAULT FALSE,
     cobrado_en TIMESTAMPTZ, cobrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     anulada_motivo TEXT, anulada_por INT REFERENCES usuarios(id) ON DELETE SET NULL,
     factusol_lote INT REFERENCES mostrador_lotes(id) ON DELETE SET NULL,
     creado_por INT REFERENCES usuarios(id) ON DELETE SET NULL)`,
  `CREATE INDEX IF NOT EXISTS mostrador_ventas_fecha ON mostrador_ventas (fecha)`,
  `CREATE TABLE IF NOT EXISTS mostrador_lineas (
     id SERIAL PRIMARY KEY, venta_id INT NOT NULL REFERENCES mostrador_ventas(id) ON DELETE CASCADE, orden INT NOT NULL DEFAULT 1,
     tipo TEXT NOT NULL CHECK (tipo IN ('material','taller','otro')), catalogo_id INT REFERENCES catalogo(id) ON DELETE SET NULL,
     descripcion TEXT NOT NULL, cantidad NUMERIC(12,3) NOT NULL, unidad TEXT, precio NUMERIC(12,4) NOT NULL, coste_unit NUMERIC(12,4),
     recurso_id INT REFERENCES recursos(id) ON DELETE SET NULL, importe NUMERIC(12,2) NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS mostrador_lineas_cat ON mostrador_lineas (catalogo_id)`,
  // quién hizo el trabajo de taller: sus horas van a su parte (registros, centro «Mostrador»)
  `ALTER TABLE mostrador_lineas ADD COLUMN IF NOT EXISTS registro_id INT REFERENCES registros(id) ON DELETE SET NULL, ADD COLUMN IF NOT EXISTS minutos INT`,
  // ✂️ mostrador: el trabajo de taller parte el tramo que tenían las personas a esa hora (para poder deshacerlo)
  `CREATE TABLE IF NOT EXISTS mostrador_partidos (
     id SERIAL PRIMARY KEY,
     venta_id INT NOT NULL REFERENCES mostrador_ventas(id) ON DELETE CASCADE,
     tramo_id INT REFERENCES tramos(id) ON DELETE SET NULL,
     nuevo_tramo_id INT REFERENCES tramos(id) ON DELETE SET NULL,
     antes JSONB NOT NULL,
     creado TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // tramos con duración al cuarto de hora (antes, décimas). Ojo: los reinicios dejan copias de las tablas en otros
  // esquemas, así que se mira la tabla de verdad ('tramos'::regclass), no information_schema por nombre
  `DO $$ BEGIN
     IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'tramos'::regclass AND attname = 'duracion_h') <> 'numeric(5,2)' THEN
       ALTER TABLE tramos ALTER COLUMN duracion_h TYPE NUMERIC(5,2);
     END IF;
   END $$`,
  // rejilla única de 15 minutos: también lo estimado de la tarea y las esperas (antes, décimas: 1,75 se quedaba en 1,8)
  `DO $$ BEGIN
     IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'tareas'::regclass AND attname = 'duracion_h') = 'numeric(4,1)' THEN
       ALTER TABLE tareas ALTER COLUMN duracion_h TYPE NUMERIC(5,2);
     END IF;
     IF (SELECT format_type(atttypid, atttypmod) FROM pg_attribute WHERE attrelid = 'tarea_dependencias'::regclass AND attname = 'espera_h') = 'numeric(5,1)' THEN
       ALTER TABLE tarea_dependencias ALTER COLUMN espera_h TYPE NUMERIC(6,2);
     END IF;
   END $$`,
  // hora de inicio puesta a mano al trabajo de mostrador (si no, acaba a la hora de la venta) y el día en que se hizo
  `ALTER TABLE mostrador_lineas ADD COLUMN IF NOT EXISTS desde NUMERIC(4,2), ADD COLUMN IF NOT EXISTS dia DATE`,
  `CREATE TABLE IF NOT EXISTS mostrador_cajas (fecha DATE PRIMARY KEY, efectivo_apuntado NUMERIC(12,2), efectivo_contado NUMERIC(12,2), motivo TEXT,
     cerrado_por INT REFERENCES usuarios(id) ON DELETE SET NULL, cerrado_en TIMESTAMPTZ NOT NULL DEFAULT now())`,
  // permiso «mostrador»: de inicio Administrador, Operaciones y Encargado
  `DO $m$ BEGIN
     IF NOT EXISTS (SELECT 1 FROM ajustes WHERE clave = 'migr_permiso_mostrador') THEN
       UPDATE roles SET permisos = array_append(permisos, 'mostrador')
        WHERE (clave IN ('admin', 'operaciones') OR lower(nombre) LIKE 'encargad%') AND NOT ('mostrador' = ANY(permisos));
       INSERT INTO ajustes (clave, valor) VALUES ('migr_permiso_mostrador', 'true');
     END IF;
   END $m$`,
];

// En una instalación nueva algunas migraciones antiguas nombran tablas o columnas que se crean más abajo: las que fallan
// por eso (tabla o columna que aún no existe) se reintentan al final, hasta que no avancen. En una base al día, todas pasan.
async function migrar() {
  let pend = [];
  for (const sql of MIGRACIONES) {
    try { await query(sql); } catch (e) { if (['42P01', '42703', '42704'].includes(e.code)) pend.push(sql); else throw e; }
  }
  for (let vuelta = 0; pend.length && vuelta < 10; vuelta++) {
    const quedan = []; let error = null;
    for (const sql of pend) { try { await query(sql); } catch (e) { quedan.push(sql); error = e; } }
    if (quedan.length === pend.length) throw error;
    pend = quedan;
  }
}

module.exports = { migrar };
