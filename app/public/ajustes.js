/* Planéalo · ⚙ Ajustes: la puerta única a la configuración de toda la aplicación.
   Cada sección enseña solo lo que el usuario puede configurar y lleva a donde se cambia. Lo personal (Mi cuenta, mis avisos)
   sigue en el nombre y en la campana de la cabecera. */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...hijos) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const h of hijos.flat(Infinity)) if (h != null && h !== false) n.append(h);
    return n;
  };
  // [icono, sección, qué es, [[texto, href, permisos, detalle]]]
  const SECCIONES = [
    ['🏢', 'Empresa', 'Lo que sale en los PDF y en los correos, y las reglas de las compras', [
      ['Datos de la empresa, condiciones de los pedidos y límite de aprobación', '/compras.html?vista=ajustes', ['aprobar_compras', 'usuarios'], 'Razón social, CIF, contacto, web; condiciones que salen en los pedidos; importe a partir del cual un pedido se aprueba']]],
    ['👥', 'Usuarios y accesos', 'Quién entra y qué puede hacer', [
      ['Usuarios, roles y permisos', '/usuarios.html', 'usuarios', 'Altas, roles con sus permisos, enlaces de activación'],
      ['Entrada con PIN y dispositivos autorizados', '/usuarios.html', 'usuarios', 'Operarios con PIN, tablets comunes y móviles']]],
    ['📐', 'Planos y Onshape', 'La conexión con Onshape para crear los documentos de los proyectos y traer sus planos', [
      ['Conexión con Onshape', '/onshape.html', 'usuarios', 'Claves de la API, documento modelo y carpeta de los clientes']]],
    ['🤝', 'Comunicación con el cliente', 'Cuánto hace Planéalo solo con los clientes: acuses, preguntas, recordatorios, respuestas y envío del presupuesto', [
      ['Nivel de automatización', '/comunicacion-cliente.html', 'usuarios', 'Manual, asistido (la IA lo prepara y tú lo envías) o automático, para cada tipo de correo']]],
    ['🛟', 'Copias de seguridad', 'Copias cifradas cada noche en vuestro Google Drive, y cómo recuperar todo si cae el servidor', [
      ['Copias de seguridad', '/copias.html', 'usuarios', 'Google Drive, contraseña de las copias, hora, estado y copias hechas'],
      ['♻ Recuperar desde una copia', '/recuperar.html', 'usuarios', 'Abrir una copia aparte y traer de ella un proyecto, un cliente, áreas enteras… con lo que haga falta y sus archivos; se puede deshacer'],
      ['📘 Documentación: copias y recuperación', '/manual.html?doc=recuperacion', 'usuarios', 'Puesta en marcha, responsables y comprobaciones, y cómo recuperar todo si cae el servidor']]],
    ['🔌', 'Integraciones (API)', 'Conectar otros programas (Contasol/Factusol, Excel, Power BI, webs) para sacar y meter datos', [
      ['Claves de la API y registro', '/integraciones.html', 'usuarios', 'Una clave por programa, qué puede leer o escribir, desde qué IP, caducidad y cada llamada'],
      ['📘 Documentación API', '/manual.html?doc=api', 'usuarios', 'Normas de uso, acceso, recursos, escritura, errores y recetas (Contasol, Factusol, Excel, Power BI)']]],
    ['⌂', 'Inicio por rol', 'Lo que ve cada rol al entrar en el ordenador: sus apps (Launchpad) y su dashboard', [
      ['Apps de cada rol', '/panel.html?roles=1', 'usuarios', 'Qué apps salen en el Inicio de cada rol y en qué orden; cada persona puede ajustar las suyas']]],
    ['🧹', 'Reiniciar datos', 'Vaciar lo de las pruebas conservando áreas, recursos, catálogo, proveedores, clientes…', [
      ['Reiniciar datos', '/reinicio.html', 'usuarios', 'Elegir qué se vacía, vista previa, copia antes de borrar y restaurar']]],
    ['✉', 'Correo', 'Las cuentas de las que sale y a las que llega el correo', [
      ['Cuentas de correo', '/correo.html?cuentas=1', 'usuarios', 'Entrada y salida; para qué es cada una (compras, presupuestos, facturas y gastos); la principal']]],
    ['✨', 'Inteligencia artificial', 'El asistente, la lectura de documentos y lo que aprende', [
      ['Proveedor, claves, herramientas y registro', '/ia.html', ['ia', 'usuarios'], 'Modelo, reserva, límites por persona, conexión de Claude Code'],
      ['Agentes de presupuestos', '/presupuestos2.html?agentes=1', ['presupuestos', 'costes'], 'Modelo de cada agente, leads por correo, Aparejador automático y Proyectista'],
      ['Skills (presupuestos antiguos y Compositor)', '/presupuestos.html?skills=1', ['presupuestos', 'costes'], 'Las Skills de la IA de antes y lo aprendido'],
      ['Skills del compositor', '/compositor.html', 'componer', 'Reglas de composición de proyectos (botón 🧠 Skills)']]],
    ['🕐', 'Jornada y calendario', 'Turnos, festivos, vacaciones y horas extra', [
      ['Turnos y horas extra', '/recursos.html?tipo=extras', ['recursos', 'planificar'], 'Horario de cada turno y quién va en cuál; autorizar horas extra'],
      ['Festivos y vacaciones', '/recursos.html?tipo=calendario', ['recursos', 'planificar'], 'Festivos de Baleares y locales, cierres de empresa, saldo de vacaciones']]],
    ['🏭', 'Planificación', 'Cómo está organizado el taller', [
      ['Áreas de trabajo y departamentos', '/recursos.html?tipo=areas', 'recursos', 'Zonas, puestos, equipo fijo y orden en el cuadrante'],
      ['Tipos de recurso', '/recursos.html?tipo=tipos', 'recursos', 'Tipos de máquina, de subcontrata y categorías de operario'],
      ['Capacidades', '/capacidades.html', ['recursos', 'planificar'], 'Lo que hay que saber hacer y quién lo sabe']]],
    ['🛒', 'Compras', 'Artículos, documentos y proveedores', [
      ['Categorías de los artículos', '/precios.html?vista=articulos&categorias=1', ['compras', 'logistica', 'usuarios'], 'Materia prima, ferretería, consumibles, repuestos…: su cuenta y su centro'],
      ['Inventario', '/inventario.html?ajustes=1', ['logistica', 'compras', 'usuarios'], 'Qué pasa al marcar «Hecho» con material sin escanear'],
      ['Unidades de medida', '/unidades.html', ['compras', 'logistica', 'escandallo', 'usuarios'], 'ml, m², barra, caja…: las que se eligen en escandallos, pedidos e inventario'],
      ['Tolerancia de las facturas', '/compras.html?vista=costes', 'compras', 'Diferencia que se acepta con el pedido (botón ⚙ abajo, en Facturas y gastos)']]],
    ['📐', 'Presupuestos', 'Márgenes, descuentos y lo que firma el cliente', [
      ['Límite de descuento y correos de la casa', '/presupuestos.html?ajustes=1', ['presupuestos', 'costes', 'aprobar_descuentos'], 'A partir de qué descuento hace falta aprobación; correos que reenvían peticiones'],
      ['Biblioteca de cláusulas', '/presupuestos.html?clausulas=1', ['presupuestos', 'costes'], 'Las cláusulas de serie (las edita quien tiene el permiso «cláusulas»)'],
      ['Tarifa de mano de obra y maquinaria', '/tarifa.html', 'costes', 'Precio de venta y coste para presupuestar']]],
    ['📑', 'Certificaciones', 'Cómo se mide el avance que se certifica', [
      ['Plantillas de fases', '/certificaciones.html?plantillas=1', 'certificar', 'Estructura, carpintería, escalera…: fases y pesos']]],
    ['🧮', 'Contabilidad', 'Cuentas de Contasol y centros de coste', [
      ['Plan de cuentas', '/contabilidad.html?vista=cuentas', ['contabilidad', 'costes', 'compras', 'usuarios'], 'Cuentas y subcuentas, palabras clave, dígitos de Contasol'],
      ['Categorías y centros de coste', '/contabilidad.html?vista=categorias', ['contabilidad', 'costes', 'compras', 'usuarios'], 'Proyectos, vehículos, maquinaria, obras internas, estructura; departamentos de Contasol'],
      ['Recargo de la hora extra', '/costes.html', 'costes', 'Lo que encarece la hora extra en el control de costes']]],
  ];

  async function init() {
    let yo; try { yo = await window.s360.api('GET', '/api/me'); } catch { return; }
    window.s360.iniciar(yo);
    const t = (p) => [].concat(p).some((k) => window.s360.tiene(k));
    const secs = SECCIONES.map(([ico, tit, desc, items]) => [ico, tit, desc, items.filter(([, , p]) => t(p))]).filter((s) => s[3].length);
    document.querySelector('#panel-aj').replaceChildren(
      el('div', { class: 'aj-cab' }, el('h2', {}, '⚙ Ajustes'),
        el('p', { class: 'ayuda' }, 'La configuración de toda la aplicación en un solo sitio. Lo tuyo (nombre, contraseña y avisos al móvil) está en tu nombre y en la 🔔 de arriba.')),
      secs.length ? el('div', { class: 'aj-rejilla' }, secs.map(([ico, tit, desc, items]) => el('section', { class: 'aj-sec' },
        el('h3', {}, el('span', { class: 'aj-ico', 'aria-hidden': 'true' }, ico), tit), el('p', { class: 'ayuda' }, desc),
        el('ul', {}, items.map(([txt, href, , det]) => el('li', {}, el('a', { href }, el('b', {}, txt), el('small', {}, det))))))))
        : el('p', { class: 'vacio-grande' }, 'No tienes nada que configurar.'));
  }
  init();
})();
