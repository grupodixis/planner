# Manual de integración con Planéalo (API v1)

## Para qué sirve

La API v1 permite que otros programas lean datos de Planéalo y metan unos pocos, sin entrar por la pantalla. Va dirigida al informático o asesor que conecte Contasol/Factusol, Excel, Power BI u otro programa o web.

- **Dirección base:** `https://administrador.hamenorca.com/api/v1`
- **Formato:** JSON (por defecto) o CSV para Excel (`?formato=csv`).
- **Leer:** 23 recursos: proyectos, OTs, tareas, horas, recursos, clientes, proveedores, obras, artículos, precios, pedidos, compras locales, facturas y albaranes de proveedor con su cuenta e imputación, cuentas, centros de coste, presupuestos, certificaciones, lotes y movimientos de almacén.
- **Escribir:** clientes y proveedores (alta o actualización), precios de compra, factura y cobro de certificaciones, y marcar facturas como pasadas a contabilidad.
- **No hace:** borrar, ni cambiar la planificación, los partes o los presupuestos. Eso se hace en Planéalo, con su usuario y sus permisos.

`GET /api/v1` devuelve siempre la lista de lo que puede hacer la clave que llama, con los campos y filtros de cada recurso. Es la referencia viva: si este manual y esa respuesta no coinciden, manda la respuesta.

## Normas de buen uso

Cualquier programa que se conecte debe cumplir estas normas. Si no las cumple, se le revoca la clave.

1. **Una clave por programa.** Contasol, el Power BI de dirección y la web llevan cada uno la suya. Así se puede cortar uno sin tocar los demás, y el registro dice quién hizo qué.
2. **El mínimo permiso.** Solo las áreas que necesita y, si solo lee, sin «escribir». «Ver costes» solo para quien deba ver el coste/hora de las personas.
3. **La clave nunca en un navegador, una hoja compartida ni un correo.** Va en el servidor o en el equipo que llama, en un almacén de secretos o en las credenciales de Excel/Power BI. La API no admite llamadas desde páginas web (sin CORS) por eso mismo.
4. **Sincroniza lo nuevo, no todo.** Tras la primera carga, pide solo lo cambiado con `cambiado_desde` y guarda la fecha de la última pasada. No descargues tablas enteras cada pocos minutos.
5. **Respeta el límite: 60 peticiones por minuto y clave.** Pide páginas grandes (`limite=1000`) en vez de muchas pequeñas. Si llega un 429, espera los segundos de `Retry-After`.
6. **Las cargas grandes, fuera de horario.** De 7:00 a 19:00 la gente trabaja con Planéalo; las sincronizaciones completas, de noche o a mediodía.
7. **Toda escritura con `Idempotency-Key`.** Si la red falla y se repite, no se duplica nada.
8. **Datos personales.** La API no da teléfonos ni correos de los trabajadores. Lo que se saque de clientes y personas se trata con la misma reserva que dentro de Planéalo (RGPD): solo para el fin del programa y sin copiarlo a sitios abiertos.
9. **Avisa antes de cambiar.** Una integración nueva, o una que pasa a escribir, se habla antes con el administrador de Planéalo.

## Acceso: la clave

Cada llamada lleva una clave de integración en la cabecera `Authorization`. La crea un administrador en **⚙ Ajustes › 🔌 Integraciones (API)**.

1. Nombre: para qué programa es («Contasol», «Power BI dirección»).
2. Áreas que puede **leer** y cuáles **escribir**; «ver costes» si hace falta.
3. **IPs permitidas** (recomendado para servidores): direcciones o rangos, p. ej. `81.45.10.20, 192.168.1.0/24`. Vacío = desde cualquier sitio.
4. **Caducidad** (opcional): para pruebas o colaboraciones con fecha de fin.
5. «Crear la clave». Empieza por `s360int_` y **solo se ve en ese momento**: cópiala y dásela al programa por un canal seguro. Planéalo guarda solo su huella (sha256).

```
Authorization: Bearer s360int_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**Revocar:** botón «Revocar» en la misma pantalla; deja de valer al instante. **Cambiar de clave** (una vez al año, o si se va quien la conocía): crea la nueva, cámbiala en el programa, comprueba en el registro que ya entra con ella y revoca la vieja.

## Cómo leer

`GET /api/v1/<recurso>` devuelve una página ordenada por `id`:

```
{"datos": [ {"id": 1, "codigo": "PR-001", …, "cambiado": "2026-12-01T09:15:11Z"}, … ],
 "siguiente": 100,
 "limite": 100}
