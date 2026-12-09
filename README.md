# Fiscall

Fiscall es una aplicación Next.js independiente para marcar y consultar turnos desde un teléfono.
Usa Supabase para guardar una fila compartida y sincronizarla en tiempo real; no
depende de `pedidos-app` ni de Firebase. La página está disponible en `/` y
`/turnos`.

## 1. Crear y configurar Supabase

1. Crea un proyecto en <https://supabase.com/dashboard>.
2. En **SQL Editor**, ejecuta el contenido de
   `supabase/migrations/202612030002_turn_groups.sql`.
3. Ejecuta también `supabase/migrations/202612040001_turn_queue_pause.sql` para
   activar la pausa sin perder la posición del turno.
4. Ejecuta `supabase/migrations/202612050001_location_and_group_passwords.sql`
   para habilitar claves de grupo y la nueva validación de ubicación.
5. Ejecuta `supabase/migrations/202612060001_turn_queue_geofence_distances.sql`
   para permitir marcar/reanudar hasta 50 m y retirar turnos activos al superar 30 m.
6. En **Authentication → Sign In / Providers**, habilita **Anonymous Sign-Ins**.
7. Copia la **Project URL** y la **Publishable key** (o la `anon` key anterior)
   desde **Project Settings → API Keys**.

Las migraciones crean las tablas `turn_groups` y `turn_queue`, activan Row Level
Security, permiten descubrir los nombres de grupo y agregan grupos y filas a
Supabase Realtime. Las filas de grupos protegidos solo son visibles después de
validar la clave. Solo el creador puede eliminar el grupo o cambiar su clave. Si
ya ejecutaste la migración anterior de la fila global, la migración de grupos
convierte esos turnos al grupo «Turnos anteriores». Las funciones RPC aplican las
reglas de grupo y del radio sin exponer permisos de escritura directa a las
tablas. No coloques una `service_role` o secret key en variables `NEXT_PUBLIC_*`.

## 2. Ejecutar localmente

Copia `.env.example` a `.env.local` y completa:

```env
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY
```

Luego ejecuta:

```powershell
npm install
npm run dev
```

Abre <http://localhost:3000>. Para marcar turnos desde el teléfono, publica la
aplicación en HTTPS y permite el acceso a la ubicación.

## 3. Publicar en Vercel

1. Importa el proyecto independiente en Vercel o publica con `npx vercel --prod`.
2. Configura `NEXT_PUBLIC_SUPABASE_URL` y
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` en los ajustes del proyecto Vercel,
   para **Production**, **Preview** y **Development** según corresponda.
3. Vuelve a desplegar para que Next.js incluya las variables públicas.
4. Abre `/turnos` en el dominio asignado.

En Android, abre el sitio HTTPS en Chrome y usa **Instalar aplicación** o
**Añadir a pantalla de inicio** para instalar Fiscall como app. El paquete incluye
el manifiesto estático en `/manifest.webmanifest`, los iconos y un service worker
con página alternativa sin conexión. Después de subirlo a GitHub y completar el
despliegue, comprueba que la URL
`https://tu-dominio/manifest.webmanifest` muestre un JSON con `"name": "Fiscall"`
y que `https://tu-dominio/sw.js` responda con el código del service worker.

Para obtener un archivo `.apk`, publica primero la app en una URL HTTPS y
empaquétala desde <https://www.pwabuilder.com/> usando esa URL. La instalación
directa desde Chrome crea una app web instalable, pero no descarga un `.apk`.

Para usar `pidestu.com/turnos`, configura el dominio o una reescritura del
proyecto Vercel actual para que esa ruta llegue a este proyecto independiente.

## Datos y ubicación

Cada administrador crea un grupo con un nombre único, y su ubicación GPS actual
fija el centro. Las personas pueden marcar o reanudar hasta 50 metros del centro;
al superar 30 metros, el turno activo se quita automáticamente. El administrador puede
eliminar su grupo; al hacerlo, se eliminan también todos los turnos de ese grupo.
Los grupos y sus filas están separados entre sí. Al crear un grupo se puede
definir una clave opcional de 6 a 72 caracteres. Si se marca «Recordar la clave»,
queda guardada en el almacenamiento local de ese teléfono y navegador. Supabase
no guarda la clave en texto legible: conserva únicamente un hash. El
administrador también puede poner, cambiar o quitar la clave desde el grupo.

El nombre y la hora del turno quedan almacenados en Supabase y sobreviven
reinicios y despliegues. Cada teléfono usa un inicio de sesión anónimo persistente
para conservar su identidad de administrador y sus turnos; no se solicita correo
ni contraseña. Si se borran los datos del navegador o se cambia de teléfono, se
pierde esa identidad anónima y ya no se podrá administrar el grupo creado desde
ese dispositivo. La persona puede pausar el turno antes de salir: la fila conserva
su posición original, no se elimina al alejarse y solo se puede reanudar después
de volver dentro de los 50 metros. Al pulsar «Salir definitivamente de la fila»,
se elimina el turno. Para que el GPS pueda detectar la salida, hay que mantener
la página abierta y permitir la ubicación.

Para marcar o reanudar, la app solicita ubicación de alta precisión y reúne
lecturas durante hasta 20 segundos para usar la mejor disponible. La validación usa
la coordenada estimada dentro de 50 metros, sin sumar el margen de incertidumbre
del GPS, que antes podía rechazar teléfonos que estaban juntos. El turno sale en
cuanto la ubicación estimada supera 30 metros. La precisión
reportada se muestra como orientación: Google Maps no puede aumentar la
precisión del sensor del teléfono; activa «Ubicación precisa» en los permisos
del navegador y del sistema, y espera al aire libre si la señal es débil.

La validación de GPS no puede impedir que un cliente manipulado falsifique sus
coordenadas. No se guarda la ubicación precisa en la tabla: Supabase la usa para
validar la entrada y la salida, y conserva únicamente el nombre y la hora del
turno.

## Pruebas y compilación

```powershell
npm test
npm run build
```
