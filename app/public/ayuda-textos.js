/* Textos de la ayuda de s360. Una entrada por pantalla (por su ruta) y la lista de novedades.
   Regla: cada funcionalidad nueva añade aquí su ayuda, su paso de recorrido si hace falta y su novedad.
   - si: permiso(s) que lo ven (vacío = todos)
   - recorridos[].pasos[].sel: marca data-ayuda="…" (o selector CSS). esperar: 'click' | 'escribir' (lo hace él)
   - version: súbela si el recorrido cambia de verdad; quien ya lo vio recibe un aviso para repetirlo */
window.S360_AYUDA = {
  pantallas: {
    '/': {
      titulo: 'Cuadrante de planificación',
      para_que: 'Aquí se reparte el trabajo: qué tarea se hace, qué día, en qué área y con quién. A la derecha lo que falta por planificar, en el centro el calendario y a la izquierda la gente, las máquinas y las subcontratas.',
      video: { src: '/ayuda/tablero-planificar.mp4', poster: '/ayuda/tablero-planificar.jpg', texto: 'Planificar una tarea: arrastrarla al calendario y asignarle una persona.' },
      esquema: {
        titulo: 'El camino de una tarea',
        pasos: [
          { que: 'Llega del compositor o se crea', quien: 'Proyectos y OTs' },
          { que: 'Se planifica en el calendario', quien: 'Quien planifica', aqui: true },
          { que: 'Se asignan personas y equipos', quien: 'Quien planifica', aqui: true },
          { que: 'El operario la ve y la apunta', quien: 'Mi día' },
          { que: 'Se confirma lo real', quien: 'Encargado · Supervisión de partes' },
        ],
      },
      recorridos: [
        {
          id: 'tab-basico', version: 1, si: 'planificar', ofrecer: true, conmigo: true, duracion: '2 min',
          titulo: 'Cómo planificar en el cuadrante',
          pasos: [
            { texto: 'En dos minutos: dónde está lo que falta por hacer, cómo se pone en el calendario y cómo se asigna la gente. <b>No cambiaremos nada</b>: los pasos que tocan datos solo te los enseño.' },
            { sel: '#ordenes-lista', texto: '<b>Por planificar</b>: todo lo pendiente, agrupado <b>Proyecto › Partida › OT</b>. Las cabeceras se pliegan; ⚠ son condiciones previas sin cumplir (pago, RAL…).' },
            { sel: '.tarea-card', texto: 'Cada tarjeta es una tarea con las <b>horas que quedan</b>. «×2» = dos operarios a la vez, «⤷» = va después de otra, 🧰 = su material. <b>Arrástrala al calendario</b> para planificarla.', aviso: 'Al soltarla se crea un tramo hasta el fin de la jornada; lo que no cabe queda pendiente en la tarjeta para otro día.' },
            { sel: '#cal', texto: 'El <b>calendario</b>: una fila por área de trabajo (zona del taller, cabina, oficina, obras al final). Las tareas se mueven arrastrando y se alargan desde sus bordes.' },
            { sel: '.bloque', opcional: true, texto: 'Un <b>tramo</b> planificado. Dentro, una barra por operario. <b>Púlsalo</b> para ver el detalle: horas, recursos, material, «Repartir en días siguientes»…' },
            { sel: '.rec', texto: 'Los <b>recursos</b>: operarios, máquinas y subcontratas. <b>Arrastra una persona encima de un tramo</b> para asignarla. Si seleccionas una tarea, se marcan con ✓ los que saben hacer lo que pide.' },
            { sel: '#rec-libres', texto: '<b>Solo libres</b> esconde a quien ya tiene trabajo ese día.' },
            { sel: '#conflictos', texto: 'Los <b>avisos</b>: falta gente, alguien está en dos sitios, el material llega tarde, fuera de jornada… Cada uno tiene <b>Solucionar</b> con propuestas.' },
            { sel: '#periodo-sel', texto: '<b>Día, Semana o Mes</b>. En semana y mes también se arrastra: la tarea va al primer hueco libre de ese día.' },
            { sel: '#vista-sel', texto: '<b>Áreas u Operarios</b>: filas por zona de trabajo o una fila por persona, para ver quién está libre.' },
            { sel: '#hoy', texto: 'Las flechas cambian de día y <b>Hoy</b> te devuelve a hoy.' },
            { sel: '#btn-ayuda', texto: 'Si dudas, <b>?</b>: el vídeo, el esquema y este recorrido otra vez.' },
          ],
        },
      ],
      secciones: [
        { titulo: '⏱ Excedente y horas extra', texto: 'Si <b>alargas un tramo</b> más allá de lo estimado, <b>la estimación no cambia</b>: lo que pasa se ve <b>rayado</b> en el bloque con «+1h excedente» (sin estimar). En el detalle de la tarea, «Real» compara las horas del parte con las previstas; al <b>terminarla</b>, su último tramo lleva «✔ −3h menos» (verde) o «+2h más» (rojo). Si queda <b>fuera del turno</b> de alguien (por defecto 07:00–15:00; cada persona puede tener el suyo), son <b>horas extra</b>: sale «Horas extra» para poner el motivo y <b>Pedir autorización</b> a Dirección, o «Solo hasta el fin de su turno». Mientras no se autorizan, el bloque lleva la parte extra rayada en rojo y «⏱ 2h extra ⏳»; autorizadas, en verde. Si Dirección dice que no, la franja vuelve al fin de su turno. Si tienes el permiso de autorizar, quedan autorizadas al momento.' },
        { titulo: '🏭 Talleres externos', texto: 'Al final del cuadrante, el bloque <b>Talleres externos</b>: una fila por taller de fuera mientras tenga tareas activas (como las obras). Sus tareas se planifican ahí, arrastrándolas, y no ocupan a nadie de aquí (sin avisos de operarios ni jornada). Si el montaje está planificado antes de que termine lo de fuera, sale un aviso en rojo. Al pulsar una tarea ves la <b>📍 situación</b> de la OT y puedes poner su avance.' },
        {
          titulo: 'Planificar una tarea', si: 'planificar',
          pasos: [
            'Busca la tarea en <b>Por planificar</b> (derecha).',
            'Arrástrala al área y la hora del calendario.',
            'Arrastra las personas (y máquinas) de la izquierda encima del tramo.',
            'Mira los <b>avisos</b> abajo y pulsa <b>Solucionar</b> si sale alguno.',
          ],
        },
        {
          titulo: 'Tareas largas', si: 'planificar',
          pasos: [
            'Al soltar, el tramo llega hasta el fin de jornada; el resto queda en la tarjeta («quedan 12h»).',
            'En el detalle del tramo, <b>Repartir lo pendiente en días siguientes</b> lo coloca en jornadas completas con la misma gente.',
            'Para que alguien estuvo menos tiempo, arrastra el borde de <b>su barra</b> dentro del tramo.',
          ],
        },
        {
          titulo: 'Si alguien falta', si: 'planificar',
          pasos: ['Pulsa su nombre en la lista de recursos.', 'Elige <b>Falta</b>, Baja, Permiso… (todo el día o unas horas).', 'Si tenía trabajo, sale un aviso con <b>Solucionar</b> para pasarlo a otro.'],
        },
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>quedan 12h</b>', 'Horas de la tarea que aún no están en el calendario.'],
            ['<b>×2</b>', 'La tarea necesita dos operarios a la vez.'],
            ['<b>⤷</b>', 'Va después de otra tarea (dependencia).'],
            ['<b>🧰 ✔ / 24/11 / falta / ?</b>', 'Material: en almacén / llega ese día / sin pedir / sin revisar. En rojo si llega después del día planificado.'],
            ['<b>✓ / ≠ / 🔒</b>', 'Tramo confirmado tal cual / con cambios / día cerrado en el parte.'],
            ['<b>Cola rayada roja</b>', 'El tramo pasa de lo estimado.'],
            ['<b>SUB</b>', 'Persona subcontratada.'],
          ],
        },
      ],
    },

    '/parte.html': {
      titulo: 'Supervisión de partes',
      para_que: 'Al final del día el encargado confirma lo que se hizo de verdad. Lo planificado no se toca: lo real se guarda aparte y sirve para el avance, los costes y los informes.',
      esquema: {
        titulo: 'De lo planificado a lo real',
        pasos: [
          { que: 'Se planifica', quien: 'Cuadrante' },
          { que: 'Cada operario apunta su día', quien: 'Mi día (móvil)' },
          { que: 'Se revisa y confirma', quien: 'Encargado', aqui: true },
          { que: 'Se cierra el día', quien: 'Encargado', aqui: true },
          { que: 'Avance, costes e informes', quien: 'Automático' },
        ],
      },
      recorridos: [
        {
          id: 'parte-basico', version: 2, si: 'planificar', ofrecer: true, duracion: '1 min',
          titulo: 'Cómo supervisar los partes',
          pasos: [
            { sel: '#pasos', texto: 'Son dos pasos. Primero las <b>personas</b>: ¿están explicadas las horas de todos? Después las <b>tareas</b>: ¿cómo queda cada una?' },
            { sel: '#revisar', texto: 'Arriba, solo quien tiene algo que mirar. Lo <b>rayado</b> es lo que falta por explicar: un hueco desde 15 minutos, horas fuera de su turno o en dos sitios a la vez.' },
            { sel: '#lateral', texto: 'El día de la persona elegida. En cada hueco, di <b>qué hizo</b>; cuando no le falta nada, pasa sola a la siguiente. Con <b>Dar por bueno</b> se acepta como está.' },
            { sel: '#cuadran', opcional: true, texto: 'Los que <b>cuadran</b>: no tienes que hacer nada con ellos.' },
            { sel: '#cerrar-dia', texto: 'En Tareas se <b>cierra el día</b>. Si quedan horas sin explicar te avisa y, si lo cierras, queda anotado.' },
          ],
        },
      ],
      secciones: [
        {
          titulo: 'Personas',
          terminos: [
            ['<b>Sin apuntar</b>', 'Un rato de su turno sin nada: di qué hizo, o «No trabajó» para apuntar la ausencia.'],
            ['<b>De más</b>', 'Trabajó fuera de su turno. Lo autoriza Operaciones o Dirección; si no fue así, corrige la hora.'],
            ['<b>Dar por bueno</b>', 'Aceptarlo aunque falten horas. Queda quién lo aceptó y cuánto faltaba; si luego falta más, vuelve a salir.'],
            ['Barra con borde', 'Es lo planificado o lo que apuntó, sin confirmar: se confirma en Tareas.'],
          ],
        },
        {
          titulo: 'Tareas',
          terminos: [
            ['<b>Terminada</b>', 'Cuenta para el avance; pregunta si quitar lo planificado después.'],
            ['<b>Sigue igual</b>', 'Se hizo lo de hoy y sigue como está planificada.'],
            ['<b>Faltan horas</b>', 'Horas de reloj que le quedan: cambia lo que dura la tarea.'],
            ['<b>No se hizo</b>', 'Sale del cuadrante y sus horas vuelven a «Por planificar».'],
            ['La flecha ▾', 'Las horas de cada persona y máquina (Cambiar horas), las piezas, lo que dijo cada operario y Deshacer.'],
          ],
        },
        { titulo: 'Si te equivocas', texto: 'Pulsa otra opción en la tarea y se cambia, conservando las horas corregidas; <b>Deshacer</b> la deja como estaba. Un día cerrado se puede <b>reabrir</b>.' },
      ],
    },

    '/unidades.html': {
      titulo: 'Unidades de medida',
      texto: 'La lista de unidades que se eligen (desplegable) en escandallos, pedidos e inventario. <b>Dar de alta</b>: código corto (lo que se guarda, no se cambia), nombre y magnitud. <b>Sinónimos</b>: otras formas de escribirla («m, metros» → ml) para reconocerla en presupuestos importados y albaranes. <b>Quitar</b> borra la unidad si nadie la usa; si está en uso se <b>desactiva</b>: deja de ofrecerse y lo guardado se queda.',
    },
    '/inventario.html': {
      titulo: 'Inventario',
      para_que: 'El material que hay de verdad, dónde está y de dónde vino: cada entrada es un lote con su etiqueta QR (y, en materia prima, su colada y su certificado 3.1 para el marcado CE). Lo que se recibe de los pedidos entra solo en «Recepción», reservado para su proyecto.',
      esquema: {
        titulo: 'El camino de un lote',
        pasos: [
          { que: 'Llega', quien: 'Al recibir el pedido entra solo en Recepción' },
          { que: 'Se completa', quien: 'Colada, certificado 3.1 y etiqueta (Lotes › Por completar)', aqui: true },
          { que: 'Se ubica', quien: 'Mover, o en el móvil «Traer aquí» escaneando' },
          { que: 'Se usa', quien: 'El operario lo escanea y lo apunta en su trabajo; lo que sobra, retal' },
        ],
      },
      secciones: [
        { titulo: 'Stock', texto: 'Por artículo: cuánto hay, lo reservado para proyectos, el <b>mínimo</b> (ferretería y consumibles; aviso si lo libre baja de él) y cada lote con su ubicación. <b>✎ contar</b> pone lo que hay de verdad (ajuste). <b>＋ Entrada</b>: el inventario inicial y lo que llega sin pedido; la ferretería puede ir sin lote, solo cantidad.' },
        { titulo: 'Lotes y etiquetas', texto: '<b>Por completar</b>: lo que falta (colada, certificado, etiqueta, sacarlo de Recepción). Marca los lotes, elige el formato (rollo de 62 mm, 100×50 o A4 adhesiva 3×8) y <b>🖨 Imprimir etiquetas</b>. En la ficha del lote: colada, subir el certificado 3.1 (PDF o foto), mover, historial y retales.' },
        { titulo: 'Ubicaciones', texto: 'Taller y sus zonas o estanterías, patio, furgonetas (los vehículos de Centros de coste) y obras con proyectos activos. Imprime también su etiqueta: en el móvil, al escanearla se ve lo que hay y se puede traer material escaneando uno tras otro.' },
        { titulo: '🔩 Piezas y entregas (EN 1090)', texto: 'Elige el proyecto y su <b>clase de ejecución</b> (EXC). <b>＋ Piezas</b>: una por marca del plano y unidad (ESC-02 × 2 → PZ-…-ESC02-1 y -2), con su tratamiento y peso; imprime sus etiquetas. En el taller se escanean con el móvil y se marcan <b>Cortada</b> (de qué lote sale: colada), <b>Soldada</b> (quién y WPS), <b>Tratada</b>. A obra van con un <b>albarán de entrega</b> (escaneando las piezas que se cargan; solo lo terminado) y allí se marcan <b>Montada</b>. <b>📄 Dossier EN 1090</b>: piezas, materiales con colada y certificado, entregas y los certificados 3.1 al final.' },
        { titulo: 'Galvanizado', texto: 'Una etiqueta adhesiva no aguanta el baño de zinc: para lo que va a galvanizar, chapa grabada o estampada con alambre, y vuelve a etiquetarse al volver.' },
      ],
    },
    '/proyectos.html': {
      titulo: 'Proyectos y OTs',
      para_que: 'Cada proyecto se divide en partidas (las del presupuesto) y cada partida en órdenes de trabajo (OT) con sus tareas. Lo normal es importarlo del compositor; aquí se revisa, se completa y se prepara el material.',
      video: { src: '/ayuda/proyectos-importar.mp4', poster: '/ayuda/proyectos-importar.jpg', texto: 'Importar un proyecto del compositor: arrastrar el archivo, revisar la vista previa e importar.' },
      esquema: {
        titulo: 'Cómo se organiza',
        pasos: [
          { que: 'Proyecto', quien: 'Cliente, obra, condiciones previas', aqui: true },
          { que: 'Partida', quien: 'La del presupuesto, con su material', aqui: true },
          { que: 'OT (orden de trabajo)', quien: 'Hito con fecha de entrega', aqui: true },
          { que: 'Tarea', quien: 'Horas, operarios, lo que pide → al cuadrante', aqui: true },
        ],
      },
      recorridos: [
        {
          id: 'proy-basico', version: 1, si: 'proyectos', ofrecer: true, conmigo: true, duracion: '1 min',
          titulo: 'Recorrido por un proyecto',
          pasos: [
            { sel: '#btn-importar', texto: '<b>Importar…</b>: se arrastra el archivo del compositor. Antes de cambiar nada sale una <b>vista previa</b>; reimportar actualiza sin duplicar.' },
            { sel: '#lista-proyectos li:not(.ayuda)', esperar: 'click', texto: 'Los proyectos activos. <b>Pulsa uno</b> para abrirlo.', saltar_si: () => !document.getElementById('proyecto-ficha')?.hidden },
            { sel: '#proyecto-campos', texto: 'Sus datos. <b>Cliente</b> y <b>Obra</b> se eligen de sus fichas (buscador: elegir, crear o «Sin obra»); lo demás se guarda al salir de cada campo.' },
            { sel: '#proyecto-condiciones', texto: '<b>Condiciones previas</b> (anticipo, RAL confirmado…): mientras estén sin marcar, el cuadrante lo avisa.' },
            { sel: '.gp-mat', opcional: true, texto: 'Cada partida tiene su material: <b>📋 Escandallo</b> (lo que hace falta, lo envía el técnico a logística) y <b>🧩 Asignar</b> (qué tarea usa cada material y herramienta).' },
            { sel: '#lista-ots li:not(.grupo-partida):not(.ayuda)', esperar: 'click', texto: 'Las <b>OTs</b> de cada partida. <b>Pulsa una</b> para ver sus tareas.', saltar_si: () => !document.getElementById('ot-ficha')?.hidden },
            { sel: '#tareas-tbody', texto: 'Las <b>tareas</b>: horas, operarios, área. Son lo que luego se arrastra al cuadrante. Se ordenan con el asa ⠿.' },
            { sel: '.req-btn', opcional: true, texto: '<b>Requiere</b>: lo que tienen que saber hacer los operarios, equipos, subcontratas… Se abre un cuadro para marcarlo.' },
            { sel: '#ot-tablero', texto: '<b>Ver en el cuadrante</b> te lleva a esta OT en la planificación.' },
          ],
        },
      ],
      secciones: [
        { titulo: '📐 Planos y documentos', texto: 'En la ficha de la OT (y, para todo el proyecto, en «Documentos del proyecto»): arrastra varios PDF a la vez. Si el nombre trae el nº de plano y la revisión («ESC-02 Rev B.pdf») se rellenan solos, y un nº que ya existe entra como <b>revisión nueva</b> (la anterior queda tachada). «Para»: toda la OT o solo algunas tareas. <b>⬆ Rev.</b> sube una revisión nueva y pide qué cambia: se avisa al móvil a los operarios que la tienen planificada. «Visto por» dice quién ha abierto la revisión vigente; el operario no puede marcar el trabajo «Hecho» sin haberla abierto.' },
        { titulo: '🏗 Subcontrata en obra', texto: 'Si el trabajo lo hace aquí (en la obra o en el taller) una subcontrata, en <b>Área / taller</b> elige «🏗 nombre» (grupo «Subcontrata en obra»): la tarea conserva su área y se planifica en el cuadrante como las demás, sin operarios propios; en <b>Oper.</b> pones las personas que pone ella. <b>🏭 Subcontratar…</b> le pide presupuesto (responde precio, días, personas y cuándo puede empezar) o hace el pedido. En su enlace <b>confirma los días</b> que le planificas (o propone otros); si los cambias, se le pide confirmar otra vez, y el día antes le llega un recordatorio. Cada día apunta su <b>parte</b> (personas, horas, avance, fotos); tú lo <b>validas</b> debajo de la tarea o abres una incidencia de calidad. El parte «terminado» validado cierra la tarea.' },
        { titulo: '🏭 Tareas que hace un taller de fuera', texto: 'En la columna <b>Área / taller</b> de la tarea, elige el taller externo (un taller de península, la carpintería de aluminio, la galvanizadora, el transporte…). No hay etapas fijas: las etapas son las tareas de la OT, en su orden (con «después de…»). Debajo pones el <b>avance</b> y <b>cómo va</b>. Arriba de las tareas, la <b>📍 situación del producto</b>: dónde está ahora, hasta cuándo y lo que queda fuera.' },
        { titulo: '📨 Seguimiento con el taller', texto: 'Debajo de su tarea, <b>▶ Comenzar seguimiento</b> le manda al taller (por correo, o copias el enlace para WhatsApp) un <b>enlace sin usuario</b>. Ahí ve sus tareas de la OT con nuestras fechas y nos dice: <b>sin empezar / en curso / terminado / entregado</b>, el avance, cuándo terminará, fotos, comentarios y, al entregar, <b>a quién</b> (otro taller, nosotros u otro), con bultos y foto del albarán. Lo que pone sale aquí (con sus fotos y las novedades) y en la situación del producto, y te avisa al móvil. Si dice que termina más tarde que el plan, <b>solo avisa</b>: el plan no se mueve solo. Si pasa su fecha sin terminar y sin noticias, le llega un correo <b>cada día laborable</b> hasta que actualice. Cada taller empieza cuando tú pulses su botón (p. ej. Tenas cuando le llega la pieza). «🔗 Enlace» lo copia otra vez, «Nuevo» anula el anterior y «⏹ Parar» lo cierra.' },
        { titulo: '🧾 Pedir presupuesto o hacer el pedido al taller', texto: 'En la situación del producto, <b>🏭 Subcontratar…</b>: marca las tareas de fuera de la OT, añade líneas sueltas si hace falta (transporte, portes) y elige <b>Pedir presupuesto</b> (a uno o varios talleres: contestan precio y plazo en su enlace y se comparan en Compras › Peticiones de precio) o <b>Hacer el pedido</b> (a un taller). Se abre en Compras, donde se ponen los precios, se aprueba si pasa del límite y se envía. Al enviar el pedido va con él su <b>enlace de seguimiento</b>; si en el comparativo eliges otro taller, las tareas pasan a ese taller. Debajo de cada tarea ves en qué pedido o petición está, y el importe entra en el control de costes como subcontrata.' },
        {
          titulo: 'Importar del compositor', si: 'proyectos',
          pasos: [
            'Pulsa <b>Importar…</b> y arrastra el archivo <code>.s360.json</code>.',
            'Revisa la vista previa: qué se crea o cambia, avisos y los <b>nombres que no coinciden</b>.',
            'Para cada nombre: crearlo, asociarlo a uno que ya existe o ignorarlo (se recuerda).',
            'Pulsa <b>Importar</b>. Lo planificado nunca se toca al reimportar.',
          ],
        },
        {
          titulo: 'Material de la partida', si: ['escandallo', 'proyectos', 'planificar'],
          pasos: [
            '<b>📋 Escandallo</b>: lista del material con cantidad y unidad (viene del compositor o se escribe).',
            '<b>📦 Enviar a logística</b>: logística recibe el aviso para revisar stock.',
            '<b>🧩 Asignar</b>: reparte el material y las herramientas entre las tareas.',
          ],
        },
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>Avance</b>', 'Horas previstas de las tareas terminadas sobre el total.'],
            ['<b>Rendimiento</b>', 'Previsto ÷ real de lo terminado. Más de 100 % = se hizo en menos horas.'],
            ['<b>Fuera de presupuesto</b>', 'Al reimportar ya no venía, pero tenía trabajo hecho y se conserva.'],
            ['<b>⚠ en 🧩 Asignar</b>', 'Material del escandallo que todavía no está asignado a ninguna tarea.'],
          ],
        },
      ],
    },

    '/asignar.html': {
      titulo: 'Asignar material y herramientas',
      para_que: 'Aquí se dice qué tarea usa cada material de la partida y qué herramientas hay que preparar. Así el operario lo ve en Mi día y el cuadrante avisa si algo llega tarde.',
      recorridos: [
        {
          id: 'asig-basico', version: 1, ofrecer: true, duracion: '40 s',
          titulo: 'Cómo asignar',
          pasos: [
            { sel: '#tab-mat', texto: '<b>Materiales</b>: a la izquierda el escandallo de la partida con lo que queda por asignar.' },
            { sel: '#izq', texto: '<b>Arrastra un material</b> a una tarea de la derecha (o púlsalo y luego pulsa la tarea). Te pregunta cuánto; se puede repartir entre varias tareas.' },
            { sel: '#der', texto: 'Las OTs de la partida con sus tareas y lo que ya tienen asignado.' },
            { sel: '#tab-herr', texto: '<b>Herramientas</b>: marca las de mano en el catálogo, pulsa la tarea y <b>Agregar a la tarea</b>. Los equipos de los que hay pocos (taladro magnético, soldadoras…) van en <b>⚙ Equipos</b>.' },
            { sel: '#btn-escandallo', texto: 'Para cambiar el material de la partida, <b>Escandallo</b>.' },
          ],
        },
      ],
      secciones: [
        {
          titulo: 'Tres clases de herramienta',
          terminos: [
            ['<b>Máquina fija</b>', 'Sierra, plegadora, cabina… Va con el área: planifica la tarea allí y no hace falta pedirla.'],
            ['<b>Equipo (hay pocos)</b>', 'Taladro magnético, soldadoras, llaves de impacto… Se pide el tipo y en el cuadrante se asigna cuál.'],
            ['<b>Herramienta de mano</b>', 'Radial, sargentos, nivel, arnés… Lista para que el operario la prepare.'],
          ],
        },
      ],
    },

    '/recursos.html': {
      titulo: 'Recursos',
      para_que: 'Las personas, las máquinas y las subcontratas con las que se planifica, sus ausencias y vacaciones, las áreas de trabajo y los tipos de recurso.',
      recorridos: [
        {
          id: 'rec-basico', version: 1, si: 'recursos', ofrecer: true, conmigo: true, duracion: '1 min',
          titulo: 'Recorrido por Recursos',
          pasos: [
            { sel: '#tab-operario', texto: 'Las pestañas: <b>Operarios</b>, <b>Maquinaria</b>, <b>Subcontratas y alquileres</b>, <b>Vacaciones y festivos</b>, <b>Áreas de trabajo</b> y <b>⚙ Tipos</b>.' },
            { sel: '#lista li', esperar: 'click', texto: '<b>Pulsa una persona</b> de la lista para ver su ficha.', saltar_si: () => !document.getElementById('ficha')?.hidden },
            { sel: '#campos', texto: 'Su ficha: categoría, vínculo, coste €/h, área habitual… <b>Se guarda al salir de cada campo</b>. Lo que sabe hacer va en Capacidades.' },
            { sel: '#uso', texto: '<b>Uso</b>: horas asignadas las próximas semanas e historial.' },
            { sel: '#ausencias', texto: '<b>Ausencias</b>: vacaciones, baja, permiso, formación… Si tenía trabajo asignado, te avisa.' },
            { sel: '#baja', texto: '<b>Dar de baja</b>: deja de salir para planificar pero conserva su historial.' },
            { sel: '#tab-calendario', texto: 'En <b>Vacaciones y festivos</b> se aprueban las peticiones de vacaciones y se revisan los justificantes.' },
          ],
        },
      ],
      secciones: [
        { titulo: '⏱ Turnos y horas extra', texto: 'Pestaña <b>Turnos y horas extra</b>. <b>Turnos</b>: «Normal» 07:00–15:00 por defecto; añade otros (Tarde, Obra…) y ponle a cada operario el suyo en su ficha (campo Turno). Lo que se le planifique fuera de su turno son horas extra. <b>Por autorizar</b> (Dirección, permiso «Autorizar horas extra»): cada petición con la tarea, el día, las horas, quiénes, el coste aproximado, cuántas llevan en el mes y el motivo; ✔ Autorizar o ✗ No (con motivo: su franja vuelve al fin de su turno y lo que sobra queda en «Por planificar»). <b>Hechas fuera del turno sin autorizar</b>: del parte; dices si son extra (con recargo) o no. Abajo, lo decidido en el mes por persona.' },
        {
          titulo: 'Vacaciones: cómo se aprueban',
          pasos: ['El operario las pide desde Mi día.', '<b>Operaciones</b> da el visto bueno.', '<b>RRHH</b> las aprueba (o las rechaza con motivo).', 'Pasan solas al calendario de ausencias.'],
        },
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>Categoría / puesto</b>', 'Oficial 1ª, 2º, Encargado… Solo agrupa en el cuadrante y sirve para el coste.'],
            ['<b>¿Se mueve?</b>', 'Una máquina «fija en esa área» va sola con lo que se planifica allí.'],
            ['<b>Familia y uso</b>', 'De los tipos de máquina: qué es (Soldadura, Corte…) y dónde se usa (taller, obra).'],
            ['<b>Baja</b>', 'Ya no se planifica con él, pero su historial se conserva. «Reactivar» lo devuelve.'],
          ],
        },
      ],
    },

    '/biblioteca.html': {
      titulo: 'Biblioteca',
      para_que: 'Vídeos, páginas y documentos que ayudan a trabajar. La IA escribe el resumen, las etiquetas y un índice que abre el vídeo en ese segundo o el documento en esa página.',
      recorridos: [
        {
          id: 'bib-basico', version: 1, ofrecer: true, duracion: '30 s',
          titulo: 'Cómo funciona la Biblioteca',
          pasos: [
            { sel: '.bib-nuevo', texto: 'Pega el <b>enlace</b> de un vídeo de YouTube o de una página, o sube un <b>PDF o un vídeo</b>. Desde el móvil (Android), <b>Compartir › Planéalo</b>.' },
            { sel: '.bib > input[type=search]', texto: 'Busca por lo que se explica <b>dentro</b>, no solo por el título.' },
            { sel: '.bib-lista', texto: 'Toca un punto del índice y se abre ahí. En <b>Editar</b> corriges lo que la IA no haya acertado. Con <b>Útil para el taller</b> lo ven también los operarios.' },
          ],
        },
      ],
    },

    '/capacidades.html': {
      titulo: 'Capacidades',
      para_que: 'Lo que sabe hacer cada persona (soldar MIG, manejar la plegadora, PRL 60 h…). Las tareas piden capacidades y el cuadrante avisa si se asigna a alguien que no la tiene.',
      esquema: {
        titulo: 'Cómo se valida',
        pasos: [
          { que: 'El operario marca lo que sabe', quien: 'Mi día › Mis capacidades' },
          { que: 'El supervisor la valida', quien: 'Pestaña «Por validar»', aqui: true },
          { que: 'Cuenta en el cuadrante', quien: '✓ al elegir gente para una tarea' },
        ],
      },
      recorridos: [
        {
          id: 'cap-basico', version: 1, ofrecer: true, duracion: '40 s',
          titulo: 'Cómo funcionan las capacidades',
          pasos: [
            { sel: '#tabs', texto: '<b>Por capacidad</b> (quién sabe hacer cada cosa), <b>Por persona</b> (qué sabe cada uno) y <b>Por validar</b> (lo que han propuesto los operarios).' },
            { sel: '#izq', texto: 'Las capacidades por familias. Con permiso de recursos se añaden, se renombran o se cambian de familia.' },
            { sel: '#der', texto: 'Quién la sabe hacer. Marcar una casilla aquí la deja <b>validada</b> directamente.' },
          ],
        },
      ],
      secciones: [
        { titulo: 'Por validar', si: 'recursos', texto: 'Lo que un operario marca en su móvil queda «⏳ pendiente» y <b>no cuenta</b> hasta que lo validas aquí. El menú lleva un número con lo que espera.' },
      ],
    },

    '/gantt.html': {
      titulo: 'Gantt',
      para_que: 'El plan por semanas de cada proyecto y sus OTs: si llegan a su entrega, qué va antes de qué y dónde se acumula el trabajo. Se planifica en el cuadrante; aquí se mira.',
      secciones: [
        { titulo: 'Cómo se lee', texto: 'Filas: proyecto › OT › tareas (▸ despliega las tareas). La barra de la OT va de su primer a su último día planificado; la parte clara es su avance; <b>⚑</b> es la entrega (roja si no llega). En rayado rojo, las horas que faltan por planificar. Cada OT va en <b>su color</b> y sus tareas en el mismo color más oscuro, para ver de qué OT es cada una; lo que hace un taller externo, transporte o subcontrata va <b>rayado</b> (🏭 🚚 🏗) y lo hecho, apagado. La línea azul es hoy. Las <b>flechas</b> unen cada tarea con la que va «después de» (de una OT plegada salen de su barra); en <b>rojo discontinuo</b> si la de detrás empieza antes de que acabe la previa. Se quitan con «↳ Dependencias».' },
        { titulo: 'Crear, cambiar y quitar dependencias', texto: 'Pasa el ratón por una tarea: al final de su barra sale un <b>punto azul</b>; arrástralo hasta otra tarea y esa irá <b>después de</b> la primera. Eliges la <b>espera</b> en horas (0, 4, 24, 48, 72 o las que quieras; cuentan horas seguidas, también noches y fines de semana) y una <b>observación</b> opcional, que se ve en la flecha. <b>Pulsa una flecha</b> para cambiar la espera o quitarla; si está en rojo, «⇉ Correr … y lo que va después» la corre lo justo para empezar cuando acaba la previa, y en cadena las que dependen de ella. En una OT con tareas que pisan a su previa sale <b>⇉ Reorganizar</b>, que hace lo mismo con toda la OT (con vista previa). Todo con ↶ Deshacer.' },
        { titulo: 'Moverse con la mano', texto: '<b>Arrastra el fondo</b> del gantt (el cursor es una mano): a izquierda o derecha cambias de semanas (al soltar se coloca en la semana más cercana) y arriba o abajo recorres la lista. Sobre una barra, mantén <b>Alt</b> o arrastra con la <b>rueda del ratón pulsada</b> para mover la vista sin mover la barra. ◀ Hoy ▶ siguen ahí.' },
        { titulo: 'Datos en las barras', texto: '«En las barras»: <b>Personas</b> (iniciales de quien está asignado; en naranja «👷 1/3» o «sin gente» si falta), <b>Área</b>, <b>Horas</b> (planificadas/estimadas) o Nada. Al <b>pasar el ratón</b> por una barra sale su ficha: días, horas, área, personas, proveedor y de qué depende.' },
        { titulo: 'Riesgo de cada OT', texto: '<b>Retrasada</b> (la entrega ya pasó) o <b>no llega</b> (lo planificado termina después), <b>faltan X h por planificar</b> con la entrega cerca, <b>justo</b> (2 días laborables de margen o menos), <b>sin planificar</b>, <b>a tiempo</b>. «Solo con riesgo» deja las que hay que mirar (el botón dice cuántas oculta; las que acabas de planificar o mover se quedan a la vista hasta que lo quites); «Ordenar: Riesgo» las pone arriba.' },
        { titulo: 'Controles', texto: 'Semanas (6, día a día) o Meses (26 semanas). Agrupar por proyecto, obra o cliente (las mismas filas, ordenadas de otra forma). Al pulsar una tarea (su nombre o su barra) se abre su ventana, la misma del cuadrante: cambiar estado, ver tramos, dependencias, material… Con <b>📋</b> se va al cuadrante ese día (para asignar gente). El nombre de la OT abre su ficha.' },
        { titulo: 'Planificar una OT de una vez', texto: 'Con <b>🗓</b> en la OT (o «🗓 Planificar OT» en su ficha) eliges <b>«Empezar el…»</b> o <b>«Terminar como tarde el…»</b> (calcula hacia atrás cuándo hay que empezar). Coloca las horas pendientes respetando dependencias y esperas, el área de cada tarea (sin pisar los puestos de uno en uno), la jornada, fines de semana y festivos, y te avisa de lo que choca. En «Dónde va cada tarea» ves su fecha y tras qué previa va. Si una previa (también de otra OT) <b>no está planificada</b>, lo que va detrás <b>no se coloca</b> hasta que la planifiques (o marcas «Colocarlas igualmente»); si su plan ya pasó y no está hecha, se cuenta desde hoy; si es de un taller con fecha prevista, se espera a esa fecha. Sale una <b>propuesta rayada</b> que solo ves tú: arrastra una tarea para cambiarle el día (lo que depende de ella se corre detrás), «↶ Deshacer último movimiento», «Descartar» o <b>«Confirmar»</b>. La gente se asigna después en el cuadrante.' },
        { titulo: 'Planificar una partida o el proyecto entero', texto: 'Con <b>🗓</b> junto al nombre del proyecto (agrupando por proyecto), o «🗓 Planificar» en la cabecera de una partida en Proyectos, eliges <b>todo el proyecto</b> o <b>una partida</b>: se colocan a la vez todas sus OTs, respetando también las dependencias entre ellas. En «Cada OT» ves cuándo acaba cada una frente a su entrega. Se confirma y se deshace de una vez.' },
        { titulo: 'Mover una OT y deshacer', texto: '<b>Arrastra la barra de una OT</b> para moverla entera: antes de mover te enseña cuántos tramos se mueven, si choca con algo y si llega a la entrega. Lo que ya tiene horas reales o está cerrado no se mueve; quien falta o está ocupado ese día se quita del tramo. Tras confirmar o mover sale <b>↶ Deshacer</b>, y después queda en <b>🕘</b> (historial de la OT): deshacer quita los tramos creados o los devuelve a su día. Si alguien los ha cambiado después, eliges si incluirlos o dejarlos.' },
        { titulo: 'Exportar para enviar', texto: '<b>📄 Exportar</b> (o 📄 junto a cada proyecto): el Gantt de un proyecto en <b>PDF</b> (A4 o A3 horizontal) o <b>imagen PNG</b>, para el cliente, proveedores o un pliego. Elige solo OTs u OTs y tareas, avance, línea de hoy, quién hace lo externo, título y nota al pie. Sale solo lo planificado, sin datos internos.' },
        { titulo: 'Carga por semana', texto: '<b>Oficios</b>: horas-persona planificadas frente a lo que pueden hacer sus operarios (su turno, sin festivos ni ausencias). <b>Áreas</b>: horas en cada área frente a la jornada. <b>Talleres externos</b>: días con trabajo. <b>Subcontratas</b>: horas × personas. En naranja a partir del 85 %, en rojo si se pasa.' },
      ],
    },
    '/obras.html': {
      titulo: 'Obras',
      para_que: 'Cada obra es una dirección que reúne proyectos (de uno o varios clientes): sus datos, sus proyectos, lo próximo que hay allí y sus incidencias.',
      secciones: [
        { titulo: 'Qué es una obra', texto: 'La dirección donde se trabaja: <b>Obra › Proyectos › Partidas › OT › Tareas</b>. Un proyecto está en una obra o en ninguna («Sin obra»: trabajos solo de taller o venta). Cada obra tiene <b>una fila en el cuadrante</b> (bajo «Obras») que comparten sus proyectos y que sale mientras alguno está activo.' },
        { titulo: 'Sus datos', texto: 'Nombre y dirección son obligatorios; el resto, opcional: contacto en obra y teléfono, <b>acceso y horario</b> (lo ven las subcontratas en su enlace), promotor, dirección facultativa, constructora y notas. Se guarda al salir de cada campo; cambiar el nombre o la dirección cambia su fila del cuadrante y el texto de sus proyectos.' },
        { titulo: 'Proyectos y lo próximo', texto: 'Debajo, sus proyectos (cliente, OTs, entrega, avance) y «＋ Nuevo proyecto aquí». A la derecha, el mapa, lo planificado de hoy en adelante (con las subcontratas 🏗 y talleres 🏭) y las incidencias abiertas.' },
      ],
    },
    '/clientes.html': {
      titulo: 'Clientes',
      para_que: 'Los datos de cada cliente y sus personas de contacto, con sus proyectos y obras.',
      secciones: [
        { titulo: 'Datos', texto: 'Razón social, nombre comercial, CIF, dirección fiscal, tipo (empresa, particular, comunidad, administración), teléfono, correos general y de facturas, forma de pago, anticipo habitual y notas. Un cliente con proyectos no se borra: se da de baja.' },
        { titulo: 'Personas de contacto', texto: 'Cada una con su papel (propiedad, arquitecto, administración…), teléfono y correo, <b>qué puede aprobar</b> (todo, planos, muestras, cambios con precio, actas, citas) y <b>cómo se le avisa</b> (correo, WhatsApp, resumen semanal o solo hitos). Serán las personas con enlace del proyecto.' },
      ],
    },
    '/incidencias.html': {
      titulo: 'Incidencias',
      para_que: 'Todas las incidencias de la empresa en un sitio (material, transporte, calidad, averías, seguridad, proveedores), con responsable, seguimiento y cierre.',
      esquema: {
        titulo: 'De la incidencia al cierre',
        pasos: [
          { que: 'Se abre', quien: 'Logística, al recibir, en el móvil o aquí' },
          { que: 'En curso', quien: 'Responsable del área', aqui: true },
          { que: 'Esperando proveedor', quien: 'Reclamación con su enlace' },
          { que: 'Resuelta', quien: 'Al recibir, con abono o a mano' },
          { que: 'Cerrada', quien: 'Responsable + Operaciones' },
        ],
      },
      recorridos: [
        {
          id: 'inc-basico', version: 1, ofrecer: true, duracion: '40 s',
          titulo: 'Gestionar una incidencia',
          pasos: [
            { sel: '#inc-tabs', texto: '<b>Mías</b>: las de tu área o a tu nombre. <b>Esperando proveedor</b>: reclamadas, con su plazo o la fecha acordada. <b>Por cerrar</b>: resueltas que te toca firmar.' },
            { sel: '#inc-lista', texto: 'Cada incidencia con su tipo, gravedad, a qué tareas afecta y cómo va. Pulsa una para ver su ficha.' },
            { sel: '#inc-ficha', texto: '<b>Reclamar al proveedor</b>: correo con el informe PDF, WhatsApp o enlace; él contesta qué hará y la <b>fecha</b>. <b>Aceptar fecha</b> programa los recordatorios; si no es aceptable, decides y queda escrito. La cierran el responsable y Operaciones.', opcional: true },
            { sel: '#inc-nueva', texto: 'Abre una incidencia nueva (calidad en una tarea, avería, seguridad…). Las críticas avisan al momento a Dirección.' },
          ],
        },
      ],
      secciones: [
        { titulo: 'Reclamar y esperar', texto: 'Al reclamar se pide <b>reponer</b>, <b>cambiar</b> o un <b>abono</b>, para cuándo lo necesitamos y un plazo de respuesta (2 días laborables por defecto). El proveedor, transportista o subcontrata contesta en su enlace (sin cuenta) qué hará y la <b>fecha de resolución</b> (obligatoria). Sin respuesta en el plazo: correo de recordatorio cada 2 días laborables y aviso al responsable. Con la fecha aceptada: ese día, recordatorio a los dos; si pasa sin resolver, aviso al responsable y a Operaciones para decidir.' },
        { titulo: 'Resolver y cerrar', texto: 'Las de material se resuelven solas cuando Logística marca «Recibido». Si no, «Marcar resuelta» (con el abono, si lo hubo) o «Decidir» (otro proveedor, stock, abono…). Después firman el cierre el responsable del área y Operaciones; en calidad hay que poner la causa y qué se hará para que no se repita.' },
        { titulo: 'En el cuadrante', texto: 'Las tareas afectadas llevan el aviso «⚠ INC-…» en sus tramos de hoy en adelante, con «Solucionar → Abrir la incidencia».' },
      ],
    },
    '/bandeja.html': {
      titulo: 'Bandeja de capturas',
      para_que: 'Todo lo que la gente apunta en el momento (una avería, falta material, una idea…) llega aquí para que alguien decida qué hacer con ello.',
      esquema: {
        titulo: 'De la captura a hecho',
        pasos: [
          { que: 'Alguien captura', quien: 'Texto, foto, audio o vídeo' },
          { que: 'Se clasifica', quien: 'Quien planifica', aqui: true },
          { que: 'Tarea, asunto, información o descartar', quien: '' },
          { que: 'Quien capturó ve en qué quedó', quien: 'Lo que he capturado' },
        ],
      },
      recorridos: [
        {
          id: 'band-basico', version: 1, ofrecer: true, duracion: '40 s',
          titulo: 'Cómo clasificar',
          pasos: [
            { sel: '#tab-bandeja', texto: '<b>Por clasificar</b>: lo nuevo. <b>Asuntos abiertos</b>: lo que tiene responsable y aún no está resuelto. <b>Todo</b>: lo de los últimos 120 días.' },
            { sel: '#filtro-proyecto', texto: 'Filtra por proyecto.' },
            { sel: '#lista', texto: 'Cada captura con su foto, audio o vídeo. Clasifícala como <b>Tarea en una OT</b> (pasa a Por planificar), <b>Asunto con responsable</b> (con fecha), <b>Información</b> o <b>Descartar</b>.', aviso: 'Si es una avería, «Máquina parada hoy» la quita del cuadrante ese día.' },
          ],
        },
      ],
    },

    '/capturar.html': {
      titulo: 'Capturar',
      para_que: 'Para apuntar algo en el momento, sin pensar dónde va: una avería, que falta material, una idea, un encargo. Alguien lo clasificará en la bandeja.',
      recorridos: [
        {
          id: 'capt-basico', version: 1, ofrecer: true, duracion: '30 s',
          titulo: 'Cómo capturar',
          pasos: [
            { sel: '#captura', texto: 'Escribe, haz una <b>foto</b>, graba un <b>audio</b> (hasta 3 min) o un <b>vídeo</b> (30 s). Si quieres, di de qué tipo es y de qué proyecto.' },
            { sel: '.cap-adjuntos', opcional: true, texto: 'Debajo de cada foto, <b>📏 Acotar</b>: pones cotas, flechas y notas encima y te ahorras el croquis. La <b>medida la escribes tú</b> (la del flexómetro o la del láser): el sistema solo la coloca, no la calcula. Se sube ya con las cotas puestas, y sin cobertura se envía sola al volver la señal.' },
            { sel: '#mis-asuntos-panel', opcional: true, texto: '<b>Asuntos a mi cargo</b>: lo que te han asignado desde la bandeja. Cuando lo tengas, márcalo como <b>resuelto</b>.' },
          ],
        },
      ],
    },

    '/informes.html': {
      titulo: 'Informes',
      para_que: 'Horas, costes y resultados: cómo van los proyectos frente al presupuesto, qué ha hecho cada operario, el uso de las máquinas y cuánto se cumple lo planificado.',
      recorridos: [
        {
          id: 'inf-basico', version: 1, si: 'informes', ofrecer: true, duracion: '40 s',
          titulo: 'Recorrido por los informes',
          pasos: [
            { sel: '#tab-proyectos', texto: 'Cuatro informes: <b>Proyectos</b>, <b>Operarios</b>, <b>Máquinas y alquileres</b> y <b>Planificación y desvíos</b>.' },
            { sel: '#panel-inf', texto: 'En Proyectos se despliega <b>partida › OT › tarea</b>: presupuestado, estimado, planificado, real, desvío y coste. Todo se exporta a Excel.' },
            { sel: '#tab-operarios', esperar: 'click', texto: '<b>Pulsa Operarios</b>: horas productivas, extra, ausencias y coste de cada persona.' },
            { sel: '#inf-rango', texto: 'En estos informes eliges el <b>periodo</b> (desde–hasta) o un atajo: esta semana, este mes…' },
          ],
        },
      ],
      secciones: [
        { titulo: '⏱ Horas extra en Operarios', texto: '«Extra» son las horas trabajadas <b>fuera del turno</b> de cada uno que <b>Dirección autorizó</b> (llevan el recargo en Control de costes). «Sin aut.» son las trabajadas fuera de su turno sin autorizar: se deciden en Recursos › Turnos y horas extra.' },
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>Presupuestadas</b>', 'Horas-persona del compositor al importar (estimación × operarios).'],
            ['<b>Estimadas</b>', 'Con las reestimaciones del parte («faltan X h»).'],
            ['<b>Previsión</b>', 'Lo real hasta hoy más lo que falta.'],
            ['<b>Cumplimiento</b>', '% de tramos que se hicieron tal como estaban planificados.'],
          ],
        },
        { titulo: 'Para que salga el coste', texto: 'Pon el <b>coste €/h</b> en la ficha de cada recurso (Recursos).' },
      ],
    },

    '/usuarios.html': {
      titulo: 'Usuarios y accesos',
      para_que: 'Quién entra al sistema y qué puede hacer: usuarios con email, personas que entran con PIN desde el móvil o la tablet del taller, y los roles con sus permisos.',
      recorridos: [
        {
          id: 'usu-basico', version: 1, si: 'usuarios', ofrecer: true, duracion: '1 min',
          titulo: 'Recorrido por usuarios',
          pasos: [
            { sel: '#form-usuario', texto: '<b>Alta con email</b>: nombre, email y rol. No se escribe contraseña: se genera un <b>enlace</b> para que la persona elija la suya.' },
            { sel: '#lista-usuarios', texto: 'Los usuarios. Desactivar a alguien lo saca al momento.' },
            { sel: '#tit-pin', texto: '<b>Personas: entrada con PIN</b>: los operarios entran con 4 cifras. La columna <b>Rol</b> (uno o varios) decide qué pueden hacer.' },
            { sel: '#lista-disp', opcional: true, texto: 'El PIN <b>solo funciona en dispositivos autorizados</b>: la tablet del taller o el móvil de cada uno con su enlace.' },
            { sel: '#tit-roles', texto: '<b>Roles y permisos</b>: a la izquierda los roles; al elegir uno, sus permisos agrupados por áreas, cada uno con lo que permite. «Comparar todos» los enseña en una tabla. Se pueden crear roles nuevos.' },
          ],
        },
      ],
    },

    '/ia.html': {
      titulo: 'IA',
      para_que: 'La pasarela de la IA: qué herramientas puede usar (por ahora solo de lectura), quién la usa y cómo conectar Claude Code o Antigravity con tus permisos. Todo lo que hace queda en el registro.',
      recorridos: [
        {
          id: 'ia-basico', version: 2, si: ['ia', 'usuarios'], ofrecer: true, duracion: '1 min',
          titulo: 'Cómo funciona la IA',
          pasos: [
            { sel: '#ia-estado', texto: '<b>Interruptor general</b>, canales (MCP = Claude Code/Antigravity; App = el asistente, próximamente) y <b>límite de consultas</b> por persona y día. Solo lo cambia quien gestiona usuarios.' },
            { sel: '#ia-prov', opcional: true, texto: '<b>Proveedor de IA</b>: la clave de API (Anthropic, OpenAI o Google) con la que hablará el <b>asistente de la app</b>. Se guarda cifrada y solo se ven sus 4 últimos caracteres. «Probar» comprueba que funciona y trae los modelos para elegir.' },
            { sel: '#ia-herr', texto: 'Las <b>herramientas</b>: lo único que la IA puede hacer. Todas <b>leen</b>, usando la misma API que las pantallas y con los permisos de quien pregunta. Se pueden apagar una a una. «<b>Probar</b>» enseña exactamente lo que recibiría la IA.' },
            { sel: '#ia-mcp', texto: '<b>Conectar Claude Code / Antigravity</b>: crea una clave (se ve una sola vez), pégala en su configuración MCP y tus Skills podrán consultar la planificación, OTs, compras… Si se pierde, <b>Revocar</b>.' },
            { sel: '#ia-reg', texto: 'El <b>registro</b>: cada consulta con quién, por qué canal, qué datos pidió y el resultado. Quien gestiona usuarios ve el de todos; los demás, el suyo.' },
          ],
        },
      ],
    },

    '/correo.html': {
      titulo: 'Correo entrante',
      para_que: 'Lo que llega a los buzones conectados (compras@…), leído por la IA en cuanto entra. Las ofertas y confirmaciones de pedido quedan preparadas para que las revises y confirmes; nada se aplica solo.',
      recorridos: [
        {
          id: 'correo-basico', version: 1, si: ['compras', 'usuarios'], ofrecer: true, duracion: '1 min',
          titulo: 'Cómo funciona el correo entrante',
          pasos: [
            { sel: '#co-tabs', texto: '<b>Por revisar</b>: ofertas y confirmaciones de pedido que la IA ya ha leído (o que no sabe de qué petición o pedido son). <b>Clasificados</b>: albaranes, facturas, publicidad… que solo se archivan. <b>Resueltos</b>: lo ya confirmado o descartado.' },
            { sel: '#co-lista', texto: 'Cada correo con lo que es, su estado y la petición (SOL-…) o pedido (PC-…) al que corresponde. Lo nuevo aparece solo, sin recargar.' },
            { sel: '#co-det', opcional: true, texto: 'A la izquierda lo que ha entendido la IA, <b>editable</b> (precios, portes, plazo, su referencia), con lo dudoso en naranja. A la derecha, su PDF. Al <b>Confirmar</b>, la oferta pasa al comparativo (con su PDF) o la confirmación se aplica al pedido (fecha de llegada al material).' },
            { sel: '#co-estado-buz', opcional: true, texto: 'Si los buzones están conectados (en <b>⚙ Cuentas de correo</b> se configura cada cuenta para recibir y/o enviar). Lo ya tratado se mueve en el buzón a <b>Planéalo/Ofertas</b>, <b>Confirmaciones de pedido</b>, <b>Albaranes</b>, <b>Facturas</b>…, y en el servidor queda una copia ordenada igual.' },
          ],
        },
      ],
      secciones: [
        { titulo: 'Para qué es cada cuenta', texto: 'En <b>⚙ Cuentas de correo › Para qué es</b>: <b>Compras</b> (ofertas, confirmaciones, albaranes y facturas de proveedores) o <b>Presupuestos</b> (peticiones de clientes: la IA crea el presupuesto, da de alta al cliente y contesta con un acuse de recibo pidiendo los datos que falten; ver la ayuda de Presupuestos). Lo de presupuestos se archiva en <b>Planéalo/Peticiones de presupuesto</b> y aquí enlaza a su PRE-….' },
      ],
    },

    '/precios.html': {
      titulo: 'Lista de precios',
      para_que: 'El precio de cada material según lo que hemos confirmado (ofertas y pedidos), siempre sin IVA. El precio del sistema es el último real; en naranja si tiene más de 3 meses. Mientras un material no tiene precio real lleva uno ≈ estimado (en gris, con de dónde sale: €/kg × peso, métrica, tipo de artículo). Es el que usa Presupuestos. «🧮 Recalcular estimados» los rehace sin tocar los reales; lo «a medida / según plano» no se estima.',
      recorridos: [
        {
          id: 'precios-basico', version: 1, si: ['compras', 'aprobar_compras', 'costes'], ofrecer: true, duracion: '1 min',
          titulo: 'Cómo leer la lista de precios',
          pasos: [
            { sel: '#pr-q', texto: 'Busca un material. Puedes filtrar por <b>proveedor</b> o ver solo los que tienen el precio <b>viejo</b> (más de 3 meses), para pedir precio de nuevo.' },
            { sel: '#pr-tabla', texto: '<b>Último</b> = precio del sistema (el último confirmado). Al lado, quién y cuándo, el <b>mejor de 6 meses</b> y el <b>medio de 12</b>. Se alimenta solo: cada oferta confirmada (formulario, correo o PDF revisados, o apuntada a mano) y cada pedido enviado.' },
            { sel: '#pr-csv', texto: 'Descárgala para Excel cuando la necesites.' },
            { sel: '#pr-tabla', texto: '<b>Unidades</b>: cada material se compara en su unidad base (perfiles y tubos en <b>€/ml</b>, chapas en <b>€/m²</b>). Si el proveedor cotizó en otra (€/kg, €/t, €/barra) lo ves debajo en naranja: «cotizó 1,15 €/kg». Al abrir un material, en <b>📏 Unidades y equivalencias</b> están sus kg/ml, ml por barra y m² de pintura, calculados del nombre del catálogo; si alguno no cuadra, corrígelo y los precios se recalculan.' },
          ],
        },
      ],
    },

    '/presupuestos.html': {
      titulo: 'Presupuestos',
      para_que: 'Preparar presupuestos con el coste técnico bien sacado (materiales de la lista de precios, mano de obra y maquinaria de la tarifa, auxiliares y subcontratas aparte) y aplicar el margen. Sale el PDF para el cliente, resumido o detallado.',
      secciones: [
        { titulo: 'Cómo se monta', pasos: ['<b>＋ Nuevo</b>: de qué es, cliente y obra.', 'Capítulos y <b>＋ Partida</b>: código, nombre interno, unidad, medición y la <b>descripción comercial</b> (la que ve el cliente).', 'Dentro de la partida, su descomposición <b>por unidad de partida</b> (0,9 h/ml, 2,3 ml de tubo por ml…): el sistema multiplica por la medición.', 'Material: escribe y elige del catálogo; el precio sale de la lista ya en la unidad de la línea. Mano de obra y maquinaria: de la tarifa. Auxiliares y subcontratas: a mano, o «🧮 kg de los perfiles» / «🧮 m² de pintura» para galvanizado y lacado.'] },
        { titulo: 'Crear con IA', pasos: ['<b>＋ Nuevo</b>: escribe qué hay que presupuestar y arrastra planos (PDF), mediciones (Excel) o fotos (hasta 25 MB cada uno).', 'Elige las <b>Skills</b> que aplican (si no marcas ninguna, usa todas; «Reglas generales» siempre).', '<b>🤖 Crear borrador con IA</b>: tarda de 30 s a 3 min. Puedes irte; queda en la lista.', 'Revisa el recuadro <b>🤖 Preparado por la IA</b>: resumen, <b>dudas</b> (lo que ha supuesto) y avisos. Todo es editable; <b>Rehacer con IA</b> lo vuelve a preparar con otro texto o más adjuntos.'] },
        { titulo: '🎯 Leads', pasos: ['Cualquiera los captura desde el móvil: ＋ › 🎯 Lead (o Capturar › 🎯 Lead), con foto, documento, nota o audio (en Android, también con «Compartir › Planéalo» desde otra app).', 'Salen arriba en la lista (botón <b>🎯 Leads</b> para ver solo esos) y en el menú Presupuestos › Leads, con contador. Comercial recibe un aviso.', 'La IA lee las fotos y documentos: quién es, teléfono, correo, obra, qué podría necesitar y el siguiente paso. Corrige lo que haga falta (se guarda al salir de cada campo); con 📞 Llamar marcas desde el móvil.', '<b>🤖 Preparar presupuesto con IA</b> o <b>✎ Prepararlo a mano</b>: da de alta el cliente si no existe (o usa el que ya hay con ese teléfono, correo o nombre) y pasa a «En preparación». Quien lo capturó recibe un aviso.', '<b>✕ Descartar</b> si no interesa.'] },
        { titulo: 'Peticiones por correo (presupuestos@)', pasos: ['Lo que llega a la cuenta de presupuestos lo lee la IA. Si es una <b>petición de presupuesto</b>, crea el presupuesto con el texto del correo y sus adjuntos, como si lo hubieras escrito en ＋ Nuevo.', 'Busca el cliente por su correo o su dominio; si no existe, <b>lo da de alta</b>.', 'Contesta solo con un <b>acuse de recibo</b> con la referencia PRE-… y, si faltan, pide los datos del cliente (CIF, dirección fiscal, teléfono) y la dirección de la obra.', 'Cuando el cliente responde en ese hilo, se completan los datos de su ficha (nunca se pisa lo que ya hay), los adjuntos nuevos se añaden y su respuesta se suma a «Lo que se pidió». Todo queda en <b>Correo con el cliente</b>, dentro del recuadro de la IA.', 'Comercial recibe un aviso con cada petición y cada respuesta. Lo que no es una petición (o la IA no lo ve claro) queda en Correo entrante para que alguien decida.'] },
        { titulo: 'Skills de presupuestación', texto: 'Botón <b>🧠 Skills</b>: documentos .md con vuestra forma de presupuestar (descomposiciones tipo, rendimientos h/ml, reglas, cómo redactar la descripción comercial). Con <b>⬆ Importar .zip / .md</b> se suben varias de golpe (p. ej. las del presupuestador de Antigravity). Unas se usan <b>siempre</b> (reglas generales, criterios aprendidos de presupuestos reales, tratamientos, complejidad, revisión) y las de producto (barandillas, escaleras, pérgolas…) <b>solo cuando la petición o los adjuntos las nombran</b>: cada una tiene sus palabras clave, que se cambian aquí. Al crear un presupuesto puedes marcar las que quieras; en el recuadro de la IA se ve cuáles usó. Se editan con versiones, se descargan y se cargan .md. Arriba salen las <b>💡 Propuestas aprendidas</b> de presupuestos corregidos (al marcarlos enviados o con «🧠 Aprender de este presupuesto»): <b>Aceptar</b> la añade a la Skill elegida (queda la versión anterior), <b>Editar</b> cambia el texto antes y <b>Descartar</b> la quita.' },
        { titulo: 'Estados del precio', texto: '<b>real</b>: confirmado por un proveedor hace menos de 3 meses. <b>tarifa</b>: de la tarifa de mano de obra o maquinaria. <b>estimado</b>: escrito a mano, viejo o sin precio. <b>solicitado</b>: hay una petición de precio en marcha. Escribir un precio a mano lo deja «estimado».' },
        { titulo: 'Pedir precio', texto: '<b>✉ Pedir precio de lo pendiente</b> crea una petición de precio en Compras «para presupuestar» (no crea pedidos). Se envía desde Compras como siempre (portal, correo, PDF, IA). Cuando se confirma una oferta, aquí sale <b>precio nuevo</b>: «Aplicar» o «Aplicar todos» y la línea pasa a real.' },
        { titulo: 'Margen y PDF', texto: 'Venta = coste × (1 + gastos generales % + beneficio %), por partida y redondeado al céntimo. El <b>PDF resumido</b> lleva partidas con su descripción comercial, medición, precio e importe, IVA y condiciones. El <b>detallado</b> añade la descomposición de cada partida a precio de venta (nunca costes ni márgenes). Arriba sale el <b>logo</b> y el lema de la empresa (Compras › Ajustes › Datos de la empresa).' },
        { titulo: 'La descripción comercial', texto: 'Es lo que lee el cliente. <b>✨ Redactar con la IA desde la descomposición</b> la escribe con los materiales, medidas, tratamientos y acabados que hay en las líneas de la partida, los kg y m² de los perfiles y vuestras Skills; puedes darle indicaciones y la revisas antes de guardarla. No inventa marcas ni series: lo que no puede respaldar lo deja como «A confirmar», y nunca pone precios ni horas. El <b>código</b> de la partida se puede cambiar: la IA propone uno con significado (BAR-ESC-110) y, en las alternativas, el PDF le añade su letra.' },
        { titulo: 'Opciones: que el cliente elija', texto: 'Al crear con IA, si el trabajo admite dos soluciones, <b>las propone ella</b> (como mucho dos alternativas y dos suplementos, con una recomendada y su porqué); si no las admite, no se las inventa. <b>⚖ Opciones del presupuesto</b>. Una <b>alternativa</b> es excluyente (acero o aluminio): el cliente elige una, y puedes marcar cuál recomendáis. Un <b>suplemento</b> se suma a la que elija. Las partidas que no van en ninguna opción son la <b>base</b> y van siempre; cada partida se mueve entre base y opciones desde su ficha («Va en»). En el PDF sale un bloque por opción y el <b>resumen comparativo</b> con el total de cada combinación. En el enlace de aceptación el cliente elige, ve el total y firma eso: queda guardado qué eligió y el <b>proyecto se crea solo con esas partidas</b>. Los importes del presupuesto (venta, coste, margen) son los de la combinación elegida, o los de la recomendada mientras el cliente no haya contestado.' },
        { titulo: 'Marca con la que sale', texto: 'El desplegable <b>Marca</b>, al lado del IVA: con cuál de las marcas de la casa (HAM, ALUFAC) sale el presupuesto. Cambia el nombre, el lema, el correo, la web y el logo de la cabecera del PDF, del PDF interno, del justificante de aceptación y de la firma de los correos; la razón social, el CIF, la dirección y el teléfono son los mismos. Las marcas se configuran en Compras › Ajustes › Marcas de la casa.' },
        { titulo: 'Adjuntos del expediente', texto: 'La fila <b>«Adjuntos del expediente»</b>, debajo del recuadro de la IA: ves lo que lleva, lo abres, lo quitas y <b>añades más</b> con «＋ Añadir archivos» o arrastrándolos encima (los planos de un enlace de descarga, una carta de compromiso, fotos de la visita). <b>Añadir no rehace el presupuesto</b>: para que la IA los lea, «🤖 Rehacer con IA…». Si el cliente mandó los planos por <b>un enlace de descarga</b> (SwissTransfer, WeTransfer, MEGA, Dropbox, Drive, OneDrive), el enlace sale en un botón encima: ábrelo, baja el zip y suéltalo ahí, que el sistema <b>saca los archivos de dentro</b> uno a uno.' },
        { titulo: 'Acotar una foto', texto: 'Con <b>dos dedos</b> (o la rueda del ratón) haces <b>zoom</b> y mueves la foto para colocar la cota con precisión, y en el teléfono <b>apaisado</b> la barra se va al lado. Cada foto del presupuesto tiene <b>📏 Acotar</b> en «📎 Fotos y planos en el PDF…»: pones cotas, flechas y notas encima y la acotada pasa a ser la que sale en el PDF (la original se queda guardada). La <b>medida la escribes tú</b>: el sistema solo la coloca, no la calcula, y no hay escala ni calibración. Es para ahorrarte el croquis, no para sustituir un plano. También está en Capturar, debajo de cada foto.' },
        { titulo: 'Fotos y planos en el PDF', texto: 'En «📄 Lo que sale en el PDF del cliente» › <b>📎 Fotos y planos en el PDF…</b>: marca los adjuntos que quieres enseñar y ponles un <b>pie</b>. Salen debajo de la ficha, bajo «Imágenes de referencia» (una a lo ancho si es la única, o dos por fila; hasta seis). Valen <b>JPG, PNG y planos en PDF</b> (de un PDF se dibuja la página que elijas); un .webp, un .heic o un Excel no se pueden dibujar. No se marca nada solo.' },
        { titulo: 'IVA', texto: 'El desplegable <b>IVA</b> de la ficha: <b>21 %</b> general; <b>10 %</b> en obras de renovación y reparación en vivienda (art. 91.Uno.2.10.º LIVA: vivienda de más de dos años, quien encarga no es empresario y el <b>material que aportamos no pasa del 40 %</b> de la base imponible); <b>0 %</b> con inversión del sujeto pasivo (art. 84.Uno.2.º f: ejecución de obra para promotor o contratista principal). El sistema suma las líneas de material y <b>avisa</b> si con el 10 % se pasa del 40 %. Al vincular el presupuesto a un proyecto, ese IVA pasa a sus certificaciones (si nadie lo ha tocado allí).' },
      ],
    },

    '/oficina.html': {
      titulo: 'Parte de oficina',
      para_que: 'El parte de quien trabaja en la oficina (comercial, administración, RRHH, operaciones, oficina técnica y compras, logística) se hace solo con lo que hace cada uno en Planéalo. Aquí cada uno ve el suyo y lo corrige; dirección ve el de todos y cuánto cuesta vender.',
      secciones: [
        { titulo: 'Cómo se hace solo', texto: 'Cada cambio que alguien hace en Planéalo (guardar un presupuesto, imputar una factura, mover un tramo, recibir un pedido…) queda apuntado con su proyecto, OT o presupuesto. A partir de las 15:15, el tiempo <b>libre</b> de su jornada se reparte entre lo que ha tocado, según cuánto trabajo es cada cosa. Lo planificado, las reuniones, las visitas y las ausencias se respetan. Las horas de un proyecto van a su OT <b>«Gestión del proyecto»</b> (tarea Comercial, Administración u Operaciones), que se crea sola; las de un presupuesto o lead aún sin proyecto, a <b>preventa</b>; el resto, a <b>Estructura</b> (su centro de coste).' },
        { titulo: 'Corregir y añadir', texto: '<b>✎ Corregir</b> cambia las horas o a dónde van; <b>＋ Añadir horas</b> apunta lo que pasó fuera del sistema (una visita, una reunión). Lo que se guarda a mano queda fijo y el resto del día se vuelve a repartir. <b>🔄 Rehacer el reparto</b> lo recalcula.' },
        { titulo: 'Mi actividad', texto: 'Lo que ha quedado apuntado de lo que has hecho: solo cambios. No se guarda lo que miras, el tiempo de pantalla ni lo que escribes. Se conserva 13 meses.' },
        { titulo: 'Coste de vender', texto: 'Las horas de preventa de cada presupuesto o lead. Cuando se gana, se ven también en la gestión del proyecto (📜 Movimientos en Proyectos), y aquí siguen contando: así se sabe cuántas horas cuesta cada obra ganada y cuántas se van en las perdidas.' },
      ],
    },
    '/rendimientos.html': {
      titulo: 'Rendimientos reales',
      para_que: 'Lo que de verdad cuesta cada concepto del desglose (cortar un perfil, soldar un nudo, montar un metro), medido en los partes de las tareas ya terminadas. El compositor y el presupuestador lo usan para estimar las horas, por delante de los rendimientos que escribimos a mano en las Skills.',
      secciones: [
        { titulo: 'De dónde sale el número', texto: 'De cada tarea <b>terminada</b> que vino del compositor (lleva desglose: concepto × cantidad × rendimiento) se compara lo previsto con las <b>horas reales de los partes</b> de sus operarios. Si la tarea tenía varios conceptos, el desvío se reparte entre ellos en proporción a sus horas: no hay forma de saber cuál se alargó. Las tareas de <b>un solo concepto</b> lo miden sin repartir nada, y son las que aparecen como «exactas». La media va ponderada por las horas de cada muestra, así que las tareas grandes pesan más.' },
        { titulo: 'Cuándo fiarse', texto: 'Hacen falta <b>3 tareas</b> para darlo por bueno; con menos sale «pocas muestras» y en gris. La <b>dispersión</b> dice cuánto se separan las muestras entre sí: por debajo del 20 % el número es sólido, por encima del 40 % solo orienta (la IA lo sabe y lo dice en las dudas). El <b>desvío</b> es cuánto nos equivocamos al estimar: en naranja a partir del 10 %, en rojo a partir del 25 %. «De dónde sale» abre las tareas concretas que lo miden, con enlace a su proyecto.' },
        { titulo: 'Qué hacer con esto', texto: 'No hay nada que tocar: se recalcula solo cada seis horas y la IA ya lo usa al componer y al presupuestar. Lo que sí conviene es <b>mirar los desvíos grandes</b>: si un concepto se pasa siempre, el rendimiento de la Skill está mal y vale la pena corregirlo también ahí, para que lo use incluso cuando aún no hay muestras. <b>⟳ Recalcular</b> lo rehace al momento con los partes de hoy.' },
      ],
      si: ['componer', 'presupuestos', 'costes', 'proyectos'],
    },
    '/tarifa.html': {
      titulo: 'Tarifa de mano de obra y maquinaria',
      para_que: 'El precio de VENTA de cada categoría de operario y de cada tipo de máquina, y lo que de verdad nos CUESTA: el coste de la ficha corregido por el rendimiento real de los partes. Es la base de Presupuestos.',
      secciones: [
        { titulo: 'Cómo se calcula', texto: '<b>Coste ficha</b>: media del coste empresa €/h de los operarios activos de esa categoría (o de las máquinas de ese tipo). <b>Rendimiento real</b>: horas previstas ÷ horas reales en las tareas terminadas de los últimos 6 meses; a cada operario le cuentan las tareas en las que trabajó, según sus horas. Más de 100 % = rinde más de lo previsto. <b>Coste efectivo</b> = coste ficha ÷ rendimiento (con menos de 20 h de base no se corrige: sale subrayado). <b>Margen</b> = (venta − coste efectivo) ÷ venta: verde 25 % o más, naranja 15–25 %, rojo menos.' },
        { titulo: 'Qué se edita', texto: 'El <b>precio de venta</b> (al salir del campo se guarda). También el <b>coste €/h</b> (vacío = media de las fichas; escrito, manda en la tarifa) y, en maquinaria, la <b>unidad</b> (h, día, km). <b>＋ Categoría</b> crea una (Oficial 1ª soldador…) y en la tabla <b>por persona</b> se asigna a cada operario (es su «Categoría / puesto» de Recursos); quien no tiene va a «Sin categoría». <b>Ocultar</b> quita una categoría o un tipo de la tarifa (las de oficina nacen ocultas). El coste de cada persona se cambia en su ficha (Recursos).' },
      ],
    },

    '/mi-dia.html': {
      titulo: 'Mi día',
      para_que: 'Tu trabajo de hoy: dónde, con quién y qué necesitas. Al terminar, apunta cómo fue y envíalo al encargado. El móvil es para confirmar y avisar; lo demás se hace en la oficina.',
      video: { src: '/ayuda/mi-dia.mp4', poster: '/ayuda/mi-dia.jpg', texto: 'Apuntar el día: marcar el material, decir cómo fue y enviarlo.' },
      recorridos: [
        {
          id: 'md-basico', version: 1, ofrecer: true, duracion: '1 min',
          titulo: 'Cómo usar Mi día',
          pasos: [
            { texto: 'En un minuto te enseño cómo apuntar tu día. <b>No cambiaremos nada</b>.' },
            { sel: '.md-tramo', texto: 'Cada tarjeta es un <b>trabajo de hoy</b>: la hora, el área, la tarea y con quién vas.' },
            { sel: '#md-escanear', opcional: true, texto: '<b>🔍</b> lee la etiqueta QR del material: para apuntar que lo usas en tu trabajo o moverlo a otro sitio.' },
            { sel: '.md-planos', opcional: true, texto: '<b>📐 Planos</b> de ese trabajo: ábrelos antes de empezar (zoom con dos dedos). Si cambian, sale «cambia»; hay que mirarlos para poder marcar «Hecho».' },
            { sel: '.md-ll-lista', opcional: true, texto: '<b>🧰 Necesitas</b>: el material y las herramientas. Marca la casilla cuando <b>tengas el material</b> y cuando <b>prepares cada herramienta</b>.' },
            { sel: '.md-botones', opcional: true, texto: 'Al terminar: <b>✓ Hecho</b>, <b>◐ En parte</b> (de qué hora a qué hora) o <b>✗ No</b> (con el motivo). Luego dinos si la tarea <b>queda terminada</b>.' },
            { sel: '.md-inc-link', opcional: true, texto: '¿Algo raro? <b>＋ Capturar</b>: una foto, un audio o un texto de este trabajo.' },
            { sel: '#extra-abrir', texto: '<b>Trabajo no planificado</b>: si hiciste otra cosa (desplazamiento, limpieza, otra tarea).' },
            { sel: '#enviar', texto: 'Cuando lo tengas todo, <b>Enviar mi día</b>. Puedes cambiarlo hasta que el encargado lo confirme.' },
            { sel: '#md-mas-btn', texto: 'El <b>＋</b> de abajo: una foto o nota, una <b>incidencia</b>, una compra local o avisar si no vienes.' },
            { sel: '#tab-yo', texto: 'En <b>👤 Yo</b>: Mi mes, Vacaciones, Justificantes, Mi perfil, Mis capacidades, cambiar el PIN y esta <b>Ayuda</b>.' },
          ],
        },
      ],
      secciones: [
        { titulo: '👁 Supervisar (encargados, logística, Operaciones, Dirección)', texto: 'En la pestaña <b>🧰 Gestionar</b> salen solo los que tu rol permite, y lo urgente aparece arriba en <b>🏠 Hoy</b>. <b>📥 Recibir</b> junta los pedidos de proveedor y los envíos. <b>Envíos y talleres</b>: lo que está en Maó (y en camino) por líneas: marca lo que ha llegado, los bultos, el nº de albarán, foto y, si falta algo o llega dañado, escríbelo; con todo recibido el envío queda entregado y avisa. También las piezas que un taller dice haber entregado «a nosotros». Funciona sin cobertura. <b>🧾 Parte de hoy</b>: lo que ha apuntado cada operario, con sus avisos; ✔ Confirmar uno a uno o «Confirmar todo lo que no tiene avisos»; corregir horas y cerrar el día, en el ordenador. <b>✔ Aprobar</b>: pedidos por encima del límite, vacaciones (tu paso) y compras locales. <b>📍 Dónde está cada cosa</b>: las OT con algo en un taller o en un envío, retrasos primero y cuándo se necesita aquí.' },
        { titulo: '🛒 Compra local', texto: 'Si autorizas compras (Operaciones), en 🧰 Gestionar › Compras locales (o desde la tarjeta de 🏠 Hoy) tienes <b>Por autorizar</b> con ✔ Autorizar / ✗ No. Si tu rol lo permite: botón <b>🛒 Compra local para esta tarea</b> en cada trabajo, o ＋ › <b>Compra local</b>: si necesitas algo de la ferretería u otra tienda, escribe qué, elige la tienda, <b>para qué tarea</b> (las tuyas de hoy, u «Otra tarea…» para buscarla por OT, tarea u obra), el importe aproximado y si es para ahora o mañana, y pulsa <b>Pedir autorización</b>. Operaciones te contesta y te llega un aviso. Si está autorizada, verás un <b>código de autorización</b> (p. ej. «7KP-3XM»): dalo en la tienda para comprar a cuenta de la empresa. Después haz la <b>foto del ticket</b>, pon el importe y pulsa «Ya lo he comprado».' },
        {
          titulo: 'Mi día paso a paso',
          pasos: ['Mira tus trabajos y lo que necesitas.', 'Marca el material recibido y las herramientas preparadas.', 'Al acabar cada trabajo: ✓ Hecho, ◐ En parte o ✗ No.', 'Pulsa <b>Enviar mi día</b>.'],
        },
        {
          titulo: 'Lo que hay en 👤 Yo',
          terminos: [
            ['<b>Vacaciones</b>', 'Ves los días que te quedan y pides días. Primero da el visto bueno Operaciones y luego RRHH.'],
            ['<b>Avisar</b>', 'No vengo o llego tarde, con foto del justificante.'],
            ['<b>Mi perfil</b>', 'Tus datos (teléfono, tallas…) y cambiar tu PIN.'],
            ['<b>Mis capacidades</b>', 'Marca lo que sabes hacer; tu encargado lo valida.'],
          ],
        },
        {
          titulo: 'Logística en el móvil', si: 'logistica',
          pasos: ['🧰 Gestionar › <b>📦 Revisar stock</b>: «No hay», «Hay todo» o cuánto hay.', '🧰 Gestionar › <b>📥 Recibir › Pedidos</b>: «Ha llegado», con el nº de albarán y su foto.', '<b>⚠ Incidencia</b> si llega mal o incompleto.'],
        },
      ],
    },

    '/compras.html': {
      titulo: 'Compras',
      para_que: 'Pedidos de compra a proveedores: se preparan con el material «por pedir» de las partidas, Dirección los aprueba si pasan del límite y se envían en PDF desde compras@. Al enviarlos, logística ya los ve como pedidos.',
      esquema: {
        titulo: 'El camino de un pedido',
        pasos: [
          { que: 'Marcar lo que falta', quien: 'Material de las partidas › Por pedir' },
          { que: 'Precios y proveedor', quien: 'Compras', aqui: true },
          { que: 'Aprobación (si pasa del límite)', quien: 'Dirección', aqui: true },
          { que: 'Enviar el PDF', quien: 'Compras · desde compras@', aqui: true },
          { que: 'Recibir con el albarán', quien: 'Logística' },
        ],
      },
      recorridos: [
        {
          id: 'cmp-basico', version: 2, si: ['compras', 'aprobar_compras'], ofrecer: true, duracion: '1 min',
          titulo: 'Cómo va un pedido de compra',
          pasos: [
            { sel: '.cmp-lista', texto: 'Los pedidos por estado: <b>esperando aprobación</b>, <b>aprobados por enviar</b>, <b>borradores</b> y <b>enviados</b>. Se crean desde <b>Material de las partidas › Por pedir</b>, marcando las líneas.' },
            { sel: '.cmp-campos', texto: 'Proveedor, fecha de entrega, dónde entregar y referencia. <b>Todo se guarda solo</b> al cambiarlo.', opcional: true },
            { sel: '.cmp-tabla', texto: 'Las líneas: pon el <b>precio</b> de cada una (en naranja las que faltan). Se pueden añadir líneas a mano (portes, etc.).', opcional: true },
            { sel: '.cmp-acciones', texto: '<b>📄 Ver PDF</b> es lo que recibe el proveedor. Si el total pasa del límite, primero <b>Pedir aprobación</b>; si no, <b>Enviar al proveedor</b>.', opcional: true },
            { sel: '#tab-precios', texto: 'En <b>Peticiones de precio</b> se pide oferta a varios proveedores, se apuntan sus precios y se comparan antes de pedir.' },
            { sel: '#tab-proveedores', texto: 'En <b>Proveedores</b> están sus correos, forma de pago y lo que sirve cada uno.' },
          ],
        },
      ],
      secciones: [
        { titulo: '🚚 Transportes península → Menorca', texto: 'Pestaña <b>Transportes</b>. A la izquierda, <b>Para enviar a Menorca</b>: sale solo lo que espera transporte — las OT cuya tarea de transporte la hace un transportista (Ydica, Tragina…; se marca en su ficha de Proveedores) cuando el taller ya ha terminado o se lo ha entregado (en gris, lo que aún está en el taller) y los pedidos a proveedores de <b>península</b> que no han llegado. Se marca y <b>＋ Nuevo envío</b> (o se arrastra a un envío). En el envío: transportista, recogida, llegada a Maó, bultos y kg, y el <b>coste</b>, que se reparte por kg (o a mano) y cuenta en costes de la OT. <b>✉ Enviar al transportista</b> le manda su enlace (sin usuario): primero <b>acepta la recogida</b> (fecha, direcciones, bultos, precio) o propone otra fecha o precio (se acepta o no desde la ficha; también «Aceptada por teléfono»); al aceptarla, cada pedido que se recoge activa su seguimiento y el proveedor recibe la recogida confirmada con su enlace. Si se cambian la fecha, el precio, el transportista o lo que va, hay que volver a pedírsela. Después, en el mismo enlace, marca recogido / en barco / en Maó / entregado, la llegada y el CMR. La tarea de transporte y la situación de la OT se actualizan solas, el material de los pedidos pasa a llegar ese día y, si llega después de lo que se necesita (montaje), el cuadrante avisa. Si se pasa la fecha sin noticias, recordatorio diario por correo.' },
        { titulo: '🛒 Compras locales', texto: 'Pestaña <b>Compras locales</b>: lo que piden los operarios desde el móvil (ferretería, almacén de la isla…) a cuenta de la empresa. Cada compra va siempre a una <b>tarea de una OT</b>. <b>Por autorizar</b>: Operaciones pulsa ✔ Autorizar o ✗ No (con motivo); al autorizar se crea un <b>código de autorización</b> al azar y único que el operario da en la tienda (sale también aquí y en el cuadre, para comprobarlo en el albarán o la factura). <b>Autorizadas sin ticket</b>: falta la foto del ticket (a los 2 días se le recuerda). <b>Por cuadrar con factura</b>: por tienda y mes; marca las de una factura, pon su número y «Cuadrar». En rojo, lo que pasó más de un 15 % de lo autorizado. El importe del ticket cuenta como material de la tarea en el control de costes. En la ficha del proveedor, «Tiene cuenta de crédito» decide qué tiendas salen en el móvil.' },
        {
          titulo: 'Preparar y enviar', si: 'compras',
          pasos: [
            'En <b>Material de las partidas › Por pedir</b> marca «Incluir en un pedido de compra» en cada línea.',
            'Abajo elige el proveedor y pulsa <b>Crear pedido de compra</b>.',
            'Pon los precios y revisa fecha y referencia.',
            'Si pasa del límite, <b>Pedir aprobación</b>; Dirección recibe el aviso.',
            '<b>Enviar al proveedor</b>: por correo desde compras@, o «Ya lo he enviado yo» si lo mandas a mano.',
          ],
        },
        {
          titulo: 'Pedir precio antes de pedir', si: 'compras',
          pasos: [
            'En <b>Material de las partidas › Por pedir</b> marca las líneas y pulsa <b>✉ Pedir precio…</b>.',
            'Elige los proveedores (salen primero los que sirven ese material) y las fechas.',
            'En <b>Peticiones de precio</b>, <b>📤 Enviar</b> a cada uno (o «Ya lo he enviado yo»).',
            'Cuando contesten, <b>✎ Apuntar oferta</b>: precio por línea, entrega, portes y su PDF.',
            'Compara, elige proveedor en cada línea (en verde lo más barato que llega a tiempo) y <b>🛒 Crear pedidos</b>.',
            'El proveedor puede <b>responder en la plataforma</b>: el correo y el PDF llevan su enlace personal (o <b>🔗 Enlace</b> para mandarlo por WhatsApp). Pone sus precios, «No lo tengo» o una alternativa, y su oferta entra sola en el comparativo; te llega un aviso.',
          ],
        },
        {
          titulo: 'Aprobar', si: 'aprobar_compras',
          pasos: ['Te llega un aviso con el pedido.', 'Revisa líneas, precios y total.', '<b>✔ Aprobar</b> o <b>✗ No aprobar</b> con el motivo (vuelve a borrador).'],
        },
        { titulo: 'El límite y los datos del PDF', texto: 'En <b>⚙ Ajustes</b>: a partir de qué importe aprueba Dirección, los datos de la empresa y las condiciones al pie del pedido.' },
        { titulo: 'El correo de salida', si: 'usuarios', texto: 'En <b>⚙ Ajustes › Correo de salida</b>: servidor, cuenta y contraseña de compras@ (IONOS: smtp.ionos.es, 587, STARTTLS). La contraseña se guarda cifrada y no se vuelve a mostrar; para cambiarla, escribe la nueva y <b>Guardar</b>. <b>Probar conexión</b> comprueba que entra.' },
      ],
    },

    '/certificaciones.html': {
      titulo: 'Certificaciones',
      para_que: 'Certificar cada mes (o por hitos) lo hecho en cada proyecto: Planéalo propone lo que va a origen de cada partida según su criterio (fases, medición, entrega o avance real), quien certifica lo ajusta y lo aprueba. La factura se hace en Factusol: aquí se apunta su nº y el cobro.',
      esquema: {
        titulo: 'El camino de una certificación',
        pasos: [
          { que: 'Condiciones y criterio de cada partida', quien: 'Jefe de operaciones', aqui: true },
          { que: '＋ Preparar: propuesta con los partes y el material', quien: 'Planéalo', aqui: true },
          { que: 'Ajustar y ✔ aprobar', quien: 'Quien certifica', aqui: true },
          { que: 'Factura en Factusol, su nº aquí', quien: 'Administración · Certificaciones y cobros' },
          { que: 'Cobro', quien: 'Administración' },
        ],
      },
      secciones: [
        { titulo: 'Criterios', texto: '<b>Por fases</b>: cada fase avanza con las tareas terminadas de su tipo y el material recibido (plantillas en ⚙). <b>Por medición</b>: ml, m²… montados. <b>Por entrega</b>: todo o nada. <b>Por avance real</b>: las horas de las tareas hechas.' },
        { titulo: 'Certificaciones y cobros', texto: 'En Administración › Certificaciones y cobros están todas las aprobadas: por facturar, por cobrar, vencidas y cobradas.' },
      ],
    },
    '/contabilidad.html': {
      titulo: 'Centros de coste y cuentas',
      para_que: 'Cada gasto tiene dos datos: QUÉ es (su cuenta de Contasol: 601, 622, 628…) y PARA QUÉ (su centro de coste: un proyecto, un vehículo, una máquina, una obra interna o la estructura). Aquí se ve lo gastado por centro y se mantienen el plan de cuentas y las categorías.',
      esquema: {
        titulo: 'De dónde sale cada cifra',
        pasos: [
          { que: 'Facturas, albaranes y tickets aprobados', quien: 'Administración · Facturas y gastos' },
          { que: 'Horas de los partes × coste/hora', quien: 'Supervisión de partes' },
          { que: 'Por centro, tipo de coste, cuenta y mes', quien: 'Aquí', aqui: true },
        ],
      },
      secciones: [
        { titulo: 'Centros que se crean solos', texto: 'Uno por proyecto y uno por cada vehículo o máquina de Recursos. Las obras internas y la estructura se crean con «＋ Centro de coste».' },
        { titulo: 'Mantenimientos y obras internas', texto: 'En la ficha de un vehículo, máquina u obra interna, «＋ Planificar…» crea un proyecto interno: se planifica con OTs y tareas y sus horas cuentan en ese centro.' },
        { titulo: 'Propuestas automáticas', texto: 'En Facturas y gastos, el gasoil va a la furgoneta por la matrícula, el repuesto a su máquina y los consumibles al taller; la cuenta sale del artículo, de las palabras del concepto o de la cuenta habitual del proveedor.' },
      ],
    },
    '/ajustes.html': {
      titulo: 'Ajustes',
      para_que: 'La configuración de toda la aplicación en un solo sitio: empresa, usuarios, correo, IA, jornada y calendario, planificación, compras, presupuestos, certificaciones y contabilidad. Cada uno ve solo lo que puede cambiar.',
      secciones: [
        { titulo: 'Lo tuyo', texto: 'Tu nombre y contraseña están en tu nombre (arriba a la derecha); tus avisos al móvil, en la 🔔.' },
      ],
    },
    '/costes.html': {
      titulo: 'Control de costes',
      para_que: 'Cómo va cada proyecto en dinero: lo presupuestado, lo gastado hasta hoy, lo que costará al terminar y el margen sobre el PVP. Solo lo ven Administración, Operaciones y Dirección.',
      esquema: {
        titulo: 'De dónde sale cada cifra',
        pasos: [
          { que: 'Presupuesto y PVP', quien: 'Del compositor al importar, o a mano en cada partida' },
          { que: 'Horas reales', quien: 'Supervisión de partes' },
          { que: 'Coste real', quien: 'Horas × coste/hora de la ficha (+ recargo de las extra)', aqui: true },
          { que: 'Previsión y margen', quien: 'Real + lo que falta × coste/hora', aqui: true },
        ],
      },
      recorridos: [
        {
          id: 'cos-basico', version: 2, si: 'costes', ofrecer: true, conmigo: true, duracion: '1 min',
          titulo: 'Cómo leer el control de costes',
          pasos: [
            { sel: '#panel-costes .cp-proy', esperar: 'click', texto: 'Arriba, los proyectos que <b>necesitan atención</b>, con el motivo. En la barra, lo gastado y lo que falta; la raya es lo presupuestado. <b>Pulsa uno</b> para verlo en detalle.', opcional: true },
            { sel: '#cp-resumen', texto: 'La respuesta: lo que <b>va a costar</b> frente a lo presupuestado y lo que se <b>gana o se pierde</b>. En la barra, lo gastado, lo pedido y lo que falta; las rayas son lo presupuestado y el precio de venta.', opcional: true },
            { sel: '#cp-mirar', texto: '<b>Qué conviene mirar</b>: lo que se pasa, lo que no estaba presupuestado o lo que falta por poner, con un botón que te lleva a ello.', opcional: true },
            { sel: '#cp-tipos', texto: '<b>En qué se va el dinero</b>: solo lo que tiene presupuesto o gasto. Pulsa una fila para ver lo facturado, recibido y pedido.', opcional: true },
            { sel: '#cp-partidas', texto: '<b>Por partidas</b>: lo que cuesta y lo que deja cada una. Con <b>Mano de obra</b> y <b>Horas</b> se abre por OT, tarea y persona.', opcional: true },
            { sel: '.cos-ajustes', texto: 'En <b>Ajustes</b>: desde qué desviación avisa (ahora el 5 %) y el <b>recargo de la hora extra</b>.' },
          ],
        },
      ],
      secciones: [
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>Real</b>', 'Horas del parte × coste/hora de la persona (el de ese día). Las horas por encima de la jornada llevan el recargo.'],
            ['<b>Previsión</b>', 'Lo real más lo que falta (estimación actual − real) × coste/hora. Si está terminada, lo real.'],
            ['<b>Avance / gastado</b>', 'Valor del trabajo hecho y lo gastado, ambos sobre la mano de obra presupuestada. Avisa si lo gastado va más de 15 puntos por delante.'],
            ['<b>Precio de venta</b>', 'Es de cada partida; el del proyecto es la suma. Si falta alguno, no se sabe el margen del proyecto y se dice cuántos faltan.'],
            ['<b>Falta el coste estimado</b>', 'Los presupuestos importados de un PDF traen solo el precio de venta. Hasta estimar lo que cuesta la partida no se da su margen. Lo real entra solo, de los partes, pedidos y facturas.'],
            ['<b>Margen previsto</b>', 'PVP − coste previsto al terminar (lo que aún no se lleva, como el material, cuenta por lo presupuestado).'],
            ['<b>Estimado</b>', 'Si el compositor no trae la mano de obra de la partida: horas presupuestadas × coste/hora medio.'],
          ],
        },
        { titulo: 'Para que salga bien', texto: 'Pon el <b>coste €/h</b> en la ficha de cada persona y máquina (Recursos) y cierra los partes cada día.' },
      ],
    },

    '/logistica.html': {
      titulo: 'Material de las partidas',
      para_que: 'Aquí llega el material que el técnico necesita para cada partida. Logística dice cuánto hay en el almacén, compras pide lo que falta y logística lo recibe. Cada cambio avisa al siguiente.',
      video: { src: '/ayuda/logistica-revisar.mp4', poster: '/ayuda/logistica-revisar.jpg', texto: 'Revisar stock en 20 segundos: abrir la partida, contestar «Hay todo» o cuánto hay.' },
      esquema: {
        titulo: 'El camino del material',
        pasos: [
          { que: 'Envía el material', quien: 'Técnico · desde la partida' },
          { que: 'Revisa stock', quien: 'Logística', aqui: true },
          { que: 'Pide lo que falta', quien: 'Compras', aqui: true },
          { que: 'Recibe y apunta albarán', quien: 'Logística', aqui: true },
          { que: 'Lo ve en Mi día', quien: 'Operario de la tarea' },
        ],
      },
      recorridos: [
        {
          id: 'log-revisar', version: 1, si: 'logistica', ofrecer: true, conmigo: true, duracion: '1 min',
          titulo: 'Cómo revisar el stock',
          pasos: [
            { texto: 'En un minuto verás cómo contestar al técnico si el material está en el almacén. <b>Algunos pasos los haces tú</b>; los que cambian datos de verdad solo te los enseño.' },
            { sel: 'log-pestanas', texto: 'Las pestañas siguen el camino del material: <b>Revisar stock</b> → <b>Por pedir</b> (compras) → <b>Pedido</b> → <b>Disponible</b>. El número es lo que está pendiente.' },
            { sel: 'log-pestana-revisar', esperar: 'click', texto: 'Pulsa <b>Revisar stock</b>: es lo que te toca a ti.', saltar_si: (n) => n.getAttribute('aria-selected') === 'true' },
            { sel: 'log-partida', esperar: 'click', texto: 'El material va agrupado por partida. Pulsa la cabecera para <b>abrirla</b>. Los contadores te dicen cuántas líneas tiene, cuántas faltan y cuántas van tarde.', saltar_si: (n) => n.parentElement.open },
            { sel: 'log-linea', texto: 'Cada tarjeta es un material: <b>cuánto hace falta</b> y para qué día. Debajo, <b>↳ la tarea de la OT</b> que lo usa: púlsala para verla en su proyecto.' },
            { sel: 'log-stock', texto: 'Mira en el almacén y contesta: <b>No hay</b>, <b>Hay todo</b>, o escribe <b>cuánto hay</b> y pulsa ✓.', aviso: 'Esto se apunta de verdad: lo que falte pasa a «Por pedir» y compras recibe un aviso. Si te equivocas, puedes corregirlo después.' },
            { sel: 'mat-foto', texto: 'Si hay algo raro (otra medida, viene dañado…), saca una <b>foto</b>: el técnico y compras la verán en la tarjeta.' },
            { sel: 'log-buscar', esperar: 'escribir', texto: 'Para encontrar algo rápido, busca por material, proyecto o partida. Prueba a escribir <b>tubo</b>.' },
            { sel: 'log-acc-barra', opcional: true, texto: 'Con muchas partidas: <b>Abrir todas</b> o <b>Cerrar todas</b>. Lo que dejas abierto se recuerda.' },
            { sel: '#btn-ayuda', texto: 'Cuando dudes, pulsa <b>?</b>: está esta ayuda, el vídeo y el recorrido para repetirlo.' },
          ],
        },
        {
          id: 'log-pedir', version: 2, si: 'compras', ofrecer: true, duracion: '40 s',
          titulo: 'Cómo pedir lo que falta',
          pasos: [
            { sel: 'log-pestana-comprar', esperar: 'click', texto: 'En <b>Por pedir</b> está lo que logística ha dicho que falta.', saltar_si: (n) => n.getAttribute('aria-selected') === 'true' },
            { sel: '.log-sel', opcional: true, texto: 'Marca las líneas. Abajo eliges: <b>🛒 Crear pedido de compra</b>, <b>✉ Pedir precio</b> o, si ya lo has pedido, <b>📞 Ya pedido por teléfono</b>.', aviso: 'Todo pedido es un pedido de compra (en Compras): ahí se ve, se cambia o se anula. El de teléfono se completa solo con su confirmación por correo.' },
            { sel: 'log-pestana-recibir', texto: 'Lo pedido pasa a <b>Pedido · por recibir</b>, agrupado por pedido, donde logística lo recibe con el albarán.' },
          ],
        },
      ],
      secciones: [
        {
          titulo: 'Revisar stock', si: 'logistica',
          pasos: [
            'Abre la pestaña <b>Revisar stock</b> y la partida.',
            'Para cada material, mira en el almacén.',
            'Contesta <b>No hay</b>, <b>Hay todo</b> o escribe cuánto hay y pulsa ✓.',
            'Si algo no cuadra, saca una <b>foto</b>.',
          ],
        },
        {
          titulo: 'Recibir material', si: 'logistica',
          pasos: [
            'Pestaña <b>Pedido · por recibir</b>: va agrupado por <b>pedido de compra</b>.',
            'Comprueba lo que ha llegado con el albarán y <b>desmarca</b> lo que no ha venido (queda pendiente).',
            'Escribe el <b>nº de albarán</b> y adjunta la foto o el PDF.',
            'Pulsa <b>✔ Recibir el pedido</b> (o «lo marcado»): el operario de la tarea lo verá en Mi día.',
          ],
        },
        {
          titulo: 'Pedir', si: 'compras',
          pasos: ['Pestaña <b>Por pedir</b> y marca las líneas.', '<b>🛒 Crear pedido de compra</b> (se prepara y envía en Compras) o <b>✉ Pedir precio</b>.', 'Si ya lo has pedido por teléfono: <b>📞 Ya pedido por teléfono</b>, con proveedor, fecha y, si lo sabes, precio y su nº. Cuando llegue su confirmación a compras@, la IA completa el pedido.', 'Cambiar o anular: en el pedido, en Compras (<b>✕ Anular pedido</b>: lo que no ha llegado vuelve a «Por pedir»).'],
        },
        {
          titulo: 'Qué significa…',
          terminos: [
            ['<b>N con falta</b>', 'Materiales de la partida de los que no hay bastante en el almacén.'],
            ['<b>N tarde</b>', 'Hacían falta antes de hoy y todavía no están disponibles.'],
            ['<b>Sin planificar</b>', 'Ninguna tarea de la partida está todavía en el cuadrante: aún no hay fecha.'],
            ['<b>Fuera de presupuesto</b>', 'Al reimportar el proyecto, este material ya no venía; se conserva porque ya estaba revisado o pedido.'],
            ['<b>⚠ Incidencia</b>', 'Un aviso desde el móvil (llegó una parte, dañado…). Se ve hasta que alguien pulsa «Resuelta».'],
          ],
        },
      ],
    },
  },

  // id creciente; lo nuevo se enseña una vez a quien le afecta (si: permisos)
  novedades: [
    { id: 1, fecha: '2026-11-16', si: ['logistica', 'compras'], titulo: 'Nº de pedido y de albarán', texto: 'Al pedir se puede apuntar el <b>nº de pedido</b> y al recibir el <b>nº de albarán</b>, cada uno con su PDF o foto.', ir: '/logistica.html' },
    { id: 2, fecha: '2026-11-17', si: ['proyectos', 'escandallo'], titulo: 'Importación del compositor v2', texto: 'Los proyectos importados traen ya el <b>material de cada partida</b>, lo que necesita cada tarea (capacidades, equipos, herramientas) y el <b>desglose de tiempos</b>.', ir: '/proyectos.html' },
    { id: 3, fecha: '2026-11-17', si: ['logistica', 'compras'], titulo: 'Partidas plegables', texto: 'En <b>Material de las partidas</b> cada partida se abre y se cierra, con sus contadores de falta y retraso. Se recuerda lo que dejas abierto.', ir: '/logistica.html' },
    { id: 5, fecha: '2026-11-17', titulo: 'Ayuda en todas las pantallas', texto: 'Pulsa <b>?</b> arriba a la derecha (en el móvil, <b>Menú › Ayuda</b>): qué se hace en cada pantalla, vídeos cortos y un recorrido guiado.' },
    { id: 6, fecha: '2026-11-18', si: 'costes', titulo: 'Control de costes', texto: 'Nueva pantalla en <b>Informes › Control de costes</b>: presupuesto, real, previsión y margen sobre el PVP por partida, OT, tarea y persona.', ir: '/costes.html' },
    { id: 7, fecha: '2026-11-18', si: ['compras', 'aprobar_compras', 'logistica'], titulo: 'Pedidos de compra', texto: 'Nuevo menú <b>Compras</b>: pedidos a proveedores con PDF, aprobación de Dirección por encima del límite y envío desde compras@. Los proveedores tienen su ficha.', ir: '/compras.html' },
    { id: 8, fecha: '2026-11-18', si: ['compras', 'aprobar_compras', 'logistica'], titulo: 'Pedir precio a proveedores', texto: 'Antes de pedir se puede <b>pedir precio</b> a varios proveedores, apuntar sus ofertas, compararlas línea a línea y crear los pedidos con esos precios.', ir: '/compras.html?vista=precios' },
    { id: 9, fecha: '2026-11-19', si: 'usuarios', titulo: 'Correo de salida en Ajustes', texto: 'La cuenta de correo desde la que salen pedidos y peticiones de precio se cambia ya desde <b>Compras › ⚙ Ajustes</b>, con botón para probarla.', ir: '/compras.html?vista=ajustes' },
    { id: 10, fecha: '2026-11-19', si: ['compras', 'aprobar_compras'], titulo: 'Los proveedores ponen sus precios', texto: 'Las peticiones de precio llevan un <b>enlace para que el proveedor responda en la plataforma</b>: precio por línea, «No lo tengo», alternativas, entrega, portes y su PDF. Su oferta aparece sola en el comparativo.', ir: '/compras.html?vista=precios' },
    { id: 12, fecha: '2026-11-19', titulo: 'La ayuda, en voz alta', texto: 'En el panel <b>?</b>, <b>🔊 Escuchar</b> lee la ayuda de la pantalla (con pausa, velocidad y voz). En los recorridos, el botón <b>🔇/🔊</b> de la burbuja lee cada paso al avanzar.' },
    { id: 13, fecha: '2026-11-19', si: ['planificar', 'proyectos'], titulo: 'Talleres externos', texto: 'Una tarea de una OT la puede hacer un <b>taller de fuera</b>: elígelo en <b>Área / taller</b>. El taller sale en el cuadrante, en <b>Talleres externos</b>, mientras tenga tareas activas, y la OT muestra la <b>📍 situación del producto</b> (dónde está y hasta cuándo).', ir: '/proyectos.html' },
    { id: 14, fecha: '2026-11-19', titulo: 'Planéalo y códigos nuevos', texto: 'El planificador se llama <b>Planéalo</b>. Los códigos ahora cuelgan unos de otros: proyecto <b>61</b>, OT <b>61.03</b>, tarea <b>61.03.2</b>. El código anterior de cada OT se conserva («antes OT-…») y se puede buscar. En el cuadrante, cada tarea muestra primero su código y nombre, y debajo la OT, la partida, la obra y el cliente.' },
    { id: 15, fecha: '2026-11-19', si: ['planificar', 'proyectos'], titulo: 'Seguimiento de los talleres externos', texto: 'En la OT, debajo de cada tarea de fuera, <b>▶ Comenzar seguimiento</b> manda al taller un enlace (sin usuario) para que nos diga cómo va: estado, avance, cuándo termina, fotos y a quién lo entrega. Te avisa al móvil, la situación del producto se actualiza sola y, si se pasa su fecha sin noticias, le recordamos por correo cada día.', ir: '/proyectos.html' },
    { id: 16, fecha: '2026-11-19', si: ['planificar', 'proyectos', 'compras'], titulo: 'Subcontratar a talleres externos', texto: 'En la OT, <b>🏭 Subcontratar…</b> pide presupuesto a uno o varios talleres (o hace el pedido) con las tareas de fuera y el transporte. Va por Compras como cualquier pedido, y al enviarlo el taller recibe también su enlace de seguimiento. El importe cuenta en el control de costes.', ir: '/proyectos.html' },
    { id: 17, fecha: '2026-11-19', si: ['compras', 'logistica', 'planificar'], titulo: 'Transportes a Menorca', texto: 'En <b>Compras › 🚚 Transportes</b>, los envíos de península a Menorca: lo que espera transporte sale solo (piezas de los talleres y pedidos de península), se agrupa en un envío y el transportista dice en su enlace cuándo lo recoge, en qué barco va y cuándo llega. La situación de la OT y el cuadrante se actualizan solos y el coste se reparte entre las OT.', ir: '/compras.html?vista=transportes' },
    { id: 18, fecha: '2026-11-21', titulo: 'Compras locales desde el móvil', texto: 'En Mi día › Menú › <b>🛒 Compra local</b> pides autorización para comprar en la ferretería u otra tienda a cuenta de la empresa. Operaciones la autoriza desde Compras › Compras locales y te avisa; después subes la foto del ticket.' },
    { id: 19, fecha: '2026-11-21', si: ['mi_dia'], titulo: 'Mi día funciona sin cobertura', texto: 'Sin conexión, la app abre igual con lo último que tenías y puedes apuntar tu día, trabajo no planificado, capturas con fotos y compras locales. Arriba verás «📴 Sin conexión · N por enviar»; se envía solo cuando vuelve la cobertura.' },
    { id: 20, fecha: '2026-11-22', si: ['logistica', 'planificar', 'proyectos', 'aprobar_compras', 'vacaciones_ops', 'vacaciones_rrhh', 'autorizar_compras_locales'], titulo: 'Supervisar desde el móvil', texto: 'En Mi día › Menú › <b>Supervisar</b>: <b>recibir envíos y piezas</b> (por líneas y bultos, albarán, fotos, lo que falta), <b>parte de hoy</b> para confirmar, <b>aprobar</b> pedidos, vacaciones y compras locales, y <b>dónde está cada cosa</b>. Cada apartado sale solo si tu rol lo tiene.' },
    { id: 21, fecha: '2026-11-23', si: ['planificar', 'autorizar_horas_extra', 'recursos'], titulo: 'Excedente, turnos y horas extra', texto: 'Al <b>alargar un tramo</b> por encima de lo estimado, la estimación no cambia: el excedente se ve rayado («+1h excedente»). Al terminar una tarea se ve si costó menos o más de lo previsto. Lo que queda <b>fuera del turno</b> de cada persona son <b>horas extra</b> y las autoriza <b>Dirección</b> (en Recursos › Turnos y horas extra o en el móvil, Supervisar › Aprobar). Los turnos se definen allí y cada operario tiene el suyo. En costes solo llevan recargo las autorizadas.' },
    { id: 22, fecha: '2026-11-23', si: ['planificar', 'compras', 'logistica', 'proyectos', 'escandallo'], titulo: 'Incidencias: un solo sitio para todas', texto: 'Menú Planificación › <b>Incidencias</b>: material, transporte, calidad, averías… con responsable, <b>reclamación al proveedor</b> (correo con informe PDF, WhatsApp o enlace donde responde qué hará y la fecha), <b>recordatorios</b> automáticos y <b>cierre</b> por el responsable y Operaciones. Las que afectan a tareas se ven en el cuadrante.' },
    { id: 23, fecha: '2026-11-23', si: ['compras', 'logistica'], titulo: 'Cómo llega cada pedido', texto: 'En cada pedido, <b>🚚 Cómo llega</b>: <b>📦 lo trae el proveedor</b> (fecha pactada, agencia MRW / Ecoscooting / UPS / Correos y nº de seguimiento con enlace), <b>🚚 lo vamos a buscar</b> (Menorca Tragina o Luchana recogen en una dirección; se avisa al proveedor del día) o <b>🏬 al almacén del transportista</b> (Idyca Gavà para Tragina, con «Para Dixis Menorca»; Luchana en Sant Feliu). <b>▶ Activar seguimiento</b> da al proveedor un enlace para confirmar y decir cómo va; sin noticias pasada la fecha, recordatorio y luego incidencia. En Transportes, nueva columna «Lo traen los proveedores».' },
    { id: 24, fecha: '2026-11-24', si: ['compras', 'logistica'], titulo: 'El transportista acepta la recogida', texto: 'Al enviar un envío al transportista, en su enlace ve las <b>condiciones de la recogida</b> (fecha, dónde, bultos y kg, precio) y la <b>acepta</b>, propone otra fecha o precio, o dice que no puede. En la ficha del envío se ve en qué punto está y se acepta o no su propuesta. Al aceptarla, el proveedor de cada pedido recibe la <b>recogida confirmada</b> con su enlace de seguimiento.', ir: '/compras.html?vista=transportes' },
    { id: 25, fecha: '2026-11-24', titulo: 'En el teléfono, solo la app móvil', texto: 'Desde el teléfono, Planéalo abre siempre la <b>app móvil</b>. Si no tienes ficha de operario, empiezas en <b>🏠 Inicio</b> con lo que se hace desde el móvil (recibir, aprobar, compras locales, parte de hoy, dónde está cada cosa, capturar). Planificar, pedir y lo demás, en el ordenador.' },
    { id: 26, fecha: '2026-11-24', si: ['planificar', 'proyectos', 'compras'], titulo: 'Subcontratas en obra', texto: 'Una tarea puede hacerla aquí una <b>subcontrata</b> (Área / taller › 🏗). Presupuesto con días y personas, pedido, y en su enlace <b>confirma los días</b> planificados y apunta el <b>parte</b> de cada día, que tú validas. En el cuadrante, 🏗⏳ hasta que confirma y 🏗✔ cuando lo ha hecho; el día antes se le recuerda.', ir: '/proyectos.html' },
    { id: 27, fecha: '2026-11-25', si: ['proyectos', 'planificar'], titulo: 'Obras y Clientes', texto: 'Nuevas pantallas en <b>Proyectos › Obras</b> y <b>Proyectos › Clientes</b>. La obra es una dirección que reúne proyectos y tiene una sola fila en el cuadrante; en el proyecto, Cliente y Obra se eligen con un buscador (o «Sin obra»). Los proyectos que ya había se han pasado solos a su obra y su cliente.', ir: '/obras.html' },
    { id: 28, fecha: '2026-11-25', si: ['planificar', 'proyectos'], titulo: 'Gantt', texto: 'Nueva pantalla <b>Planificación › Gantt</b>: el plan por semanas de cada proyecto y sus OTs, con la entrega ⚑, el avance y el <b>riesgo</b> (retrasada, no llega, faltan horas, justo…), y abajo la <b>carga por semana</b> de oficios, áreas, talleres externos y subcontratas.', ir: '/gantt.html' },
    { id: 29, fecha: '2026-11-25', si: ['planificar', 'proyectos'], titulo: 'El tablero ahora es el Cuadrante · Gantt para enviar', texto: 'El <b>tablero</b> pasa a llamarse <b>Cuadrante</b> (Planificación › Cuadrante). En el <b>Gantt</b>, al pulsar una tarea se abre su ventana sin salir (📋 para verla en el cuadrante), y con <b>📄 Exportar</b> sacas el Gantt de un proyecto en <b>PDF o imagen</b> para el cliente, proveedores o pliegos.', ir: '/gantt.html' },
    { id: 30, fecha: '2026-11-25', si: ['planificar'], titulo: 'Planificar una OT de una vez (con deshacer)', texto: 'En el <b>Gantt</b>, <b>🗓</b> en una OT coloca todas sus tareas pendientes desde una fecha, o hacia atrás desde la entrega, respetando dependencias, áreas, jornada y festivos. Sale como propuesta rayada que ajustas arrastrando y confirmas. También puedes <b>arrastrar una OT</b> para moverla entera. Todo se puede <b>deshacer</b> (↶ al momento o desde 🕘).', ir: '/gantt.html' },
    { id: 31, fecha: '2026-11-25', si: ['planificar'], titulo: 'Planificar una partida o el proyecto entero', texto: 'En el <b>Gantt</b>, <b>🗓</b> junto al proyecto (o «🗓 Planificar» en la partida, en Proyectos) coloca de una vez todas las OTs de una <b>partida</b> o del <b>proyecto</b>, con las dependencias entre ellas, y te dice si cada OT llega a su entrega. Además, el menú, los controles y las fechas del Gantt se quedan fijos arriba al bajar.', ir: '/gantt.html' },
    { id: 32, fecha: '2026-11-25', si: ['planificar', 'proyectos'], titulo: 'Flechas de dependencias en el Gantt', texto: 'El <b>Gantt</b> dibuja flechas de cada tarea a la que va «después de», también entre OTs (si una OT está plegada, la flecha sale de su barra). En <b>rojo</b> las que no se respetan. Se activan o quitan con <b>↳ Dependencias</b>.', ir: '/gantt.html' },
    { id: 33, fecha: '2026-11-25', si: ['planificar', 'proyectos'], titulo: 'Dependencias y datos en el Gantt', texto: 'En el <b>Gantt</b> ya puedes <b>unir tareas</b> arrastrando el punto azul del final de una barra, con su <b>espera en horas</b> y una observación; <b>pulsar una flecha</b> para cambiarla, quitarla o mover la tarea detrás. Y elegir qué ver <b>en las barras</b> (personas, área u horas), con una ficha al pasar el ratón.', ir: '/gantt.html' },
    { id: 34, fecha: '2026-11-25', si: ['planificar'], titulo: 'Reorganizar dependencias', texto: 'En el <b>Gantt</b>, si una tarea empieza antes de que acabe su previa, <b>⇉ Reorganizar</b> (en la OT, o al pulsar la flecha roja) la corre lo justo y, <b>en cadena, todo lo que va después</b>, respetando esperas, fines de semana y festivos. Nada se adelanta, se ve antes de hacerlo y se puede deshacer.', ir: '/gantt.html' },
    { id: 35, fecha: '2026-11-25', si: ['planificar'], titulo: 'Falta alguien que sepa…: asignar a otro igualmente', texto: 'En el cuadrante, en el aviso «Necesita alguien que sepa…» → <b>Solucionar</b> salen dos listas: quien <b>la tiene marcada</b> y el resto de operarios (<b>no la tienen marcada</b>), para poder asignar a otro aunque nadie la sepa.', ir: '/' },
    { id: 36, fecha: '2026-11-25', si: ['usuarios'], titulo: 'Roles y permisos más claros', texto: 'En <b>Usuarios › Roles y permisos</b>: lista de roles a la izquierda y, al elegir uno, sus permisos <b>agrupados por áreas</b> (planificación, proyectos, personas, compras, informes, administración) con lo que permite cada uno. «<b>Comparar todos</b>» los enseña en una tabla con los nombres legibles.', ir: '/usuarios.html' },
    { id: 37, fecha: '2026-11-25', si: ['ia', 'usuarios'], titulo: 'IA: pasarela, registro y herramientas de lectura', texto: 'Nueva pantalla <b>Recursos › IA</b>. La IA no toca la base de datos: solo usa <b>14 herramientas de lectura</b> (OTs en riesgo, cuadrante del día, agenda de una persona, quién está libre, pedidos, envíos, incidencias, clientes, materiales…) con <b>tus</b> permisos, y todo queda en el <b>registro</b>. Crea una <b>clave</b> para conectar <b>Claude Code o Antigravity</b> por MCP.', ir: '/ia.html' },
    { id: 38, fecha: '2026-11-25', si: ['usuarios'], titulo: 'IA: clave del proveedor', texto: 'En <b>Recursos › IA › Proveedor de IA</b> se pega la <b>clave de API</b> de Anthropic (Claude), OpenAI o Google (Gemini) para el futuro asistente de la app. Se guarda <b>cifrada</b>, solo se ve «…abcd», «🔌 Probar» comprueba que funciona (sin gastar) y se elige el modelo.', ir: '/ia.html' },
    { id: 39, fecha: '2026-11-25', si: ['ia', 'usuarios'], titulo: '✨ Asistente', texto: 'Nuevo botón <b>✨</b> arriba (o <b>Alt+A</b>) en todas las pantallas: pregúntale en lenguaje normal «¿qué OTs no llegan?», «¿quién está libre mañana para soldar?», «¿qué pedidos faltan por llegar?»… Consulta el sistema <b>con tus permisos</b> y te dice qué ha mirado. <b>Solo consulta</b>, no cambia nada. Tus conversaciones se guardan en 🕘.', ir: '/gantt.html' },
    { id: 40, fecha: '2026-11-26', si: ['ia', 'usuarios'], titulo: '✨ Asistente en el móvil', texto: 'En la app del móvil: <b>Menú › ✨ Asistente</b> (o en Inicio). A pantalla completa y con <b>🎤 para dictar</b> la pregunta. Las conversaciones son las mismas que en el ordenador. Necesita conexión.', ir: '/mi-dia.html' },
    { id: 41, fecha: '2026-11-26', si: ['compras', 'usuarios'], titulo: '📧 Correo entrante con IA', texto: 'Nueva pantalla <b>Compras › Correo entrante</b>. Planéalo se queda conectado a <b>compras@</b> y, en cuanto llega un correo, la IA lo lee (también el <b>PDF</b>): si es una <b>oferta</b> la prepara con sus precios para la petición SOL-… y si es una <b>confirmación de pedido</b>, con su fecha y nº. Tú lo revisas al lado del PDF y <b>confirmas</b>. Lo demás (albaranes, facturas, publicidad) se clasifica y se archiva en carpetas <b>Planéalo/…</b> del buzón.', ir: '/correo.html' },
    { id: 42, fecha: '2026-11-26', si: ['usuarios'], titulo: '⚙ Cuentas de correo en un solo sitio', texto: 'El «Correo de salida» de Compras › Ajustes pasa a <b>Correo entrante › ⚙ Cuentas de correo</b>: cada cuenta puede <b>recibir</b> (la IA lee el correo) y <b>enviar</b>, con la misma contraseña cifrada. La que tenías ya está trasladada como cuenta <b>★ principal</b> (de ella salen pedidos, peticiones de precio y avisos); para que la IA lea compras@, marca «📥 Recibir» en esa cuenta.', ir: '/correo.html?cuentas=1' },
    { id: 43, fecha: '2026-11-26', si: ['compras', 'usuarios'], titulo: '🌐 Ofertas en PDF desde el portal', texto: 'En su enlace de la petición, el proveedor puede adjuntar su presupuesto y pulsar <b>«📎 Enviar solo con mi PDF»</b> sin rellenar los precios (si sube el PDF y no pulsa nada, se coge igual a los 30 min). La IA lo lee y queda en <b>Correo entrante › Por revisar</b> con el sello <b>🌐 Portal</b>: lo revisas al lado del PDF y al confirmar entra en el comparativo. Si luego el proveedor rellena el formulario, manda lo suyo.', ir: '/correo.html' },
    { id: 44, fecha: '2026-11-26', si: ['compras', 'aprobar_compras'], titulo: '💬 Conversación con cada proveedor', texto: 'En cada petición de precio, la tarjeta del proveedor tiene <b>💬 Conversación</b>: todo en orden, lo que le enviamos (petición y recordatorios, con su texto), lo que ha contestado por correo (preguntas, ofertas en el cuerpo o en PDF, con lo que ha entendido la IA) y lo que ha hecho en su enlace (abrirlo, poner precios, subir su PDF). En naranja lo que falta revisar. Se procesan todas las formas de responder: formulario, solo PDF en el portal, correo con el precio en el texto o correo con PDF.', ir: '/compras.html?vista=precios' },
    { id: 45, fecha: '2026-11-26', si: ['compras'], titulo: '🤖 Revisar la oferta desde la petición', texto: 'Cuando un proveedor responde por correo (o sube su PDF al portal) y la IA ya ha leído su oferta, en su tarjeta de la petición sale <b>🤖 Revisar oferta recibida</b>: el cuadro de la oferta ya relleno, con su correo o su PDF al lado. Corriges si hace falta y <b>✔ Confirmar oferta</b>: entra en el comparativo y el correo queda resuelto. También desde la 💬 Conversación. En los correos se oculta el texto citado.', ir: '/compras.html?vista=precios' },
    { id: 46, fecha: '2026-11-26', si: ['compras'], titulo: '📄 PDF rellenados por el proveedor', texto: 'Si el proveedor devuelve nuestra petición en PDF con sus precios escritos encima (con un editor de PDF), la IA ahora lee también lo añadido. Y si alguna respuesta no la ha entendido como oferta, en la 💬 Conversación tienes <b>✎ Apuntar oferta con esto al lado</b>. Para un correo ya leído, «↻ Volver a leer» en Correo entrante.', ir: '/compras.html?vista=precios' },
    { id: 47, fecha: '2026-11-26', si: ['compras', 'aprobar_compras', 'costes'], titulo: '💶 Lista de precios y una IA que aprende', texto: 'Nueva pantalla <b>Compras › Lista de precios</b>: cada precio confirmado (ofertas y pedidos, sin IVA) queda guardado por material y proveedor, con su historial. Al revisar una oferta ves el <b>precio habitual</b> de cada línea y la IA avisa si un precio se sale mucho. Y <b>aprende</b>: lo que corriges al confirmar queda en la ficha del proveedor (<b>🤖 Lo que la IA sabe</b>, con notas que puedes escribir tú) y se le recuerda la próxima vez que lea a ese proveedor.', ir: '/precios.html' },
    { id: 48, fecha: '2026-11-26', si: ['compras', 'aprobar_compras', 'costes', 'escandallo'], titulo: '📏 Unidades y equivalencias en todo el sistema', texto: 'El proveedor puede cotizar en <b>€/kg, €/t o €/barra</b> aunque pidamos barras o metros: en su formulario, en «Apuntar oferta» y en lo que lee la IA se elige la unidad y el sistema lo convierte con el <b>peso por metro</b> y el <b>largo de barra</b> de cada material, calculados de la lista de materiales de los escandallos (1.338 perfiles, tubos, pletinas y chapas). En el comparativo ves «cotizó 1,15 €/kg» y la lista de precios compara todo en €/ml o €/m². Las equivalencias se corrigen en Lista de precios › el material › 📏.', ir: '/precios.html' },
    { id: 49, fecha: '2026-11-26', si: ['compras', 'aprobar_compras', 'logistica'], titulo: '🔖 Referencia de proyecto en peticiones y pedidos', texto: 'Las peticiones de oferta y los pedidos al proveedor (PDF, correo y su enlace) llevan ahora el <b>proyecto</b> en la cabecera y, bajo cada línea, su <b>referencia</b>: proyecto, partida y OT. Se pide al proveedor que la indique en su oferta, albarán y factura, para saber siempre a qué obra va cada material.', ir: '/compras.html' },
    { id: 50, fecha: '2026-11-26', si: ['planificar', 'proyectos'], titulo: '✋ Mover el gantt con la mano', texto: '<b>Arrastra el fondo</b> del gantt para moverte: a los lados cambias de semanas y arriba o abajo recorres las obras. Encima de una barra, mantén <b>Alt</b> (o arrastra con la <b>rueda pulsada</b>) para mover la vista en vez de la barra.', ir: '/gantt.html' },
    { id: 51, fecha: '2026-11-26', si: ['compras', 'logistica', 'aprobar_compras'], titulo: '📞 Todo pedido es un pedido de compra', texto: 'Se acabó marcar «pedido» línea a línea en Material de las partidas. Lo que se pide por teléfono se registra con <b>📞 Ya pedido por teléfono</b>: queda como pedido de compra enviado y, cuando llega su confirmación a <b>compras@</b>, la IA la lee y completa precios, su nº y la fecha (lo revisas en Correo entrante). Logística recibe <b>por pedido</b>, con un albarán, desmarcando lo que no ha llegado. Y un pedido enviado se puede <b>anular</b> en Compras.', ir: '/logistica.html?vista=comprar' },
    { id: 52, fecha: '2026-11-26', si: ['costes'], titulo: '💶 Tarifa de mano de obra y maquinaria', texto: 'Nueva pantalla <b>Informes › Tarifa</b>: pones el <b>precio de venta</b> de cada categoría (Oficial 1ª, 2º…) y de cada tipo de máquina, y ves lo que de verdad cuesta: el coste de la ficha corregido por el <b>rendimiento real</b> de los partes (horas previstas ÷ reales), con el margen. También por persona. Es la base de Presupuestos.', ir: '/tarifa.html' },
    { id: 53, fecha: '2026-11-26', si: ['costes'], titulo: '📐 Presupuestos (fase 1)', texto: 'Nuevo menú <b>Presupuestos</b>: capítulos y partidas con su <b>descripción comercial</b> y su descomposición. Los precios salen solos de la <b>lista de precios</b> (convertidos a la unidad que toca) y de la <b>tarifa</b>, con su estado (real, tarifa, estimado, solicitado). Galvanizado y lacado con los kg y m² calculados de los perfiles. <b>Pedir precio</b> a proveedores y aplicar lo que contestan, margen (GG + beneficio) y <b>PDF</b> resumido o detallado. Llegarán: crear con IA desde texto y adjuntos, Skills de presupuestación y pasar a proyecto.', ir: '/presupuestos.html' },
    { id: 54, fecha: '2026-11-26', si: ['presupuestos', 'costes'], titulo: '🤖 Presupuestos con IA y Skills', texto: 'En <b>Presupuestos › ＋ Nuevo</b> escribe qué hay que presupuestar y adjunta planos, mediciones (Excel) o fotos: la IA prepara el borrador con capítulos, partidas, descripción comercial y descomposición; los precios salen de la lista y la tarifa, y deja sus <b>dudas</b> a la vista. Sigue vuestras <b>🧠 Skills</b> (documentos .md que editáis y que se van afinando). Nuevo rol <b>Comercial</b> con el permiso «presupuestos».', ir: '/presupuestos.html' },
    { id: 55, fecha: '2026-11-26', si: ['presupuestos', 'costes'], titulo: '📨 Peticiones de presupuesto por correo', texto: 'Lo que escriban los clientes a <b>presupuestos@</b> lo lee la IA: si es una petición, crea el presupuesto con el texto y los adjuntos, da de alta al cliente si es nuevo y le contesta con un <b>acuse de recibo</b> (con la referencia PRE-…) pidiendo los datos que falten. Cuando responde, su ficha se completa sola. Comercial recibe un aviso de cada una. La cuenta se configura en <b>Correo entrante › Cuentas de correo › Para qué es: Presupuestos</b>.', ir: '/presupuestos.html' },
    { id: 56, fecha: '2026-11-26', si: ['presupuestos', 'costes'], titulo: '🧠 Skills: importar y elegir solas', texto: 'En <b>Presupuestos › 🧠 Skills</b>, <b>⬆ Importar .zip / .md</b> sube muchas Skills de golpe (las de Antigravity, por ejemplo). Unas se usan <b>siempre</b> y las de producto (barandillas, escaleras, pérgolas…) solo cuando la petición o los adjuntos las nombran: cada una tiene sus palabras clave. En el recuadro de la IA se ve cuáles usó.', ir: '/presupuestos.html' },
    { id: 57, fecha: '2026-11-26', si: ['compras', 'costes', 'presupuestos'], titulo: '≈ Precios estimados de todo el catálogo', texto: 'La <b>Lista de precios</b> ya tiene precio para los ~2.800 materiales de los escandallos: un precio <b>≈ estimado</b> (en gris) calculado por €/kg y peso de cada perfil o chapa, por métrica en la tornillería y por tipo de artículo en el resto. En cuanto llega un precio real (oferta o pedido) manda el real. Presupuestos los usa marcados como «estimado». Filtro «Solo estimados» para ver lo que falta por confirmar.', ir: '/precios.html' },
    { id: 58, fecha: '2026-11-27', titulo: '🎯 Leads desde el móvil', texto: 'En <b>Capturar</b> hay un tipo nuevo: <b>🎯 Lead (posible cliente)</b>. Haz una foto (el cartel de una obra, una tarjeta), adjunta un PDF, Word o Excel, o escribe una nota, y va directo a Comercial. En Android también puedes <b>compartir</b> una foto o un documento desde cualquier app (Galería, WhatsApp, Correo…) eligiendo <b>Planéalo</b>: se abre Capturar con el archivo puesto. Comercial lo ve en <b>Presupuestos › 🎯 Leads</b>, con lo que la IA ha leído (quién, teléfono, obra, qué necesita), y desde ahí prepara el presupuesto.', ir: '/mi-dia.html?vista=capturar' },
    { id: 59, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '📄 PDF de presupuestos con el formato de HAM', texto: 'El PDF del cliente es ahora como los que hacíais con Antigravity: cabecera de HAM, <b>alcance del suministro</b>, ficha del cliente, partidas con su descripción técnica, totales con IVA y <b>condiciones / exclusiones</b> a dos columnas. Hay también un <b>🔒 PDF interno de costes</b> (coste línea a línea con el origen del precio, beneficio y margen). Lo que sale en el PDF se edita en «📄 Lo que sale en el PDF del cliente»; la IA ya lo rellena al preparar el presupuesto.', ir: '/presupuestos.html' },
    { id: 60, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '⚖️ Precios en €/kg (o la unidad que quieras)', texto: 'En cada material del presupuesto, junto al precio hay un desplegable de unidad: escribe <b>€/kg</b>, €/t, €/barra o €/ml y el sistema lo pasa solo a la unidad de la línea con el peso del perfil (debajo ves «= 19,20 €/ml»). Los perfiles estructurales (IPE, HEB, UPN…) se enseñan en €/kg de serie. Funciona también con materiales que no están en el catálogo si el nombre lleva la medida («Perfil HEB 160»). Y lo escrito a mano («Perfil UPN 140», «Varilla redonda Ø12», «Platina 50x8») se enlaza solo con su material del catálogo.', ir: '/presupuestos.html' },
    { id: 61, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '🧱 Materiales siempre de la lista', texto: 'En el presupuesto, cada material se elige de la <b>lista de materiales</b> (escribe y elige); si no está, «＋ Añadir a la lista» lo crea con su peso y un precio estimado. La IA hace lo mismo. La unidad la pone el material (ml en perfiles, m² en chapa) y la IA da los ml; tú solo tocas cantidades y precios (en €/kg si quieres). La pintura suma la superficie de perfiles y chapas sola.', ir: '/presupuestos.html' },
    { id: 62, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '🧠 El presupuestador aprende de tus correcciones', texto: 'Lo que corriges en un presupuesto ya no se pierde: <b>1)</b> los precios que pones a mano pasan a la <b>Lista de precios</b> («Tu precio») y se usan en los siguientes por delante de los estimados; <b>2)</b> si cambias el coste de un oficial o una máquina, te pregunta si lo guardas en la <b>Tarifa</b> (columna «Coste para presupuestar»); <b>3)</b> al marcarlo <b>enviado</b> (o con «🧠 Aprender de este presupuesto») la IA compara lo que propuso con cómo lo dejaste y propone mejoras para las <b>Skills</b>, que aceptas, editas o descartas en 🧠 Skills. Además, la IA mira los presupuestos enviados más parecidos como referencia.', ir: '/presupuestos.html?skills=1' },
    { id: 63, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '🎨 Pintura por componentes (C2…C5)', texto: 'La pintura ya no es una línea en m²: cada componente (imprimación, intermedia, acabado, diluyente) va en <b>litros</b> con su consumo en <b>l/m²</b>, y el sistema lo multiplica por los m² a pintar de la partida (cálculo «l/m² × Σ m² pintura»). Así, al <b>pedir precio</b>, el proveedor recibe los litros de cada producto con su espesor, color y sistema. Nueva Skill <b>Sistemas de pintura (ISO 12944)</b> para importar en 🧠 Skills: qué sistema va en C2, C3, C4 y C5, dúplex sobre galvanizado, cómo calcular el consumo y qué pedir al proveedor.', ir: '/presupuestos.html' },
    { id: 64, fecha: '2026-11-27', si: ['ia', 'usuarios'], titulo: '✨ El asistente ya da de alta clientes', texto: 'Pídele al <b>asistente ✨</b> «dame de alta el cliente…» (con razón social, dirección, CIF…), «cambia el teléfono de…», «añade a Juan como jefe de obra de…» o «crea la obra de…». Comprueba que no exista ya y te enseña una <b>tarjeta con los datos</b>: no se guarda nada hasta que pulsas <b>✔ Confirmar</b> (o ✕ Cancelar). Se hace con tus permisos y queda en el registro de la IA.', ir: '/clientes.html' },
    { id: 65, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '✉ Pedir precio envía el correo', texto: '«✉ Pedir precio» del presupuesto ya <b>envía la petición por correo</b> a cada proveedor (PDF y enlace para responder en la plataforma), sin pasar por Compras. Te dice a quién se ha enviado y quién no tiene correo en su ficha (✉✕). Si quedó alguna petición sin enviar, el mismo diálogo te ofrece «✉ Enviarlas ahora».', ir: '/presupuestos.html' },
    { id: 66, fecha: '2026-11-27', si: ['presupuestos', 'costes', 'aprobar_descuentos'], titulo: '🏷 Descuentos en los presupuestos', texto: 'En la ficha del presupuesto, <b>🏷 Descuento</b>: un % general o «<b>dejarlo en</b> X €» (calcula el % y mantiene ese precio aunque cambien los costes), y el motivo. En cada partida, «Dto. %». Salen en el PDF del cliente (suma de partidas, descuento comercial y base imponible; «Dto.» en la partida). Se ve el <b>beneficio que queda</b> y avisa en rojo si no cubre los gastos generales o se pierde dinero. Por encima del <b>límite</b> (10 % de serie, se cambia ahí mismo) hay que pedir aprobación: Dirección recibe el aviso y aprueba o no; hasta entonces no se puede marcar enviado y el PDF sale como borrador.', ir: '/presupuestos.html' },
    { id: 67, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '📨 Enviar el presupuesto y escribir al cliente', texto: 'En la ficha del presupuesto: <b>✉ Escribir al cliente</b> (la IA redacta la consulta con las dudas y los datos que faltan) y <b>📨 Enviar presupuesto</b> (la IA redacta el correo y va el PDF adjunto). Tú lo revisas, lo cambias si quieres y pulsas Enviar: sale de la cuenta de presupuestos, en el mismo hilo, y lo que conteste el cliente vuelve al presupuesto. Al enviarlo queda «enviado». Además, si te piden presupuesto en otro correo, <b>reenvíalo a info@ escribiendo «presupuestar»</b>: se prepara con los datos del cliente del correo original (no se le contesta; a ti te llega la confirmación).', ir: '/presupuestos.html' },
    { id: 68, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '📏 Hierro de obra: piezas, kg y pintura por m²', texto: 'Para presupuestar perfiles y piezas a medida: una partida por pieza (perfil y largo), con sus <b>kg</b> (largo × peso del perfil) al <b>€/kg</b> de la lista, y la <b>pintura por los m²</b> de cada pieza: pintura (6 m²/l), horas de pintor y de equipo (nuevo cálculo «h/m² × Σ m² pintura» en mano de obra y maquinaria). Con «📏 medidas y kg» en la partida, el PDF del cliente enseña la medida y el peso de cada pieza y el peso total. Nueva Skill «Hierro de obra» para importar en 🧠 Skills.', ir: '/presupuestos.html' },
    { id: 69, fecha: '2026-11-27', si: ['presupuestos', 'costes'], titulo: '⚙ Correos de la casa', texto: 'En Presupuestos › <b>⚙</b> puedes poner los <b>correos o dominios de la casa</b> que reenvían peticiones desde otras cuentas. Cuando uno de ellos reenvía un correo (RV/FW) a la cuenta de presupuestos, se usan <b>solo los datos del correo original</b> (nunca los de quien lo reenvía), aunque no escriba «presupuestar». Ahí también está el límite de descuento sin aprobación.', ir: '/presupuestos.html' },
    { id: 70, fecha: '2026-11-28', si: ['componer'], titulo: '🏗 Compositor de proyectos', texto: 'Nuevo en <b>Proyectos › Compositor</b> (y en un presupuesto aceptado: «🏗 Componer proyecto»): la IA convierte el presupuesto en un <b>borrador de proyecto</b> (partidas, OTs y tareas con horas y desglose, área, capacidades, equipos, herramientas, material del escandallo y dependencias) siguiendo las <b>Skills del compositor</b>. Lo revisas y editas ahí mismo (se guarda solo), lo compruebas y pulsas <b>«Crear el proyecto»</b>: sale la vista previa de la importación de siempre. También desde cero o con un presupuesto externo en PDF. Compara las horas compuestas con las presupuestadas.', ir: '/compositor.html' },
    { id: 71, fecha: '2026-11-28', si: ['componer'], titulo: '🏭 Talleres externos en el compositor', texto: 'En el compositor cada partida dice <b>dónde se fabrica</b>: en nuestro taller o en un <b>taller externo</b> (uno de Proveedores, también de península) y quién pone el material (si lo pone el taller, no pasa a nuestra logística). Cada tarea dice <b>quién la hace</b>: nosotros, el taller externo (en días) o una <b>subcontrata aquí</b> (montador autónomo). Al crear el proyecto quedan como tareas externas de ese proveedor, listas para pedir precio o hacer el pedido con «🏭 Subcontratar…».', ir: '/compositor.html' },
    { id: 72, fecha: '2026-11-29', si: ['compras', 'costes'], titulo: '🧾 Facturas y gastos: el coste real de cada proyecto', texto: 'Nueva pestaña en Compras. Las facturas, albaranes y abonos que llegan a la cuenta de facturas (por ejemplo administracion@: en Correo entrante › Cuentas, «Para qué es: facturas y gastos») o que subes en PDF o foto los lee la IA y los <b>empareja con el pedido</b>: sabe solo a qué proyecto y partida va cada línea. Ves el <b>cuadre pedido ↔ recibido ↔ factura</b>; si se pasa de la tolerancia (1 % o 20 €), Compras decide: aceptar con motivo o <b>reclamar</b> la diferencia. Al aprobar, cuenta en <b>Control de costes</b>, que ahora separa lo pedido, lo recibido y lo facturado.', ir: '/compras.html?vista=costes' },
    { id: 73, fecha: '2026-11-29', titulo: '📄 Escanear albaranes, facturas y tickets', texto: 'En <b>＋ Capturar</b> hay un botón nuevo, <b>«📄 Escanear documento»</b>: fotos de cada página (se recortan al papel y se pasan a blanco y negro para leerlas mejor), dices qué es (albarán, factura, ticket o pedido del proveedor) y va a Compras › Facturas y gastos, también sin cobertura. Si ya estaba cargado, te lo dice. En las <b>compras locales</b>, «Ya lo he comprado» se hace escaneando el albarán: queda enlazado con la compra y su tarea, y lo que no estaba autorizado lo aprueban Operaciones o Compras. Cuando llega la factura del mes de la tienda, se cuadra sola con sus albaranes.', ir: '/mi-dia.html?vista=capturar' },
    { id: 74, fecha: '2026-11-29', si: ['compras', 'logistica'], titulo: '🧩 Un solo artículo por material', texto: 'Cada línea de un albarán o factura se enlaza con el artículo de la lista de materiales de Planéalo (el del pedido, cómo lo llama ese proveedor, o el que encaja por nombre y medidas). Al crear uno nuevo, si ya existe escrito de otra forma («TUBO 40X40X2 GALV.» = «Tubo cuadrado 40×40×2 galvanizado»), se usa ese. Los que ya estuvieran repetidos los detecta el sistema: <b>«🧩 Artículos repetidos»</b> en Lista de precios y en Logística para fusionarlos.', ir: '/precios.html' },
    { id: 75, fecha: '2026-11-29', si: ['certificar', 'costes'], titulo: '📑 Certificaciones de proyecto', texto: 'Nueva pantalla en Proyectos (y botón en cada proyecto). Cada partida se certifica según su <b>criterio</b>: por fases (plantillas para estructura, carpintería o escalera, que avanzan con las tareas terminadas y el material recibido), por medición (ml, m²…), por entrega o por avance real. <b>«＋ Preparar certificación»</b> propone lo que va a origen; quien certifica lo ajusta (con motivo si se aparta), pone las condiciones (quién aprueba, retención, anticipo) y la marca <b>aprobada</b>. Sale el PDF con el formato de HAM. La factura se sigue haciendo en Factusol: aquí se apunta su nº y el cobro. Los modificados y adicionales se añaden como partidas M-01…', ir: '/certificaciones.html' },
    { id: 76, fecha: '2026-11-29', si: ['compras', 'logistica'], titulo: '📦 Categorías de los artículos', texto: 'Cada artículo de la lista de materiales tiene ahora su <b>categoría</b>: materia prima, ferretería y accesorios, consumibles de taller, EPI, <b>repuestos de maquinaria</b> (y de qué máquina), herramientas, oficina y varios. El sistema los ha clasificado solo por su familia y su nombre; lo revisas y cambias (de uno en uno o varios a la vez) en Compras › <b>📦 Artículos y categorías</b>, donde también puedes crear categorías nuevas. En la Lista de precios se filtra por categoría, y en Facturas y gastos un consumible, EPI o repuesto sin pedido ni proyecto se propone como gasto general.', ir: '/precios.html?vista=articulos' },
    { id: 77, fecha: '2026-11-29', si: ['compras', 'costes'], titulo: '🏷 Albaranes a PVP y descuentos en la factura', texto: 'Muchos proveedores valoran el albarán a PVP y el descuento llega en la factura. Ahora el control de costes lo tiene en cuenta: la IA lee el <b>descuento de cada línea</b> y el <b>descuento al pie</b> (comercial, pronto pago…), que se reparte entre las líneas, así el coste imputado y la lista de precios van siempre en <b>neto</b>. Al aprobar una factura de albaranes, Planéalo aprende cuánto rebaja ese proveedor de albarán a factura y valora con ese <b>descuento habitual</b> sus albaranes siguientes hasta que llega la factura (se ve «PVP … · −30 % (habitual)»). Se puede fijar a mano con ✎ en el documento.', ir: '/compras.html?vista=costes' },
    { id: 78, fecha: '2026-11-29', si: ['presupuestos', 'costes'], titulo: '📜 Cláusulas y ✍ aceptación con firma del cliente', texto: 'Los presupuestos llevan ahora <b>cláusulas</b> (pago, plazos, garantía, modificaciones, propiedad del material…). Salen de una <b>biblioteca</b> que edita Administración/Dirección (📜 Cláusulas › ⚙ Biblioteca, con versiones), y en cada presupuesto se pueden cambiar para ese cliente o añadir una <b>cláusula especial</b>. Al enviar el presupuesto por correo va un <b>enlace</b>: el cliente lo revisa, recibe un código en su correo y lo <b>acepta con su firma</b> (o lo rechaza con un motivo). El presupuesto pasa solo a aceptado, os llega un aviso y queda el justificante con la firma, las cláusulas aceptadas y la huella del PDF.', ir: '/presupuestos.html' },
    { id: 79, fecha: '2026-11-29', si: ['contabilidad', 'costes', 'compras'], titulo: '🧮 Cuentas contables y centros de coste', texto: 'Cada gasto lleva ahora su <b>cuenta contable</b> (la de Contasol: 601, 622, 628…) y su <b>centro de coste</b>: un proyecto, un <b>vehículo</b>, una <b>máquina</b>, una <b>obra interna</b> o la <b>estructura</b> (taller, oficina…). En Facturas y gastos se proponen solos: el gasoil va a la furgoneta por la matrícula, el repuesto a su máquina, los consumibles al taller, y la cuenta por el artículo, el concepto o el proveedor. Los mantenimientos, reparaciones y obras internas se planifican como proyectos internos y sus horas cuentan en su centro. Todo se ve en Informes › <b>🧮 Centros de coste y cuentas</b>, donde también está el plan de cuentas y las categorías. En proveedores y clientes, su subcuenta de Contasol.', ir: '/contabilidad.html' },
    { id: 80, fecha: '2026-11-29', titulo: '🧭 Menú nuevo y ⚙ Ajustes', texto: 'El menú sigue ahora la vida de un proyecto: <b>Comercial → Proyectos → Planificación → Compras → Administración → Recursos</b>. Lo económico está junto en <b>Administración</b> (Facturas y gastos, Certificaciones y cobros, Control de costes, Centros de coste, Informes de horas). Y el <b>⚙</b> de arriba reúne toda la configuración de la aplicación.', ir: '/ajustes.html' },
    { id: 81, fecha: '2026-11-29', titulo: '📱 La app del móvil, reorganizada', texto: 'Abajo, cuatro botones: <b>🏠 Hoy</b> (arriba lo que te espera, por urgencia: aprobar, recibir, justificantes…; cada tarjeta te lleva directo), <b>🧰 Gestionar</b> si tu rol supervisa (o <b>📅 Mi mes</b>), <b>＋</b> para una foto, una incidencia, escanear o una compra local, y <b>👤 Yo</b> con lo tuyo (vacaciones, perfil, PIN, avisos, ayuda y salir). <b>📥 Recibir</b> junta pedidos y envíos. El <b>✨ Asistente</b> está fijo arriba. La tablet del taller sigue igual: PIN y Mi día.', ir: '/mi-dia.html' },
    { id: 82, fecha: '2026-11-29', si: ['proyectos', 'escandallo', 'mi_dia', 'planificar'], titulo: '📐 Planos en las OT y en el móvil', texto: 'Oficina técnica sube los PDF en la ficha de la OT (varios a la vez; un nº de plano que ya existe entra como revisión nueva, con «qué cambia»). Los operarios los ven en Mi día con <b>📐 Planos</b> en cada trabajo, a pantalla completa y sin cobertura; si cambia una revisión les avisa el móvil y hay que abrirla antes de marcar «Hecho». En la OT se ve quién la ha visto.', ir: '/proyectos.html' },
    { id: 83, fecha: '2026-11-29', si: ['logistica', 'compras', 'escandallo', 'planificar', 'mi_dia'], titulo: '📦 Inventario con lotes y etiquetas QR', texto: 'Nuevo <b>Compras › 📦 Inventario</b>. Lo que se recibe de los pedidos entra solo como <b>lote</b> en Recepción, reservado para su proyecto; Logística le pone la colada y el certificado 3.1, lo ubica e imprime la etiqueta QR. En el móvil, <b>🔍</b> arriba lee la etiqueta: <b>usar en mi trabajo</b> (y apartar un retal con su propia etiqueta), mover, o en una ubicación «Traer aquí» escaneando varios seguidos. Mínimos para ferretería y consumibles, y en «Revisar stock» se ve lo que ya hay en el inventario.', ir: '/inventario.html' },
    { id: 84, fecha: '2026-11-30', si: ['logistica', 'compras', 'escandallo', 'planificar', 'proyectos', 'mi_dia'], titulo: '🔩 Piezas con trazabilidad y dossier EN 1090', texto: 'En <b>Inventario › Piezas y entregas</b>: cada marca del plano es una pieza con su etiqueta QR. En el móvil, al escanearla: <b>Cortada</b> (de qué lote y colada sale), <b>Soldada</b> (quién y WPS), <b>Tratada</b> y, en obra, <b>Montada</b>. Las piezas van a obra con un <b>albarán de entrega</b> que se prepara escaneando lo que se carga (🧰 Gestionar › Entregas a obra) y firma quien lo recibe. Y el <b>dossier de trazabilidad EN 1090</b> en PDF, con los certificados 3.1.', ir: '/inventario.html?vista=piezas' },
    { id: 85, fecha: '2026-11-30', si: ['compras', 'logistica', 'escandallo', 'usuarios'], titulo: '📏 Unidades de medida fijas', texto: 'La unidad ya no se escribe: se <b>elige de una lista</b> en el escandallo, en las líneas de pedido y en las entradas de inventario. Lo escrito hasta ahora se ha pasado a la unidad que corresponde («Metros» → ml, «uds» → ud). La lista se cuida en <b>⚙ Ajustes › Compras › Unidades de medida</b>: dar de alta, cambiar nombre y sinónimos, o quitar (si está en uso se desactiva).', ir: '/unidades.html' },
    { id: 86, fecha: '2026-11-30', si: ['logistica', 'compras', 'escandallo', 'planificar'], titulo: '✂ El material sale solo del inventario al terminar la tarea', texto: 'Cuando una tarea queda <b>hecha</b> (en el parte, en Mi día o en la OT), el material asignado a esa tarea se descuenta del inventario: primero lo recibido para esa partida y, si no, el lote libre de ese artículo. Si había <b>varios lotes</b> posibles, en <b>📦 Inventario</b> sale arriba «¿de qué lote salió?» para elegirlo (o «No salió del almacén»). Lo que ya se descontó escaneando la etiqueta no se cuenta dos veces, y si la tarea se vuelve a abrir, se devuelve solo.', ir: '/inventario.html' },
    { id: 87, fecha: '2026-11-30', si: ['proyectos', 'escandallo'], titulo: '🟦 Documento de Onshape desde el proyecto', texto: 'En la ficha del proyecto, en <b>📐 Documentos del proyecto</b>, el botón <b>🟦 Crear su documento en Onshape</b> crea el documento «código · nombre» en la carpeta <b>cliente › obra</b> (dentro de la carpeta de proyectos) y lo abre. Después queda el enlace «abrir el documento del proyecto» en el proyecto y en sus OT. La conexión se configura en ⚙ Ajustes › Planos y Onshape.' },
    { id: 88, fecha: '2026-11-30', si: ['pedir_compras_locales', 'autorizar_compras_locales', 'compras'], titulo: '🛒 Compra local ya hecha: escanear el albarán', texto: 'En <b>🛒 Compra local</b>, elige la tienda y la tarea y pulsa <b>📄 Ya lo he comprado: escanear el albarán</b>. La compra queda guardada para esa tarea (su OT y su proyecto) con el albarán, que pasa a Facturas y gastos. Si quien compra no autoriza compras, lo del albarán lo aprueban después Operaciones o Compras (con aviso).' },
    { id: 89, fecha: '2026-11-30', si: ['logistica', 'compras', 'planificar', 'costes'], titulo: '🧾 Albarán → lote → OT: trazabilidad y coste del material de almacén', texto: 'Al <b>aprobar un albarán</b> en Facturas y gastos, cada línea de material queda unida a su lote (desde el lote se abre el albarán). Lo que se compra <b>para el almacén</b> (sin OT; materia prima y ferretería se proponen a «Almacén y logística») entra como lote libre en Recepción con su precio. En la ficha del lote, <b>📌 Reservar para una OT</b> todo o una parte (la parte se separa con su propio código y etiqueta), también desde el móvil, y <b>↩ Liberar</b>. Cuando una OT lo usa, su coste pasa al Control de costes de la OT al precio del lote. La materia prima de una compra local crea su lote ya usado en la tarea.', ir: '/inventario.html' },
    { id: 90, fecha: '2026-11-30', si: ['proyectos', 'escandallo', 'presupuestos', 'costes'], titulo: '💶 Presupuesto de un proyecto hecho antes', texto: 'Si Oficina técnica empieza un proyecto sin presupuesto, en la ficha del proyecto, <b>💶 Presupuesto</b>: <b>🔗 Vincular un presupuesto</b> hecho después (cada partida del presupuesto a la partida del proyecto que toca, a una nueva o «no se ejecuta»; varias a una se suman) o <b>📐 Presupuestar este proyecto</b> (crea el presupuesto con su escandallo, sus horas y los trabajos de fuera, ya vinculado). La partida toma la venta y el coste presupuestado para Control de costes y Certificaciones, y avisa de las horas y el material que se alejan.' },
    { id: 91, fecha: '2026-11-30', si: ['logistica', 'compras', 'planificar', 'mi_dia'], titulo: '🔍 El material se escanea al usarlo', texto: 'El material ya no sale solo del inventario al terminar la tarea: <b>se escanea su etiqueta al usarlo</b> (en Mi día, «🔍 Escanear lo que uso»). Los tornillos y lo que va en cajones se cogen escaneando el <b>QR del cajón</b> y poniendo cuántas (también en kg u otra unidad equivalente). Si es de otra OT no deja; si no es de tu trabajo, pide confirmarlo. Al marcar «Hecho» con material sin escanear sale un <b>aviso en rojo</b> para escanearlo o decir «usado sin escanear» / «no lo he usado» (⚙ Ajustes › Inventario). Lo no escaneado queda «por confirmar» para Logística. Lo reservado para una OT que sobra al terminarla <b>se libera solo</b>. Logística tiene <b>📦 Cargar stock</b> en el móvil y en Inventario sale lo que está <b>💶 sin precio</b>, para ponerlo o pedírselo a los proveedores.', ir: '/inventario.html' },
    { id: 92, fecha: '2026-11-30', si: ['usuarios'], titulo: '🧹 Reiniciar datos', texto: 'En <b>⚙ Ajustes › Reiniciar datos</b> se vacía lo de las pruebas por bloques (proyectos, compras, facturas, presupuestos, inventario, capturas e historial; correo y ausencias si se marcan) y se conserva lo demás: áreas, recursos, catálogo, lista de precios, proveedores, clientes, obras, tarifa, cuentas, plantillas y usuarios. Primero «Ver qué se borraría», después escribir REINICIAR. Antes de borrar se guarda una copia que se puede restaurar. Si se conserva el correo, la IA vuelve a leer las peticiones de presupuesto (sin volver a contestar a los clientes).', ir: '/reinicio.html' },
    { id: 93, fecha: '2026-12-01', si: ['pedir_compras_locales', 'autorizar_compras_locales', 'compras'], titulo: '🛒 Compra local: para una tarea, una OT o un centro de coste', texto: 'En «¿Para qué es?» hay un solo buscador: salen tus trabajos, las OTs abiertas con sus tareas y los <b>centros de coste</b> (furgonetas, máquinas, taller, oficina…). Escribe para filtrar y elige; «Cambiar» si te equivocas. Lo que va a un centro de coste no va a ningún proyecto.' },
    { id: 94, fecha: '2026-12-01', si: ['usuarios'], titulo: '🛟 Copias de seguridad en Google Drive', texto: 'En <b>⚙ Ajustes › 🛟 Copias de seguridad</b>: cada noche y antes de cada actualización se copian la base de datos y los archivos, <b>cifrados</b> con una contraseña que solo sabéis vosotros, a una carpeta de Google Drive. Guarda la contraseña también fuera de Planéalo: sin ella las copias no se abren. Si una copia falla, te llega un aviso.' },
    { id: 95, fecha: '2026-12-01', si: ['usuarios'], titulo: '🔌 API para conectar otros programas', texto: 'En <b>⚙ Ajustes › 🔌 Integraciones</b> se crean claves para que Contasol/Factusol, Excel, Power BI u otra web lean datos de Planéalo (proyectos, horas, facturas, certificaciones…) o metan algunos (clientes, proveedores, precios, nº de factura y cobro). Una clave por programa, solo con lo que necesite; se ve cada llamada y se revoca al momento. Las normas de uso están en el manual de integración.' },
    { id: 96, fecha: '2026-12-01', si: ['usuarios'], titulo: '♻ Recuperar desde una copia', texto: 'En <b>⚙ Ajustes › 🛟 Copias › ♻ Recuperar desde una copia</b> se abre una copia aparte (de Drive, del servidor o subiéndola) sin tocar nada, y se elige qué traer: un proyecto con todo lo suyo, un cliente, una factura o áreas enteras. Planéalo dice qué más hace falta traer, enseña las diferencias para que decidas, recupera también sus planos y fotos, hace una copia antes y se puede deshacer.' },
    { id: 97, fecha: '2026-12-01', titulo: '↔ Paneles con el ancho que tú quieras', texto: 'En todas las pantallas con paneles uno al lado del otro (Presupuestos, Clientes, Obras, Compras, Facturas y gastos, Correo, Incidencias, Compositor, Usuarios, Contabilidad…) hay una raya entre ellos: <b>arrástrala</b> para dar más sitio a la lista o al detalle. Cada pantalla recuerda el ancho en tu navegador; <b>doble clic</b> en la raya lo devuelve al normal. Con el teclado: ← →.' },
    { id: 98, fecha: '2026-12-01', si: ['compras', 'logistica', 'escandallo', 'presupuestos', 'costes'], titulo: '📒 Tarifas de proveedor (Rationalstock)', texto: 'Nuevo <b>Compras › 📒 Tarifas de proveedor</b>: Planéalo lee de noche, poco a poco, todas las referencias y precios de la web de Rationalstock (y vuelve cada semana, guardando los cambios de precio). Busca lo que necesitas, <b>vincúlalo</b> con nuestro artículo o <b>créalo</b>: su precio pasa a la lista de precios con nuestro descuento, y sus albaranes se reconocen por la referencia.' },
    { id: 99, fecha: '2026-12-01', si: ['compras', 'logistica', 'escandallo', 'presupuestos', 'mi_dia'], titulo: '📷 Fotos de los artículos y precio al momento', texto: 'Los artículos tienen <b>foto</b>: la de Rationalstock llega sola al vincularlo, y en <b>Artículos</b> se puede poner o cambiar a mano (📷). Sale en el escandallo, en el presupuesto y en Mi día (pulsa para verla grande). Y al añadir al escandallo o al presupuesto un material de la tarifa de un proveedor, Planéalo <b>mira su web en ese momento</b> para tener el precio al día.' },
    { id: 100, fecha: '2026-12-01', si: ['compras', 'logistica'], titulo: '📂 Tarifas: añadir por grupos y unificar artículos de distintos proveedores', texto: 'En <b>Tarifas de proveedor</b>, «📂 Añadir a nuestra lista por grupos…» enseña las familias y grupos de la tarifa: marcas los que usáis y se añaden de una vez (lo que ya tengáis se vincula, sin duplicar). Si los <b>seguís</b>, lo nuevo que salga en esos grupos se añade solo. En <b>Artículos</b>, «🏷 proveedores» muestra quién vende cada artículo, su referencia y su último precio, con el más barato marcado. «Artículos repetidos» propone unir los que tienen la <b>misma ficha técnica</b> (tipo, norma, métrica, largo, calidad y acabado) aunque cada proveedor los llame distinto. Y ya se pueden leer <b>webs de otros proveedores</b> que publiquen sus productos con datos estructurados.' },
    { id: 101, fecha: '2026-12-01', si: ['compras', 'logistica'], titulo: '🗂 Subcategorías de artículos', texto: 'Las categorías de los artículos pueden tener <b>subcategorías</b> (p. ej. Ferretería › Aire comprimido y engrase). Lo que viene de una tarifa de proveedor entra solo en la subcategoría de su grupo, dentro de Ferretería (o de Herramientas, EPI o Consumibles si es de eso). Al pulsar una categoría salen sus subcategorías; en «⚙ Categorías» se crean, se mueven («Dentro de») y heredan la cuenta y el centro de su categoría.' },
    { id: 102, fecha: '2026-12-01', si: ['compras', 'logistica', 'presupuestos'], titulo: '📒 Tarifas desde un CSV o un Excel', texto: 'Una tarifa de proveedor ya no tiene que leerse de su web: en <b>Tarifas de proveedor</b> podéis crear una «Lista en un archivo» y subir un <b>CSV o un Excel</b> con una fila por referencia. Reconoce las columnas por su nombre (referencia, descripción, serie, unidad, precio…) y lo que no reconoce lo guarda como medidas. El precio puede ir <b>por metro, por m², por kg o por unidad</b>: un perfil entra en la lista en ml, con su precio por metro. En «⚙ Cómo lee» se elige además la <b>categoría</b> en la que entran sus artículos.' },
    { id: 103, fecha: '2026-12-01', si: ['compras', 'proyectos', 'presupuestos'], titulo: '🔎 Rellenar la ficha de una empresa sola', texto: 'En la ficha de un <b>proveedor</b> (Compras › Proveedores) y de un <b>cliente</b> (Comercial › Clientes) hay un botón <b>«🔎 Buscar datos»</b>: con el CIF o con el nombre busca en internet la razón social, el CIF, la dirección fiscal, el teléfono, el correo y la web, comprueba la letra del NIF y pregunta a <b>VIES</b> si está de alta en el registro intracomunitario. <b>No guarda nada solo</b>: enseña cada dato al lado de lo que ya hay y tú marcas lo que quieres aplicar; lo que pisaría algo escrito sale en naranja y desmarcado. Queda apuntado de dónde sale cada dato.' },
    {
      id: 104,
      fecha: '2026-12-01',
      titulo: 'Las fichas de cliente y de proveedor guardan ya todos los datos que encuentra «Buscar datos»',
      texto: `Antes «🔎 Buscar datos» encontraba el código postal, la localidad, la provincia, la web, el CNAE, la actividad,
la fecha de constitución y la situación de la empresa, pero la casilla salía en gris porque la ficha no tenía dónde guardarlos.
Ahora sí: código postal, localidad, provincia y web son campos normales de la ficha, y los datos registrales (CNAE, actividad,
constitución y situación) se enseñan en una línea debajo.
Además, la IA estaba contestando de memoria en vez de buscar, y se inventaba las páginas de las que decía haber sacado los datos.
Ahora se le exige buscar, se guarda qué ha buscado y qué páginas ha abierto de verdad, y si no consta ninguna búsqueda sale un aviso
en rojo, todo va desmarcado y no se enseña ninguna fuente.`,
    },
    {
      id: 105,
      fecha: '2026-12-01',
      titulo: '⏱ Rendimientos reales: el compositor y el presupuestador ya estiman con lo que pasó de verdad',
      texto: `Hasta ahora las horas de cada tarea salían de los rendimientos que escribimos a mano en las Skills. Ahora Planéalo
los <b>mide</b>: de cada tarea terminada que vino del compositor compara lo previsto (concepto × cantidad × rendimiento) con las
horas reales de los partes, y saca el rendimiento de verdad de cada concepto: cortar un perfil, soldar un nudo, montar un metro.
La IA lo recibe al componer y al presupuestar, y le tiene prioridad sobre la Skill.
La pantalla nueva está en <b>Comercial › ⏱ Rendimientos reales</b>: qué se estimó, qué costó, el desvío, cuánto se separan las
muestras entre sí y las tareas concretas de las que sale cada número. Donde hay menos de 3 tareas se avisa de que son pocas.`,
    },
    {
      id: 106,
      fecha: '2026-12-01',
      titulo: '🧾 El albarán que fotografía Logística ya entra solo, y el abono cierra su reclamación',
      texto: `Tres cosas del control de costes:
<b>1) Albarán desde la recepción.</b> Cuando Logística recibe un pedido y adjunta la foto o el PDF del albarán, ese albarán
se convierte en documento de coste <b>ya emparejado con su pedido</b>, con el proveedor y el nº de albarán puestos. Antes había
que reenviarlo por correo o subirlo a mano.
<b>2) Abonos.</b> Un abono busca qué factura rectifica y, si esa factura se reclamó, hereda la reclamación: al aprobar el abono,
la incidencia del proveedor <b>se resuelve sola</b> con el importe abonado y la factura queda «abonada». En la ficha del abono hay
un desplegable para cambiar a qué factura corresponde, con las reclamadas primero.
<b>3) Repartir una línea.</b> En «¿A dónde va?» hay un botón <b>➗ Repartir entre varias</b>: una entrega o un alquiler que va a dos
o tres partidas se reparte con el importe de cada una (o en blanco, a partes iguales).`,
    },
    {
      id: 107,
      fecha: '2026-12-01',
      titulo: '💶 Qué vale el almacén, y margen por centro de coste',
      texto: `<b>Valoración del almacén</b> (Inventario › 💶 Valoración): qué vale lo que hay, artículo a artículo. El precio sale de
<b>su lote</b> (lo que costó de verdad), del <b>precio medio ponderado</b> de las entradas de ese artículo o, si no hay compras, de la
lista de precios; siempre se dice de dónde. Lo que no tiene precio no suma y sale marcado para que se le ponga.
Esto corrige también el coste de los proyectos: el material de almacén sin precio de lote se valoraba al precio de HOY de la lista,
que no es lo que costó. Ahora va primero la media de lo que hemos pagado de verdad.
<b>Margen por centro de coste</b> (Informes › 🧮 Centros de coste): el informe llevaba solo costes, así que no había con qué
compararlos. Ahora cada centro trae los <b>ingresos certificados</b> de su proyecto, lo cobrado y el <b>margen</b> en euros y en %.`,
    },
    {
      id: 108,
      fecha: '2026-12-01',
      titulo: '🔒 Cerrar un proyecto: las cifras dejan de moverse',
      texto: `Un proyecto terminado ya se puede <b>cerrar</b> desde Control de costes. Antes de hacerlo se enseña <b>qué queda
colgando</b>: tareas sin terminar, pedidos sin recibir o documentos de coste sin aprobar lo impiden (se puede forzar, pero
diciendo por qué), y los albaranes sin factura, las certificaciones en borrador y lo aprobado sin cobrar solo avisan.
Al cerrarlo se guardan el PVP, el coste real, la previsión y el margen tal como están ese día, y a partir de ahí la pantalla
enseña eso en vez de un cálculo que sigue cambiando. Si luego llega una factura y el número se mueve, se avisa; se puede
<b>reabrir</b> y vuelve a calcularse solo. Sin esto no hay histórico fiable del que aprender para presupuestar.`,
    },
    {
      id: 109,
      fecha: '2026-12-01',
      titulo: '☰ El menú, reorganizado: Compras ya no lo mezcla todo',
      texto: `Compras tenía diez entradas y mezclaba tres oficios distintos: comprar, almacén y los datos de artículos y precios.
Ahora hay un grupo <b>Materiales</b> (material de las partidas, 📦 inventario, artículos y categorías, lista de precios y tarifas de
proveedor), que es <i>qué material usamos y qué cuesta</i>, y <b>Compras</b> se queda con <i>a quién se lo compramos y qué le pedimos</i>
(pedidos, compras locales, proveedores, transportes y correo entrante).
Además, cada pantalla sale una sola vez: «Certificaciones y cobros» era la misma pantalla que «Certificaciones», así que los cobros
son ahora una pestaña dentro. Y <b>Mi día</b> pasa a ser un botón junto a tu nombre, porque es la app del operario y no una pantalla
de oficina. Ninguna dirección ha cambiado: los enlaces que tengas guardados siguen valiendo.
<b>Correo entrante</b> está en Comercial, porque por ahí entra todo lo que llega de fuera y no solo lo de compras, y
«Tarifa de mano de obra y maquinaria» se llama ahora simplemente <b>Tarifas</b>.
Y se han separado los iconos que se confundían: el carro 🛒 es solo «Pedidos de compra»; lo que hace falta pedir es 📝,
lo pedido y a la espera ⏳, la compra en la ferretería 🛍 y el catálogo de artículos 🗂.`,
    },
    {
      id: 110,
      fecha: '2026-12-02',
      titulo: '💶 Precios: todo lo que se presupuesta, en una sola pantalla',
      texto: `La lista de precios y la tarifa de mano de obra y maquinaria eran dos pantallas distintas, y lo que no se compra
con factura (galvanizado, lacado, portes) no estaba en ninguna de las dos: vivía escrito dentro de una Skill, donde nadie lo ve
caducar. Ahora hay <b>una sola pantalla con cinco pestañas</b>: 📦 Materiales · 👷 Mano de obra · 🏗 Maquinaria · 🪜 Auxiliares ·
🛡 Subcontratas. No son cinco cualesquiera: son <b>los cinco tipos de línea de un presupuesto</b>, así que lo que ves en una
pestaña es justo lo que se puede presupuestar de ese tipo.
Cada categoría tiene ahora su <b>clase</b>, que decide en qué pestaña cae; las subcategorías heredan la del padre.
Y hay un botón <b>＋ Precio a mano</b> para lo que no llega con factura: queda con su fecha, su categoría y su nota, y cualquier
precio real que llegue después lo sustituye.
La dirección antigua de la tarifa sigue funcionando: lleva a la pestaña de mano de obra.`,
    },
    {
      id: 111,
      fecha: '2026-12-02',
      titulo: '💬 Ya se puede contestar a un cliente desde Planéalo, y la bandeja deja de vaciarse sola',
      texto: `<b>Lo primero: tu bandeja de correo.</b> Planéalo nunca borra un correo, pero lo movía a una subcarpeta
<b>Planéalo/…</b> del propio buzón en cuanto la IA lo clasificaba, y por eso parecía que desaparecían. Las dos cuentas pasan a
«al revisar»: el correo <b>se queda en la bandeja</b> y solo se mueve cuando alguien lo da por hecho aquí. Las cuentas nuevas
nacen ya así. Lo que se movió antes sigue en esas subcarpetas.
<b>Y lo segundo: responder.</b> En Correo entrante hay un botón <b>✉ Responder</b>. Pulsas «🤖 Escribir borrador» y la IA redacta
la respuesta con toda la conversación delante (puedes decirle qué quieres: «pídele las medidas del hueco y una foto»); tú la
cambias y la envías. <b>Nunca se envía sola.</b> Sale de la misma cuenta por la que entró y dentro del hilo, así la contestación
del cliente vuelve aquí.
Debajo de cada correo sale ahora la <b>💬 Conversación</b>: lo recibido y lo enviado del mismo hilo, en orden. En el presupuesto
también, con aviso de si estamos esperando la respuesta del cliente y desde cuándo.`,
    },
    {
      id: 112,
      fecha: '2026-12-02',
      si: ['presupuestos', 'costes'],
      titulo: '🧾 El IVA del presupuesto ya no es siempre el 21 %, y el PDF del cliente se parece más a lo que vende',
      texto: `<b>Lo importante: el IVA.</b> Hasta hoy el PDF del cliente ponía <b>siempre 21 %</b>, aunque el proyecto certificara a otro
tipo. En la ficha del presupuesto hay ahora un desplegable <b>IVA</b> con los tres casos de la casa: <b>21 %</b> general,
<b>10 %</b> de obras de renovación y reparación en vivienda (art. 91.Uno.2.10.º LIVA) y <b>0 %</b> con inversión del sujeto pasivo
(art. 84.Uno.2.º f, ejecución de obra para promotor o contratista). El 10 % solo se sostiene si el material que aportamos
<b>no pasa del 40 %</b> de la base imponible: el sistema lo calcula de las líneas de material y <b>avisa en naranja</b> cuando se pasa.
Al vincular el presupuesto a un proyecto, ese IVA baja a sus certificaciones.
<b>Y el PDF.</b> Arriba sale el <b>logo</b> de la empresa y su lema (se suben en Compras › Ajustes › Datos de la empresa). La ficha
del cliente lleva ahora también <b>contacto, plazo estimado, forma de pago e impuestos</b>, y lo que esté vacío no sale. Hay un
bloque nuevo <b>«Por qué recomendamos esta solución»</b> que escribe la IA (material y acabado elegidos por el ambiente, qué
problema evita, qué hay que coordinar con la obra) y que puedes editar en «📄 Lo que sale en el PDF del cliente». Las
<b>cláusulas empiezan en su propia página</b>, así la primera queda entera para lo comercial.`,
      ir: '/presupuestos.html',
    },
    {
      id: 113,
      fecha: '2026-12-02',
      si: ['presupuestos', 'costes'],
      titulo: '📎 Las fotos y los planos del cliente, dentro del presupuesto',
      texto: `En «📄 Lo que sale en el PDF del cliente» hay un botón <b>📎 Fotos y planos en el PDF…</b>: marcas cuáles de los
adjuntos del presupuesto quieres enseñar, les pones un <b>pie</b> («Terraza actual · barandilla de obra a sustituir») y salen
debajo de la ficha, bajo «Imágenes de referencia»: una a lo ancho si es la única, o dos por fila, hasta seis.
Valen las fotos <b>JPG y PNG</b> y también los <b>planos en PDF</b>: de un PDF se dibuja la página que elijas, así que un
alzado o un detalle se puede enseñar sin convertirlo a imagen. Un .webp, un .heic o un Excel no se pueden dibujar y salen
en gris, sin casilla. <b>No se marca nada solo</b>: eres tú quien decide qué ve el cliente.`,
      ir: '/presupuestos.html',
    },
    {
      id: 114,
      fecha: '2026-12-02',
      si: ['presupuestos', 'costes'],
      titulo: '⚖ Un presupuesto con opciones: que el cliente elija en vez de decir sí o no',
      texto: `Un presupuesto ya no tiene por qué tener <b>un</b> precio. En la ficha, <b>⚖ Opciones del presupuesto</b>:
<b>Alternativas</b> excluyentes (acero galvanizado <i>o</i> aluminio lacado): el cliente elige una, y se puede marcar cuál
<b>recomendamos</b>. <b>Suplementos opcionales</b> (un pasamanos de madera, unas ventanas): se suman a la que elija.
Las partidas que no van en ninguna opción son la <b>base</b> y van siempre.
En el PDF sale un <b>bloque por opción</b> con sus partidas y su porqué, y el <b>resumen comparativo</b> con la base, el IVA
y el total de cada combinación, como en los presupuestos que hacíais a mano.
Y en el <b>enlace de aceptación</b>, el cliente <b>elige</b>: marca la solución y los suplementos, ve el total cambiar y firma
eso. Queda guardado qué eligió, sale en el justificante, y el <b>proyecto se crea solo con esas partidas</b>: lo de la
alternativa descartada no pasa al escandallo ni al taller.
El descuento «dejarlo en X €» se calcula ahora sobre la opción recomendada y se aplica como <b>porcentaje</b> a todas, para
que el total que firma el cliente sea exactamente el de la tabla.`,
      ir: '/presupuestos.html',
    },
    {
      id: 115,
      fecha: '2026-12-02',
      si: ['presupuestos', 'costes'],
      titulo: '✨ La descripción comercial, escrita desde la propia descomposición',
      texto: `En cada partida, debajo de la descripción comercial: <b>✨ Redactar con la IA desde la descomposición</b>.
Escribe la descripción con lo que de verdad hay en las líneas (cada material con su medida y su calidad, el tratamiento, el
sistema de pintura con su norma, el montaje), los <b>kg y m²</b> calculados de los perfiles y vuestras <b>Skills</b>. Sale una
frase de qué es y después una línea por elemento (bastidor, relleno, uniones, acabado, qué incluye), que es como las escribíais
a mano. Puedes darle indicaciones («di que el RAL lo elige el cliente»). <b>Se enseña para que la revises</b>: no se guarda
hasta que tú lo dices.
Lo importante: <b>no se inventa marcas, series ni certificados</b>. Lo que no pueda respaldar con la descomposición, el
catálogo o las Skills lo deja como «• <b>A confirmar:</b> …» en vez de ponerlo como si fuera seguro. Y nunca mete precios ni
horas: la descomposición sigue siendo interna.
Al crear un presupuesto con IA, las descripciones salen ya con esa estructura y cada partida con un <b>código con significado</b>
(BAR-ESC-110, ZAN-UPN200) en vez de 1.01; en las alternativas, el código lleva su letra (1.01-A, 1.02-B).`,
      ir: '/presupuestos.html',
    },
    {
      id: 116,
      fecha: '2026-12-02',
      si: ['capturar', 'presupuestos'],
      titulo: '📏 Acotar una foto: una cota encima y te ahorras el croquis',
      texto: `En <b>Capturar</b>, debajo de cada foto, hay un botón <b>📏 Acotar</b>. Se abre la foto a pantalla completa y
pones encima:
<b>Cotas</b> (arrastras el dedo de un lado a otro de lo que quieras acotar y escribes la medida),
<b>flechas</b> para señalar algo y <b>notas</b> de texto, en cuatro colores, con deshacer.
También está en el presupuesto: en «📄 Lo que sale en el PDF del cliente» › «📎 Fotos y planos en el PDF…», cada foto tiene
su <b>📏 Acotar</b>, y la acotada pasa a ser la que sale en el PDF (la original se queda guardada por si acaso).
<b>Importante, para que nadie se confunda:</b> la medida <b>la escribes tú</b> (la del flexómetro o la del láser). El sistema
solo la coloca donde digas: <b>no la calcula</b>, ni hay escala ni calibración. Una foto tiene perspectiva, así que una medida
deducida de ella sería mentira, y preferimos no decirla. Es para no tener que dibujar el croquis, no para sustituir un plano.
La foto se sube <b>ya con las cotas puestas</b>, así que entra igual en la bandeja, en el presupuesto y en el PDF del cliente, y
<b>funciona sin cobertura</b>: se envía sola cuando vuelve la señal.`,
      ir: '/capturar.html',
    },
    {
      id: 117,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '⚖ La IA propone ella sola las alternativas',
      texto: `Al crear un presupuesto con IA, si lo que pide el cliente admite dos soluciones, ahora las <b>propone</b>:
monta las <b>alternativas</b> («Aluminio RPT lacado marino» o «PVC foliado verde»), marca cuál recomienda y escribe por qué con
criterio técnico, y añade los <b>suplementos</b> de lo que el cliente ha preguntado «a ver cuánto cuesta». Lo común a las dos
soluciones se queda en la <b>base</b>; en cada alternativa van solo las partidas que cambian. Tú las revisas, las cambias o las
quitas como cualquier otra cosa del borrador.
Tiene freno a propósito: <b>como mucho dos alternativas y dos suplementos</b>, y la instrucción es clara en que
<b>si el trabajo no las admite de verdad, no se las invente</b> — un presupuesto con alternativas falsas confunde al cliente y
hace perder tiempo a producción. Si propone una opción y luego no le pone partidas, el sistema <b>la quita y te lo dice</b>; y si
una partida dice ir en una opción que no existe, la deja en la base avisando.
De paso, los códigos con significado (DEM-RET-MAD, PTA-ALU-3H) ya <b>caben en una línea</b> en el PDF.`,
      ir: '/presupuestos.html',
    },
    {
      id: 118,
      fecha: '2026-12-02',
      si: ['capturar', 'presupuestos'],
      titulo: '🔍 Acotar: zoom en la foto y el móvil apaisado',
      texto: `Dos cosas que pedía la práctica:
<b>Zoom.</b> Con <b>dos dedos</b> haces zoom y mueves la foto, como en cualquier app de fotos, para colocar la cota justo donde
toca. En el ordenador, con la <b>rueda del ratón</b>. Y en la barra hay <b>− / ＋ / Entera</b> con el porcentaje. Las cotas se
dibujan del tamaño que tendrían sin zoom, así que el zoom es una <b>lupa</b> para afinar y no se te come la pantalla; lo que se
guarda sale al tamaño de la foto, como siempre.
<b>Apaisado.</b> Si giras el teléfono, la barra de herramientas <b>se va al lado derecho</b> en vez de comerse la poca altura
que queda. Para acotar algo ancho (una barandilla de 6 m, un hueco de puerta) se ve mucho mejor así.`,
      ir: '/capturar.html',
    },
    {
      id: 119,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '📎 Adjuntos del expediente, y las opciones solo si se piden',
      texto: `<b>Adjuntos.</b> Debajo del recuadro de la IA, en cada presupuesto, hay ahora una fila
<b>«Adjuntos del expediente»</b>: ves todo lo que lleva, lo abres, lo quitas, y <b>añades más</b> con «＋ Añadir archivos» o
arrastrándolos encima. Sirve para lo que no vino con el correo: los planos que el cliente mandó por un enlace de descarga, la
carta de compromiso de una licitación, una foto de la visita. <b>Añadirlos aquí no rehace el presupuesto</b>: solo los guarda en
el expediente. Si quieres que la IA los lea, «🤖 Rehacer con IA…».
<b>Opciones.</b> La IA ya no propone alternativas por su cuenta: <b>solo si se piden</b>, en el correo del cliente («en aluminio
o en PVC», «precio con y sin…», «mándeme las dos opciones») o en el texto de la petición. Si le parece que hay una solución
mejor, lo dice en «Por qué recomendamos esta solución», que es donde va, y no monta una alternativa que nadie ha pedido.`,
      ir: '/presupuestos.html',
    },
    {
      id: 120,
      fecha: '2026-12-02',
      si: ['presupuestos', 'compras'],
      titulo: '🏷 Dos marcas: HAM y ALUFAC, cada una con su logo',
      texto: `Los <b>logos de HAM y de ALUFAC</b> ya están dentro del sistema, sacados de vuestras webs y pasados a PNG
(el PDF no sabe dibujar un SVG).
En <b>Compras › Ajustes</b> hay un apartado <b>«Marcas de la casa»</b>: la empresa es la misma —razón social, CIF, dirección y
teléfono— y lo que cambia según la marca es el <b>nombre, el lema, el correo, la web y el logo</b>. Puedes cambiar cualquiera
de esos datos y marcar cuál es <b>la de serie</b>.
En cada presupuesto, al lado del IVA, hay un desplegable <b>Marca</b>: eliges con cuál sale. Afecta a la cabecera del
<b>PDF del cliente</b>, al PDF interno, al <b>justificante de aceptación</b> y a la firma de los correos que se le mandan.
Así un trabajo de cerrajería sale como HAM y uno de carpintería de aluminio como ALUFAC, sin tocar nada más.`,
      ir: '/compras.html?vista=ajustes',
    },
    {
      id: 121,
      fecha: '2026-12-02',
      si: ['presupuestos', 'compras'],
      titulo: '📥 Enlaces de planos y zips, y el aviso de IA en el acuse',
      texto: `<b>El acuse automático dice que es automático.</b> El correo que el sistema contesta solo al registrar una
petición lleva ahora al pie: «Este correo lo ha generado automáticamente nuestro sistema con inteligencia artificial, al
registrar su solicitud. Si responde, le leerá una persona.»
<b>Los enlaces de descarga ya no se pierden.</b> Cuando el cliente manda los planos por <b>SwissTransfer, WeTransfer, MEGA,
Dropbox, Drive o OneDrive</b> porque no caben en el correo, el enlace sale en un botón arriba de los adjuntos del expediente, en
vez de quedar enterrado entre veinte líneas de texto legal.
<b>Y el zip se abre solo.</b> Bajas el zip, lo sueltas en los adjuntos del expediente y el sistema <b>saca los archivos de
dentro</b> y los deja uno a uno (hasta 40 archivos y 150 MB), saltándose la basura de Mac. El zip se queda también, por si algo
se ha saltado. Cada archivo se queda con <b>su carpeta en el nombre</b> —«CERRAJERIA · 01.pdf», «ESTRUCTURA · 01.pdf»—, así un
zip de 40 planos sigue siendo navegable y dos «01.pdf» de carpetas distintas no se pisan. Después, «🤖 Rehacer con IA…» y ya lee
los planos: si no caben los 40, lee primero <b>las mediciones y los planos de conjunto</b>, no el primer detalle que salga.
Lo que <b>no</b> hace es bajarlos solo: SwissTransfer y WeTransfer rechazan a quien no es un navegador de verdad, y no vamos a
hacerles creer que lo somos. Hay un paso tuyo: abrir y soltar.`,
      ir: '/presupuestos.html',
    },
    {
      id: 122,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '✏️ La descomposición, editable del todo (y un aviso cuando no cuadra)',
      texto: `<b>Los cuatro números de cada línea se pueden escribir.</b> La cantidad por unidad de partida, el <b>total</b>, el precio
y el <b>importe</b>: pones 4.425,95 kg en el total y el sistema saca la cantidad por unidad; pones 18.000 € de importe y saca el
precio. Antes solo se podía escribir la cantidad por unidad, que es como nadie mide en obra.
<b>Y la unidad de la línea también.</b> En un material de la lista, «Ud» es ahora un desplegable con <b>las unidades de ese
material</b> (kg, ml, barra, m²…): al cambiarla, la cantidad y el precio se pasan a la nueva, así el dinero no se mueve por
detrás. A una unidad que no sea suya no deja: te dice que falta su peso o su medida en la ficha.
<b>El aviso que faltaba.</b> Si una partida se mide en kg y una línea de material pesa <b>más que la partida entera</b>, sale en
rojo: «14,41 kg de material por cada kg de partida». Eso es una unidad mal puesta —ml donde iban kg— y son <b>14 veces el
dinero</b>. Un tubo no puede pesar catorce veces lo que pesa la estructura de la que forma parte.
<b>Lo que corriges queda anotado.</b> Cada vez que cambias a mano una unidad, una cantidad, un material o la medición, el sistema
lo apunta en el expediente (qué partida, qué campo, antes y después) y lo ves junto a «🧠 Aprender de este presupuesto». Así el
aprendizaje ya no tiene que adivinar en qué se equivocó la IA: lee la corrección y propone la regla para las Skills.`,
      ir: '/presupuestos.html',
    },
    {
      id: 123,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '📐 De qué plano sale cada partida, con la página delante',
      texto: `Cuando la IA prepara un presupuesto con planos, ahora dice <b>de qué archivo y de qué página</b> ha sacado cada
partida. En la ficha de la partida sale un botón con el nombre del plano y, al pasar por encima, <b>se ve esa página</b> sin
abrir nada: con 40 planos en el expediente, nadie va a abrir el PDF para comprobar una cota, y por eso no se comprobaba.
También enseña la cota o la fila que dice haber usado («alzado A-A, hueco 3,10 × 2,20»), y en la lista de partidas queda la
marca, así se ve de un vistazo qué partidas vienen de un plano y cuáles se las ha sacado de la cabeza.
<b>Con una advertencia que va en serio:</b> la página la dice la IA, no la comprueba nadie, y se puede equivocar. Justo por eso
se enseña la miniatura y no solo el número: un plano o una página equivocados se ven al instante. Si está mal, «✎ Corregir»
deja elegir el archivo y la página a mano —con la página grande delante mientras eliges— y «✕ Quitar» lo deja sin origen. En
una partida hecha a mano también se puede apuntar de dónde sale.
Si el archivo que nombra la IA no está en el expediente, se queda <b>sin origen</b> en vez de señalar otro parecido: mejor nada
que un plano equivocado.`,
      ir: '/presupuestos.html',
    },
    {
      id: 124,
      fecha: '2026-12-02',
      si: ['presupuestos', 'compras'],
      titulo: '📦 El precio se pide en barras y chapas, no en metros',
      texto: `Un proveedor de acero no vende 818 ml de tubo: vende <b>137 barras de 6 ml</b>. Hasta ahora la petición salía
con la medición tal cual y la traducción la hacía él, decidiendo de paso qué pasaba con los sobrantes. Ahora la hacemos
nosotros: en el PDF de la petición, en la plataforma donde contesta y en Compras sale «<b>10 barras de 6 ml</b>
(55,2 ml necesarios)», las dos cosas, porque la cantidad necesaria es la que la explica.
<b>Y se ve antes de mandarla.</b> El cuadro de «✉ Pedir precio» tiene una columna «Se le pedirá» con lo que va a salir, y
cuando el sistema <b>no sabe</b> el largo de las barras de ese material, lo dice ahí en vez de callarse y mandarlo en metros.
<b>De dónde sale la regla.</b> De lo que ya sabía cada artículo: 1.253 materiales dicen que se venden en barra y 125 en
chapa, y el formato de la chapa sale de su propio nombre («1250×2500» son 3,125 m²). Lo que hay que poner a mano es donde
el sistema se equivocaba: calculaba <b>6 ml para todas las barras</b>, aluminio incluido, cuando el estándar de aluminio es
6,5. Eso ya no es artículo a artículo: en <b>⚙ Categorías de los artículos › «Cómo se pide»</b> se define por familia —
barras y su largo, formatos de chapa, mínimo, múltiplo, merma y qué pasa con el sobrante— y los artículos lo heredan.
<b>Lo que ya no se puede mandar:</b> una petición con cantidad 0. Era el «Galvanizado en caliente · 0 kg» que salía cuatro
veces en la misma petición, de partidas medidas en ud que no tienen kg calculados. También avisa, sin frenar, de una línea
medida en ud que parece ir en ml o m², y de un material que no está en la lista.
Todavía <b>no</b> hace dos cosas: el sobrante aún no cambia el coste del escandallo (el retal no entra en el almacén), y el
pedido de verdad sigue saliendo como hasta ahora. Van después.`,
      ir: '/presupuestos.html',
    },
    {
      id: 125,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '🔴 Una línea sin precio ya no vale 0 € en silencio',
      texto: `Era el fallo que hacía que los presupuestos no cuadraran, y no se veía: <b>una línea sin precio sumaba 0 €</b>.
El presupuesto salía completo, con su material y sus horas, y más barato de lo que es. En un presupuesto de prueba eran
<b>956 € de 1.995 €: estaba un 48 % barato</b> por una sola línea.
Tres cosas cambian:
<b>1. Se ve.</b> El precio que falta sale en rojo en la línea y pone «sin precio»; la partida avisa «⚠ 2 sin precio»; y el
recuadro de arriba a la derecha deja de decir «Pendiente» para decir <b>«Sin precio · 2 líneas · suman 0 € al coste»</b>. Al
enviar el presupuesto, si quedan líneas sin precio, hay que confirmarlo sabiendo que el margen que ves no es el real.
<b>2. Se tapa solo lo que ya se sabía.</b> Al abrir un presupuesto en preparación, las líneas <b>sin</b> precio vuelven a
preguntar a la lista (solo esas: no se toca ningún precio que ya tenga). La mayoría de los agujeros eran de esto: el
presupuesto se quedaba con el «no hay precio» del día que se generó y nadie volvía a preguntar, aunque el precio estuviera
en la lista desde hacía semanas.
<b>3. Si la lista no lo tiene, se estima con los parecidos.</b> Con los materiales de <b>su misma forma y su misma clase</b>
(UPN con UPN, inox con inox) que sí tienen precio, por €/kg, que es como se compra el metal. Queda marcado como estimado y
dice con cuántos se ha estimado y entre qué precios. Se compara por forma y no por familia a propósito: por familia, un
UPN 200 salía a 2,70 €/kg (mediana de 573 artículos, de un tornillo a una viga) cuando el acero estructural ronda 1,2.
Si no hay ni eso, la línea se queda en rojo. Mejor un agujero que se ve que un número inventado.
<b>Y ahora la línea dice dónde se arregla.</b> El caso real: «Oficial 1ª soldador» estaba dado de alta en la tarifa, activo,
y <b>sin €/h</b>; sus horas sumaban 0 € en todos los presupuestos. Ahora la propia línea lo dice: «está en la tarifa sin coste
por h: ponlo en Recursos › Tarifa». Lo mismo con un material sin precio en la lista.`,
      ir: '/presupuestos.html',
    },
    {
      id: 126,
      fecha: '2026-12-02',
      si: ['presupuestos'],
      titulo: '📐 Despiece: las piezas de la partida, y la medición sale de ellas',
      texto: `Una partida de estructura se mide en <b>kg</b>, se fabrica por <b>piezas</b> y se compra en <b>barras</b>. Las tres cosas son
verdad a la vez, y hasta ahora solo había sitio para una: por eso salía «1 ml por kg», que no significa nada, y un IPE 200
podía valer 122.000 € en vez de 1.500.
<b>Ahora la partida tiene despiece</b>, igual que el estado de mediciones del proyecto: <b>perfil · uds · longitud → kg</b>, con
sus grupos («Forjados», «Lucernario», «Cuelgue ascensores») y su línea de <b>recortes y despuntes</b> en porcentaje, que es como
lo mide el arquitecto en vez de esconderlo en el precio.
<b>El peso no se teclea</b>: sale del perfil (12,9 kg/ml del IPE 140, 78,5 kg/m² de la chapa de 10). Solo se escribe a mano
cuando el proyecto da el kilo y no las medidas, que es lo que pasa con las chapas de los nudos.
<b>Y la medición de la partida pasa a ser la suma del despiece</b> cuando se mide en kg: deja de poderse teclear, se cambia
una pieza y se recalcula sola. Probado con el CAP_05 de un proyecto real: <b>1.365,585 kg contra los 1.365,59 kg del estado de
mediciones</b>, con las piezas (1.187,47) y la merma (178,12) coincidiendo exactas.
Con eso, la composición se queda limpia: <b>1 kg de acero por kg</b> de partida, las horas por kg y la pintura por los m² que
salen del propio despiece. Y la partida se puede contrastar con el mercado, que para perfiles laminados va de 2,9 a 4,3 €/kg
colocada.
Lo que todavía no hace: la IA aún no lee el estado de mediciones del PDF para rellenar el despiece (hay que meterlo a mano o
pegarlo), y el pedido todavía no tira de las longitudes del despiece. Van a continuación.`,
      ir: '/presupuestos.html',
    },
    {
      id: 127,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '🆕 Presupuestos v2: el módulo nuevo, de cero',
      texto: `Está en <b>Comercial › Presupuestos v2</b>, <b>al lado del de siempre</b>: los presupuestos de ahora siguen donde
estaban y no se toca ninguno. Es el módulo empezado de cero, con el modelo de Presto y Arquímedes y <b>cuatro piezas, nada
más</b>:
<b>1 · Banco de conceptos.</b> Los productos compuestos de la casa (módulo de barandilla, galvanizado, puerta tipo…): se
componen una vez y se usan en todos los presupuestos. Un compuesto puede llevar otro dentro. Los materiales siguen siendo tu
lista de precios y la mano de obra tu tarifa: no se duplica nada.
<b>2 · Capítulos y partidas.</b> <b>3 · Mediciones</b>: comentario · uds × largo × ancho × alto (y kg para estructura). <b>4 ·
Descomposición</b>: concepto · rendimiento · precio.
<b>Tres números ya no se teclean nunca</b>, y salen en verde: la <b>medición</b> (suma de las mediciones), el <b>precio
unitario</b> (suma de la descomposición) y el <b>importe</b>. Era por donde se escapaban los descuadres.
<b>Un compuesto entra como tú quieras:</b> <b>▸ cerrado</b>, una línea ligada al banco que se actualiza si el banco cambia; o
<b>▾ abierto</b>, desplegado dentro de la partida para editarlo línea a línea — y entonces se copia, así que ese presupuesto
ya es dueño de su versión. Y cualquier partida que compongas se guarda en el banco con un botón.
<b>Sin IA, a propósito.</b> Primero se compone a mano y se llena el banco; la IA vendrá después, y su trabajo será elegir el
compuesto y medir, no recomponer cada vez.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 128,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '📥 Plantillas de producto en el banco, y auxiliares y subcontratas en la descomposición',
      texto: `En <b>Presupuestos v2 › Banco de conceptos</b> hay un botón <b>«📥 Importar plantillas»</b> que carga un archivo con
borradores de producto. El primero trae ocho: barandilla de escalera y de terraza, reja de ventana, puerta de paso, escalera
recta, galvanizado, pintura y estructura de perfiles laminados. Se importan, <b>se adaptan y se aprueban</b>: cada uno dice en
sus notas de dónde salen sus números. La barandilla no es inventada: sale de <b>las 15 ya compuestas</b> en los presupuestos,
consolidadas en una. No pisa nada de lo que ya haya en el banco, y lo que no encuentra en la lista o en la tarifa lo deja
marcado. <b>El contenido de las plantillas va en el archivo, no en el programa</b>: es la forma de componer de la casa y sus
costes, igual que las Skills.
<b>Y en la descomposición ya se pueden meter auxiliares y subcontratas.</b> Escribe lo que sea en el buscador y, si no está en
la lista ni en la tarifa ni en el banco, te ofrece añadirlo a mano: <b>➕ como auxiliar</b> (grúa, plataforma, andamio,
herramienta especial) o <b>➕ como subcontrata</b> (galvanizado, lacado, transporte). Con su unidad y su precio.
<b>Un apunte de lo que verás al traerlas:</b> casi todas salen con dos líneas en rojo, «sin precio». No es un fallo de la
plantilla, es que faltan dos datos tuyos: <b>«Oficial 1ª soldador» está en la tarifa sin €/h</b> y <b>el electrodo no tiene
precio en la lista</b>. Rellena esos dos y ocho plantillas se arreglan de golpe.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 129,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '⚖️ El peso en kg, en toda la descomposición',
      texto: `En cerrajería el peso no es un dato más: <b>es lo que se galvaniza, lo que se transporta y con lo que se
contrasta el precio</b>, porque el acero se compra por kilo aunque se mida en metros. Ahora sale en todas partes y <b>no se
teclea nunca</b>: lo calcula el sistema con la geometría del propio material (2,36 kg/ml de un tubo 40×40×2, 78,5 kg/m² de
una chapa de 10).
Lo verás en una <b>columna «Kg»</b> en la descomposición, en el total de la partida y del compuesto, en la ficha
(«Peso · 104,08 kg · 9,09 kg por ml»), en la lista del banco y hasta en el buscador de conceptos, al lado del precio.
<b>Para qué sirve de verdad:</b> una barandilla de escalera pesa <b>9,09 kg por metro</b>. Si la línea de galvanizado dice
1 kg/ml, ahora se ve al lado que no cuadra. Eso es exactamente lo que llevaba años pasando: el galvanizado se cobraba por una
novena parte del peso.
Y en el banco ya se puede <b>duplicar</b> un compuesto (⧉) para hacer una variante sin tocar el original, y <b>borrarlo</b>
(✕) si no se está usando en ninguna línea.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 130,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '📚 El banco por familias, y el precio que pones a mano sube a la lista',
      texto: `Dos cosas en el <b>banco de conceptos</b>. La primera: ya se <b>agrupa por familias</b> —Barandillas,
Escaleras, Puertas y portones, Rejas y cerramientos, Estructura de obra, Acabados y tratamientos, Varios—, así que
se encuentra lo que buscas sin leer la lista entera. Al crear un compuesto o al guardarlo en el banco te pregunta
en cuál va, y en su ficha se puede cambiar.
La segunda es más de fondo: <b>si corriges a mano el precio de un material, ese precio sube a la lista de precios</b>
y vale para todos los presupuestos, no solo para el que estabas tocando. Antes lo arreglabas en una plantilla y al
día siguiente el presupuesto nuevo volvía a salir con el precio viejo. Queda anotado como <b>«manual»</b> con la nota
de dónde salió, y manda sobre la estimación automática.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 131,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '🏗️ El presupuesto ya sabe de qué cliente y de qué obra es',
      texto: `Hasta ahora la obra era <b>un texto suelto</b> que no apuntaba a ninguna parte y el cliente no se podía
elegir. Ahora en la cabecera del presupuesto hay <b>Cliente</b> y <b>Obra</b>, y son <b>las fichas de verdad del
sistema</b>, las mismas de Proyectos › Clientes y Proyectos › Obras: se buscan escribiendo (el cliente por nombre o
CIF, la obra por nombre o dirección) y debajo del nombre se ve el CIF, la dirección y la localidad. El nombre es un
enlace a su ficha.
Si el cliente o la obra <b>todavía no existen</b>, se dan de alta ahí mismo con «➕ Nueva» sin salir del presupuesto:
pide lo imprescindible (nombre y CIF; dirección y localidad) y el resto de la ficha se termina luego en su pantalla.
También se puede elegir <b>a qué contacto del cliente</b> va dirigido, de los que ya tiene su ficha.
<b>Para qué sirve:</b> es el enganche que faltaba. De aquí salen los datos del PDF para el cliente, el correo de
envío y, cuando se acepte, el paso a proyecto. Los presupuestos que ya tenían escrito el nombre de una obra se han
enganchado solos a su ficha cuando el nombre coincidía.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 132,
      fecha: '2026-12-03',
      si: ['presupuestos'],
      titulo: '🧱 El sistema ya entiende «AISI 316» y sabe cuántos kilos trae una bobina',
      texto: `Tres arreglos de fontanería que quitan de en medio muchos precios en rojo.
<b>El inox se nombra de dos maneras y ahora las dos valen.</b> En la lista está como «INOX 316L» y en los
proyectos y los PDF se escribe «AISI 316». Hasta hoy el sistema solo reconocía la primera y calculaba el peso
del inox con la densidad del acero normal; ahora entiende las dos y usa 8,0 kg/dm³ para el 316.
<b>Los envases dicen lo que llevan dentro y antes nadie los leía.</b> El hilo de soldadura se compra por
bobinas de 15 kg y las composiciones lo gastan en kilos: esa línea se quedaba siempre sin precio aunque el
nombre del artículo dijera «bobina 15 kg». Ahora lo lee solo y convierte (45 €/bobina → 3 €/kg). Vale igual
para botes, sacos, garrafas, latas, cajas y rollos que digan su contenido.
<b>Al importar plantillas, las que ya estaban se pueden reemplazar.</b> Antes se saltaban y te quedabas con la
versión vieja. Ahora te pregunta, te enseña cuáles chocan y, si dices que sí, las actualiza <b>conservando su
ficha</b>: los presupuestos que ya las usaban recogen la versión nueva.
Y se han dado de alta en la lista el <b>acero Corten</b> (chapa de 6 y 10 mm, tubo 80×40×3 y su hilo de
soldadura), la pletina 100×4, la chapa inox 316L de 8 mm y el tirador escamoteable.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 133,
      fecha: '2026-12-04',
      si: ['presupuestos'],
      titulo: '🛠 La mano de obra es categoría + capacidad, y sigue a la tarifa',
      texto: `En los presupuestos nuevos, una línea de mano de obra ya no es un nombre suelto como «Oficial 1ª
soldador», que aquí no existe. Es <b>una categoría de la tarifa</b> —Oficial, Ayudante, Encargado, Jefe— más
<b>la capacidad que pide el trabajo</b>, la misma de Recursos › Capacidades: «Soldadura TIG», «Montaje de
barandillas y escaleras», «Pintura con pistola»…
<b>El €/h sale de la categoría y va en vivo.</b> Si cambias la tarifa del Oficial, cambian el banco y todos los
presupuestos que no tengan ese precio puesto a mano. Debajo de cada línea se ve de qué tarifa sale y cuándo se
tocó por última vez; y si alguien le puso un precio a mano que ya no coincide con la tarifa de hoy, lo avisa con
un botón para volver a seguirla.
<b>La capacidad dice quién puede hacerlo.</b> Si nadie de la plantilla la tiene validada, la línea lo avisa: o
se forma a alguien o ese trabajo hay que subcontratarlo. Y es lo que pasará a las tareas cuando el presupuesto se
convierta en proyecto, para que el cuadrante sepa que ahí hace falta un soldador de TIG.
<b>Al importar plantillas</b> ahora se ve antes cada concepto del archivo y a qué se va a enganchar, y se puede
<b>cambiar por uno que ya exista, dar de alta uno nuevo o dejarlo sin precio</b>. Para la mano de obra se elige la
categoría y la capacidad; por defecto la capacidad se deduce línea a línea (la soldadura de una barandilla de inox
es TIG, la de una de acero MIG/MAG; el montaje según sea barandilla, estructura o cerramiento) y se enseña qué va
a salir antes de importar.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 134,
      fecha: '2026-12-04',
      si: ['presupuestos'],
      titulo: '🎨 El acabado va dentro del producto, y se cambia de C3 a C5 sin tocar nada más',
      texto: `En el banco un compuesto ya puede <b>llevar dentro otro compuesto</b>: la barandilla lleva dentro su
imprimación y su sistema de pintura, o su galvanizado. Así no hace falta una barandilla por cada acabado.
<b>La cantidad del acabado sale sola.</b> Al importar, los m² a pintar y los kg a galvanizar se calculan de los
propios perfiles de la barandilla, <b>sin la merma</b>, porque se pinta y se galvaniza la pieza y no los recortes.
<b>Y se cambia con un desplegable.</b> Debajo de cada compuesto que va dentro aparece «cambiar por», con los de su
misma familia: pasas la pintura de C3 a C5 (o a galvanizado) y la cantidad se queda como estaba.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 135,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '💶 Margen por tipo de concepto, sobre coste, y editable partida a partida',
      texto: `Los presupuestos nuevos ya no llevan «gastos generales + beneficio» a todo por igual. Cada cosa lleva
su margen <b>sobre lo que cuesta</b>:
<b>Material grande 30 %</b> (perfiles, tubos, chapas, vidrio, paneles, aluminio…) · <b>Tornillería y pequeño
material 50 %</b> (anclajes, herrajes, pinturas, soldadura, consumibles…) · <b>Mano de obra 50 %</b> ·
<b>Subcontratas y auxiliares 40 %</b> (galvanizado, lacado, grúa, transporte…), que se mueve entre 30 y 50.
Los cuatro se cambian en la cabecera del presupuesto. Y en cada partida hay un bloque <b>Margen</b> con lo que
cuesta y lo que se vende de cada tipo: <b>escribe otro porcentaje y cambia solo en esa partida</b>; vacío, usa
el del presupuesto. Arriba se ve el margen total sobre coste y sobre venta.
Los presupuestos que ya existían siguen con su GG + BI hasta que pulses «Pasar a margen por tipo».`,
      ir: '/presupuestos2.html',
    },
    {
      id: 136,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '🔩 Componer por piezas: cambia el material de una pieza o de toda la partida',
      texto: `La descomposición ahora habla de <b>piezas</b>: cada línea dice qué papel hace (Pasamanos, Montante,
Barrotillo, Placa base…), en una etiqueta azul que puedes escribir. El material puede cambiar; la pieza no.
<b>⇄ en cada material</b>: cambia esa pieza por otro perfil de la lista <b>conservando su cantidad</b> y su nota.
Pasamanos de 40×40 a 50×50 y listo.
<b>⇆ Pasar a…</b> (abajo de la partida, y en cada compuesto del banco): toda la partida a acero S235, galvanizado,
inox 304 o inox 316. Cambia cada pieza por la misma medida en ese material, el hilo MAG por varilla TIG, la
soldadura MIG por TIG y el acabado (el 304 se imprima y se pinta, el 316 se pule, el inox no se galvaniza).
<b>Antes te enseña la lista</b> de lo que va a cambiar y lo que no tiene equivalente. Las cantidades no cambian.
<b>El acabado se calcula solo</b> de las piezas que haya: si cambias el pasamanos a uno más grande, suben los m²
a pintar o los kg a galvanizar (aparece en azul con «auto»). Si escribes un número, pasa a fijo.
Y un arreglo: al añadir un concepto desde el buscador se guardaba su precio como si lo hubieras puesto a mano,
y la línea dejaba de seguir a la lista. Ya no, y las líneas afectadas se han corregido solas.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 137,
      fecha: '2026-12-07',
      si: ['presupuestos', 'compras'],
      titulo: '🥄 La gama completa de inox en la lista de artículos',
      texto: `Entran <b>475 artículos de acero inoxidable</b>, en <b>304 y 316L</b>, con la gama habitual de un
almacén de inox: tubo cuadrado de 10×10 a 150×150, tubo rectangular hasta 250×100, tubo redondo de Ø6 a Ø168,3,
<b>ángulo</b> igual y desigual, <b>perfil U</b> (30×15 a 200×100), <b>perfil T</b>, pletina de 10×2 a 300×8,
redondo, cuadrado y <b>hexagonal</b> macizos. Cada uno con su peso por metro calculado y un precio estimado de
partida (inox 304 ≈ 3,4 €/kg, 316 ≈ 4 €/kg) hasta que llegue uno real.
Con esto, «Pasar a… inox 316» ya encuentra pieza para casi todo (antes la pletina 100×8 no existía en 316L).`,
      ir: '/precios.html',
    },
    {
      id: 138,
      fecha: '2026-12-07',
      si: ['presupuestos', 'compras'],
      titulo: '🥄 Chapa de inox: frío, caliente, perforada, lagrimada y de color',
      texto: `Entran <b>323 chapas de inoxidable</b> en <b>304 y 316L</b>: laminada en frío <b>2B</b> de 0,5 a 8 mm,
<b>satinada</b>, <b>BA brillante</b> y <b>acabado espejo</b>; <b>laminada en caliente</b> de 3 a 50 mm (plates);
<b>lagrimada</b> de 3 a 8 mm; <b>perforada</b> R3 T5, R5 T8, R8 T12, R10 T15 y cuadrada; y <b>de color</b> o
<b>texturizada</b> «según muestra» (el acabado se pone en la nota). Formatos 1000×2000, 1250×2500, 1500×3000 y
2000×4000. Cada una con sus m² y kg por chapa y un precio estimado hasta que llegue uno real.`,
      ir: '/precios.html',
    },
    {
      id: 139,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '💶 El precio en la unidad que te lo dan, y el material en el texto',
      texto: `En la descomposición de una partida, al lado del precio de cada material hay un selector <b>€/ml · €/kg ·
€/barra · €/chapa…</b>: escribe el precio tal como te lo da el proveedor (5,20 €/kg) y el sistema lo pasa solo a la
unidad de la línea (debajo se ve «= 32,99 €/ml»). A la lista de precios va en la unidad base del material, así que
<b>vale para todos los presupuestos</b>, lo usen por metro, por kilo o por barra.
Y al cambiar de material con <b>«Pasar a…»</b>, el nombre de la partida, el texto para el cliente y el del compuesto
cambian también el material («acero galvanizado» → «acero inoxidable AISI 316L»); el resto del texto no se toca.
Si cambias piezas a mano con ⇄ y el texto ya no cuadra, sale un aviso con el botón para corregirlo.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 140,
      fecha: '2026-12-07',
      si: ['usuarios'],
      titulo: '🛟 Copias: 15 días y una por mes, y la pantalla vuelve a verse',
      texto: `La pantalla de <b>⚙ Ajustes › 🛟 Copias</b> se había quedado en blanco: arreglado.
Y las copias ocupan menos en Drive: se guardan las de <b>los últimos 15 días</b> (una por día) y, de los
<b>12 meses</b> anteriores, <b>una por mes</b>. Los archivos (fotos, planos, PDF) van en incremental: una copia
<b>completa al mes</b> y cada noche solo lo nuevo. Las de cada versión instalada, solo las 5 últimas.`,
      ir: '/copias.html',
    },
    {
      id: 141,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '📐 Plantillas con medidas: cambias la altura y se recalcula',
      texto: `Las plantillas del banco pueden tener <b>medidas</b> (altura, separación de montantes, de barrotes, nº de
cables…) con su valor de serie, y sus líneas una <b>fórmula</b> en vez de un número: en la cantidad escribe
<code>=altura / sep_montantes</code> (vale + − × ÷, paréntesis y arriba()). La fórmula es la medida neta y la merma
se suma sola.
En la partida, debajo del compuesto salen sus <b>medidas</b>: cambia la altura a 0,90 y se recalculan los
montantes, los barrotes y el precio, esté el compuesto cerrado o abierto. Vacío = el valor de serie. Un número
escrito a mano en una línea manda sobre su fórmula, y «↺ fórmula» la recupera.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 142,
      fecha: '2026-12-07',
      si: ['presupuestos', 'ia'],
      titulo: '🤖 Presupuestos v2 preparados para los agentes, y su historial',
      texto: `Los agentes (Despiece, Aparejador, Interventor) ya tienen sus <b>herramientas</b> en la pasarela de IA: leer
presupuestos v2, buscar en el banco y en los artículos, y <b>componer una partida</b> de una vez (plantilla, medidas,
material, extras). Escriben solo en presupuestos <b>en preparación</b> y nunca ponen precios: los calcula Planéalo.
Cada partida que hace un agente lleva un recuadro con <b>quién la hizo</b>, su <b>confianza</b>, qué ha supuesto y de
dónde sale, y el botón <b>Marcar revisada</b> (solo una persona puede). En la lista, «🤖 Despiece · media · sin
revisar». Y cada presupuesto v2 guarda su <b>historial</b>: quién (persona o agente) cambió qué y cuándo.
Al pasar a inox 316 también cambia el acabado en el texto («imprimada y pintada» → «pulida y pasivada»).`,
      ir: '/presupuestos2.html',
    },
    {
      id: 143,
      fecha: '2026-12-07',
      si: ['presupuestos', 'ia', 'usuarios'],
      titulo: '🔌 Planéalo como conector de Claude, e inox 316 pintado',
      texto: `Planéalo ya se puede añadir como <b>conector en Claude</b> (claude.ai): Ajustes › Conectores › Añadir conector
personalizado, con la dirección <code>https://administrador.hamenorca.com/mcp</code>. Al conectar, Planéalo te pide entrar
con tu usuario y <b>Permitir</b>; desde ese chat Claude puede consultar y preparar <b>borradores de presupuestos v2</b>
como Despiece, con tus permisos. La conexión sale en <b>Recursos › IA › Claves</b> y se desconecta revocándola.
En «Pasar a…» hay una opción nueva, <b>Inox 316 pintado</b> (lacado marino): mismo material que el 316, pero con
imprimación de inox y pintura en vez de pulido.`,
      ir: '/ia.html',
    },
    {
      id: 144,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '🧐 El Interventor revisa cada partida',
      texto: `En cada partida de presupuestos v2 hay un recuadro <b>🧐 Interventor</b> que avisa, sin bloquear, de lo que
no cuadra: <b>margen</b> por debajo del 10 % sobre coste, precio un <b>10 % más caro o más barato</b> que lo habitual de la
misma plantilla en otros presupuestos, menos <b>horas</b> que tu regla de barandillas (3 + 2 h por ml), líneas
<b>sin precio</b>, fórmulas con error, texto que no dice el material de las piezas, sin <b>acabado</b> o sin
<b>anclajes</b>, y el aviso del CTE en las horizontales. Se recalcula cada vez que tocas algo.
Además guarda <b>observaciones</b> (del agente Interventor o tuyas) con su propuesta y para quién son: el Aparejador
las reordena a Despiece o te las pasa; tú las marcas <b>✔ Resuelta</b> o las <b>descartas</b>. En la lista, 🧐 y el
número de avisos abiertos.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 145,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '🤖 Botón «Despiece» en los presupuestos v2',
      texto: `En una partida, <b>🤖 Despiece</b>: escribe qué es (tipo, medida, material, acabado, ambiente, anclaje) y el agente la
compone con las plantillas del banco, sus medidas y «Pasar a…», con el proveedor y el modelo de Recursos › IA. En un
capítulo, el mismo botón crea <b>partidas nuevas</b>, una por línea de lo que escribas. Se ven sus pasos mientras
trabaja y, al terminar, su resumen, cuánto ha tardado y lo que ha gastado. No pone precios (los calcula Planéalo): lo
que no encuentra lo deja en la nota. La partida queda como «🤖 Despiece · sin revisar» y el Interventor la comprueba.
Además, el botón <b>atrás</b> del navegador ya vuelve a la pantalla anterior del presupuesto.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 146,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '🤖 El Aparejador lee el expediente, y el Interventor y el Aparejador revisan',
      texto: `Cada presupuesto v2 tiene su <b>📁 Expediente</b>: el encargo (pega el correo del cliente) y sus archivos
(planos PDF, mediciones en Excel, fotos o un zip, que se abre solo). <b>🤖 Aparejador: leer el expediente</b> saca la
lista de partidas con su medición, de qué documento sale, la plantilla que encaja, la orden para Despiece y las
<b>preguntas</b> para el cliente. No compone ni pone precios: se para para que lo revises. Quitas lo que no va,
corriges mediciones u órdenes y <b>✔ Aprobar y componer con Despiece</b>: crea las partidas y Despiece las compone una a
una.
Después, <b>🧐 Revisar con el Interventor</b>: el Interventor revisa cada partida y deja observaciones, el Aparejador
las atiende (manda recomponer a Despiece o las descarta) y, como mucho en 2 vueltas, lo que quede te llega a ti.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 147,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '📐 Medidas calculadas y raiz() en las plantillas',
      texto: `Una medida de una plantilla puede <b>calcularse de las anteriores</b>: en una escalera, con la altura, la
huella y la contrahuella máxima salen solos el nº de peldaños, el largo y el largo de la zanca. Se ven con
«(calc.)» y se pueden pisar a mano. En las fórmulas vale también <b>raiz()</b> (la zanca es
raiz(largo × largo + altura × altura)).`,
      ir: '/presupuestos2.html',
    },
    {
      id: 148,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '📐 El Proyectista diseña plantillas nuevas',
      texto: `En el <b>📚 Banco de conceptos</b>, <b>📐 Proyectista</b>: le dices qué producto hace falta (escaleras,
pérgolas, rejas…) y él investiga en internet (normativa, fabricantes, precios de referencia), mira la lista de materiales
y la tarifa, crea las plantillas con sus medidas y fórmulas, las prueba con varias medidas y propone los artículos que
faltan. Todo queda en <b>borrador</b>: Despiece no lo usa hasta que lo apruebas con <b>✔ Aprobar plantilla</b>, después
de ver sus supuestos y fuentes. Los artículos que propone salen al final del banco para darlos de alta o descartarlos.
Además, cada plantilla con medidas tiene <b>🧪 Probar con otras medidas</b>: el coste con varios juegos de medidas a la vez.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 149,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '⚙ Ajustes de los agentes: modelo de cada uno y el Proyectista desde el Aparejador',
      texto: `En <b>⚙ Ajustes › Inteligencia artificial › Agentes de presupuestos</b> eliges el modelo de cada agente
(Aparejador, Despiece, Interventor y Proyectista), con el <b>recomendado</b> marcado: el más fuerte para quien lee
expedientes y diseña, uno equilibrado para quien hace muchas llamadas cortas.
Si el Aparejador encuentra productos que <b>no están en el banco</b>, su lista trae <b>📐 Encargar al Proyectista</b>
(o, si lo eliges en Ajustes, lo lanza él solo). Esas partidas se crean al aprobar la lista y <b>esperan</b>: cuando
apruebas sus plantillas en el banco, Despiece las compone.`,
      ir: '/presupuestos2.html?agentes=1',
    },
    {
      id: 150,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '⏳ Las partidas que esperan al Proyectista se componen una a una',
      texto: `Antes, las partidas sin plantilla esperaban a que aprobases <b>todas</b> las plantillas del Proyectista, y se
quedaban a 0 €. Ahora cada partida espera <b>su</b> plantilla: en cuanto apruebas esa, Despiece la compone. En el presupuesto
sale un aviso «⏳ N partidas esperan plantilla» con cuántas ya la tienen aprobada, <b>Componer las que tienen plantilla</b>
y <b>Componer todas ya</b> (las que no tengan plantilla, con lo que haya en la lista).`,
      ir: '/presupuestos2.html',
    },
    {
      id: 151,
      fecha: '2026-12-07',
      si: ['presupuestos'],
      titulo: '🤖 Monitor de agentes en la cabecera',
      texto: `Arriba a la derecha, la <b>🤖</b>: late mientras algún agente trabaja y lleva un número con lo que <b>espera tu
respuesta</b> (la lista del Aparejador, observaciones del Interventor, plantillas del Proyectista por aprobar, artículos
propuestos, partidas listas para componer). Al pulsarla ves quién trabaja, qué te espera y lo último que ha terminado;
cada línea te lleva a la pantalla donde se atiende.`,
    },
    {
      id: 152,
      fecha: '2026-12-08',
      si: ['presupuestos'],
      titulo: '▶ La acción siguiente: lo que encuentran los agentes trae su botón',
      texto: `Cada aviso del Interventor, cada nota de Despiece o del Aparejador y cada control de Planéalo trae ahora el
<b>botón de lo que hay que hacer</b>: <b>📨 Pedir precio al proveedor</b> (la partida entera o líneas sueltas, a los
proveedores que elijas; la petición sale en Compras y, cuando contestan, la oferta se ve en la partida con
<b>Aplicar</b>), <b>❓ Anotar pregunta al cliente</b> (quedan en «Preguntas al cliente» del presupuesto, con
📋 Copiar para mandarlas), <b>🤖 Que lo corrija Despiece</b> (con la orden ya escrita), corregir el texto, pasar a otro
material o encargar al Proyectista. Al hacerlo desde una observación, queda resuelta. Las preguntas del Aparejador se
apuntan solas al aprobar su lista, y las ofertas sin aplicar y las preguntas sin contestar salen en la 🤖.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 153,
      fecha: '2026-12-08',
      si: ['compras', 'presupuestos'],
      titulo: '📨 Peticiones de precio: un correo más fácil de contestar',
      texto: `El correo de petición de precio a proveedores ya no es solo texto con un PDF: lleva la tabla de lo que se pide y
tres maneras de contestar. <b>Los precios en el propio correo</b> (casillas y «Enviar precios»: funciona en Apple Mail,
Thunderbird y otros; Gmail y Outlook las esconden), <b>💶 Poner mis precios</b> en la web, o <b>📎 Enviar mi
presupuesto</b> (PDF o foto) en la web o respondiendo al correo, que también se lee solo y pasa al comparativo.
Sigue yendo el PDF adjunto.`,
      ir: '/compras.html?vista=precios',
    },
    {
      id: 154,
      fecha: '2026-12-08',
      si: ['presupuestos'],
      titulo: '▶ La acción siguiente se pone al día',
      texto: `Cuando ya has pedido precio, «📨 Pedir precio» deja de salir: si el proveedor ha contestado sale
<b>✔ Aplicar la oferta</b> (con el precio y quién), y si no, <b>📨 Esperando oferta</b> (lleva a la petición en Compras).
Y una partida sin plantilla o sin descomposición trae <b>📐 Encargar al Proyectista</b>, con la partida y la nota del
agente ya escritas en el encargo.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 155,
      fecha: '2026-12-08',
      si: ['presupuestos'],
      titulo: '📐 Encargar al Proyectista desde una partida: luego se compone sola',
      texto: `Si encargas la plantilla al Proyectista desde el botón de una partida, la partida queda <b>esperando</b>.
Cuando apruebas en el banco las plantillas que ha hecho (o borras las que no quieras), <b>Despiece la compone solo</b>
con la que encaje: no hace falta pulsar «Que lo corrija Despiece».`,
      ir: '/presupuestos2.html',
    },
    {
      id: 156,
      fecha: '2026-12-09',
      si: ['presupuestos'],
      titulo: '✍️ El Redactor: el presupuesto para el cliente, en PDF y con firma',
      texto: `Cada presupuesto v2 tiene ahora <b>📄 Documento para el cliente</b>. El <b>✍️ Redactor</b> lee el presupuesto
compuesto (partidas y sus piezas, sin precios; cliente, obra, preguntas pendientes) y propone el <b>formato</b>
(licitación / constructora, técnico-comercial o resumido de una página), el <b>resumen</b> y «por qué recomendamos esta
solución», los parámetros y la normativa, las <b>condiciones</b> (validez, forma de pago, plazo, garantías, exclusiones,
condiciones técnicas), el <b>texto de cada partida</b> y el <b>correo</b>. Lo revisas y te quedas con lo que marques. Eliges
la <b>marca</b> (HAM Menorca o Alufac), ves el PDF y lo <b>envías</b>: con el enlace para que el cliente lo acepte y firme en
línea, como en los presupuestos de siempre. El modelo del Redactor se elige en Ajustes › Agentes de presupuestos.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 157,
      fecha: '2026-12-09',
      si: ['presupuestos'],
      titulo: '✉ Los presupuestos v2 reciben correo y hablan con el cliente',
      texto: `Las peticiones que llegan a la cuenta de presupuestos crean ya un <b>presupuesto v2</b> (P2-…): cliente buscado o
creado, adjuntos al expediente, <b>acuse de recibo</b> pidiendo los datos que falten y, si quieres, el <b>Aparejador</b> lo lee
solo. Cuando el cliente <b>contesta</b> (en el mismo hilo o con el código en el asunto), su respuesta se añade al encargo, sus
adjuntos al expediente y la IA apunta qué preguntas contesta. En cada presupuesto, <b>✉ Conversación con el cliente</b> muestra
todo el hilo y permite <b>escribirle</b>: la IA deja el borrador (preguntarle lo pendiente, recordatorio, seguimiento o lo que
le digas) y lo envías tú. El monitor 🤖 avisa cuando el cliente ha contestado o lleva días sin hacerlo. Se ajusta en
Ajustes › Agentes de presupuestos.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 158,
      fecha: '2026-12-09',
      si: ['presupuestos', 'componer'],
      titulo: '📐 Un solo módulo de presupuestos, con 🎯 Leads y conectado al Compositor',
      texto: `<b>Presupuestos</b> es ya el módulo nuevo (el que se llamaba v2). Los antiguos quedan en
<b>Presupuestos antiguos (archivo)</b>: se consultan, su enlace de aceptación sigue funcionando y los que estaban en
preparación o eran leads se <b>pasan a v2</b> con un botón (uno a uno o todos; se copian, no se borra nada).<br>
<b>🎯 Leads</b>: las peticiones que llegan por correo, las capturas «Lead» del móvil y lo que des de alta a mano (una
llamada, una visita) entran en la bandeja de Leads. Cada lead tiene <b>responsable</b>, <b>próximo paso</b> con fecha,
la <b>conversación</b> con el cliente y 📞 llamar. Con <b>➜ Presupuestar</b> pasa a presupuesto (se da de alta el cliente y
el Aparejador lee el expediente); si no sigue adelante, se descarta con un motivo. El correo se queda en la bandeja de
entrada hasta que decides.<br>
<b>Compositor</b>: en un presupuesto aceptado, <b>🏗 Componer el proyecto</b> lleva sus partidas, horas y material al
Compositor; al crear el proyecto queda enlazado. En la ficha del proyecto, <b>Presupuestar este proyecto</b> y
<b>Vincular</b> trabajan ya con estos presupuestos.`,
      ir: '/presupuestos2.html?vista=leads',
    },
    {
      id: 159,
      fecha: '2026-12-09',
      si: ['componer'],
      titulo: '🏗 El Compositor trocea los proyectos grandes',
      texto: `Con más de 4 partidas (o mucho detalle), el Compositor ya no lo manda todo de una vez a la IA: lo compone
<b>por partes</b> (hasta 4 partidas por parte, sin partir un capítulo si cabe entero), de dos en dos, y las junta en un solo
borrador. Mientras trabaja verás «N de M partes hechas». Si una parte falla, se reintenta una vez y, si sigue fallando, el
resto del borrador queda listo y te avisa de qué partidas faltan. Revisa el orden entre partidas de partes distintas.`,
      ir: '/compositor.html',
    },
    {
      id: 160,
      fecha: '2026-12-09',
      si: ['componer'],
      titulo: '🏗 Compositor: tres formas de verlo',
      texto: `Arriba del borrador eliges cómo verlo (se recuerda):<br>
<b>🌳 Árbol</b>: partida › OT › tarea, cada nivel con su forma. La partida es un bloque con sus horas compuestas frente a
las presupuestadas, la OT lleva su etiqueta morada y una franja a la izquierda, y en las tareas los chips tienen color fijo
(área en verde, horas en morado, dependencias en ámbar).<br>
<b>🗂 Tablero</b>: cada OT es una columna y cada tarea, una tarjeta. <b>Arrastra</b> una tarea a otra OT de la misma
partida para moverla.<br>
<b>📋 Tabla</b>: una fila por tarea con área, horas, h-persona, capacidades, material y de qué depende, ideal para
proyectos grandes.<br>
En el tablero y en la tabla, al pulsar una tarea su ficha se abre <b>al lado</b> para cambiarla sin perder el sitio.`,
      ir: '/compositor.html',
    },
    {
      id: 161,
      fecha: '2026-12-09',
      si: ['componer'],
      titulo: '⚖ Compositor: horas vendidas bien contadas y repartidas, no sumadas',
      texto: `Las horas «presupuestadas» de cada partida cuentan ya también las de los compuestos cerrados del banco (por ejemplo
el sistema de pintura, que lleva sus horas de pintor dentro); antes no se contaban y el Compositor parecía pasarse más de lo
que se pasaba. Y la IA recibe cada línea de mano de obra con lo que incluye («Taller: corte, plegado, armado…») con la orden
de <b>repartir</b> esas horas entre las tareas, no sumar tareas encima. Lo que no esté vendido (transporte, una segunda
persona…) lo pone con lo mínimo y lo avisa en las dudas como trabajo no presupuestado.`,
      ir: '/compositor.html',
    },
    {
      id: 162,
      fecha: '2026-12-09',
      si: ['proyectos', 'certificar', 'planificar'],
      titulo: '🧱 Piezas de una partida: tramos, ventanas, paños… y certificar lo montado',
      texto: `En la ficha del proyecto, cada partida tiene <b>🧱 Piezas</b>: divídela en lo que se fabrica y se monta por
separado (los tramos de un pasamanos, las ventanas de una carpintería…). Se sacan de las líneas de medición del presupuesto,
se parten en partes iguales o se crean una a una, cada una con dónde va y su medida. Marca su estado al fabricarla y al
montarla (también desde el móvil, en su ficha) y verás «30 de 70 ml montados». La <b>certificación por medición</b> de esa
partida propone ya la medida de las piezas montadas y sin certificar; al aprobarla quedan marcadas con su certificación y no
se pueden volver a certificar. Son las mismas piezas de Inventario › Piezas y entregas (etiquetas, albaranes, dossier); en
proyectos con clase de ejecución EN 1090 se sigue pidiendo el albarán de entrega para marcar montada. Opcional: una partida
sin piezas se certifica como hasta ahora.`,
      ir: '/proyectos.html',
    },
    {
      id: 163,
      fecha: '2026-12-09',
      si: ['proyectos', 'planificar'],
      titulo: '🗓 Planificar por piezas: una tarea por tramo, y la pieza avanza sola al terminarla',
      texto: `En <b>🧱 Piezas</b> de una partida cada pieza dice ya qué tareas trabajan sobre ella y cuándo están
planificadas (🏭 taller, 🎨 pintura, 🔧 montaje, con su fecha). Enlázalas con «＋ tarea…» o usa <b>🗓 Planificar por
piezas › ➗ Una tarea por pieza</b>: la tarea (sin empezar ni planificar) se parte en una por pieza, con las horas
repartidas según la medida y sus capacidades, recursos, material y dependencias; luego cada una se planifica por su lado
en el cuadrante o el Gantt. Al terminar una tarea en el parte, sus piezas pasan solas a soldada, tratada o montada. En la
lista de tareas de la OT se ve «🧱 T1, T2» en las que tienen piezas.`,
      ir: '/proyectos.html',
    },
    {
      id: 164,
      fecha: '2026-12-09',
      si: ['mi_dia', 'proyectos', 'planificar'],
      titulo: '📱 Mi día: marca las piezas (tramos) que dejas hechas',
      texto: `Si tu tarea tiene piezas (tramos de barandilla, ventanas…), en su tarjeta de <b>Mi día</b> sale la lista
«🔧 Piezas de esta tarea» con una casilla por pieza: marca las que dejas colocadas (o fabricadas, pintadas, con planos,
según la tarea). La pieza avanza en el momento (montaje → montada, taller → soldada, pintura → tratada; los planos solo se
apuntan) y queda quién y cuándo; si te equivocas, desmárcala. Al terminar la tarea se marcan las que falten. En la oficina,
en «🧱 Piezas» de la partida, cada tarea de la pieza sale con ✔ y la fecha. Las tareas de oficina técnica (medir, planos,
diseño) ya no cambian el estado de las piezas.`,
      ir: '/mi-dia.html',
    },
    {
      id: 165,
      fecha: '2026-12-09',
      si: ['mi_dia', 'planificar'],
      titulo: '📷 Foto de cada tramo y las piezas en el parte',
      texto: `En <b>Mi día</b>, cada pieza de la tarea tiene su botón <b>📷</b>: la foto queda en la pieza (su ficha y el
dossier) y se ve cuántas lleva. En el <b>parte</b> del encargado (en el ordenador y en el
móvil), cada tramo de trabajo enseña sus piezas: cuántas van hechas, cuáles se marcaron hoy, quién y con cuántas fotos,
cuáles se hicieron antes y cuáles faltan.`,
      ir: '/parte.html',
    },
    {
      id: 166,
      fecha: '2026-12-09',
      si: ['presupuestos', 'proyectos'],
      titulo: '🧱 Los agentes ya trabajan con tramos',
      texto: `El <b>Aparejador</b> mide por tramos cuando el expediente los distingue (una línea de medición por tramo, con
dónde va). El <b>Despiece</b> respeta esas líneas y el <b>Interventor</b> avisa si una partida que va por partes tiene
la medición en una sola línea. El <b>Compositor</b> recibe los tramos, agrupa las tareas por tramos (chip 🧱 en cada tarea)
y, al crear el proyecto, cada línea pasa a ser una <b>pieza</b> enlazada con sus tareas: lista para Mi día, el parte y la
certificación.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 167,
      fecha: '2026-12-09',
      si: ['presupuestos'],
      titulo: '🧱 Tramos en la medición del presupuesto',
      texto: `En cada partida, el bloque <b>📏 Mediciones y tramos</b>: si se entrega por partes, pon una línea por tramo con
dónde va. Con dos o más líneas se ven como <b>T1, T2…</b> y el contador «🧱 N tramos». Con una sola línea, el desplegable
<b>➗ Partir en tramos…</b> reparte la medición en tramos iguales; luego corriges dónde va y la medida de cada uno.
En el proyecto, cada tramo será una pieza que se planifica, se monta y se certifica por separado.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 168,
      fecha: '2026-12-10',
      si: ['presupuestos'],
      titulo: '📐 El Proyectista dentro de cada plantilla del banco',
      texto: `Al abrir una plantilla del banco sale el bloque <b>📐 Proyectista</b>: pídele cambios en lenguaje normal («las correas
de 120×60×3», «añade el montaje entre dos») y los hace en esa plantilla, con materiales de la lista y horas de la tarifa,
y te dice cómo queda el precio. Antes guarda una copia: <b>↶ Deshacer</b> deja la plantilla como estaba. Cuando le corriges
un criterio que vale para más casos lo <b>aprende</b>: lo verás en «🧠 Lo que ha aprendido», donde también puedes enseñarle
tú o hacerle olvidar algo. Lo aprendido lo usa en todas sus plantillas a partir de ahí.`,
      ir: '/presupuestos2.html?banco=1',
    },
    {
      id: 169,
      fecha: '2026-12-10',
      si: ['presupuestos'],
      titulo: '↘ Los agentes trabajan en segundo plano',
      texto: `Mientras un agente trabaja (Despiece componiendo partidas, el Aparejador, el Interventor…), el botón
<b>↘ Segundo plano</b> o la tecla Esc cierran la ventana y dejan una pastilla abajo a la derecha con el avance.
Puedes seguir usando el sistema, también en otras pantallas. Al terminar la pastilla se pone en verde y avisa:
púlsala para ver el resultado.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 170,
      fecha: '2026-12-10',
      si: ['presupuestos'],
      titulo: '🗂 Lista de presupuestos por años, con filtros y orden',
      texto: `La lista de presupuestos se separa sola <b>por año</b> (pestañas arriba; entra en el año en curso). Tiene
<b>buscador</b> (código, título, cliente u obra), <b>filtro por estado</b> con cuántos hay y cuánto suman, columnas de
<b>importe</b>, creado y último cambio, y se <b>ordena</b> pulsando en cualquier cabecera. Abajo, el total de lo que se ve.`,
      ir: '/presupuestos2.html',
    },
    {
      id: 171,
      fecha: '2026-12-10',
      si: ['documentos'],
      titulo: '📂 Documentación: qué falta y qué vence',
      texto: `Nueva pantalla en Recursos › <b>📂 Documentación</b>: los documentos de la empresa, de cada operario, máquina y
subcontrata, con su caducidad. Sube PDF o fotos (varios a la vez) y la <b>IA</b> reconoce qué documento es, a nombre de
quién, su número y sus fechas; tú solo lo revisas. El renovado sustituye al anterior, que queda en el historial.
El panel <b>Qué falta y qué vence</b> lo junta todo, llega un aviso al móvil cuando algo va a caducar, y el
<b>cuadrante</b> avisa si asignas a alguien con un documento obligatorio caducado (reconocimiento médico, PRL).
Los tipos (cuánto vale cada uno, con cuánta antelación avisar) se ajustan en «Tipos de documento». Los reconocimientos
médicos solo los ve quien tiene el permiso de datos sensibles.`,
      ir: '/documentacion.html',
    },
    {
      id: 172,
      fecha: '2026-12-10',
      si: ['documentos'],
      titulo: '🧑‍💼 El agente RRHH rellena los formularios oficiales',
      texto: `En Documentación › <b>Formularios (agente RRHH)</b> sube una vez el PDF oficial en blanco (autorización de AENA,
permisos, altas…). Elige las personas (y la obra) y el <b>agente RRHH</b> lo interpreta y lo rellena solo con sus
datos personales, su documentación, los datos de la empresa y de la obra: un PDF por persona. Lo que no sabe lo deja
vacío y te dice qué falta; firmas y sellos, vacíos. El PDF original <b>no se altera</b>: solo se rellenan sus casillas
(si no tiene casillas, escribe encima sin tocarlo). Si corriges algo, <b>lo aprende</b> para la próxima vez.
Cada operario tiene ahora sus <b>🪪 Datos personales</b>; al subir su DNI, la IA los rellena.`,
      ir: '/documentacion.html?ambito=formularios',
    },
    {
      id: 173,
      fecha: '2026-12-10',
      si: ['documentos'],
      titulo: '🏗 Documentación de obra y lo que pide cada obra',
      texto: `En Documentación › <b>Obras</b>: la documentación de cada obra (apertura del centro de trabajo, plan de seguridad,
nombramientos, libro de subcontratación, actas, avales, licencias, certificado de buena ejecución). Si falta la apertura,
el panel avisa con el día en que empieza el trabajo en la obra. Debajo, <b>quién va</b> (lo saca del cuadrante; puedes
añadir o quitar) y si cada uno tiene lo que pide esa obra; marca en «Lo que pide esta obra» lo que exige el cliente.
<b>📦 Descargar el paquete</b> junta en un zip lo vigente, por carpetas, con la relación de trabajadores y de maquinaria:
listo para la plataforma CAE o para mandarlo por correo. El cuadrante avisa también de lo que pide cada obra.`,
      ir: '/documentacion.html?ambito=obra',
    },
    {
      id: 174,
      fecha: '2026-12-10',
      si: ['documentos'],
      titulo: '📨 Agente Documentación: las peticiones por correo, preparadas',
      texto: `Cuando un cliente o una coordinación de seguridad pide documentación por correo, el <b>agente Documentación</b> lo lee:
quién lo pide, para qué obra, en qué plataforma y para cuándo, y qué piden (traducido a vuestros tipos de documento).
Lo añade a «lo que pide esa obra», apunta a las personas que nombra, manda los <b>formularios adjuntos</b> al agente RRHH
para que los rellene y deja un <b>borrador de respuesta</b>. Lo ves en Documentación › <b>📨 Peticiones</b>, con lo que
tenéis y lo que falta. Revisas y pulsas <b>✉ Enviar respuesta</b>: sale con el paquete de la obra y los formularios
rellenos. Nada sale solo. Para recibirlas en una cuenta propia (prevencion@, documentacion@): Correo entrante › Cuentas ›
«Para qué es: Documentación»; si llegan a otra cuenta, el lector las reconoce igualmente.`,
      ir: '/documentacion.html?ambito=peticiones',
    },
    {
      id: 175,
      fecha: '2026-12-10',
      si: ['documentos'],
      titulo: '📨 Subcontratas al día y documentación por correo',
      texto: `En la ficha de cada <b>subcontrata</b> (Documentación › Subcontratas), <b>✉ Pedirle la documentación</b> le manda un
correo con un enlace, sin usuario ni contraseña, donde ve lo que le falta o le caduca —de su empresa y de sus
trabajadores— y lo sube. Lo subido entra en su ficha «por revisar» y la IA lee las fechas; te llega un aviso. Ves si
ha abierto el enlace y cuánto ha subido, y puedes recordárselo. Opcional: que se lo recuerde solo cada semana, o que se
lo pida solo cuando algo le caduque. Y en cualquier ficha u obra, <b>✉ Enviar por correo</b> manda los documentos que
elijas o el paquete de la obra a quien digas.`,
      ir: '/documentacion.html?ambito=subcontrata',
    },
    {
      id: 176,
      fecha: '2026-12-11',
      si: ['correo_buzones'],
      titulo: '📬 Correo: las cuentas como un programa de correo, y el monitor',
      texto: `Nuevo en Comercial › <b>📬 Correo</b>. El <b>📊 Monitor</b> enseña cada cuenta (conectada o con error, último
correo, entrados y procesados en 24 h, en cola y con error) y lo último que ha entrado con lo que hizo Planéalo con cada
correo. <b>🔎 ¿Hay algo sin procesar?</b> compara la bandeja de los últimos 7 días con lo que tiene Planéalo, y lo que
falte se manda a procesar con un clic. Al abrir una cuenta tienes <b>toda la casilla</b>, con todas sus carpetas:
leer, buscar, destacar, marcar como no leído, mover (también arrastrando a una carpeta) y eliminar (a la papelera; desde
la papelera, para siempre). Y como en cualquier programa: <b>Redactar, Responder, Responder a todos y Reenviar</b>, con
adjuntos; lo enviado queda en «Enviados» de la cuenta. Cada correo muestra su <b>conversación</b> (lo recibido y lo que
contestaste) y su estado en Planéalo. Las imágenes de fuera se bloquean hasta que las pides, para que el remitente no
sepa cuándo lo abres.`,
    },
    {
      id: 177,
      fecha: '2026-12-11',
      titulo: '👁 Elige qué ves en cada tarea del calendario',
      texto: `En Planificación, el botón <b>👁 Ver</b> (junto a Día · Semana · Mes) te deja elegir qué sale en cada tarea del
calendario, además de su nombre: <b>código de la tarea, proyecto, partida, OT, obra y cliente</b>, en ese orden. Ahora
también sale el <b>proyecto</b> al que pertenece. Vale para la vista por áreas, por operarios, semana y mes, y se guarda en
tu navegador; «Por defecto» lo deja todo marcado. Cada elemento sale en su propia línea y la tarea se hace más alta para
que se vea entero: si quieres tareas más bajas, desmarca lo que no necesites.`,
    },
    {
      id: 178,
      fecha: '2026-12-11',
      si: ['planificar'],
      titulo: '⇉ Mover una tarea y lo que va detrás',
      texto: `Cuando mueves a mano una tarea en el cuadrante (arrastrándola o con «Mover a»), Planificación mira si alguna que
depende de ella quedaría antes de que acabe. Si es así, te enseña <b>qué se correría y cuántos días</b>, si alguna OT
<b>no llega a su entrega</b> y a quién se quitaría por no estar libre, y eliges: <b>⇉ Correr la cadena</b> o <b>Dejarlo
así</b> (queda el aviso de dependencia, que desde «Solucionar» también puedes correr en cadena). Al correr, las
personas se mantienen si ese día están libres; si no, se quitan y se dice a quién. Lo que se mueve tú no se toca, nada se
adelanta, y lo que tiene horas reales o está cerrado se queda. Se puede deshacer desde el historial de la OT.
<b>📌 Fijada</b>: en el detalle de una tarea puedes fijarla (fecha pactada con el cliente, taller confirmado…); la cadena
no la mueve y te avisa si no cabe. En el <b>Gantt</b>, al mover una OT pasa lo mismo con lo que va detrás de ella.`,
    },
    {
      id: 179,
      fecha: '2026-12-11',
      si: ['planificar'],
      titulo: '⚠ El Gantt avisa si alguien está en dos sitios a la vez',
      texto: `En el Gantt, una tarea donde alguien está asignado <b>a la misma hora</b> que en otra tarea sale con <b>borde rojo</b>
y «⚠ AC a la vez». Al pasar el ratón ves quién, qué día y a qué hora, y en qué otra tarea; al pulsarla se abre la tarea
con «Solucionar» (pasarlo a otra persona, moverlo o recortar su franja). En la ficha de cada tarea ahora sale también
<b>qué días está cada persona</b>: que dos barras coincidan en el Gantt no es un choque si esa persona está en días u horas
distintos.`,
    },
    {
      id: 180,
      fecha: '2026-12-11',
      si: ['planificar'],
      titulo: '⚠ Al asignar a alguien que ya está ocupado, te pregunta qué hacer',
      texto: `Si arrastras a una persona a una tarea y a esa hora ya está en otra, sale al momento un cuadro:
<b>¿Dónde quieres a esa persona?</b> Eliges la tarea donde se queda y, para la otra, te propone a otros
<b>del mismo tipo libres a esa hora</b> (primero los que saben hacerla) para ponerlos con un clic. También puedes quitarla
de la otra sin sustituto o <b>dejarlo así</b> (queda el aviso de solape con su «Solucionar»).`,
    },
    {
      id: 181,
      fecha: '2026-12-11',
      si: ['presupuestos'],
      titulo: '⇄ Artículos propuestos: sin duplicados, sustituir y «equivale a»',
      texto: `En el Banco, cada <b>artículo propuesto</b> por el Proyectista muestra los <b>parecidos que ya hay en la lista</b>
(«¿Es alguno de estos?») y un botón <b>⇄ Sustituir</b> para elegir uno existente. Al sustituirlo no se da de alta nada:
queda como <b>«equivale a»</b> y la línea de la plantilla que lo pedía pasa a usar el artículo de la lista con su precio.
Los agentes ya no pueden proponer algo que existe (ni lo que ya sustituiste o descartaste): se les devuelve el que deben
usar. Debajo está la lista <b>≈ Equivale a</b>: otros nombres con los que se busca un artículo; puedes añadir a mano
(«autotaladrante EPDM» ≈ «Tornillo autotaladrante… 5,5×25») y el buscador y los agentes los encuentran.`,
    },
    {
      id: 182,
      fecha: '2026-12-11',
      si: ['correo_buzones'],
      titulo: '✉ El sobre del correo, junto al logo',
      texto: `Arriba a la izquierda, al lado de «Planéalo», hay un <b>✉ sobre</b> con el número de <b>correos nuevos</b> que han
entrado en las cuentas desde la última vez que abriste el Correo. Se pone <b>en rojo</b> si alguno dio error al procesarse
o si una cuenta no conecta (al pasar el ratón te dice qué). Al pulsarlo se abre el Correo y el número vuelve a cero.`,
    },
    {
      id: 183,
      fecha: '2026-12-11',
      si: ['planificar'],
      titulo: '🎉 Festivos bloqueados: programar en festivo, con autorización de Dirección',
      texto: `Los <b>festivos</b> ya no se pueden programar sin más. Si sueltas o mueves un trabajo a un festivo, sale un aviso:
<b>«Pedir autorización a Dirección»</b> con el motivo. El trabajo queda en el cuadrante <b>pendiente de autorizar</b> (en rojo
en los avisos) y a Dirección le llega un aviso. Dirección, desde el aviso del tramo («Solucionar»), lo <b>autoriza</b> o
<b>no lo autoriza</b> (se quita y sus horas vuelven a «Por planificar»; se avisa a quien lo pidió). Quien tiene el permiso
de autorizar horas extra lo programa directamente. Lo que ya estaba en un festivo sale como «sin autorización»: desde
«Solucionar» se pide, se autoriza o se mueve al siguiente día laborable. Planificar, repartir y correr la cadena ya
saltaban los festivos solos.`,
    },
    {
      id: 184,
      fecha: '2026-12-12',
      si: ['usuarios', 'proyectos', 'escandallo'],
      titulo: '🏷 Rótulos de los planos de Onshape rellenados desde Planéalo',
      texto: `Al crear el documento de Onshape de un proyecto, Planéalo escribe en las <b>propiedades</b> de sus planos, ensamblajes y
estudios de piezas el cliente, el código, el nombre, quién lo dibuja, el responsable, la fecha… y el <b>rótulo</b> los enseña solo.
Se configura en ⚙ Ajustes › Planos y Onshape › <b>🏷 Rótulos de los planos</b>: «🔎 Leer las propiedades del modelo» enseña
las que tiene el modelo y eliges qué dato lleva cada una. En el proyecto, <b>🏷 Actualizar rótulos</b> los vuelve a escribir
(también en documentos creados antes). Las casillas del rótulo del modelo tienen que ser propiedades, no texto escrito.`,
    },
    {
      id: 185,
      fecha: '2026-12-12',
      si: ['recursos'],
      titulo: '🏢 Departamentos y tipos de área: añadir, renombrar y borrar',
      texto: `En Recursos › Áreas de trabajo, arriba, <b>«Departamentos y tipos de área»</b>. Los <b>departamentos</b> (los grupos del
cuadrante) se pueden añadir, renombrar y borrar; al borrar uno, sus áreas y personas se quedan sin departamento. Los
<b>tipos de área</b> también: los del sistema (Taller, Oficina, Pintura, Transporte, Otro) se pueden renombrar pero no borrar,
porque la planificación los usa; los tuyos (p. ej. Almacén) se añaden y se borran (sus áreas pasan a «Otro»).`,
    },
    {
      id: 186,
      fecha: '2026-12-12',
      si: ['presupuestos', 'usuarios'],
      titulo: '🤝 Cuánto hace Planéalo solo con los clientes',
      texto: `En ⚙ Ajustes › <b>Comunicación con el cliente</b> eliges, para cada correo al cliente, su nivel:
<b>✋ Manual</b> (lo escribes tú), <b>✍ Asistido</b> (la IA lo deja preparado en el presupuesto y te avisa; lo revisas y lo
envías con un clic) o <b>⚡ Automático</b> (sale solo y te avisa). Correos: acuse de recibo y pedir los datos que faltan,
preguntar las dudas del presupuesto, recordatorio si no contesta (a los días que digas, como mucho N), responder a sus
correos y enviar el presupuesto (cuando todas sus partidas están revisadas). En automático, las <b>respuestas</b> pasan antes
por un revisor de la IA: si comprometen algo (precios, plazos, descuentos, quejas…) se quedan para revisar y te dice por
qué. Lo preparado sale en el presupuesto, en «✉ Conversación con el cliente». De momento todo está en Manual salvo el
acuse de recibo (como hasta ahora).`,
    },
    {
      id: 187,
      fecha: '2026-12-12',
      si: ['planificar', 'proyectos'],
      titulo: '🧾 Pizarra de la semana, alias de obra y ruta crítica ⚡',
      texto: `Cada proyecto tiene ahora un <b>alias</b>: el nombre corto con el que lo llamáis («Garcia Cala Blanca»,
«Juzgados»). Sale solo del cliente y la obra; si prefieres otro, cámbialo en la ficha del proyecto (si lo borras, vuelve el
automático). Se usa en las cápsulas del cuadrante y en el Gantt.<br>
En el cuadrante hay una vista nueva, <b>Pizarra</b>: la semana de un departamento como en la pizarra de rotulador, una fila
por persona y en cada día solo el alias de la obra («— » si sigue de ayer). <b>⛔ en rojo</b> lo que está bloqueado
(solapes, falta gente, festivo…; pasa el ratón para ver por qué) y <b>⚡</b> las tareas de la <b>ruta crítica</b>: las que
no tienen holgura y, si se retrasan, retrasan la entrega (solo en las OT con <b>fecha de entrega</b>: ponédsela para verlo). Arriba, la lista de bloqueos y ruta crítica de la semana; un clic
abre el detalle. En el Gantt, las tareas críticas llevan ⚡ y borde naranja.`,
    },
    {
      id: 188,
      fecha: '2026-12-12',
      titulo: '📋 Mis pendientes: lo que te toca, por orden',
      texto: `Nuevo icono <b>📋</b> arriba, junto al logo (en el móvil: Yo › Mis pendientes). Es una sola lista con todo lo que te
toca en Planéalo: tus tareas del cuadrante, lo que te pasa el responsable, asuntos e incidencias, presupuestos por revisar,
certificaciones y lo que te espera por tu función (aprobar, autorizar, clasificar…). Va <b>por orden</b>: arriba lo que el
responsable marca como <b>★ prioritario</b>, luego lo que <b>frena a otros</b> (vencido, ruta crítica ⚡, la tarea de detrás
empieza ya), hoy, esta semana y, aparte, lo que espera a otros. Cada fila tiene su botón para ir a hacerlo y <b>✔ Hecho</b>
(queda hecho también en su sitio). Puedes reordenar la tuya con ▲▼.<br>
Por <b>departamento</b>: el responsable ve la lista de todo el departamento, reparte (＋ Nuevo pendiente o «Asignar a…»),
marca prioridades y autoriza a quien pide algo sin dueño con <b>🙋 La quiero yo</b>. El responsable de cada departamento y el
departamento de la gente de oficina se ponen en <b>⚙ Equipo</b>.`,
    },
    {
      id: 189,
      fecha: '2026-12-12',
      titulo: '🚦 Estado de los proyectos de un vistazo',
      texto: `En <b>Proyectos › 🚦 Estado de los proyectos</b> (en el móvil: Gestionar). Arriba, cuántos proyectos hay
<b>bloqueados</b>, <b>en riesgo</b> y <b>a tiempo</b> (pulsa para filtrar). Por cada proyecto, sus fases (oferta, diseño,
compras, taller, obra y certificación: hecha, en curso, esperando, bloqueada o sin empezar), la entrega con su margen, el
avance por horas y por coste, y <b>qué lo frena</b>: quién tiene que actuar y el botón para hacerlo. Dos vistas que
cambias con un botón: <b>☰ Lista</b> (una fila por proyecto) y <b>▥ Tablero</b> (cada proyecto en la columna de la fase
en la que está: se ve dónde se atasca el trabajo). Por defecto, solo lo que necesita atención.`,
    },
    {
      id: 190,
      fecha: '2026-12-12',
      si: ['usuarios', 'componer'],
      titulo: '🧠 Modelo de IA para el compositor',
      texto: `En Recursos › IA hay un apartado nuevo, <b>Modelo para cada tarea</b>. El compositor ya no usa el modelo del asistente:
por defecto usa el <b>más potente</b> del proveedor (ahora, Gemini 4 Neon), porque compone todo el proyecto en una sola
llamada larga. Si prefieres otro, elígelo ahí. El asistente y el resto siguen con el suyo.`,
    },
    {
      id: 191,
      fecha: '2026-12-12',
      si: ['componer', 'presupuestos', 'certificar'],
      titulo: '📦 Partidas de solo suministro',
      texto: `Cuando vendemos el producto sin fabricarlo, en el compositor elige en la partida <b>Se fabrica › 📦 no se fabrica
(solo suministro)</b>. La IA no compone taller ni montaje: deja una tarea <b>«Preparar y entregar»</b> (y el montaje, si se
instala) y el material sigue yendo a Compras como siempre. Las partidas del presupuesto <b>sin horas de mano de obra</b> llegan
ya marcadas así. Al certificar, esas partidas se proponen <b>por entrega</b>.`,
    },
    {
      id: 192,
      fecha: '2026-12-12',
      si: ['presupuestos'],
      titulo: '🎯 Leads: lista compacta, importe estimado y misma obra',
      texto: `La bandeja de <b>Leads</b> abre ahora en <b>lista compacta</b> (también hay ▦ Tarjetas y 👥 Por responsable).
Cada lead lleva un <b>color según el importe que estima la IA</b> de un vistazo (gris &lt; 10 k€, azul 10–50 k€, verde 50–200 k€,
ámbar &gt; 200 k€), con su rango y confianza: es orientativo, no un presupuesto. Ordena por <b>prioridad</b> (☆ fija un lead arriba),
<b>importe</b>, <b>plazo de la oferta</b> (la IA lo saca del correo; en rojo si vence en menos de una semana) o <b>llegada</b>.
Cuando varias constructoras piden la misma obra, se propone <b>🤝 ¿Misma obra?</b>: al agruparlos se presupuesta una vez para todas.
Pasa el ratón por un lead para ver sus <b>fotos</b> o su resumen (en el móvil, mantén pulsado); pulsa una foto para verla en grande.`,
    },
    {
      id: 193,
      fecha: '2026-12-12',
      si: ['componer', 'presupuestos', 'certificar'],
      titulo: '🏗 Partidas solo en obra',
      texto: `En el compositor, el selector de cada partida se llama ahora <b>Dónde se hace</b> y tiene una opción nueva:
<b>🏗 solo en obra (no se fabrica)</b>, para demoliciones, desmontajes, reparaciones, mantenimiento o montar lo que pone el cliente.
La IA compone solo tareas de obra (sin taller), en el estado de proyectos el taller sale como «no aplica» y se certifica por avance
(o por medición si la partida se mide en ml, m² o kg). Las partidas del presupuesto con mano de obra y sin material llegan ya marcadas así.`,
    },
    {
      id: 194,
      fecha: '2026-12-12',
      titulo: '↶ Deshacer',
      texto: `Si borras algo sin querer, sale arriba, en la barra, un botón azul <b>↶ Deshacer</b> durante 20 segundos
(también vale <b>Ctrl+Z</b> mientras se ve). En presupuestos: capítulos, partidas, mediciones y líneas; en proyectos: partidas, OTs y
tareas; vuelve todo lo que colgaba de ello. En el <b>compositor</b>, Ctrl+Z deshace cualquier cambio, paso a paso.
Si se te pasa, en <b>Administración › ↶ Deshacer borrados</b> tienes lo borrado en las últimas 24 horas.`,
    },
    {
      id: 195,
      fecha: '2026-12-12',
      si: ['componer'],
      titulo: '🏗 Compositor: partidas plegables',
      texto: `Cada partida del compositor se pliega con <b>▾</b> (queda una línea con sus OT, tareas y horas), y arriba tienes
<b>▸ Plegar partidas</b> y <b>▾ Desplegar</b>. En pantallas estrechas, la ficha de la tarea se abre como panel a la derecha, encima de la lista,
en lugar de quedarse arriba o abajo.`,
    },
    {
      id: 196,
      fecha: '2026-12-12',
      si: ['proyectos', 'certificar'],
      titulo: '📜 Recepción de obra y certificados de buena ejecución',
      texto: `Nuevo en <b>Proyectos › 📜 Recepción y buena ejecución</b>, pensado para la <b>clasificación de la empresa</b>: cuando una obra
se termina aparece en tu lista de pendientes y Planéalo prepara el <b>acta de recepción</b> y un <b>certificado de buena ejecución por
subgrupo</b> (C-3 estructuras metálicas, C-9 carpintería metálica…) con el modelo de la clasificación de contratistas: fechas, importe
sin IVA por años (de las certificaciones), naturaleza de la obra, unidades principales y el importe del subgrupo. Elige si sois
contratista (firma el director de obra) o subcontrata (firma el técnico del contratista) y pulsa <b>Enviar para firmar</b>: le llega un
enlace donde completa sus datos y sube lo firmado. La <b>IA revisa</b> cada documento (firmas, sellos, visto bueno, importes) y te dice
si vale o qué le falta. Queda archivado en la documentación de la obra.`,
      ir: '/recepciones.html',
    },
    {
      id: 197,
      fecha: '2026-12-12',
      si: ['proyectos', 'certificar'],
      titulo: '📜 Todo lo ejecutado, en su subgrupo',
      texto: `En <b>Recepción y buena ejecución</b>, cada partida se presenta en el subgrupo de clasificación que le corresponda, <b>sea cual
sea</b> (están todos los grupos, de la A a la K), y una partida puede <b>repartirse entre varios</b> (una estructura con su pintura: C-3 y
K-4). La <b>IA propone</b> el reparto mirando la partida, su material y sus tareas; tú lo <b>aceptas</b> o lo cambias. Sale un certificado
de buena ejecución por cada subgrupo, para ir construyendo una clasificación real.`,
      ir: '/recepciones.html',
    },
    {
      id: 198,
      fecha: '2026-12-12',
      si: ['presupuestos', 'costes'],
      titulo: '🗑 Borrar presupuestos sin romper datos',
      texto: `Cada presupuesto y cada lead tiene ahora <b>🗑 Borrar</b>. Si no tiene nada asociado, se borra de verdad (con ↶ Deshacer
durante 24 horas). Si tiene algo asociado —un proyecto o su composición, correos, se envió o lo aceptó el cliente, vino de una captura
o hay peticiones de precio—, <b>se oculta</b>: deja de salir en listas, buscadores, leads, avisos y recordatorios al cliente, pero lo
asociado sigue apuntando a algo que existe. Los ocultos están en <b>Presupuestos › 🗑 Ocultos</b>, desde donde se recuperan.`,
    },
    {
      id: 199,
      fecha: '2026-12-12',
      si: ['presupuestos', 'costes'],
      titulo: '🧾 Importar presupuestos ya emitidos en PDF',
      texto: `En <b>Presupuestos</b> hay un botón <b>🧾 Importar PDF emitido</b>: subes un presupuesto hecho en Factusol, Antigravity o
como sea, y el <b>Aparejador lo pasa tal cual</b>, como si se hubiera hecho en Planéalo: capítulos, partidas con su descripción,
medición, precio e importe, cliente, obra, IVA y condiciones, sin usar el banco. Toma el año y la fecha del PDF y comprueba que la suma
cuadra con la base del PDF. El estado lo cambias tú, y lo vinculas a su proyecto desde <b>Proyecto › Presupuesto</b>, partida a partida.
Puedes elegir <b>varios PDF a la vez</b> (un presupuesto y sus ampliaciones): van al mismo presupuesto, uno detrás de otro, cada uno
con sus capítulos. Si los PDF ya están en el expediente, pulsa <b>🧾 Pasarlo tal cual</b> junto a cada uno (o «Pasar los N PDF»): los ya
pasados se marcan «✔ pasado» y no se repiten.`,
    },
    {
      id: 200,
      fecha: '2026-12-12',
      si: ['componer'],
      titulo: '💬 Conversar con el compositor',
      texto: `En cada borrador del compositor hay un botón <b>💬 Conversar</b>: le das datos o correcciones («la 04 y la 05 se fabrican en
nuestro taller de aluminio», «los tres portes van en un solo viaje», «la entrega es el 15 de enero») y la IA <b>cambia solo lo
necesario</b> y te dice qué ha hecho; lo cambiado se marca y con <b>↶ Deshacer</b> (o Ctrl+Z) lo vuelves atrás. Si falta un dato te
pregunta, y si el cambio es grande te dice el alcance antes. Cada duda de la IA tiene <b>💬 Responder</b>. Cuando de lo que dices se saca
una forma de trabajar, te propone <b>recordarla</b> para las próximas composiciones (Skills › «Aprendido conversando»). La conversación
se guarda con el borrador.`,
    },
    {
      id: 201,
      fecha: '2026-12-13',
      si: ['planificar', 'asignar_equipo', 'usuarios'],
      titulo: '👷 Encargados: repartir el trabajo desde el móvil',
      texto: `Hay un rol nuevo, <b>Encargado</b> (Usuarios › Personas con PIN). En el móvil, en <b>🧰 Gestionar › 👷 Equipo y semana</b>, ve a la
gente de <b>su área</b> (se marca debajo del rol), el día por persona o por obra y la semana en tabla, y lo que queda <b>por asignar</b>.
Al tocar un trabajo puede cambiar <b>quién, qué día, cuántas horas y el orden</b>: primero salen los que saben hacerlo y tienen hueco.
Cada cambio de un encargado llega a Operaciones, que lo ve en Hoy (<b>🔁 Cambios de los encargados</b>) y puede darlo por visto o
<b>deshacerlo</b>. Con <b>💬 Copiar para WhatsApp</b> se copia el programa de hoy, mañana o la semana (del equipo, de una persona o
de una obra) con horas, dirección y mapa, recursos y herramientas; Planéalo no envía nada solo. El encargado también confirma el
<b>Parte de hoy</b> de su área.`,
    },
    {
      id: 202,
      fecha: '2026-12-13',
      si: ['planificar', 'asignar_equipo', 'ver_obras', 'proyectos', 'escandallo', 'logistica'],
      titulo: '🏗 Obras y sus OT en el móvil · 🚚 Preparar la carga',
      texto: `En el móvil, <b>🧰 Gestionar › 🏗 Obras y sus OT</b>: cada obra con una barra por OT (hecha, en curso, sin asignar, espera
material) y la entrega, en rojo si va <b>justa</b>. Dentro de una OT, las <b>tareas en orden</b> con quién y cuándo (y <b>Asignar</b> lo
que no tiene día), el <b>material</b> con su estado, los <b>planos</b> y las <b>📐 medidas de obra</b> (foto con cotas, también desde ＋).
El Técnico <b>resuelve las incidencias de material</b> desde la propia OT. Logística tiene <b>🚚 Preparar la carga</b>: lo que sale
mañana a cada obra (recursos, herramientas y material) para ir marcando lo cargado, copiar la lista o avisar de que falta algo.`,
    },
    {
      id: 203,
      fecha: '2026-12-13',
      si: ['planificar', 'proyectos', 'costes', 'asignar_equipo', 'ver_obras'],
      titulo: '⭐ Prioridad de los proyectos',
      texto: `Cada proyecto tiene ahora una <b>prioridad</b> (🔴 Urgente, 🟠 Alta, 🔵 Normal, ⚪ Baja) que Planéalo calcula con el <b>margen hasta
la entrega</b>, si <b>bloquea a otros</b> (obra esperándonos, grúa o subcontrata reservada), si el <b>cliente es prioritario</b> o hay
<b>penalización</b>, y el <b>importe por ejecutar</b>; siempre dice por qué. Operaciones y Dirección la pueden subir, bajar o fijar a mano
(con motivo y, si quieren, hasta una fecha) en la ficha del proyecto o desde el móvil. Manda el orden de «Por planificar», del Gantt
(nuevo orden «Prioridad»), de Estado de proyectos, de las obras y lo «por asignar» en el móvil, y del planificador cuando planifica varias
OT a la vez. El cliente prioritario se marca en su ficha.`,
    },
    { id: 204, fecha: '2026-12-13', titulo: 'App del móvil ordenada', texto: 'La barra de abajo cambia según tu puesto: el encargado ve Hoy, Equipo, Obras y Yo; logística, Hoy, Almacén, Obras y Yo; el operario, Hoy, Mi mes y Yo. Desaparece «Gestionar»: Equipo junta lo planificado y el parte de hoy, con el botón de WhatsApp arriba; Obras enseña el freno de cada proyecto y lo que está fuera de casa; Almacén ordena lo que entra, lo que hay dentro y lo que sale. El ＋ deja cuatro botones grandes para capturar y el resto en «Más». Lo que no tiene pestaña está en Yo.' },
    { id: 205, fecha: '2026-12-14', titulo: 'Varios roles por persona y permisos a mano', texto: 'En Usuarios, cada persona puede tener varios roles (por ejemplo Técnico + Compras): tiene todo lo de todos y el primero es el principal. Con «＋ Permisos» se le da o se le quita un permiso suelto solo a esa persona; queda marcado «a mano». Quien tiene varios roles puede elegir arriba «Ver: Técnico» o «Ver: Compras» para ordenar el menú; no le quita nada. En el móvil, Hoy tiene esos mismos filtros y una pestaña nueva, Compras: lo que falta por pedir (primero lo que frena obras), lo que está pedido sin llegar y lo que espera tu sí.' },
    { id: 206, fecha: '2026-12-14', titulo: 'Habla con los agentes desde el presupuesto', texto: 'En un presupuesto en preparación, «💬 Agentes» abre un panel con el Aparejador, Despiece y el Proyectista. Marca una partida con 💬 y di qué quieres cambiar: contesta el que toca (o el que nombres con @Despiece, @Aparejador o @Proyectista). Sus cambios llegan como propuesta, con el antes y el después y lo que cambia el importe; no se toca nada hasta que pulses «Aplicar». El Proyectista también propone cambios en plantillas del banco, aunque estén aprobadas: se guarda una copia para deshacer y Despiece recompone aquí las partidas que la usan.' },
    { id: 207, fecha: '2026-12-14', titulo: 'Pedir precios de varias partidas a la vez', texto: 'En un presupuesto en preparación, marca las partidas (o un capítulo entero) con la casilla de la izquierda y abajo sale «📨 Pedir precios». En el cuadro eliges de cada partida si se pide entera o por líneas, y a qué proveedores (primero los que ya nos han dado precio de esos materiales). Lo que tiene la tarifa web de un proveedor en el sistema (como Rational Stock) no hace falta pedirlo: «🌐 Actualizar desde la web» lee su página en ese momento y el precio entra solo en el presupuesto. También está «📨 Pedir precios» dentro de cada partida.' },
    { id: 208, fecha: '2026-12-14', titulo: 'El proveedor cotiza en su unidad', texto: 'En las peticiones de precio, el proveedor puede poner el precio en la unidad en que lo vende (€/kg, €/Tn, €/barra, €/m²…), tanto en el correo como en su enlace, y Planéalo lo pasa a la unidad de la línea con el peso del material: 1,20 €/kg de angular L 60×60×6 son 6,44 €/ml. Funciona también con lo pedido desde los presupuestos nuevos y con materiales que no están en la lista, si su nombre dice la medida (angular, tubo, pletina, IPE/HEB/UPN, chapa de N mm…).' },
    { id: 209, fecha: '2026-12-14', titulo: 'Perfiles y chapas, en barras y chapas enteras', texto: 'Al pedir precio desde un presupuesto, los perfiles (tubo, angular, pletina, IPE…) y las chapas se piden redondeados a lo que vende el proveedor: «2 barras de 6 ml (10 ml necesarios)», «3 chapas de 2500×1250». Vale la regla de su familia si la tiene (Artículos y categorías); si el material no está en la lista, se deduce de su nombre: barras de 6 ml (6,5 el aluminio) y chapas de 2500×1250 o las que diga el nombre. El proveedor pone el precio por barra o por chapa y Planéalo lo pasa al metro o al m² de la partida.' },
    { id: 210, fecha: '2026-12-14', titulo: 'Pedir precios desde una plantilla del banco', texto: 'En cada plantilla del banco hay un bloque «📨 Precios de proveedores». Con «Pedir precios» marcas las líneas (materiales, auxiliares, subcontratas), pones para cuánto lo quieres (100 m², 10 ud…) y eliges proveedores; perfiles y chapas van en barras y chapas enteras. Las ofertas de materiales de la lista entran solas en la lista de precios y de ahí a todas las plantillas y presupuestos que los usan; las líneas escritas a mano se actualizan con «Aplicar». Lo que tiene tarifa web del proveedor se puede leer al momento con «🌐 Actualizar desde la web».' },
    { id: 211, fecha: '2026-12-14', titulo: 'Las obras van con quien está a cargo del proyecto', texto: 'En Usuarios, las áreas del encargado son solo las de taller (sin la lista de obras). Las obras se dan solas: en cada proyecto hay un campo nuevo, «A cargo (responsable)»; el encargado que esté a cargo ve en el móvil ese proyecto, sus OT y su trabajo, lo reparte y hace su parte, esté en el taller o en obra, sin marcar nada en Usuarios.' },
    { id: 212, fecha: '2026-12-14', titulo: 'Correos de proveedores desde otra dirección', texto: 'Si un proveedor contesta desde una dirección distinta de la de su ficha (otro dominio, otra persona), Planéalo lo reconoce también por su nombre dentro del dominio (oficina@cancaules.com → Caules). Y cuando asignas a mano un correo a un proveedor, aprende esa dirección: la próxima vez lo reconoce solo y vuelve a leer los demás correos suyos que estaban sin asignar.' },
    { id: 213, fecha: '2026-12-14', titulo: 'Unir a mano un correo con su petición de precio', texto: 'Si un proveedor contesta y Planéalo no lo une a la petición (escribe desde otra dirección o sin el código SOL), se arregla en un clic. En la petición, en la tarjeta del proveedor: «📎 Su correo» y eliges su respuesta entre los correos recientes sin unir. O desde el correo, en Correo: «📎 Es respuesta a una petición…» y eliges la petición. La IA lo vuelve a leer con las líneas de la petición, queda para revisar, y Planéalo aprende esa dirección para la próxima vez.' },
    { id: 214, fecha: '2026-12-14', titulo: 'El encargado hace el parte de su equipo', texto: 'Mientras los operarios no apuntan en el móvil, el encargado confirma su parte desde Equipo › Parte de hoy. Lo que nadie ha apuntado sale en «Sin apuntar por el operario · lo confirmas tú»: «✔ Se hizo así» (las horas planificadas), «⏱ Otras horas» (desde-hasta de cada uno, o «no vino») o «✗ No se hizo» con el motivo. Con «＋ Horas que no estaban planificadas» apunta trabajo fuera del plan o tiempo no productivo. Todo queda como horas trabajadas de cada persona, apuntadas por el encargado; solo dentro de sus áreas y proyectos.' },
    { id: 215, fecha: '2026-12-14', titulo: 'Cuadrante por personas: mover en el tiempo', texto: 'En la vista de Personas ya puedes arrastrar un trabajo a otra hora en la misma fila (por ejemplo, pegarlo al anterior). Si lo sueltas en otra persona, además se le pasa. Si en ese trabajo hay más gente, se mueve para todos.' },
    { id: 216, fecha: '2026-12-14', titulo: '💡 Mejoras y errores, con captura', texto: 'Si algo falla o se te ocurre una mejora, cuéntalo desde donde estás: en el ordenador, el botón 💡 de arriba hace una foto de la pantalla y abre el formulario (puedes marcar la zona con el ratón y adjuntar más fotos). En el móvil: Yo › Mejora o error, vas a la pantalla y tocas 📸. Te llega un aviso cuando esté hecho, y en «Mis reportes» ves en qué está. Los fallos de la app se apuntan solos.' },
    { id: 217, fecha: '2026-12-14', titulo: '⌂ Inicio en el ordenador', texto: 'Al entrar en el ordenador se abre el Inicio: tus apps (las de tu rol, con sus números de pendientes) y el dashboard de tu rol (Dirección, Comercial, Operaciones o Compras) con lo que espera algo de ti. Con «✎ Ordenar» fijas, quitas y ordenas tus apps; si tienes varios roles, «Ver como» cambia el dashboard. El logo de Planéalo te lleva al Inicio desde cualquier pantalla. Las apps de cada rol se fijan en ⚙ Ajustes › Inicio por rol.', ir: '/panel.html' },
    { id: 218, fecha: '2026-12-14', titulo: 'Facturas: piezas a medida y artículo para todas', texto: 'Cuando la IA lee una factura o albarán de piezas hechas a medida (corte láser, plegado…), les pone sola el artículo genérico que mejor les va: «Chapa cortada a medida 5 mm INOX 304» si ve el material y el espesor, «Chapa plegada a medida» o «Piezas de corte láser (según plano)». Sale con «?» para que lo compruebes. Y abajo, «📦 Artículo para las N que faltan…» pone el mismo a todas las líneas sin artículo de una vez (también desde «Elegir…» marcando la casilla).', ir: '/compras.html?vista=costes' },
    { id: 219, fecha: '2026-12-14', titulo: '📊 Más estadísticas en el Inicio', texto: 'El dashboard del Inicio trae más cifras: Dirección (margen real de lo cerrado, desvío de horas, días de cobro, previsión de cobros y venta por mes frente al año anterior), Comercial (tiempo de respuesta, origen de los leads, aceptación por familia, por qué se pierden y rendimientos que se desvían), Operaciones (horas útiles, entregas a tiempo, horas extra, absentismo, incidencias y carga de 4 semanas) y Compras (gasto y plazo real por proveedor, ahorro en descuentos, compras locales y valor del almacén). Y paneles nuevos para Técnico, Encargado y RRHH.', ir: '/panel.html' },
    { id: 220, fecha: '2026-12-14', titulo: '📈 Gestor de informes', texto: 'En Administración › Informes están todos los informes: resultado por proyecto (y de cierre), cuenta por centro de coste, cartera y producción, cobros y deuda, presupuestos del periodo, clientes, precisión del presupuesto, parte por persona (para nóminas), avance de obra para el cliente, cumplimiento de plazos, incidencias, compras por proveedor, material por proyecto, inventario valorado, vacaciones y absentismo, y estado documental (CAE). Eliges los filtros, lo ves en pantalla (pulsando una columna se ordena) y lo descargas en Excel o en PDF con el formato de la empresa. Los informes de horas de siempre siguen ahí.', ir: '/gestor-informes.html' },
    { id: 221, fecha: '2026-12-14', titulo: '👥 Personas: el expediente de cada empleado', texto: 'Nuevo menú Personas. En Expedientes cada operario tiene su ficha: resumen con lo pendiente y su línea de tiempo, lo laboral (contrato, alta, fin de contrato y de prueba, categoría, jornada, encargado), sus datos, su documentación, capacidades, vacaciones, horas y ausencias. «📝 Apuntar» deja una nota en su historia. En Vencimientos ves los contratos, periodos de prueba, documentos y aniversarios que se acercan, y avisan al móvil de RRHH. Solo lo laboral: el salario y la cuenta los lleva la gestoría. Lo ve quien tiene el permiso nuevo «RRHH».', ir: '/personas.html' },
    { id: 222, fecha: '2026-12-14', titulo: '✍ RRHH: firmas, comunicados, selección y entrevistas', texto: 'El área de Personas se completa. Firmas: envías al móvil del operario la información de riesgos, las normas, la protección de datos, una autorización de máquina o la entrega de EPIs y herramienta; firma con el dedo y el PDF (con fecha, dispositivo y huella) queda en su documentación. Formación con certificado que cuenta para la CAE. Comunicados con acuse de lectura o firma, recordatorio y registro en PDF. Incorporación y salida con su lista de pasos (muchos se marcan solos) y las hojas de alta, baja y variación para la gestoría (el envío lo pulsas tú). Entrevistas de la primera semana, el primer mes, seguimiento y salida, contestadas en el móvil y resumidas por la IA. Y Selección: un puesto con su enlace para la oferta, el candidato contesta unas preguntas, la IA resume solo lo profesional y desde ahí «Contratar» crea su ficha y empieza la incorporación.', ir: '/personas.html' },
    { id: 223, fecha: '2026-12-14', titulo: '🎙 Selección: entrevista por voz con la asistente', texto: 'La entrevista de los candidatos ahora es una conversación por voz, en tiempo real, con «Sara», la asistente de IA: el candidato abre su enlace, acepta la grabación y habla como en una llamada. Sigue el guion del puesto, repregunta (como mucho dos veces) si una respuesta es vaga, no hace preguntas personales ni dice si es apto, y se despide sola. Si se corta, sigue donde lo dejó. En la ficha del candidato tienes la grabación, la conversación transcrita y el resumen con la puntuación (orientativa). En el puesto, «🎙 Probar la entrevista» te la deja hacer a ti. La voz se elige en Personas › ⚙ Ajustes.', ir: '/seleccion.html' },
    { id: 224, fecha: '2026-12-14', titulo: '🔒 Seguridad reforzada', texto: 'Revisión de seguridad de toda la aplicación: nuevas protecciones del navegador (nadie puede meter Planéalo dentro de otra web), la sesión siempre segura por HTTPS, la librería de correo actualizada y el coste por hora de las personas solo para quien lleva costes o recursos. Y los operarios que entran con PIN ya pueden abrir sus firmas, comunicados y entrevistas de RRHH.' },
    { id: 225, fecha: '2026-12-14', titulo: '🔐 Verificación en dos pasos', texto: 'Ya se puede pedir, además de la contraseña, un código de 6 cifras de una app del móvil (Google Authenticator, Microsoft Authenticator…). En Usuarios › Seguridad se elige: desactivada, opcional (cada uno la activa en Mi cuenta) u obligatoria para los roles que marques; quien no la tenga la configura la próxima vez que entre escaneando un código QR. Al activarla salen 10 códigos de recuperación por si se pierde el móvil, y un administrador puede quitársela a quien lo pierda. No cambia nada para los operarios que entran con PIN.', ir: '/usuarios.html' },
    { id: 226, fecha: '2026-12-15', si: ['compras'], titulo: '🏷 Pedidos y peticiones sin obra', texto: 'En Compras, «＋ Para centro de coste o stock» (en Pedidos y en Peticiones de precio) crea un pedido o una petición de precio que no es de ninguna obra: para un centro de coste (vehículo, máquina, taller, oficina…) o para el stock del almacén. Escribe una línea por artículo con la cantidad delante («10 ud Disco de corte 230»). Cuando llegue la factura, el coste va solo a ese centro; si es para stock, al aprobarla el material entra en el inventario y pasa a la obra cuando se consume.', ir: '/compras.html' },
    { id: 227, fecha: '2026-12-15', si: ['mi-dia', 'usuarios'], titulo: '🏗 Mi día: de qué obra y partida es cada trabajo', texto: 'En Mi día y en el Parte del móvil, cada trabajo dice ahora el alias de la obra y la partida («🏗 Garcia Cala Blanca · Barandilla P2»). La hora ya no se monta encima del título con letra grande. En Usuarios, el desplegable de roles se abre por encima del marco de la tabla.', ir: '/mi-dia.html' },
    { id: 228, fecha: '2026-12-15', si: ['compras', 'usuarios', 'correo'], titulo: '🛡 Control de seguridad del correo: virus, troyanos y fraude', texto: 'Antes de que Planéalo haga nada con un correo, lo revisa. Busca programas y scripts adjuntos, dobles extensiones («factura.pdf.exe»), documentos con macros, archivos que dicen ser un PDF y no lo son, y comprimidos con contraseña o con programas dentro. También mira si alguien se hace pasar por nuestro dominio, los enlaces que dicen una web y llevan a otra, y los correos que piden cambiar la cuenta bancaria. Lo peligroso va a 🛡 Cuarentena: no se procesa, sus adjuntos no se pueden descargar y se avisa a quien administra, que puede liberarlo o descartarlo. Lo sospechoso se procesa con aviso y no se contesta solo. Si el servidor tiene el antivirus (ClamAV), cada correo pasa también por él.', ir: '/correo.html?vista=cuarentena' },
    { id: 229, fecha: '2026-12-15', si: ['ia', 'mi-dia'], titulo: '🎙 Habla con el asistente: imprevistos y recordatorios por voz', texto: 'En el ✨ Asistente, pulsa 🎙 Hablar y conversa con Sara, la asistente de Planéalo, en tiempo real, como en una llamada. Consulta lo mismo que el asistente escrito, con tus permisos. Además apunta IMPREVISTOS («he tenido una reunión de media hora», «hemos parado una hora por una avería de la plegadora»): van al parte, y el encargado puede apuntarlos a varios operarios o a todos. También crea RECORDATORIOS y pendientes («recuérdame mañana a las 9 programar la compra de chapa del proyecto 58», «hay que pedir presupuesto de vidrio»): van a tu Lista de pendientes y, si dices la hora, te llega un aviso al móvil. Lo que cambia algo sale en una tarjeta y no se guarda hasta que pulsas ✔. Lo hablado queda en 🕘 como una conversación más. En Mi día, al apuntar algo fuera del plan, hay motivos nuevos: reunión, urgencia y revisión por un fallo.', ir: '/pendientes.html' },
    { id: 230, fecha: '2026-12-15', si: ['ia', 'mi-dia'], titulo: '🎙 Sara conversa mejor: tareas en OTs, alias y «sí» de palabra', texto: 'El dictado 🎤 se ha quitado: el botón 🎙 del asistente abre la conversación con Sara. Ahora puedes confirmarle los cambios de palabra («sí, confírmalo»), además de con ✔. Sara pregunta lo que falta, ofrece opciones si hay varias y encuentra los proyectos por su alias («Pons Almacén», «Cala Blanca»). Puede añadir tareas nuevas a una OT («añade en la 58.03 soldar refuerzos, 4 horas, taller de armado») y decirte qué recordatorios tienes. Los recordatorios están en 📋 Mis pendientes (el icono 📋 de arriba; en el móvil, Menú › Mis pendientes), y los del día salen también como tarjeta en Hoy del móvil.', ir: '/pendientes.html' },
    { id: 231, fecha: '2026-12-16', si: ['planificar', 'asignar_equipo', 'ia'], titulo: '⚡ Imprevistos a la OT: botón «＋ OT» en el parte', texto: 'En Supervisión de partes, las horas fuera del plan que se apuntaron sin obra (una reunión, una urgencia, una revisión por un fallo) tienen un botón «＋ OT». Con él las pasas a una OT: a una de sus tareas o a la tarea genérica «Contradictorios e imprevistos», que se crea sola la primera vez y no sale por planificar. Las OTs del proyecto que se nombra en la nota salen primero con ★. Vale también para lo que apuntan los operarios, antes de aceptarlo. Sara también lo hace: «he tenido una reunión de media hora sobre la obra de Cala Blanca» va a esa OT.', ir: '/parte.html' },
    { id: 232, fecha: '2026-12-16', si: ['planificar', 'asignar_equipo'], titulo: '⚡ Fuera del plan, dentro del parte del día', texto: 'En Supervisión de partes, lo que se apuntó sin planificar (imprevistos, reuniones, horas en una tarea sin tramo) sale ahora en «Lo planificado», en el bloque ⚡ Fuera del plan, con el total de horas. Cada apunte se puede corregir con ✎: cambiar las horas, pasarlo a otra tarea u OT (o a «Contradictorios e imprevistos») o dejarlo sin obra con su motivo. También se puede imputar con ＋ OT o quitar. Se puede cambiar mientras el día esté abierto; al cerrar el parte queda fijo.', ir: '/parte.html' },
    { id: 233, fecha: '2026-12-16', si: ['rrhh'], titulo: '🩺 Seguimiento de bajas médicas', texto: 'En Personas, el expediente de cada operario tiene la pestaña 🩺 Bajas médicas. Abres la baja (fecha, tipo, duración estimada, mutua y próxima revisión) y apuntas cada parte de confirmación o el alta, con el parte adjunto si quieres. No se guarda nada médico: solo fechas y trámites. La ausencia del cuadrante se lleva sola («de baja · revisión el 17/01»). Te avisa el día de la revisión si no la has apuntado y un mes antes de los 365 días. Con el alta, avisa a quien planifica de cuándo vuelve y le llega una entrevista de vuelta al móvil. Las bajas abiertas salen en Inicio (RRHH), y Sara también las lleva: «a Juan le han confirmado la baja, próxima revisión el 20 de enero».', ir: '/personas.html' },
    { id: 234, fecha: '2026-12-16', si: ['planificar', 'asignar_equipo', 'recursos'], titulo: '🔄 Parte automático por actividad (logística, oficina técnica y compras)', texto: 'Para quien salta de OT en OT todo el día. Su jornada (7–15) se reparte sola entre las OTs según lo que ha hecho en Planéalo: recepciones de material, cargas, entregas en obra, pedidos y peticiones de precio, planos, escandallos, despieces… Las horas van a la tarea «Logística y control de material», «Oficina técnica» o «Compras y gestión de material» de cada OT, que se crea sola. Lo que no es de ninguna obra queda como almacén o gestión sin obra. Lo planificado, los imprevistos y las ausencias se respetan. Se calcula a partir de las 15:15 y al cerrar el parte, y queda aceptado. En el parte sale con 🔄: se corrige con ✎ (y ya no se toca) o se rehace con «🔄 Rehacer el reparto». Se activa en Recursos › Operarios › Parte automático.', ir: '/parte.html' },
    { id: 235, fecha: '2026-12-16', si: ['planificar', 'asignar_equipo', 'ia', 'mi_dia'], titulo: '📐 Onshape y tomas de medidas en el parte automático', texto: 'El parte automático de oficina técnica cuenta también el modelado en Onshape: los documentos de proyecto que la persona ha modificado ese día pesan como trabajo de ese proyecto (en su OT de ingeniería u oficina técnica, si la hay). Gasta una llamada a la API de Onshape al día y se puede apagar en ⚙ Ajustes › Planos y Onshape. Las reuniones y tomas de medidas en obra se apuntan como imprevisto: hay un motivo nuevo, «Toma de medidas en obra», que con la OT va a su «Oficina técnica». Por ejemplo, a Sara: «he estado de 10 a 12 tomando medidas en la obra de Cala Blanca». El reparto automático respeta esas horas aunque el encargado aún no las haya aceptado.', ir: '/ajustes.html' },
    { id: 236, fecha: '2026-12-16', si: ['proyectos', 'planificar', 'presupuestos', 'informes', 'recursos', 'costes', 'certificar', 'compras', 'rrhh'], titulo: '🗂 Parte de oficina por actividad y 📜 Movimientos del proyecto', texto: 'El parte automático llega a toda la oficina: comercial, administración, RRHH y operaciones (además de logística y oficina técnica). Cada cambio que se hace en Planéalo queda apuntado con su proyecto, y con eso el día se reparte solo: lo de un proyecto va a su OT «Gestión del proyecto» (que se crea sola, con una tarea por departamento), lo de un presupuesto o lead sin proyecto es preventa, y lo demás va a Estructura. Lo planificado (por ejemplo, si Operaciones asigna a logística el corte de tubos de una OT) se respeta. Nueva pantalla Recursos › 🗂 Parte de oficina: cada uno ve y corrige el suyo, dirección ve el de todos y el coste de vender. En Proyectos, «📜 Movimientos» enseña las horas de gestión por departamento frente a los gastos generales presupuestados y lo que se ha hecho. Se activa por persona en Recursos › ficha › Parte automático.', ir: '/oficina.html' },
    { id: 237, fecha: '2026-12-16', si: ['presupuestos', 'costes', 'componer'], titulo: '🧭 El presupuesto, en seis pasos', texto: 'La pantalla del presupuesto se ordena en seis pasos con una barra arriba: Encargo → Qué se pide → Componer → Revisar → Documento → Enviar y seguir. Cada paso dice si está hecho o qué le falta, y se puede saltar a cualquiera; al abrir un presupuesto se va al primero con algo pendiente. A la derecha, siempre: cuánto va (coste, venta, margen, total), lo pendiente (preguntas, partidas por completar, observaciones) y lo que toca ahora. En «Componer» cada partida dice si está compuesta, sin precio o sin componer, con su acción; los márgenes pasan a «Revisar», con las observaciones del Interventor y el visto bueno de cada partida. «Enviar» no se abre hasta que no quede nada sin componer, sin precio ni sin revisar.', ir: '/presupuestos2.html' },
    { id: 238, fecha: '2026-12-16', si: ['componer'], titulo: '🤖 Compositor: la IA en un panel a la derecha', texto: 'En el compositor, todo lo de la IA pasa a un panel fijo a la derecha: qué ha hecho (resumen en tres líneas, «Ver todo»), las dudas (cada una con «✓ Así está bien» o «💬 Responder») y la conversación siempre abierta, con «Rehacer con IA». El borrador ocupa el centro desde arriba; las horas compuestas frente a las vendidas se ven en cada partida, y «⚖ Ajustar a lo vendido» sale junto a «Comprobar» cuando alguna se pasa. JSON y descartar, en «⋯ Más». Con ⇥ el panel se pliega para tener todo el ancho.', ir: '/compositor.html' },
    { id: 239, fecha: '2026-12-16', si: ['comercial', 'proyectos', 'componer'], titulo: '📁 Expediente: el mismo código del lead al proyecto', texto: 'Cada lead nuevo nace con un código de expediente (26-001, 26-002…) que pone Planéalo y nadie tiene que rellenar ni cambiar. Su presupuesto lo conserva, el proyecto nace con él y sus OT son 26-001.01, 26-001.02… Un presupuesto más del mismo expediente (ampliación, otra opción) es 26-001-2. Junto al código hay un «Alias» («Casa Pons», «Hotel Binibeca»): el nombre corto con el que todos lo reconocen, común al lead, sus presupuestos y el proyecto. En el lead, «🏗 Crear el proyecto ya» abre el proyecto en el momento, sin esperar a un presupuesto aceptado (urgencias, trabajos por administración, garantías); el lead pasa a «Ya son presupuesto o proyecto». Lo de antes conserva sus códigos de siempre.', ir: '/presupuestos2.html?v=leads' },
    { id: 240, fecha: '2026-12-16', si: [], titulo: '📅 Agenda: citas, tareas y ausencias en un calendario', texto: 'Nueva pantalla 📅 Agenda (menú de apps, junto a Mis pendientes): tu semana con tus citas, tus tareas de OT asignadas, tus ausencias, tus pendientes con fecha y los festivos; en el móvil, el día en lista. ＋ Cita, o toca un hueco: qué, cuándo, con quién y «¿De qué es?» (busca un expediente por código, alias, cliente u obra, o un centro de coste). Si pones una cita a otra persona, le llega un aviso. Desde un lead o un presupuesto, «📅 Cita» la pone ya con su expediente. Cada uno ve su agenda; quién ve la de quién se configura por rol en ⚙ (Operaciones, por ejemplo, la de todos menos Dirección). Las citas privadas de otro se ven como «Ocupado».', ir: '/agenda.html' },
    { id: 241, fecha: '2026-12-16', si: [], titulo: '📱 Móvil más ordenado y 🎙 Sara a un toque', texto: 'En el móvil: arriba, junto a la lupa, ✨ para escribir al asistente y «🎙 Sara» para hablarle directamente. En Hoy salen primero tus citas del día (de la 📅 Agenda) y, en «Te espera», los filtros por área solo aparecen para las que tienen algo, con su número. «Yo» se agrupa en Mi trabajo (pendientes, agenda, compras…), Mi tiempo y mis datos, y Ajustes y ayuda; lo de taller (Mi mes, No vengo, PIN, capacidades) solo sale a quien apunta su día.', ir: '/mi-dia.html' },
    { id: 242, fecha: '2026-12-16', si: [], titulo: '📅 La Agenda, en la barra de abajo del móvil', texto: 'En el móvil, la 📅 Agenda tiene su propia pestaña abajo, junto a Hoy: el día en lista, ‹ › para cambiar de día, ＋ Cita y, si tu rol lo permite, la agenda de otra persona. Si tienes más de tres pestañas, en Yo › Pestañas de abajo eliges cuáles se ven.', ir: '/mi-dia.html' },
    { id: 243, fecha: '2026-12-16', si: [], titulo: '📅 Agenda: Día, Semana y Mes, y deslizar para pasar', texto: 'La Agenda tiene tres vistas: Día, Semana y Mes (recuerda la última que usaste). En el móvil, desliza a la izquierda o a la derecha para pasar al día, la semana o el mes siguiente o anterior; en el Mes, cada punto es algo de ese día y tocar el día lo abre. La ficha de la cita ocupa la pantalla del móvil, con Guardar arriba y abajo; «Con quién» muestra solo a quien va (✕ para quitar) y «＋ Añadir persona» busca por nombre o rol; «Prevista · Hecha · No se hizo» se marca con un toque; y al mover la hora de inicio, la de fin se mueve con ella.', ir: '/agenda.html' },
    { id: 244, fecha: '2026-12-16', si: ['usuarios'], titulo: '👥 Una persona, una cuenta: fusionar cuentas repetidas', texto: 'Al poner el PIN a alguien que ya tenía cuenta con email se creaba otra cuenta solo para el móvil, y esa persona salía dos veces (en la agenda, en los avisos…). Desde ahora el PIN va a su cuenta de siempre. Las que ya estaban repetidas salen en Personas › Usuarios, en «👥 Cuentas repetidas»: «Fusionar…» enseña antes qué pasa de una a otra (citas, partes, pendientes, sesiones, el PIN) y, al confirmarlo, todo queda en la cuenta con email y la otra se desactiva. No se puede deshacer.', ir: '/usuarios.html' },
    { id: 245, fecha: '2026-12-16', si: [], titulo: '📱 App del móvil más ordenada: cada cosa en un solo sitio', texto: 'Hoy: «📋 Mis pendientes» es una tarjeta más de «Te espera» (con lo prioritario, lo de hoy y los recordatorios) y «✔ Por aprobar» lo junta todo. Agenda: sustituye a «Mi mes»; en la semana y el mes verás también las horas trabajadas de cada día. ＋: «📷 Capturar» abre la cámara y luego dices qué es (incidencia, medidas, lead…); además «📅 Cita», «Leer etiqueta» y «Escanear documento»; «Compra local» y «No vengo» como atajos. Yo, en pocas filas: 🛒 Compras (pedidos y compras locales juntos), 🌴 Ausencias (vacaciones, faltas y retrasos), 👤 Mis datos (perfil, documentos y capacidades), ⚙ Ajustes del móvil (avisos, PIN, pestañas) y ❓ Ayuda y sugerencias. «Dónde está cada cosa» pasa a Almacén.', ir: '/mi-dia.html' },
    { id: 246, fecha: '2026-12-17', si: [], titulo: '📋 Mi bandeja y pendientes en una pantalla, y 📅 la Agenda arriba', texto: 'La bandeja de capturas (lo capturado por todos, por clasificar) ya no es una pantalla aparte: quien planifica la tiene arriba de sus pendientes, en «📋 Mi bandeja y pendientes», abierta cuando hay algo por clasificar. Junto al 📋 de la barra de arriba está ahora el 📅: abre la Agenda y su número son las citas que te quedan hoy.', ir: '/pendientes.html' },
    { id: 247, fecha: '2026-12-17', si: [], titulo: '📥 Inbox, pendientes y calendario en una sola pantalla', texto: '«📋 Mi bandeja y pendientes» es ahora un centro único a lo ancho. Arriba, una sola botonera: 📥 Inbox · 📋 Mis pendientes · tus departamentos · ⏳ Esperando, y la caja para capturar (va a tu inbox). Debajo, tres columnas: la lista, lo seleccionado con su expediente (proyecto, presupuestos, citas, notas) y tu calendario. Lo del inbox se decide una vez: ✓ Hecho, 📅 Cita, ⚡ Pendiente (a tu lista), 👉 Pasar a… (te queda en Esperando hasta que lo resuelva), 🛠 Tarea de OT, 📎 Guardar en el expediente o 🗑 Descartar. Arrastra algo del inbox o de tus pendientes al calendario para ponerle hora. Quien planifica ve también lo del taller.', ir: '/pendientes.html' },
    { id: 248, fecha: '2026-12-17', titulo: 'Calendario: operarios plegables, mes por proyecto y «No se hizo»', texto: 'En la vista semana por operarios, cada persona se puede plegar (▸ / ▾ junto al nombre, o «Plegar» / «Desplegar» / «Auto» arriba): plegada, cada día muestra una línea por proyecto con sus tareas, horas, franja y cómo fue cada una. Arrastrar esa línea mueve todas sus tareas de ese día a otro día u otra persona; un clic la despliega. En la vista mes, «Agrupar por» Proyecto (con las iniciales de quién va), Operario o Tarea. Y si una tarea ya cerrada en el parte al final no se hizo, ábrela y pulsa «↩ No se hizo: pasarlo a otro día»: al intentar arrastrarla, el calendario ahora te lo explica.' },
    { id: 249, fecha: '2026-12-17', si: ['rrhh'], titulo: '📥 Correo de RRHH (rrhh@)', texto: 'Lo que llega a la cuenta de RRHH lo lee la IA. Las <b>candidaturas</b> entran en Selección, en el puesto que encaja y con su CV. Los <b>justificantes, partes de baja, certificados de formación, reconocimientos médicos y papeles de la gestoría</b> se guardan en el expediente de la persona. Lo que cambia el cuadrante (justificar una falta, poner, alargar o cerrar una baja) lo confirmas tú. Las nóminas solo se archivan. Lo que no esté claro queda en <b>Personas › 📥 Correo de RRHH</b>. Estos correos solo los ve quien tiene el permiso RRHH. La cuenta se pone en Correo entrante › Cuentas de correo › Para qué es: RRHH.', ir: '/personas.html?correo=1' },
    { id: 250, fecha: '2026-12-17', titulo: '💬 Menciones con @nombre', texto: 'En cualquier caja de texto de Planéalo, escribe <b>@</b> y unas letras del nombre: sale la lista de personas; elige con ↑ ↓ e Intro o con un clic. Al guardar, a esa persona le llega un aviso «💬 … te menciona» con el texto, que abre la pantalla desde la que se escribió. Sirve también escribir solo el nombre (@sofia) si nadie más se llama igual. Cada uno puede quitar este aviso en Mi cuenta › Avisos. En el Inbox, «Tarea de OT» muestra ahora las OT agrupadas por proyecto.' },
    { id: 251, fecha: '2026-12-17', titulo: '⧉ Clonar un presupuesto para otra constructora', texto: 'En la cabecera del presupuesto, junto a «📅 Cita», el botón <b>⧉ Clonar</b> hace una copia entera: capítulos, partidas, mediciones, descomposición, márgenes, preguntas, redacción y los archivos del expediente. Eliges la constructora (o la creas) y el título. La copia es un presupuesto nuevo, con su propio código y en preparación; no se copian el contacto, el envío, la aceptación ni las observaciones del Interventor. En el historial de los dos queda de dónde sale.' },
    { id: 252, fecha: '2026-12-18', titulo: '⏱ Inbox: apuntar horas ya trabajadas', texto: 'Si una captura dice cuándo trabajaste («de 9 a 13 estuve en PK07…»), el botón <b>✓ Hecho</b> pasa a «✓ Hecho · apuntar 4 h». Al pulsarlo salen la fecha (la de la captura, o la de ayer si dice «ayer»), las horas y la OT: «Gestión del proyecto» (se crea sola) o cualquier OT abierta del proyecto que pongas en «¿De qué es?». «Apuntar y cerrar» lo deja en tu parte de ese día como línea manual (el reparto automático ya no la mueve) y cierra la captura. Si el parte de ese día está cerrado, hay que reabrirlo antes.' },
    { id: 253, fecha: '2026-12-18', titulo: '✂ Facturas y gastos: varios tiques en una subida', texto: 'Si subes de una vez fotos de documentos distintos (varios tiques, o una factura y otra de otro proveedor), la IA ya no lee solo el primero: cada documento pasa a ser el suyo (DC- nuevo, con sus páginas) y se lee por separado. En el primero queda el aviso «✂ separados en DC-…». Una factura de varias páginas, o con sus albaranes detrás, sigue siendo un solo documento. Para uno ya aprobado: «Reabrir» y «⟳ Volver a leer».' },
    { id: 254, fecha: '2026-12-18', si: ['planificar'], titulo: '✨ Planificador (fase 1)', texto: 'En el cuadrante, el botón <b>✨ Planificar</b> pide una propuesta para los próximos días laborables (y cada día laborable a las 14:00 llega una sola, con aviso a Operaciones). Coloca lo «Por planificar» y recoloca lo afectado por ausencias, solapes o lo que no se hizo, con el porqué de cada cambio. Se ve en fantasma (✨, borde discontinuo) en Semana › Operarios; marcas lo que quieres y «Aplicar lo marcado» lo hace con las mismas comprobaciones que arrastrar a mano. Lo que no resuelve sale como pregunta. En «⚙ Ajustes e instrucciones» se le escriben las reglas de la casa, la hora y los días. Siguientes fases: coordinar con obra y subcontratas, y aprender.', ir: '/?plan=1' },
    { id: 255, fecha: '2026-12-20', si: ['usuarios'], titulo: '🔑 Quitar el PIN ya no desactiva la cuenta', texto: 'Si a alguien con cuenta de email (y contraseña) le quitas el PIN, ahora solo pierde la entrada con PIN en el móvil o la tablet: sigue entrando con su email. Antes se desactivaba la cuenta entera. Las cuentas de administración que quedaron fuera por esto se han vuelto a activar.', ir: '/usuarios.html' },
    { id: 256, fecha: '2026-12-20', titulo: '🔎 Capturar: «¿De dónde es?» se escribe y filtra', texto: 'Al capturar, el desplegable «Sin indicar» ahora es un buscador: escribe unas letras y filtra entre lo que estás haciendo hoy, las OTs abiertas, los proyectos, los presupuestos, las máquinas y vehículos y las áreas de la empresa (oficina, taller…). Lo que eliges acompaña a la captura en la bandeja.', ir: '/capturar.html' },
    { id: 257, fecha: '2026-12-22', si: ['planificar'], titulo: '✏️ Dibuja un hueco en el cuadrante', texto: 'En la vista día (Áreas u Operarios), pincha en una zona vacía de una fila y arrastra: al soltar eliges si es para alargar una tarea, una tarea nueva en una OT o una OT nueva, con la hora de inicio y fin editables. En la fila de una obra solo salen sus proyectos. El hueco gasta primero la bolsa de la tarea (sus horas sin planificar); lo que pase de ahí es extra sobre lo estimado y pide el motivo, que sale en el rendimiento.', ir: '/index.html?periodo=dia' },
    { id: 258, fecha: '2026-12-22', si: ['planificar'], titulo: '✏️ Dibujar huecos también en la vista semana', texto: 'En la vista semana (Áreas u Operarios) pincha en el espacio libre de un día y arrastra por los días de la fila: sale la misma ficha, con la jornada entera de cada día (horas editables). Se crea un tramo por día laborable; la bolsa de la tarea se gasta en orden y lo que pase de ella es extra con su motivo.', ir: '/index.html?periodo=semana' },
    { id: 259, fecha: '2026-12-22', si: ['mostrador'], titulo: '🧾 Mostrador: ventas rápidas en la herrería', texto: 'Para quien viene a por un corte o una barra: Comercial › Mostrador (y en el móvil, Mi día › ＋ › Mostrador). Cliente (o uno nuevo con nombre y teléfono; avisa si ya existe), material de la lista con precio sugerido (coste + margen) y lo que se cobró la última vez, cortes por minutos, y cobro en efectivo, tarjeta o Bizum. Justificante para imprimir o mandar por WhatsApp, caja del día con cierre del efectivo y un Excel por lotes para pasarlo a Factusol. El margen y la tarifa del taller se ponen en ⚙ Ajustes del mostrador.', ir: '/mostrador.html' },
    { id: 260, fecha: '2026-12-22', si: ['mostrador', 'planificar'], titulo: '👷 Mostrador: quién hizo el trabajo va a su parte', texto: 'En una venta de mostrador, el corte o trabajo de taller lleva quién lo hizo y los minutos: se apunta solo en su parte del día como «Mostrador (venta en el taller)», acabando a la hora de la venta, y en la supervisión de partes sale en «Fuera del plan». En la caja del día, el botón 👷 de cada venta cambia la persona o los minutos, o añade quién preparó el material aunque no se cobrara aparte. Las horas van al centro de coste Mostrador.', ir: '/mostrador.html?vista=caja' },
    { id: 261, fecha: '2026-12-22', si: ['planificar', 'mostrador'], titulo: '🧾 El cuadrante enseña lo hecho fuera del plan', texto: 'En la vista Operarios del cuadrante, lo que alguien hizo sin estar planificado (una venta de mostrador, un imprevisto…) sale en su fila con su hora real: una franja verde rayada en la vista de día y una etiqueta en la semana. Al pulsarla se abre el parte de ese día, donde se corrige o se pasa a una OT.', ir: '/index.html' },
    { id: 262, fecha: '2026-12-22', si: ['mostrador', 'planificar'], titulo: '✂️ Un trabajo de mostrador parte la tarea que se estaba haciendo', texto: 'Si quien hace un corte de mostrador estaba planificado en otra tarea a esa hora, el tramo se parte solo: el trozo de antes se queda y el de después empieza al acabar el corte y conserva la hora de fin (el MOS queda en medio y le quita su tiempo a la tarea). Se mueven las personas que hicieron el trabajo y las máquinas propias del tramo; las subcontratas, los alquileres y quien no participó siguen en el tramo original. El tiempo de taller mínimo es de 30 minutos. Si se anula la venta o se cambia quién lo hizo, el tramo vuelve a como estaba (si no se ha cerrado en el parte).', ir: '/index.html' },
    { id: 263, fecha: '2026-12-22', si: ['planificar', 'mostrador'], titulo: '⏱ Todo de 15 en 15 minutos, y el MOS se mueve como una tarea', texto: 'El cuadrante, los partes, las tareas y el mostrador usan ahora el mismo paso: 15 minutos. En el cuadrante por operarios, un trabajo de mostrador (o un imprevisto) se arrastra para cambiarlo de hora, se estira por los bordes y, al pulsarlo, deja escribir la hora exacta. Al mover un MOS, la tarea que interrumpe se vuelve a partir y conserva su hora de fin; lo cobrado no cambia. El MOS dura como mínimo 30 minutos. Con el parte del día cerrado no se puede mover.', ir: '/index.html' },
    { id: 264, fecha: '2026-12-22', si: ['componer'], titulo: '💬 Compositor: la conversación ya crea y divide partidas, y lee archivos', texto: 'En el panel 🤖 del Compositor puedes pedir «sepáralo en 4 partidas», «une la 02 y la 03», «añade una OT de transporte» o «quita la pintura»: la IA cambia el borrador y te dice qué ha tocado. Al dividir una partida se reparten su material, sus tramos y su importe vendido. Con 📎 (o arrastrando y pegando) le pasas PDF, fotos o Excel. Cada respuesta con cambios lleva «↶ Deshacer estos cambios», que sigue ahí aunque recargues. Mientras trabaja, el borrador no se puede tocar, pero puedes salir de la pantalla.', ir: '/compositor.html' },
    { id: 265, fecha: '2026-12-22', si: ['planificar', 'proyectos'], titulo: '🔎 Encontrar una obra en el cuadrante', texto: 'En la vista Áreas (día y semana) hay un buscador de filas: escribe la obra, el código del proyecto, el alias, el cliente o el área. «Solo obras con trabajo» esconde las que no tienen nada esos días; al coger una tarea de «Por planificar», la fila de su obra aparece para soltarla. Y el 📍 de cada proyecto en «Por planificar» te lleva a su fila. Las obras internas (Centros de coste › Obras internas) ya nacen con su fila en el cuadrante.', ir: '/index.html' },
    { id: 266, fecha: '2026-12-23', si: ['planificar'], titulo: '🧩 Hueco nuevo: elige la partida', texto: 'Al dibujar un hueco en el cuadrante, después del proyecto se elige la partida, y solo salen sus OTs (o sus tareas, al alargar). Con «Todas las partidas», las OTs van agrupadas por la suya. La OT nueva también se crea dentro de su partida. Al pasar horas a una OT en la supervisión de partes, cada OT dice de qué partida es.', ir: '/index.html' },
    { id: 267, fecha: '2026-12-23', si: ['planificar'], titulo: '✎ Cambia la tarea desde su ficha del cuadrante', texto: 'En la ficha de una tarea, «✎ Editar» cambia el nombre, las horas, los operarios, el área prevista y las notas; «✎ Requisitos» cambia lo que hay que saber hacer y las máquinas o subcontratas que pide. Es lo mismo que en Proyectos, sin salir del cuadrante. Los tramos ya colocados no se mueven.', ir: '/index.html' },
    { id: 268, fecha: '2026-12-23', si: ['planificar'], titulo: '⏱ La máquina, solo el rato que se usa', texto: 'En la ficha del cuadrante, pulsa la hora de una máquina o de una persona asignada y elige su rato: 15 min, 30 min, 1h… o de qué hora a qué hora. El resto del tramo queda libre para otra tarea. Si no es todo el tramo, el bloque lo dice: «◇ 30 min · Toro». Para el rato entero, «Todo el tramo».', ir: '/index.html' },
    { id: 269, fecha: '2026-12-23', si: [], titulo: '👥 Reuniones: se convocan, ocupan el cuadrante y sus horas van solas al parte', texto: 'En la Agenda o en el cuadrante, <b>👥 Reunión</b>: reunión interna, con un cliente, visita a obra, toma de medidas o formación. Elige quién va (también operarios), la sala o el lugar, el viaje y de qué es: un proyecto, un presupuesto, un lead o un cliente nuevo. Antes de convocar ves cuántas horas son y qué tareas corta. Si corta trabajo, lo autoriza Operaciones; hasta entonces el cuadrante no cambia. La tarea se parte y conserva su hora de fin, y si anulas la reunión vuelve a como estaba. Al terminar, sus horas entran solas en el parte de cada uno. El operario la ve en Mi día, con la hora de salir.', ir: '/agenda.html' },
    { id: 270, fecha: '2026-12-23', si: ['planificar'], titulo: '👥 Las reuniones y el mostrador, también en la vista por áreas', texto: 'En el cuadrante por áreas (día y semana) hay una fila arriba con las reuniones y los trabajos de mostrador, y quién va. La reunión sale además en la fila de su sala o puesto. En la ficha de la reunión puedes reservar una sala o un puesto de oficina.', ir: '/index.html' },
    { id: 271, fecha: '2026-12-23', si: ['planificar'], titulo: '✂️ Una salida imprevista parte la tarea que estabas haciendo', texto: 'Si alguien deja lo que hace para otra cosa (tomar medidas, una urgencia), su tarea se parte: sigue después y conserva la hora de fin. Está en tres sitios: al dibujar un <b>hueco nuevo</b> encima de alguien ocupado (sale ya marcado), al <b>arrastrar a una persona</b> a un tramo que coincide con otro suyo, y en <b>Solucionar</b> del aviso «solapado». Si mueves la salida ese día, el corte se mueve con ella; si la quitas o la pasas a otro día, la tarea vuelve a estar entera.', ir: '/index.html' },
    { id: 272, fecha: '2026-12-23', si: [], titulo: '☀️ Planéalo en claro: elige tus colores', texto: 'Pulsa tu nombre (arriba a la derecha) y en <b>Colores de la pantalla</b> elige Oscuro, Claro, Claro suave o el de tu aparato. En el móvil está en Yo › Ajustes del móvil. Es solo para ti y te sigue al ordenador, al móvil y a la tablet. Rojo, naranja y verde significan lo mismo en todos.' },
    { id: 273, fecha: '2026-12-23', si: ['planificar', 'asignar_equipo'], titulo: '👤 Supervisión de partes, por personas', texto: 'La pantalla es nueva y tiene dos pasos. En <b>Personas</b> ves la jornada de cada uno dibujada y, arriba, solo quien tiene algo sin explicar (desde 15 minutos): eliges qué hizo y pasa a la siguiente. En <b>Tareas</b> dices cómo queda cada una: Terminada, Sigue igual, Faltan horas o No se hizo. Se puede cerrar el día con horas sin explicar, pero avisa y queda anotado. Las horas de más las autoriza Operaciones o Dirección. También se usa desde el móvil.', ir: '/parte.html' },
    { id: 274, fecha: '2026-12-23', si: 'costes', titulo: '📊 Los costes de un proyecto, de un vistazo', texto: 'Al abrir un proyecto en Control de costes, lo primero es la respuesta: lo que va a costar, frente a lo presupuestado, y si se gana o se pierde. Debajo, qué conviene mirar, en qué se va el dinero y lo que deja cada partida. El <b>precio de venta</b> de todas las partidas se pone de una vez, y en <b>Ajustes</b> eliges desde qué desviación avisa (5 %).', ir: '/costes.html' },
    { id: 275, fecha: '2026-12-23', si: 'costes', titulo: '📊 Control de costes: qué proyectos necesitan atención', texto: 'La lista empieza por los proyectos que se pasan de lo presupuestado o pierden dinero, con el motivo en una frase. Después, los que no tienen todos los precios de venta y los que van bien. Se busca por proyecto o cliente, y los cerrados están al final.', ir: '/costes.html' },
    { id: 276, fecha: '2026-12-23', si: 'costes', titulo: '📊 La IA calcula lo que va a costar', texto: 'De los presupuestos importados de un PDF solo se sabía el precio de venta. Ahora, en Control de costes, pulsa <b>Estimar con IA</b> (una partida o todas): usa las horas y el material que ya tenga el proyecto y completa lo demás con las plantillas y la lista de precios. Se abre una pantalla con el desglose para revisarlo, cambiarlo y aceptarlo. Hasta que lo aceptas no cuenta, y el precio de venta no cambia. Al importar un PDF nuevo se estima solo; se ve con <b>Coste estimado</b> en el presupuesto.', ir: '/costes.html' },
    { id: 277, fecha: '2026-12-23', si: 'compras', titulo: '📧 Crear un pedido desde su correo', texto: 'Si llega la confirmación de algo que se pidió por teléfono o en la web del proveedor y no estaba en Planéalo, ábrela en <b>Correo entrante</b>: la IA lee el proveedor, su número, las fechas y las líneas. Tú eliges para qué <b>partida, OT o tarea</b> es (o si es para stock o un vehículo), lo revisas y pulsas <b>Crear el pedido</b>. Cuenta en los costes y Logística lo ve por recibir. Al proveedor no se le envía nada.', ir: '/correo.html' },
    { id: 278, fecha: '2026-12-24', titulo: 'La fecha del cuadrante, a la vista', texto: 'La fecha está ahora encima del calendario, en grande, con su semana y cuánto falta desde hoy. Tócala para elegir otra; las flechas avanzan un día, una semana o un mes según la vista. «Hoy» se ilumina cuando estás viendo otra fecha.', ir: '/index.html' },
    { id: 279, fecha: '2026-12-24', si: ['proyectos', 'escandallo', 'planificar'], titulo: '📦 Paquete de taller: planos, corte y modelo en un ZIP', texto: 'En una <b>OT de diseño</b>, en «Planos y documentos», arrastra el ZIP que sacas de Onshape, Claude o ChatGPT. Planéalo lo ordena, dice qué cambia respecto a la revisión anterior y guarda lo pendiente. Cuando Operaciones pulsa <b>Válido para fabricar</b>, los planos salen solos en fabricación y montaje. Ahí mismo puedes <b>descargar las instrucciones para la IA</b>.', ir: '/proyectos.html' },
    { id: 280, fecha: '2026-12-24', titulo: '¿Se puede empezar?', texto: 'En el detalle de cada tarea del cuadrante, y en las OT del móvil, sale lo que tiene y lo que le falta para empezar: planos aprobados, material y lo que va antes.', ir: '/index.html' },
    { id: 281, fecha: '2026-12-24', si: 'proyectos', titulo: '📦 Del paquete al proyecto: tareas, horas y material',
      texto: 'Si el ZIP trae sus tareas, pulsa <b>Pasarlos a este proyecto…</b> en la tarjeta del paquete (Proyectos › la OT de diseño › Planos y documentos). Eliges a qué partida y OT va cada fase y ves las horas de antes y de después. El cliente, los precios y lo que ya esté empezado, planificado o pedido no cambian.', ir: '/proyectos.html' },
    { id: 282, fecha: '2026-12-26', titulo: '📚 Biblioteca: vídeos y documentos con índice', texto: 'Pega el enlace de un vídeo de YouTube (o en Android, <b>Compartir › Planéalo</b>) y la IA escribe de qué va y un índice: tocas un punto y se abre en ese segundo. También con PDF y páginas web. Está en <b>Recursos › Biblioteca</b> y, en el móvil, en <b>Yo</b>.', ir: '/biblioteca.html' },
  ],
};