```

| Parámetro | Para qué | Ejemplo |
| --- | --- | --- |
| `limite` | Filas por página, 1 a 1000 (100 por defecto) | `limite=1000` |
| `desde_id` | Siguiente página: el valor de `siguiente` de la anterior | `desde_id=100` |
| `cambiado_desde` | Solo lo creado o cambiado desde esa fecha (ISO 8601 o AAAA-MM-DD) | `cambiado_desde=2026-12-01T02:00:00Z` |
| `fecha_desde`, `fecha_hasta` | Por la fecha propia del recurso (parte, factura, pedido…), ambas incluidas | `fecha_desde=2026-11-01&fecha_hasta=2026-11-30` |
| `campos` | Solo esos campos (el `id` va siempre) | `campos=codigo,nombre,estado` |
| filtros | Igualdad por un campo; `null` busca vacíos | `proyecto_id=12`, `estado=aprobado` |
| `formato` | `json` o `csv` | `formato=csv` |

**Recorrer todo:** pide la primera página; mientras `siguiente` no sea `null`, repite con `desde_id=<siguiente>`. La cabecera `Link: <…>; rel="next"` trae la URL ya hecha (en CSV, la cabecera `X-Siguiente`).

**Sincronizar:** guarda la hora en que empiezas cada pasada; en la siguiente pide `cambiado_desde=<esa hora>` y recorre las páginas igual. Cada fila trae `cambiado`. La primera pasada tras instalar la API devuelve todo. Los borrados no se avisan: si importan, compara de vez en cuando la lista completa de ids (`campos=id&limite=1000`).

**Una fila:** `GET /api/v1/<recurso>/<id>`.

**CSV:** separado por `;`, coma decimal, fechas ISO, UTF-8 con BOM: se abre bien en Excel en español. Mismos parámetros y paginación.

## Recursos

Los campos completos de cada uno salen en `GET /api/v1`. «Fecha» = admite `fecha_desde` / `fecha_hasta`.

| Área | Recurso | Qué es | Filtros | Fecha |
| --- | --- | --- | --- | --- |
| proyectos | `proyectos` | Proyectos, con cliente y obra | estado, cliente\_id, obra\_id, codigo, ref\_externa |  |
| proyectos | `partidas` | Partidas de cada proyecto, con su PVP | proyecto\_id, codigo |  |
| proyectos | `ordenes` | Órdenes de trabajo (OT) | proyecto\_id, estado, codigo, ref\_externa |  |
| proyectos | `tareas` | Tareas de cada OT | orden\_id, proyecto\_id, estado, codigo, ref\_externa |  |
| horas | `horas` | Horas de los partes; coste solo con «ver costes» | recurso\_id, tarea\_id, orden\_id, proyecto\_id, tipo | sí |
| recursos | `recursos` | Personas, máquinas, equipos; coste/hora solo con «ver costes» | tipo, activo, departamento\_id, codigo |  |
| terceros | `clientes` | Clientes, con cuenta contable | cif, codigo\_ext, activo, cuenta\_contable |  |
| terceros | `proveedores` | Proveedores, con cuenta contable | cif, activo, cuenta\_contable |  |
| terceros | `obras` | Obras | activo, localidad |  |
| articulos | `articulos` | Catálogo de artículos | tipo, familia, categoria\_id, activo |  |
| articulos | `precios` | Precios de compra (histórico) | articulo\_id, proveedor\_id, origen | sí |
| compras | `pedidos` | Pedidos de compra | proveedor\_id, estado, orden\_id, codigo | sí |
| compras | `pedido_lineas` | Líneas de los pedidos | pedido\_id |  |
| compras | `compras_locales` | Compras en tienda | proveedor\_id, estado, orden\_id, centro\_id | sí |
| contabilidad | `documentos` | Facturas, abonos y albaranes de proveedor | tipo, estado, proveedor\_id, numero, exportado\_lote | sí |
| contabilidad | `documento_lineas` | Sus líneas, con la cuenta contable | documento\_id, cuenta\_id |  |
| contabilidad | `imputaciones` | Reparto a proyecto, OT, tarea o centro | documento\_id, proyecto\_id, orden\_id, centro\_id, tipo\_coste |  |
| contabilidad | `cuentas` | Plan de cuentas usado | tipo, activa, codigo |  |
| contabilidad | `centros_coste` | Centros de coste | categoria\_id, activo, codigo |  |
| ventas | `presupuestos` | Presupuestos a clientes (cabecera) | cliente\_id, obra\_id, proyecto\_id, estado, codigo | sí |
| ventas | `certificaciones` | Certificaciones (lo que se factura) | proyecto\_id, estado, cliente\_id, factura\_num | sí |
| inventario | `lotes` | Lotes de material con trazabilidad | articulo\_id, proveedor\_id, orden\_id, codigo |  |
| inventario | `movimientos` | Entradas, salidas, traspasos y consumos | tipo, articulo\_id, lote\_id, tarea\_id | sí |

Importes en euros, con IVA aparte (`base`, `iva`, `total`). Horas en horas decimales (7,5 = 7 h 30 min). Fechas `AAAA-MM-DD`; momentos en ISO 8601 UTC.

## Cómo escribir

Cuerpo en JSON (`Content-Type: application/json`). Solo se aceptan los campos de la lista: uno de más da error 422 con los admitidos. Manda siempre `Idempotency-Key` (un identificador único por operación, p. ej. un UUID): si la misma petición llega dos veces en 24 h, se devuelve la primera respuesta (cabecera `Idempotent-Replayed: true`) y no se repite nada.

| Petición | Área | Qué hace | Campos |
| --- | --- | --- | --- |
| `POST /api/v1/clientes` | terceros | Alta o actualización: busca por `codigo_ext` y luego por CIF; si existe, cambia solo lo enviado | nombre, nombre\_comercial, cif, codigo\_ext, tipo, direccion\_fiscal, telefono, email, email\_facturas, forma\_pago, cuenta\_contable, activo |
| `POST /api/v1/proveedores` | terceros | Alta o actualización por CIF | nombre, cif, email, email\_admin, telefono, contacto, localidad, forma\_pago, plazo\_dias, cuenta\_contable, activo |
| `POST /api/v1/precios` | articulos | Añade un precio de compra; el histórico se conserva | precio\*, proveedor\_id o proveedor\_cif\*, articulo\_id o descripcion\*, unidad, cantidad, fecha, validez, nota |
| `PATCH /api/v1/certificaciones/{id}` | ventas | Apunta la factura (pasa a «facturada») o el cobro («cobrada») | factura\_num, factura\_fecha, vence, cobrada\_en |
| `POST /api/v1/documentos/exportados` | contabilidad | Marca facturas aprobadas como pasadas a contabilidad | ids\* (1 a 1000), lote\* |

\* obligatorio. Respuesta: `201` si se crea, `200` si se actualiza, con `{"id": …}`. Los CIF se comparan sin espacios, puntos ni guiones.

```
curl -X POST https://administrador.hamenorca.com/api/v1/clientes \
  -H "Authorization: Bearer $CLAVE" -H "Content-Type: application/json" \
  -H "Idempotency-Key: alta-cliente-4300123" \
  -d '{"codigo_ext":"4300123","nombre":"Construcciones Ejemplo SL","cif":"B07000000","cuenta_contable":"43000123"}'
