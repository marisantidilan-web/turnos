# Turnos

Aplicación Next.js independiente para marcar y consultar turnos desde un teléfono.
No depende de `pedidos-app`, Firebase ni una base de datos. La página está
disponible en `/` y `/turnos`.

## Publicar en Vercel

Extrae el ZIP en una carpeta y, desde PowerShell, ejecuta:

```powershell
npm install
npx vercel login
npx vercel --prod
```

Confirma la carpeta del proyecto como raíz (`./`) cuando Vercel lo pregunte.
Next.js detecta automáticamente el comando de compilación. No hace falta
configurar variables de entorno. Vercel mostrará una dirección HTTPS; la pantalla
se abre en `/turnos`.

Para usar `pidestu.com/turnos`, el dominio ya conectado al proyecto actual de
Vercel necesita una regla de reescritura que envíe `/turnos` a este proyecto
nuevo. Como alternativa, se puede conectar un subdominio, por ejemplo
`turnos.pidestu.com`.

## Importante: cola en memoria

La fila se conserva solamente en la memoria del proceso del servidor y desaparece
cuando ese proceso se reinicia. Vercel puede ejecutar varias instancias aisladas:
en ese caso dos teléfonos podrían recibir filas distintas. Vercel no garantiza
que esta cola en memoria sea compartida entre todas las instancias. Para tener
una sola fila fiable en Vercel se necesita un servicio compartido de estado;
para conservar la restricción de no usar base de datos, habría que alojar Next.js
en un único servidor Node persistente.

## Ejecutar localmente

```powershell
npm install
npm run dev
```

Abre <http://localhost:3000>. Para marcar turnos desde el teléfono, la página debe
estar publicada en HTTPS y el navegador debe tener permiso de ubicación.

## Pruebas y compilación

```powershell
npm test
npm run build
```
