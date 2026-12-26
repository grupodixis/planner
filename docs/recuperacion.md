# Copias de seguridad y recuperación ante desastres

Versión para leer y compartir (con responsables y comprobaciones): https://claude.ai/artifact/52gjnnGn9hbKCtZeppATvE

Este documento explica qué copias hace Planéalo, dónde quedan y cómo volver a ponerlo en marcha
si el servidor se pierde. Está pensado para leerlo **antes** de necesitarlo.

## Qué se copia

| Copia | Contenido | Nombre del archivo |
|---|---|---|
| Base de datos | Todo: proyectos, OTs, partes, compras, presupuestos, usuarios, ajustes… (`pg_dump`, comprimido) | `planealo-AAAAMMDD-HHMM-bd-<clase>.sql.gz.s360` |
| Archivos | Planos, paquetes de taller, Biblioteca, correos, documentos de costes, PDF subidos. Completa la primera noche de cada mes (o si no hay una en 35 días); el resto de días, solo los archivos nuevos | `planealo-AAAAMMDD-HHMM-archivos-completa.tar.gz.s360` / `…-archivos-nuevos.tar.gz.s360` |

`<clase>` es `diaria` (cada noche), `actualizacion` (justo al arrancar una versión nueva de Planéalo) o `manual` (botón «Hacer copia ahora»).

Todas van **cifradas** (AES-256-GCM, clave derivada con scrypt de la contraseña de las copias). Sin esa contraseña no se pueden abrir: ni Google ni nadie con acceso a la carpeta puede leerlas.

## Dónde quedan

1. **Google Drive**, carpeta «Planéalo · copias de seguridad» de la cuenta conectada en ⚙ Ajustes › 🛟 Copias de seguridad. Cada subida se comprueba con su MD5.
2. **En el propio servidor**, carpeta `.copias` dentro del volumen de archivos: las 2 últimas de la base de datos y las 8 últimas de archivos (para restaurar rápido si el fallo no es del disco).

Retención en Drive: los últimos 15 días, día a día, y una por mes durante 12 meses; manuales y de actualización, las 5 últimas.

Si Google Drive falla, la copia se queda en el servidor (no se borra) y se vuelve a subir sola: cada hora y antes de la copia siguiente.

Si una copia falla, o no hay ninguna correcta en 26 horas, se avisa a los administradores (notificación «copia_error»).

## La contraseña de las copias

- Se escribe en ⚙ Ajustes › 🛟 Copias de seguridad. Planéalo la guarda cifrada para poder hacer las copias cada noche.
- **Guárdala también fuera de Planéalo** (gestor de contraseñas de la empresa, sobre cerrado). Si el servidor se pierde, sin ella no se abre ninguna copia.
- Si se cambia, las copias anteriores siguen necesitando la contraseña antigua.

## Comprobar que las copias sirven (una vez al trimestre)

1. Descarga la última copia de base de datos desde Drive.
2. En cualquier equipo con Node 22: `S360_CLAVE='…' node herramientas/copias/descifrar.js copia.sql.gz.s360 copia.sql.gz`
3. `gunzip copia.sql.gz` y comprueba que el archivo tiene datos (`grep -c "COPY public" copia.sql`).
4. Mejor aún: restáurala en un servidor de pruebas con el procedimiento de abajo.

## Escenarios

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

La actualización automática ya vuelve a la versión anterior si el arranque falla. Si los datos han quedado mal, restaura la copia `…-bd-actualizacion…` que se hizo justo antes (ver C, paso 4).

### C. Servidor perdido: montar uno nuevo

Necesitas: un VPS con Docker, acceso a la cuenta de Google de las copias, **la contraseña de las copias** y acceso a la cuenta de GitHub `grupodixis` (el programa no va en las copias; si el repositorio es privado, hace falta una clave de lectura en `/etc/s360/github-lectura`).

1. Clona el repositorio en el servidor nuevo y ejecuta la instalación normal (`./desplegar-vps.sh`, ver README «Publicar en un servidor»).
2. Descarga de Drive:
   - la última copia `…-bd-….sql.gz.s360`,
   - la última `…-archivos-completa.tar.gz.s360`,
   - y todas las `…-archivos-nuevos.tar.gz.s360` posteriores a esa completa.
3. Cópialas al servidor (por ejemplo a `/root/copias/`).
4. Restaura la base de datos (pide la contraseña; también vale `S360_CLAVE=… ` delante):

   ```
   ./desplegar-vps.sh --restaurar /root/copias/planealo-20261201-0230-bd-diaria.sql.gz.s360
   ```

5. Restaura los archivos, **en orden**: primero la completa y después las de «nuevos» de la más antigua a la más reciente, separadas por comas:

   ```
   ./desplegar-vps.sh --restaurar-archivos /root/copias/…-archivos-completa.tar.gz.s360,/root/copias/…-archivos-nuevos.tar.gz.s360
   ```

6. Apunta el dominio (DNS) a la IP nueva y renueva el certificado si hace falta.
7. Entra como administrador y revisa: ⚙ Ajustes › Copias (vuelve a conectar Google Drive si pide), correo, Onshape.
8. Haz una copia manual para empezar la nueva serie.

La clave con la que van cifradas en la base de datos las contraseñas de correo, Onshape y Google (`.clave-correo`) viaja dentro de la copia completa de archivos: al restaurar los archivos vuelven a funcionar.

Tiempo orientativo: 1–2 horas. Datos perdidos como máximo: lo hecho desde la última copia nocturna.

### D. Sin Docker a mano: solo descifrar

`herramientas/copias/descifrar.js` no necesita dependencias, solo Node 22:

```
S360_CLAVE='…' node herramientas/copias/descifrar.js copia.sql.gz.s360 copia.sql.gz
S360_CLAVE='…' node herramientas/copias/descifrar.js copia.tar.gz.s360 - | tar -xzf - -C carpeta/
```

Si la contraseña no es la correcta, o el archivo está dañado, dice: «La contraseña no es la de esta copia, o el archivo está dañado».

## Formato del archivo cifrado

`S360BK1\n` (8 bytes) + sal (16) + IV (12) + datos cifrados AES-256-GCM + etiqueta (16). Clave = scrypt(contraseña, sal, N=16384, r=8, p=1, 32 bytes).
