# Cuentas contables y centros de coste (diseño)

La contabilidad se lleva en **Contasol**. Planéalo da a cada gasto dos datos:

- **Qué es**: la cuenta contable (PGC: 601 materias primas, 622 reparaciones, 628 suministros…).
- **Para qué es**: el centro de coste (un proyecto, la furgoneta 1234-ABC, la sierra, una obra interna, el taller…).

En Contasol, la analítica son **departamentos y subdepartamentos**, que se piden al grabar apuntes de los grupos 6 y 7. Se corresponden así: categoría de centro = departamento; centro = subdepartamento.

## Análisis: dónde hacen falta

| Parte del sistema | Cuenta contable | Centro de coste | Estado |
|---|---|---|---|
| **Proveedores** | Subcuenta del proveedor (400) o del acreedor (410). Cuenta de gasto habitual (gasolinera → 628, taller → 622) | — | ✔ hecho (en la ficha) |
| **Clientes** | Subcuenta 430 | — | ✔ hecho (en la ficha) |
| **Categorías de artículo** | Cuenta de gasto (materia prima 601, ferretería y consumibles 602, repuestos 622, oficina 629) | Centro por defecto de lo que no va a proyecto (consumibles y EPI → Taller; oficina → Administración) | ✔ hecho |
| **Facturas, albaranes y tickets** (documentos de coste) | Por línea, propuesta en este orden: artículo › palabras clave de la cuenta › cuenta habitual del proveedor › tipo de coste. Los portes llevan la cuenta de lo que acompañan. IVA 472 y retención 4751 en la cabecera | Por línea: el del proyecto; si no, el vehículo por la matrícula (la lee la IA), la máquina del repuesto, el de la categoría del artículo; o elegido a mano | ✔ hecho |
| **Compras locales, transportes, subcontratación** | Entran como documentos de coste (la factura): misma lógica | Proyecto o tarea | ✔ (por el documento) |
| **Mano de obra** (partes) | 640/642 están en la nómina, no se exportan desde aquí | Horas × coste/hora al centro del proyecto, también de los proyectos internos | ✔ en el informe |
| **Proyectos internos** (obras internas, mantenimientos y reparaciones) | — | Su centro (obra interna, vehículo, máquina). Se planifican con OTs, tareas, cuadrante y partes | ✔ hecho |
| **Vehículos y máquinas de Recursos** | Inmovilizado 218 / 213 (amortización 681) | Un centro por cada uno, se crea solo | Centro ✔ · amortización: pendiente |
| **Certificaciones y ventas** (Factusol) | Ingreso 705/701 y cliente 430 | El centro del proyecto | Pendiente (la factura se hace en Factusol) |
| **Exportar a Contasol** | Facturas recibidas con cuenta de gasto, IVA, proveedor, departamento y subdepartamento | ✔ | Pendiente: hay que confirmar el formato de importación (Excel de facturas recibidas / asientos) |

## Datos

- `cuentas_contables`: código (como en Contasol: 622, 6220001…), nombre, tipo (gasto, ingreso, proveedor, acreedor, cliente, impuesto, inmovilizado), palabras clave y activa. Se siembra lo del PGC que se usa.
  - Ajuste `contabilidad.digitos`: los dígitos de las subcuentas en Contasol, para la exportación.
- `cc_categorias`: nombre, icono, `base` (proyecto, vehiculo, maquinaria, obra, estructura u otra), código contable (departamento), cuenta, activa. De serie: Proyectos, Vehículos, Maquinaria, Obras internas y Estructura. Se pueden añadir más.
- `centros_coste`: categoría, código, nombre, `proyecto_id` o `recurso_id`, matrícula, código contable (subdepartamento), activo.
  - Nacen solos: uno por proyecto de cliente y uno por vehículo o máquina de Recursos.
  - A mano: las obras internas (cada una nace con su proyecto interno), la estructura (Taller, Oficina técnica, Administración, Comercial, Almacén) y las categorías nuevas.
- `proyectos.interno` y `proyectos.centro_id`: cada proyecto va a un centro. Los internos van al centro de su obra interna, máquina o vehículo.
- `documento_coste_imputaciones.centro_id` (desde el proyecto o elegido) y `documento_coste_lineas.cuenta_id` / `cuenta_por`. Lo que antes era «general» pasó a Estructura · Taller.
- `proveedores.cuenta_contable` y `cuenta_gasto_id`, `clientes.cuenta_contable`, `articulo_categorias.cuenta_id` y `centro_id`.

## Siguientes fases

1. **Exportación a Contasol** de las facturas recibidas aprobadas: proveedor, cuenta de gasto, IVA, retención, departamento y subdepartamento, en el formato de importación de Contasol (pedir un ejemplo).
2. **Amortizaciones**: valor y vida útil de cada vehículo y máquina, y su cuota mensual (681) a su centro.
3. **Reparto de estructura**: los gastos generales repartidos entre los proyectos (por horas o por ventas) para el margen neto.
4. **Ingresos**: lo certificado y facturado (705) por centro, para tener el margen por centro.
5. **Coste por km o por hora** de cada vehículo y máquina.
