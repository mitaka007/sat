# ELDOMTECS SAT

App del taller: entradas, resguardos, etiquetas, presupuestos y avisos.

## Publicar en GitHub Pages
Sube todos estos archivos a la raíz del repositorio y activa Settings → Pages (rama main, carpeta /root).
Al subir una versión nueva de `index.html`, cambia `VERSION` en `sw.js` (por ejemplo `sat-v5`).

## Sincronizar móvil y PC (Supabase)
1. Crea un proyecto en supabase.com con región **Central EU (Frankfurt)**.
2. SQL Editor → New query → pega `supabase.sql` → Run.
3. Authentication → Users → Add user (marca *Auto Confirm User*).
4. Authentication → Sign In / Providers → desactiva *Allow new users to sign up*.
5. Project Settings → API: copia la *Project URL* y la clave *anon / publishable* (nunca la *service_role* / *secret*).
6. En la app del PC: Ajustes → Sincronización → Conectar. Después, en el móvil.

Los datos de clientes no se guardan en GitHub: están en cada aparato y, si activas la nube, en tu proyecto de Supabase.
