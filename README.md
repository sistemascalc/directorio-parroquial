# Directorio Parroquial 1.3.0 — Windows

Actualización del proyecto 1.1.9 conservando su interfaz, búsqueda, campos, edición, eliminación, selección múltiple y ajustes de impresora. Incorpora SQLite local, sincronización con Supabase/PostgreSQL y actualizaciones automáticas de canal estable.

**Distribución:** [descarga de la versión 1.3.0](https://github.com/sistemascalc/directorio-parroquial/releases/tag/v1.3.0). El canal estable está configurado en el repositorio existente. Cada mejora futura debe publicarse como una nueva versión; las instalaciones la descargan automáticamente. Compilar el proyecto no modifica la base de producción.

## Instalar en la computadora que ya usas

Guarda los formularios, cierra Directorio Parroquial y ejecuta `Directorio-Parroquial-Instalador-1.3.0-x64.exe` con el mismo usuario de Windows. Instala sobre la versión anterior. El programa mantiene la carpeta de datos y los ajustes de impresora; antes de migrar el directorio crea un respaldo. No hace falta instalar Supabase para trabajar localmente ni para recibir actualizaciones del programa. Si usabas sincronización con una base anterior, aplica la migración indicada abajo para recuperar esa conexión.

Desde esta versión, las siguientes actualizaciones se descargan solas con internet. Se aplican al cerrar normalmente o al pulsar **Reiniciar e instalar**. No es necesario volver a buscar un instalador para cada mejora.

## Opcional: sincronizar los datos con otra computadora

1. En las dos PCs, guarda los formularios y cierra la aplicación anterior. Conserva un respaldo de `%APPDATA%\DirectorioParroquial` con la app cerrada. No desinstales ni borres esa carpeta.
2. Si ya usabas Supabase, respalda la base remota. En su **SQL Editor**, ejecuta completo `supabase/migrations/001_directory_sync.sql`. Si es un proyecto nuevo, crea primero un usuario de oficina en **Authentication → Users → Add user**, con correo y contraseña. Utiliza confirmación de correo o la opción administrativa de usuario confirmado.
3. La migración convierte la tabla antigua `directorio_shared`, si existe. Conserva esa tabla, pero bloquea escrituras de versiones anteriores para evitar dos directorios divergentes. Actualiza ambas PCs en la misma sesión de mantenimiento. La migración puede repetirse.
4. Ejecuta `Directorio-Parroquial-Instalador-1.3.0-x64.exe` en cada PC. Instala sobre la versión anterior, conservando el mismo usuario de Windows. La carpeta de datos, el identificador de la app y la partición de almacenamiento se mantienen.
5. Abre **Sincronización** en la PC principal. Introduce la URL `https://xxxx.supabase.co`, la clave pública `publishable` o `anon`, y el correo y contraseña del usuario de oficina. **Nunca uses `service_role`, una clave secreta ni una contraseña de PostgreSQL en la aplicación.**
6. Espera a que termine la primera subida: el indicador debe mostrar **Sincronizado** sin pendientes. La primera carga puede tardar algunos minutos.
7. Repite la conexión en la segunda PC con **exactamente el mismo proyecto y usuario**. Las sesiones de cada computadora se guardan por separado; no copies los archivos de sesión entre equipos.
8. Crea una parroquia de prueba en la primera PC y comprueba que aparezca en la segunda. Edita el teléfono y el C.P. en la segunda. Después desconecta internet en una PC, modifica un registro, cierra y vuelve a abrir la aplicación y reconecta internet. Comprueba también una eliminación. Borra los registros de prueba al terminar.

Si ya había una sesión de la versión anterior, se recupera automáticamente en esa misma PC después de aplicar la migración. Si expiró o se revocó, vuelve a iniciar sesión. El usuario compartido identifica un único directorio; este diseño sencillo está destinado a las dos computadoras de una misma oficina. No incorpora roles de varios empleados ni organizaciones compartidas con usuarios distintos.

## Cómo se guardan y sincronizan los datos

- Cada guardado escribe una transacción SQLite con `synchronous=FULL`, WAL y una cola persistente. La interfaz recibe la confirmación del disco antes de continuar. `localStorage` se lee para la migración inicial y ya no es el almacén principal en Electron.
- La primera migración conserva un respaldo. Depura direcciones equivalentes, elige el registro con más campos completos, rellena campos vacíos y reasigna domicilios vinculados. Los registros originales permanecen en el respaldo. No vuelve a cargar los registros iniciales en arranques posteriores; así no reaparecen los eliminados.
- Se envían diferencias por registro con un `op_id` único. El servidor recuerda la respuesta de cada operación. Reintentar después de un corte no duplica el cambio. Las operaciones recibidas no generan otro guardado local ni un bucle de sincronización.
- PostgreSQL conserva todos los campos en `data` JSONB, incluidos teléfono, sector, referencias, fechas, verificación, campos adicionales, domicilio separado y C.P. El C.P. es texto y conserva ceros iniciales. `_syncUpdatedAt` es metadato local de control y no un campo de negocio.
- `updated_at` lo asigna el servidor, con precisión de microsegundos. Una edición incluye la versión que vio el usuario. Si otra computadora ya cambió el registro, gana la versión aceptada por el servidor; la propuesta local queda en `directory_conflicts` y en el historial local, sin bloquear el resto de la cola. No se confía en el reloj de Windows. Los cambios sucesivos hechos en la misma PC se procesan en orden.
- Las eliminaciones se guardan en `deleted_at` y prevalecen sobre ediciones antiguas. No se purgan estos marcadores. Eliminar una parroquia conserva los domicilios asociados y su `parishSnapshot`; no hay borrado en cascada.
- La clave de dirección normaliza acentos, mayúsculas, signos, espacios, `N°`, `#`, `Av./Avenida` y `Col./Colonia`. El C.P. se sincroniza, pero su presencia o formato no crea otra dirección. Se mantienen números interiores y palabras de la localidad. No se usan comparaciones aproximadas de nombres. Una dirección incompleta o con abreviaturas no reconocidas puede requerir revisión manual.
- La base impide repetir una parroquia con la misma dirección. Los domicilios solo se depuran si coinciden dirección, destinatario, parroquia y sector; dos destinatarios en la misma dirección se conservan. Una duplicación simultánea conserva el registro remoto, completa sus campos vacíos y archiva la propuesta completa. El ID duplicado queda como marcador con `merged_into`; los vínculos a parroquias se resuelven al registro conservado. Para cambiar después ese domicilio, edita el registro conservado que aparece en pantalla.
- Supabase Realtime avisa de cambios. Además, se reconcilia el directorio completo con paginación cada **30 segundos**, al guardar y al recuperar internet. Incluye los borrados; no depende de recibir todos los eventos ni de un cursor de fecha. Si el canal en tiempo real falla, el sondeo mantiene la sincronización.
- Mientras escribes un formulario o imprimes, la aplicación conserva la pantalla en curso. Los datos remotos se guardan en SQLite y la vista se renueva al terminar o cancelar la captura/impresión.

## Respaldos y recuperación

En **Sincronización → Respaldar datos e historial** se crea un JSON con los registros visibles, las versiones remotas, operaciones pendientes y conflictos. El cuadro indica su ubicación. También se crean respaldos antes de conectar y antes de instalar una actualización.

Archivos bajo `%APPDATA%\DirectorioParroquial`:

| Archivo | Contenido |
| --- | --- |
| `directory.sqlite`, `directory.sqlite-wal`, `directory.sqlite-shm` | Datos, borrados, cola e historial local |
| `before-sqlite-migration.json` | Directorio anterior a la migración |
| `sync-backups/` | Respaldos JSON, incluidos los de antes de actualizar |
| `cloud-session-v2.json` | Sesión cifrada mediante la protección de Windows (`safeStorage`) |
| `printer-settings.json` | Impresora y calibración propias de esa PC |
| `updates.log` | Diagnóstico de actualizaciones, con rotación |

Para recuperar un campo de un conflicto, abre el respaldo y revisa `conflicts → body → operation → patch`; el historial remoto contiene `proposed`. Copia el valor deseado al registro conservado y guarda de nuevo. Una eliminación es deliberadamente persistente: para recuperar un registro eliminado, vuelve a capturarlo con un ID nuevo mediante el formulario. No edites directamente SQLite ni borres marcadores remotos.

Para restaurar una copia completa de SQLite, cierra la app y conserva primero la carpeta actual. Restaura la carpeta de datos de esa misma PC con la app cerrada, incluyendo el WAL si el respaldo lo contiene. Un respaldo local antiguo **no revierte automáticamente** los cambios remotos más recientes. Para revertir toda la base se requiere una restauración administrativa de Supabase coordinada con ambos equipos. Los JSON son respaldos consultables; esta versión no agrega un importador universal de respaldos.

La cola se conserva al pausar la conexión. Una base local queda vinculada al proyecto y usuario usados; no permite subir esos datos accidentalmente a otra cuenta. Para usar otro directorio, emplea un perfil/carpeta de datos independiente y migra los datos de manera deliberada. No borres la carpeta existente.

## Impresión

Se conservan impresión individual, múltiple, elección de impresora y desplazamientos de calibración. El sobre es de **16 × 9.5 cm**. El controlador recibe papel de **95 × 160 mm** con contenido girado para alimentación vertical, manteniendo el formato horizontal sobre el sobre. La escala es 100 %, sin márgenes añadidos. Los indicadores de sincronización y actualización no se imprimen.

Se verificaron dos páginas mediante PDF generado por Electron y sus medidas. La impresora física puede requerir registrar el tamaño personalizado y ajustar la guía y los desplazamientos. No se realizó una prueba física de tinta/papel en esta entrega.

## Desarrollo y configuración

Requisitos: Windows x64, Node.js **24 o posterior** y npm. Electron está fijado en 44.12.1; incorpora `node:sqlite` y no requiere compilar un módulo nativo SQLite.

```powershell
npm ci
Copy-Item .env.example .env
# Editar .env con la URL y clave pública del proyecto.
npm run configure:cloud
npm start
```

`.env` se lee solo en desarrollo. `configure:cloud` copia únicamente URL y clave pública a `cloud-defaults.json`, que sí se incluye en el instalador para rellenar los campos de conexión. Las contraseñas se introducen dentro de cada PC y nunca se empaquetan. Si omites este paso, los campos de conexión quedan vacíos y se pueden completar en la aplicación.

| Variable | Uso |
| --- | --- |
| `SUPABASE_URL` | URL del proyecto |
| `SUPABASE_ANON_KEY` | Clave pública publishable o anon |
| `DIRECTORIO_PARROQUIAL_DATA_DIR` | Carpeta alternativa para pruebas o un perfil separado |
| `UPDATE_CHECK_INTERVAL_MINUTES` | Frecuencia de comprobación; predeterminado 1 minuto, mínimo 1 |
| `GH_TOKEN` | Solo para publicar desde el equipo de desarrollo/CI; no se empaqueta |
| `CSC_LINK`, `CSC_KEY_PASSWORD` | Certificado de firma de Windows y su contraseña, solo en desarrollo/CI |

No abras una copia de desarrollo apuntando a la carpeta de producción mientras trabajas con otra versión instalada. Usa `DIRECTORIO_PARROQUIAL_DATA_DIR` en pruebas. Conserva `package-lock.json` para instalaciones reproducibles.

```powershell
npm test          # PostgreSQL embebido, SQLite, RLS, conflictos y actualización
npm run test:ui   # Electron aislado: guardado, reinicio, borrado e impresión PDF
npm run build     # Instalador NSIS x64; no publica
npm run build:dir # Aplicación desempaquetada
```

Las pruebas usan datos ficticios en `test-results/`; no tocan la sesión ni la base real. `test:ui` abre una ventana oculta. No constituye una prueba de conectividad con tu proyecto Supabase ni una prueba con dos computadoras físicas.

## Publicar nuevas versiones

El repositorio de actualizaciones recuperado del proyecto es `sistemascalc/directorio-parroquial`. Debe ser público para que los clientes descarguen sin llevar un token privado. Para cambiarlo:

```powershell
npm run configure:updates -- https://github.com/USUARIO/REPOSITORIO
```

Ese comando actualiza `package.json`, `update-source.json` y el script `Activar-actualizaciones.ps1`. Si una instalación antigua tiene una configuración propia en `%APPDATA%\DirectorioParroquial\update-source.json`, esa configuración tiene prioridad. El script de activación la actualiza al repositorio elegido.

1. Prueba la nueva versión y aumenta `version` en `package.json` mediante `npm version patch --no-git-tag-version` (también actualiza el lockfile).
2. Si hay cambios de esquema, respalda y aplica primero una migración compatible; documenta el orden de actualización. Esta primera migración requiere actualizar las dos instalaciones antiguas.
3. Configura la firma Authenticode con `CSC_LINK` y `CSC_KEY_PASSWORD` en el entorno del equipo que compila. Mantén el mismo editor/certificado. `verifyUpdateCodeSignature` permanece habilitado. Sin un certificado, el instalador de esta entrega no está firmado y Windows puede mostrar su aviso habitual de editor desconocido.
4. Ejecuta `npm test`, `npm run test:ui` y `npm run build`.
5. En GitHub crea un Release con etiqueta `v1.3.1` (o la versión nueva), marcado como estable, sin `prerelease`. Sube **el `.exe`, su `.exe.blockmap` y `latest.yml`** de `dist/`, todos procedentes de la misma compilación. No renombres archivos ni edites hashes. Sube el manifiesto después de los binarios y publica el Release solo cuando estén completos.
6. Alternativamente, establece `GH_TOKEN` únicamente en la consola/CI y ejecuta `npm run release`. Revisa versión, repositorio y permisos antes: este comando sí publica.
7. Ejecuta `node tests/packaged-smoke.cjs` y `node tests/updater-download-smoke.cjs`. Comprueban la app empaquetada, la versión, SQLite, el aislamiento del navegador, la descarga real del instalador y su SHA-512, y el disparo automático al cerrar. La última prueba intercepta el lanzamiento del instalador para no modificar la instalación real. Para comprobar también la sustitución de archivos y los accesos directos, usa una máquina virtual o una PC de pruebas.

El canal estable usa el nombre técnico `latest`; se excluyen prereleases y versiones inferiores. La app comprueba a los **3 segundos del inicio** y cada **minuto**, descarga en segundo plano y muestra **Reiniciar e instalar**. Instala al cerrar normalmente la aplicación o mediante ese botón. Antes de instalar se crea un respaldo; una cola pendiente no impide instalar porque ya está en SQLite. Si falla el respaldo, no se inicia la instalación. Guarda los formularios antes de cerrar o reiniciar.

## Esquema y diagnóstico

`directory_records`: una fila por parroquia/domicilio, datos JSONB, `updated_at`, `deleted_at`, clave normalizada e ID de fusión. `directory_operations`: recibos para reintentos idempotentes. `directory_conflicts`: propuestas archivadas. Todas tienen RLS; los clientes solo pueden leer su directorio y escribir mediante `directory_apply`, que obtiene la identidad de `auth.uid()`. La clave pública por sí sola no da acceso a los domicilios.

- **Falta migración o permisos:** ejecuta el archivo SQL completo como administrador y comprueba que las dos PCs usan la versión 1.3.0.
- **Pendientes que no bajan:** comprueba internet, proyecto Supabase activo y sesión; usa Sincronizar ahora. No borres SQLite ni reinstales para resolver un error de conexión.
- **No llega inmediatamente a otra PC:** comprueba que `directory_records` esté en la publicación `supabase_realtime`; espera el sondeo de 30 segundos y guarda/cancela formularios abiertos.
- **Sesión vencida:** reconecta con el mismo proyecto y usuario. El programa conserva los cambios pendientes.
- **Actualización no encontrada:** comprueba Release estable, versión mayor, repositorio público y presencia de los tres archivos. Consulta `updates.log`.

Referencias de implementación: [electron-builder v26: Auto Update](https://www.electron.build/v26/docs/features/auto-update/), [Supabase: Postgres Changes](https://supabase.com/docs/guides/realtime/postgres-changes), [Supabase: Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).


## Actualizaciones automáticas desde 1.3.0

El instalador se descarga una vez por computadora. La app comprueba GitHub a los tres segundos de abrirse y cada minuto; también al recuperar internet, volver a la ventana y despertar Windows. Descarga versiones estables en segundo plano, sin cerrar el trabajo actual. Una vez descargada, se instala automáticamente al cerrar normalmente la aplicación, o con «Reiniciar e instalar». Al apagar Windows se aplaza para evitar que Windows corte el instalador. Antes de instalar crea un respaldo de registros, cola e historial. Los datos quedan fuera de la carpeta del programa. La publicación de una nueva versión sigue siendo una tarea del desarrollador; la aplicación no se modifica sola sin una versión publicada.
