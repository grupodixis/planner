# Planos y documentos en las OT (diseño)

Estado: **fase 1 hecha** (29/11/2026). Fase 2 (Onshape) pendiente de las claves de API y del documento modelo.

## Decisiones
- Varios PDF por OT. Los sube **Oficina Técnica** (permiso `proyectos` o `escandallo`).
- Onshape **Professional** con API. No usan lanzamientos (Release) ni revisiones en Onshape → Planéalo numera las revisiones (1, 2, 3…, o la letra que traiga el nombre del archivo).
- **«Visto» obligatorio**: no se puede marcar «Hecho» / «En parte» sin haber abierto la revisión vigente de los planos de ese trabajo.
- Hoja impresa con QR: opcional (pendiente).
- Al crear un proyecto, botón para **crear en Onshape un documento desde un modelo**, en la carpeta **cliente / obra / proyecto**.

## Fase 1 · Hecha
- Documentos del proyecto (salen en todas sus OT) o de una OT (toda la OT o tareas concretas). Tipos: fabricación, despiece, montaje, ficha técnica, otro.
- Varios PDF a la vez; nº de plano, revisión y título del nombre del archivo; un nº existente = revisión nueva.
- Revisión anterior tachada, con historial; «qué cambia» en cada revisión.
- Aviso al móvil a los operarios con la OT planificada (hoy en adelante).
- «Visto por» en la OT; bloqueo de «Hecho» / «En parte» hasta abrirlo (móvil y servidor).
- Móvil: 📐 Planos en cada trabajo, lista, visor a pantalla completa (zoom con dos dedos, páginas, PDF), «⚠ Esto no cuadra» → Capturar con el plano. Tarjeta en Hoy si hay planos sin ver.
- Sin cobertura: páginas en PNG guardadas en el móvil al abrir el día.
- PDF y páginas en disco (`ARCHIVOS_DIR/planos`).

## Fase 2 · Onshape
- Claves de API en ⚙ Ajustes (las mete el usuario).
- **Crear documento desde el modelo** (botón en el proyecto): copia del documento modelo con nombre «P-2026-0061 Nombre» en cliente / obra / proyecto; enlace guardado en el proyecto.
  - Riesgo: la API pública no documenta crear carpetas ni mover documentos; hay endpoints no documentados (`POST /api/folders`, `parentId`, `globaltreenodes`). Se prueba con las claves; si no funcionan, carpeta fija y aviso para moverlo a mano.
  - Ids de carpeta de cada cliente y obra guardados en Planéalo.
- **Traer planos**: «⟳ Traer de Onshape» en la OT lista los dibujos del documento; al elegir, Planéalo crea una versión en Onshape («Planéalo Rev N») y exporta el PDF de esa versión → revisión nueva (trazable). Webhook opcional.
