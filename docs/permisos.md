# Permisos del Reporteador (diseño)

Quién entra, qué módulos ve, qué puede hacer y de qué empresas. Implementado en `src/servidor/Permisos.js` (catálogo y resolución), `Recorte.js` (por empresa), `Cobranza.js` (recorte de Cobranza) y `Admin.js` (pantalla y bitácora).

Decisiones tomadas:
- los roles se definen en una pestaña **ROLES** (sin tocar código);
- el alcance por **empresa** va desde la primera versión;
- se administra desde una **pantalla en la app**, solo para admin.

## 1. Ideas que mandan

1. **El servidor decide; la pantalla solo esconde.** Cada llamada pasa por `apiLlamar`, que revisa el permiso y recorta los datos. Esconder un botón no protege nada.
2. **Ante la duda, no.** Una llamada que no está en el catálogo, un rol que no existe, una celda de empresas vacía o una hoja que no se pudo leer: sin acceso.
3. **El catálogo de permisos vive en el código** (con id fijo); las hojas solo dicen quién tiene cuál. Así un error de dedo en la hoja se detecta, no inventa permisos.
4. **`admin` está en el código:** siempre tiene todo y todas las empresas. Un error en ROLES no deja fuera a quien lo arregla.
5. **Todo cambio deja rastro** (historial) y toda negación se anota.

## 2. Catálogo de permisos (en el código)

| Permiso | Deja | Llamadas |
|---|---|---|
| `banco.ver` | Ver «Desde el banco» | apiBancos |
| `banco.admon` | Ver la cifra de Administración y las diferencias | (recorte dentro de apiBancos) |
| `banco.depositos` | Ver los depósitos de una cuenta | apiBancosDetalle |
| `conta.ic` | Ver el cuadre de la IC con Contabilidad (cuenta por cuenta y razón por razón) | apiCuadreIc |
| `tablero.ver` | Ver Tablero | apiCorte (completo), apiConceptos |
| `tablero.detalle` | Ver los movimientos de una celda (lote, folio, contrato) | apiDetalle |
| `cortes.ver` | Ver la línea de cortes y fotos | (lista de apiInicio) |
| `cortes.foto` | Congelar un mes | apiTomarFoto |
| `carga.ver` | Ver el estado de la carga | (job de apiInicio) |
| `cobranza.analisis` | Ver Cobranza del mes | apiCobranzaMes |
| `cobranza.cumplimiento` | Ver Cumplimiento | apiCobranza |
| `cobranza.ficha` | Abrir la ficha de un lote | apiCobranzaPedazo |
| `cobranza.sinid` | Ver Sin identificar | apiCobranzaSinId |
| `cobranza.personales` | Ver nombre, nacimiento y edad del cliente | (recorte dentro de Cobranza) |
| `cobranza.conciliacion` | Ver la conciliación casas–NeoData | apiCobranzaDif |
| `macros.erp` / `macros.comer` | Usar las macros | (solo menú; corren en el navegador) |
| `usuarios.admin` | Pantalla «Usuarios y permisos» | apiUsuarios… |

Siempre permitido con sesión: `apiInicio` (recortado), cambiar la propia contraseña y salir.

## 3. Hojas (libro CONFIG de cada ambiente)

**USUARIOS** — una fila por persona.

| Columna | Qué es |
|---|---|
| correo | llave |
| nota | nombre que se ve |
| rol | un rol de ROLES, o `admin` |
| empresas | `*` (todas) o lista: `CIB, PHC`. Vacía = ninguna |
| activo | `NO` lo deja fuera sin borrarlo |
| clave | huella de la contraseña (la escribe la app) |
| sesiones_desde | fecha: toda sesión anterior queda cerrada (la escribe la app) |

**ROLES** — `rol | permiso | nota`. Una fila por permiso. Ejemplo: `banco | banco.ver`.

**EXCEPCIONES** — `correo | permiso | sí/no | nota`. Para dar o quitar un permiso a una persona sin crear un rol.

**HISTORIAL** — `fecha | quién | qué | antes | después`. Cada cambio hecho desde la pantalla.

**ACCESOS** — `fecha | correo | cuenta Google | método | resultado | detalle`. Entradas, intentos fallidos y negaciones.

### Cómo se resuelve

```
admin                      → todo, todas las empresas
invitado                   → solo «Desde el banco» (banco.ver, banco.admon, banco.depositos), todas las empresas
si no:  permisos = ROLES[rol]  + excepciones «sí»  − excepciones «no»
        empresas = USUARIOS.empresas            (vacía → ninguna)
        activo = NO, rol que no existe, permiso que no está en el catálogo → no cuenta
```

Se calcula en cada llamada desde las hojas en caché (10 min). Guardar desde la pantalla borra la caché: aplica al momento.

### Quién puede entrar (modo de entrada)

Lo dice la propiedad del script `ENTRADA_MODO`; la cambia un admin en «Usuarios y permisos › Personas» y queda en HISTORIAL.

