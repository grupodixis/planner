# Copias de seguridad y recuperación ante desastres

## Resumen

Si el servidor se pierde, Planéalo se puede volver a poner en marcha en un servidor nuevo en 1–2 horas, perdiendo como mucho lo hecho desde la última copia nocturna.

|  |  |
| --- | --- |
| Qué se copia | Toda la base de datos y todos los archivos subidos (planos, albaranes, fotos, PDF, correos) |
| Cuándo | Cada noche (02:30 de serie) y justo al instalarse una versión nueva; también a mano |
| Dónde | Google Drive de la empresa, carpeta «Planéalo · copias de seguridad», y las últimas también en el propio servidor |
| Protección | Cifradas (AES-256) con la contraseña de las copias; sin ella no se abren |
| Se guardan | 30 días, 12 semanas y 12 meses |
| Pérdida máxima (RPO) | 24 horas de trabajo |
| Vuelta al servicio (RTO) | 1–2 horas con un servidor nuevo |
| Avisos | Si una copia falla, o no hay ninguna buena en 26 h, a los administradores |

Lo único que **no** está en las copias es la contraseña de las copias: hay que guardarla fuera.

## Puesta en marcha (una vez)

Lo hace un administrador en **⚙ Ajustes › 🛟 Copias de seguridad**. Mientras no esté hecho, la pantalla lo dice en ámbar.