```

## Errores

Todo error llega como `{"error": "texto en castellano", "codigo": "…"}`. El programa decide por el estado HTTP y el `codigo`; el texto es para la persona.

| HTTP | codigo | Qué pasa | Qué hacer |
| --- | --- | --- | --- |
| 400 | parametro | Parámetro desconocido o mal escrito | Corregir; el mensaje lista los filtros válidos |
| 401 | sin\_clave, clave\_no\_valida, clave\_caducada | No hay clave, está revocada o caducada | No reintentar; pedir clave nueva |
| 403 | sin\_permiso, ip\_no\_permitida | La clave no tiene esa área, o llama desde otra IP | Pedir al administrador que la amplíe |
| 404 | no\_existe | Recurso o id inexistente | Revisar la ruta o el id |
| 409 | estado | No se puede en ese estado (p. ej. facturar una certificación sin aprobar) | Esperar a que cambie en Planéalo |
| 422 | validacion, idempotencia | Datos mal: falta un campo, sobra uno, fecha mal, clave de idempotencia repetida con otra petición | Corregir los datos |
| 429 | limite, bloqueado | Más de 60 peticiones/minuto, o 20 intentos con clave mala desde una IP en 10 min | Esperar `Retry-After` segundos |
| 500 | interno | Fallo de Planéalo | Reintentar más tarde con espera creciente (1, 2, 4… min); si sigue, avisar |

Cada respuesta lleva `X-RateLimit-Limit` y `X-RateLimit-Remaining` para ir viendo cuánto queda en el minuto.

## Recetas

### Contasol (facturas recibidas)

Clave con área **contabilidad** (leer y escribir) y **terceros** (leer).

1. Facturas aprobadas sin pasar: `GET /api/v1/documentos?estado=aprobado&tipo=factura&limite=1000&formato=csv` (incluye proveedor, CIF, su cuenta, base, IVA, retención, total y el desglose de impuestos).
2. Sus líneas con la cuenta de gasto: `GET /api/v1/documento_lineas?documento_id=<id>`; el reparto por centro de coste en `imputaciones`.
3. Importar en Contasol con su importación de asientos desde Excel.
4. Marcar lo pasado: `POST /api/v1/documentos/exportados` con `{"ids":[…],"lote":"<nº de asiento o fecha>"}`. Así no se vuelven a pasar (pasan a «exportado»).

Pendiente: la plantilla exacta de Contasol, cuando haya un ejemplo de su fichero de importación.

### Factusol (facturas a clientes)

Clave con área **ventas** (leer y escribir) y **terceros** (leer).

1. Certificaciones listas para facturar: `GET /api/v1/certificaciones?estado=aprobada` (con cliente, CIF, cuenta, base, IVA, retención y total).
2. Hecha la factura en Factusol, apuntar su número: `PATCH /api/v1/certificaciones/{id}` con `{"factura_num":"F-2026/0123","factura_fecha":"2026-12-01","vence":"2027-01-31"}`.
3. Al cobrarla: `PATCH /api/v1/certificaciones/{id}` con `{"cobrada_en":"2027-01-30"}`.
4. Clientes nuevos de Factusol hacia Planéalo: `POST /api/v1/clientes` con su `codigo_ext` (el código de Factusol) y CIF.

### Excel (Power Query)

**Datos › Obtener datos › Desde otras fuentes › Consulta en blanco**, y en el Editor avanzado (cambia la URL y el recurso). La clave se guarda una vez como parámetro `Clave`, no en la consulta:

```
let
  Base = "https://administrador.hamenorca.com/api/v1/proyectos",
  Pagina = (desde) => Json.Document(Web.Contents(Base,
      [Query = [limite = "1000", desde_id = Text.From(desde)],
       Headers = [Authorization = "Bearer " & Clave]])),
  Paginas = List.Generate(() => Pagina(0), each _ <> null,
      each if _[siguiente] = null then null else Pagina(_[siguiente])),
  Filas = List.Combine(List.Transform(Paginas, each _[datos])),
  Tabla = Table.FromRecords(Filas)
