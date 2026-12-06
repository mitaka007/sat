# ELDOMTECS SAT

App del taller de ELDOMTECS, S.L.: entradas, resguardos, etiquetas, presupuestos, avisos por WhatsApp, firmas, registro por colores y garantías.

## Archivos de este repositorio

| Archivo | Qué es |
|---|---|
| `index.html` | La app completa |
| `privacidad.html` | Información de protección de datos para clientes (se puede imprimir) |
| `sw.js` | Permite usar la app sin conexión y recibir actualizaciones |
| `manifest.webmanifest` | Permite instalar la app en móviles y ordenadores |
| `icon-192.png`, `icon-512.png` | Iconos de la app |
| `supabase.sql` | Script para crear la base de datos en Supabase (se ejecuta una vez) |
| `LEEME.md` | Este archivo |

Los datos de clientes **no** están en este repositorio: se guardan en cada aparato y en el proyecto de Supabase (servidores en la UE).
No subas nunca aquí copias de datos (`eldomtecs-sat-copia-*.json`, `eldomtecs-sat-datos.json`).

## Publicar en GitHub Pages
1. Sube todos estos archivos a la raíz del repositorio.
2. Settings → Pages → Deploy from a branch → rama `main`, carpeta `/ (root)` → Save.
3. La app queda en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPOSITORIO/` y la página de protección de datos en `.../privacidad.html`.

## Actualizar
Sube los archivos nuevos (sustituyen a los anteriores). Cada versión trae un número nuevo en `sw.js` (`VERSION`); así los aparatos reciben la actualización al abrir la app con conexión.

## Sincronizar móviles y ordenadores (Supabase)
1. Proyecto en supabase.com con región **Central EU (Frankfurt)**.
2. SQL Editor → New query → pega `supabase.sql` → Run.
3. Authentication → Users → Add user (marca *Auto Confirm User*).
4. Authentication → Sign In / Providers → desactiva *Allow new users to sign up*.
5. Project Settings → API: copia la *Project URL* y la clave *anon / publishable* (nunca la *service_role* / *secret*).
6. En la app: Ajustes → Sincronización → Conectar (primero en el PC con los datos buenos, después en el resto).

Instrucciones completas: «Manual instalacion ELDOMTECS SAT.pdf».
