# Turnos

Aplicación Next.js independiente para marcar y consultar turnos desde un teléfono.
Usa Supabase para guardar una fila compartida y sincronizarla en tiempo real; no
depende de `pedidos-app` ni de Firebase. La página está disponible en `/` y
`/turnos`.

## 1. Crear y configurar Supabase

1. Crea un proyecto en <https://supabase.com/dashboard>.
2. En **SQL Editor**, ejecuta el contenido de
   `supabase/migrations/202612030002_turn_groups.sql`.
3. En **Authentication → Sign In / Providers**, habilita **Anonymous Sign-Ins**.
4. Copia la **Project URL** y la **Publishable key** (o la `anon` key anterior)
   desde **Project Settings → API Keys**.

La migración crea las tablas `turn_groups` y `turn_queue`, activa Row Level
Security, permite descubrir los nombres de grupo y sus filas a usuarios
autenticados, y agrega ambas tablas a Supabase Realtime. Solo el creador puede
eliminar un grupo. Si ya ejecutaste la migración anterior de la fila global, esta
migración convierte esos turnos al grupo «Turnos anteriores». Las funciones RPC
aplican las reglas de grupo y del radio sin exponer permisos de escritura directa
a las tablas. No coloques una `service_role` o secret key en variables
`NEXT_PUBLIC_*`.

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

Para usar `pidestu.com/turnos`, configura el dominio o una reescritura del
proyecto Vercel actual para que esa ruta llegue a este proyecto independiente.

## Datos y ubicación

Cada administrador crea un grupo con un nombre único, y su ubicación GPS actual
fija el centro de un radio de 20 metros. Las demás personas buscan el grupo por
nombre y marcan sus turnos solo dentro de ese radio. El administrador puede
eliminar su grupo; al hacerlo, se eliminan también todos los turnos de ese grupo.
Los grupos y sus filas están separados entre sí.

El nombre y la hora del turno quedan almacenados en Supabase y sobreviven
reinicios y despliegues. Cada teléfono usa un inicio de sesión anónimo persistente
para conservar su identidad de administrador y sus turnos; no se solicita correo
ni contraseña. Si se borran los datos del navegador o se cambia de teléfono, se
pierde esa identidad anónima y ya no se podrá administrar el grupo creado desde
ese dispositivo. Al salir del radio de 20 metros o pulsar «Salir de la fila», se
elimina el turno. Para que el GPS pueda detectarlo, hay que mantener la página
abierta y permitir la ubicación.

La validación de GPS no puede impedir que un cliente manipulado falsifique sus
coordenadas. No se guarda la ubicación precisa en la tabla: Supabase la usa para
validar la entrada y la salida, y conserva únicamente el nombre y la hora del
turno.

## Pruebas y compilación

```powershell
npm test
npm run build
```