| Modo | Quién entra | Si no se puede leer CONFIG |
|---|---|---|
| `lista` (sin la propiedad en pruebas, o cualquier valor que no sea «abierto») | Solo quien está activo en USUARIOS | Nadie |
| `abierto` (sin la propiedad en producción) | Quien Google deje pasar (la web app solo abre para el dominio). Si está en USUARIOS, con su rol; si no, como **invitado**. Si Google no da el correo, entra como «cuenta-de-la-empresa» | Todos como invitado |

En los dos modos quien tiene `activo = NO` no entra. El rol `invitado` es fijo en el código (Permisos.js): no se crea, no se edita ni se asigna en la pantalla. Pasar de abierto a lista cierra al momento las sesiones de los invitados.

Con la entrada abierta no se ve «Cerrar sesión»: salir no sirve, porque la app vuelve a entrar sola con Google.

## 4. Cómo se hace cumplir

- `PERMISOS_API`: mapa `api → permiso`. `apiLlamar` niega lo que no esté en el mapa.
- **Recorte por empresa en el servidor** (sin recalcular nada):
  - `apiInicio`: la serie, solo de sus empresas; `vistas` y `permisos` para el menú.
  - `apiCorte`: hechos, calidad y banco, solo de sus empresas. Sin `tablero.ver`: solo la lista de empresas (como hoy el rol banco).
  - `apiDetalle`: niega una empresa fuera de su alcance; «Todas» = unión de sus empresas.
  - `apiBancos`: solo sus cuentas; totales re-sumados con esas cuentas. Sin `banco.admon` se quitan `meta`, diferencias, corregidas, explicadas y agregadas. La cifra total de Admon solo se ve con todas las empresas.
  - `apiBancosDetalle`: niega una cuenta que no es de sus empresas.
  - Cobranza (viaja comprimida): el servidor la abre, recorta por empresa (una fila «A / B» cuenta para las dos) y, sin `cobranza.personales`, cambia el nombre del cliente por un código fijo («Cliente 3fa2c1»: agrupa igual, no dice quién es) y borra nacimiento y edad. Los pedazos de fichas se recortan con el mapa lote → empresa del índice. Caché por archivo + alcance. La conciliación casas–NeoData no trae empresa: solo con todas. Si resulta lento, el job puede generar un archivo por empresa.
  - Sin Tablero ni Cortes, de cada corte solo viaja id, mes, tipo y fecha (ni totales, ni archivos, ni notas). Los totales de cada corte son de todas las empresas: con alcance limitado no van.
- Nombres de corte con lista blanca (`VIVO_aaaa-mm`, `FOTO_…`): ya está.

## 5. Pantalla «Usuarios y permisos» (solo `usuarios.admin`)

- **Personas:** agregar, cambiar rol y empresas, activar o desactivar, reiniciar contraseña (genera una temporal que se ve una sola vez), cerrar sus sesiones.
- **Roles:** matriz rol × permiso con casillas; crear, renombrar o borrar un rol (no se puede borrar uno en uso).
- **Excepciones:** por persona.
- **Historial y accesos:** últimos cambios y entradas.
- Guarda con candado (LockService), valida contra el catálogo y anota en HISTORIAL.

## 6. Arreglos del login que entran en la fase 1

- Correr un PBKDF2 de relleno cuando el correo no existe o no tiene clave (que el tiempo no delate quién está), y acotar las iteraciones que vienen de la hoja.
- Contador de intentos con candado (que intentos en paralelo no brinquen el bloqueo).
- La sesión queda ligada a la cuenta de Google con que se abrió: un token copiado no sirve en otra cuenta.
- La sesión vence (2 h sin uso, 12 h de vida), pero no se nota: si una llamada vuelve con «SESION:», la pantalla entra otra vez con la misma cuenta de Google y repite la llamada (js/servidor.html). Google entrega ese mensaje con prefijo («Error: SESION: …»): se busca en cualquier parte del texto.
- Sin almacenamiento del navegador (incógnito o cookies de terceros bloqueadas) la sesión vive en memoria mientras la página esté abierta.
- Crear la primera contraseña solo con sesión abierta con Google.
- Pruebas con la lista vacía: nadie es admin (hoy todo el dominio entra como admin).
- `include` → `include_`; la lista de fotos no muestra quién la tomó a quien no es admin.

## 7. Fases

| Fase | Qué | Cómo se prueba |
|---|---|---|
| 1 | Catálogo, hojas ROLES/EXCEPCIONES, resolución, `PERMISOS_API`, menú por permisos, arreglos del login. Migración: admin → admin; banco → rol `banco` con `banco.ver` y `banco.admon` | Entrar con un rol de cada tipo |
| 2 | Empresas: recorte en banco, tablero, detalle e inicio; luego Cobranza | Un usuario con `CIB`: la suma de cuentas cuadra solo con CIB |
| 3 | Pantalla de administración, HISTORIAL y ACCESOS | Dar y quitar un permiso; ver que aplica al momento |