in
  Tabla
```

Si Excel pregunta por la autenticación, elige **Anónimo** (la clave ya va en la cabecera). «Actualizar todo» vuelve a leer.

### Power BI

La misma consulta en **Obtener datos › Consulta en blanco**, una por recurso (proyectos, ordenes, tareas, horas, recursos…), y relaciones por `proyecto_id`, `orden_id`, `tarea_id`, `recurso_id`. Para el servicio en la nube, actualización programada como mucho cada 2 h y de noche la completa. Las horas con coste necesitan una clave con «ver costes»: déjala en un informe solo para dirección.

### Otro programa o web (Python)

```
import os, requests
BASE = "https://administrador.hamenorca.com/api/v1"
H = {"Authorization": f"Bearer {os.environ['PLANEALO_CLAVE']}"}

def todos(recurso, **filtros):
    desde = 0
    while True:
        r = requests.get(f"{BASE}/{recurso}", headers=H, timeout=60,
                         params={**filtros, "limite": 1000, "desde_id": desde})
        if r.status_code == 429:
            import time; time.sleep(int(r.headers.get("Retry-After", 30))); continue
        r.raise_for_status()
        d = r.json(); yield from d["datos"]
        if d["siguiente"] is None: break
        desde = d["siguiente"]

for ot in todos("ordenes", estado="abierta"):
    print(ot["codigo"], ot["titulo"])
```

Una web propia llama siempre desde su servidor, nunca desde el navegador del visitante.

## Registro, incidentes y versiones

**Registro.** Cada llamada queda apuntada 90 días: cuándo, qué clave, qué ruta, resultado, filas, tiempo e IP. Se ve en ⚙ Ajustes › 🔌 Integraciones (últimas 200) junto al último uso y el número de llamadas de cada clave. Revisarlo una vez al mes: claves que nadie usa se revocan.

**Si una clave se filtra** (enviada por correo, en un repositorio, en un portátil perdido):

1. Revocarla al momento en Integraciones.
2. Mirar en el registro qué se pidió con ella y desde qué IP.
3. Crear otra (con IPs permitidas si es un servidor) y ponerla en el programa.
4. Si se sacaron datos personales sin permiso, avisar a dirección: puede haber que notificarlo a la AEPD en 72 h.

**Versiones.** Dentro de v1 solo se añaden cosas (recursos, campos, filtros); un programa bien hecho ignora los campos que no conoce. Quitar o cambiar algo sería una v2 en `/api/v2`, avisada con tiempo, y la v1 seguiría unos meses.
