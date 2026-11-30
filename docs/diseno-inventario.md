# Inventario con lotes, etiquetas QR y trazabilidad (diseño)

Estado: **fases 1 y 2 hechas** (30/11/2026). Maqueta: «propuesta-inventario.png».

## Decisiones
- Se implementará **EN 1090** (marcado CE): colada y certificado 3.1 seguidos hasta cada pieza.
- Entra **todo**: materia prima y piezas por lote; ferretería y consumibles por cantidad con mínimo.
- Sin impresora de etiquetas todavía: PDF al tamaño de la etiqueta (rollo 62 mm, 100×50 o A4 adhesiva).
- Ubicaciones: **todas** (taller por zonas/estanterías, patio, furgonetas, obras).

## Fase 1 · Hecha
- Ubicaciones con etiqueta (Taller › Recepción, Patio, furgonetas desde los vehículos, obras con proyectos activos).
- Lo recibido de un pedido entra solo como lote en Recepción, reservado para su partida. Por completar: colada, certificado 3.1, etiqueta, ubicar.
- Movimientos: entrada, traspaso, consumo en tarea, retal, ajuste. Stock = suma.
- Móvil: 🔍 leer etiqueta (BarcodeDetector / jsQR), usar en mi trabajo (con retal), mover escaneando la ubicación, «Traer aquí» en ráfaga, colada y foto del certificado.
- Oficina: Stock (mínimos, contar), Lotes (por completar, imprimir etiquetas), Movimientos, Ubicaciones; entrada a mano.
- «Revisar stock» enseña lo que ya hay en el inventario.

## Fase 2 · Piezas (EN 1090) · Hecha
- Marcas del plano como piezas con etiqueta PZ-…: lotes y coladas consumidos, soldador (y WPS), estados cortada → soldada → tratamiento → en obra → montada escaneando.
- Albarán de entrega a obra con la lista de piezas. Dossier de trazabilidad en PDF.
- Galvanizado: chapa grabada con alambre; reetiquetar al volver.
- Hecho: piezas por marca × unidad con etiqueta, estados escaneando (cortada exige lote; soldada guarda soldador y WPS), albarán de entrega a obra preparado escaneando (solo lo terminado) y firmado por quien recibe, dossier PDF con los certificados 3.1 adjuntos.
- Pendiente: inspecciones y no conformidades por pieza, firma del receptor dibujada.

## Albarán → lote → OT (hecho, 30 nov)
Decisiones: la compra para stock deja el coste en el almacén hasta que una OT lo consume; la materia prima de una compra local crea su lote; reservar una parte de un lote para una OT lo hacen Logística (ordenador) y el encargado (móvil).
- Cada línea de material de un albarán o factura aprobado queda unida a su lote (del pedido: el lote de la recepción; para el almacén, centro «Almacén y logística»: lote libre nuevo con su precio; compra local de materia prima: lote ya consumido en su tarea).
- Reservar todo o una parte de un lote para una OT (la parte se separa en un lote hijo con su código y etiqueta); liberar.
- Al terminar la tarea (o escaneando), el material sale del inventario; el de almacén pasa su coste a la OT al precio del lote.

## Fase 3
- Conteos completos por ubicación, valoración del stock (contabilidad), propuesta de pedido bajo mínimo.