1. **Contraseña de las copias.** Al menos 12 caracteres, escrita dos veces. Apúntala en el gestor de contraseñas de la empresa y en papel en la caja fuerte. Sin ella, nadie (ni el soporte) puede abrir las copias.
2. **Cliente de Google.** En [Google Cloud › Credenciales](https://console.cloud.google.com/apis/credentials), con la cuenta de Google de la empresa:
   1. Crea un proyecto («Planéalo copias») y activa la **Google Drive API**.
   2. Pantalla de consentimiento: tipo **Interno** si la cuenta es de Google Workspace. Si es una cuenta normal, hay que **publicarla**: en «Prueba» Google corta el acceso a los 7 días.
   3. Credenciales › Crear › ID de cliente de OAuth › **Aplicación web**, con la URI de redirección que muestra la pantalla de Planéalo: `https://administrador.hamenorca.com/api/copias/google/vuelta`.
3. **Escribe en Planéalo** el ID de cliente y el secreto, «Guardar» y **«Conectar con Google Drive»**. Google pide permiso solo para los archivos que cree Planéalo (no ve el resto del Drive).
4. **«Hacer copia ahora»** y comprueba que la tabla dice «✔ en Drive» y que en Drive aparece la carpeta con los archivos.
5. Revisa la **hora** de la copia nocturna (02:30 de serie): que no coincida con trabajo.

## Qué hay en cada copia

| Copia | Contenido | Archivo |
| --- | --- | --- |
| Base de datos | Todo: proyectos, OTs, partes, compras, presupuestos, facturas, usuarios, ajustes | `planealo-AAAAMMDD-HHMM-bd-<clase>.sql.gz.s360` |
| Archivos, completa | Todos los archivos subidos. El domingo, o si no hay una en 8 días | `…-archivos-completa.tar.gz.s360` |
| Archivos, nuevos | Solo los subidos desde la copia anterior (el resto de días) | `…-archivos-nuevos.tar.gz.s360` |

`<clase>` es `diaria`, `actualizacion` (justo al instalar una versión nueva) o `manual`.

**Retención en Drive:** todas las de los últimos 30 días; la del domingo, 12 semanas; la del día 1, 12 meses; manuales y de actualización, las 10 últimas. En el servidor quedan las 2 últimas de la base de datos y las 8 últimas de archivos, para restaurar rápido si el fallo no es del disco.

**Comprobación:** cada subida se verifica con su huella MD5. Si una copia falla, o pasan 26 h sin una buena en Drive, llega un aviso (🔔 y móvil) a los administradores.

## Responsables y comprobaciones

Una copia que nunca se ha probado no es una copia. Estas tareas tienen un responsable con nombre:

| Cada | Qué | Responsable |
| --- | --- | --- |
| Semana | Mirar en Copias que la última está «✔ en Drive» y atender cualquier aviso | Administrador de Planéalo |
| Trimestre | Prueba de restauración (abajo) y apuntar el resultado y el tiempo | Administrador + informático |
| Año | Comprobar que la contraseña guardada fuera es la buena y que alguien más sabe dónde está | Dirección |
| Cambio de persona | Si se va quien conocía la contraseña o la cuenta de Google: cambiarlas | Dirección |

**Prueba trimestral (30 min):**

1. Descarga de Drive la última copia de la base de datos.
2. En un equipo con Node 22 y el repositorio: `S360_CLAVE='…' node herramientas/copias/descifrar.js copia.sql.gz.s360 copia.sql.gz`
3. `gunzip copia.sql.gz` y comprueba que tiene datos (`grep -c "COPY public" copia.sql`).
4. Mejor: restaurarla en un servidor de pruebas con el escenario C y entrar.

## Escenarios de recuperación

Antes de restaurar nada: **avisa a todos** de que se pierde lo hecho después de la copia elegida, y que nadie use Planéalo hasta que se diga.

### A. Se ha borrado o estropeado algo (el servidor funciona)

Se hace desde **⚙ Ajustes › 🛟 Copias › ♻ Recuperar desde una copia**, sin tocar el servidor y sin perder lo hecho después:

1. **Elige la copia** de la lista (las de Drive y las del servidor), la de antes del fallo. Marca «Abrir también sus archivos» si hay que recuperar planos, fotos o PDF. Si la copia es de antes de cambiar la contraseña de las copias, escribe la antigua. También se pueden **subir** los archivos de la copia (por ejemplo, descargados de Drive en otro ordenador).
2. **Abrir la copia**: se descifra y se carga en una base de datos aparte. Nada cambia todavía. Sale cada área con lo que hay en la copia y ahora: lo que **falta**, lo **cambiado** y lo **nuevo** desde la copia.
3. **Qué recuperar**:
   - **Registros concretos**: busca en la copia un proyecto, un cliente, un proveedor, una factura, un pedido… y «＋ Recuperar». Viene con todo lo que cuelga de él (OTs, tareas, cuadrante, partes, planos, líneas…), y lo que quedó suelto al borrarlo (imputaciones de facturas, historial, compras locales…) se vuelve a enlazar.
   - **Áreas enteras**: trae lo que falta de esas áreas. Lo creado después de la copia se conserva, salvo que marques «Borrar lo creado después de la copia».
4. **Ver qué se haría**. Planéalo lo calcula y enseña:
   - **Hace falta también**: lo que recuperas apunta a cosas que ahora no están (una OT de un proyecto borrado, un proveedor…). Las **obligatorias** vienen sí o sí; las **opcionales** se pueden quitar y ese dato se queda vacío.
   - **Diferencias**: filas que están ahora y en la copia pero distintas. Por defecto se deja lo de ahora; se puede elegir «lo de la copia» por tabla o fila a fila («ver cambios» enseña campo a campo).
   - **Choques**: otra fila de ahora ya usa ese código (p. ej. el número de proyecto). Esa no se recupera; si hace falta, cambia antes el código de la de ahora y vuelve a calcular.
   - **No se puede recuperar**: lo que depende de algo que no está ni en la copia, o de un choque.
   - Cuántos **archivos** vuelven (solo los que faltan en el servidor; no se pisa nada).
5. **♻ Recuperar** (escribiendo RECUPERAR). Antes se hace una copia de seguridad de lo de ahora. Luego, «Recuperar otra cosa de esta copia» o «✕ Cerrar la copia».
6. **↶ Deshacer**: quita lo añadido y devuelve lo cambiado a como estaba (solo la última recuperación; lo tocado después en esas filas se pierde).

La copia abierta se cierra sola a las 24 horas. Si hay que volver entera a una copia (todo como estaba), usa el escenario C, paso 4, en el mismo servidor.

### B. Una actualización ha ido mal

Si la versión nueva no arranca, la actualización automática ya vuelve sola a la anterior. Si arranca pero los datos han quedado mal, restaura la copia `…-bd-actualizacion…` que se hizo justo antes (C, paso 4).

### C. Servidor perdido: montar uno nuevo

Hace falta: un VPS con Docker, acceso a la cuenta de Google de las copias y **la contraseña de las copias**.

1. Instala Planéalo en el servidor nuevo como la primera vez: clonar el repositorio y `./desplegar-vps.sh` (README, «Publicar en un servidor»).
2. Descarga de Drive la última copia `…-bd-….sql.gz.s360`, la última `…-archivos-completa…` y todas las `…-archivos-nuevos…` posteriores a esa completa.
3. Cópialas al servidor, p. ej. a `/root/copias/`.
4. Restaura la base de datos (pide la contraseña):

   ```
   ./desplegar-vps.sh --restaurar /root/copias/planealo-20261201-0230-bd-diaria.sql.gz.s360
   ```
5. Restaura los archivos **en orden**: la completa y después las de «nuevos» de la más antigua a la más reciente, separadas por comas:

   ```
   ./desplegar-vps.sh --restaurar-archivos /root/copias/…-completa.tar.gz.s360,/root/copias/…-nuevos.tar.gz.s360
   ```
6. Apunta el dominio a la IP nueva (DNS) y renueva el certificado si hace falta.
7. Entra como administrador y revisa: Copias (reconectar Drive si lo pide), cuentas de correo, Onshape, Integraciones (los programas conectados vuelven a entrar con sus claves).
8. «Hacer copia ahora» para empezar la serie nueva, y avisa a todos de que ya se puede trabajar.

### D. Solo hace falta abrir una copia

Sin servidor ni Docker, en cualquier equipo con Node 22 y la carpeta `herramientas/copias` del repositorio:

```
S360_CLAVE='…' node herramientas/copias/descifrar.js copia.sql.gz.s360 copia.sql.gz
S360_CLAVE='…' node herramientas/copias/descifrar.js copia.tar.gz.s360 - | tar -xzf - -C carpeta/
```

Con una contraseña equivocada, o un archivo dañado, dice: «La contraseña no es la de esta copia, o el archivo está dañado».

## Lo que no está en las copias

Guarda esto aparte, junto a la contraseña de las copias (gestor de contraseñas de la empresa):

- **La contraseña de las copias.**
- Acceso a la **cuenta de Google** donde están las copias (y su verificación en dos pasos).
- Acceso al **proveedor del VPS** y al **DNS** del dominio `hamenorca.com`.
- Acceso a **GitHub** (repositorio de Planéalo).
- El archivo `.env` del servidor (puertos y claves internas). Si se pierde, la instalación nueva genera otro y no pasa nada. La clave con la que van cifradas las contraseñas de correo, la de Onshape y el secreto de Google viaja dentro de la copia completa de archivos: al restaurar los archivos (C, paso 5) vuelven a funcionar sin escribirlas de nuevo.

Una copia guardada en el mismo Google Drive protege del fallo del servidor, no de perder la cuenta de Google. Si se quiere cubrir también eso, una vez al mes descarga la copia mensual y guárdala en un disco fuera de la oficina.
