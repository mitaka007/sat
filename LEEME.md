# ELDOMTECS SAT

App del taller de ELDOMTECS, S.L.: entradas, resguardos, etiquetas, presupuestos, avisos por WhatsApp, firmas, registro por colores y garantías.

## Archivos de este repositorio

| Archivo | Qué es |
|---|---|
| `index.html` | Página de la app (pantallas y estilos) |
| `js/core.js` | Núcleo: entradas, resguardos, presupuestos, registro, nube, ajustes |
| `js/mod-facturas.js` | Módulo Facturas |
| `js/mod-usados.js` | Módulo Usados: compra y venta (REBU) |
| `js/mod-gastos.js` | Módulo Gastos: justificantes y trimestre (303, 115, 111) |
| `js/mod-recogidas.js` | Recogidas pagadas en masmasters.es, envío de vuelta y aparatos que el cliente no quiere o vende |
| `js/mod-historial.js` | Historial de facturas antiguas (importación de Contasimple) |
| `js/mod-seguridad.js` | Seguridad: dispositivos, borrado remoto, PIN y cifrado local |
| `js/mod-datos.js` | Datos importantes: teléfonos, cuentas… cifrados con la contraseña del Modo Dios |
| `js/mod-verifactu.js` | Verifactu preparado y DESACTIVADO: huella, QR, XML para la AEAT |
| `js/mod-etiquetas.js` | Módulo Etiquetas NIIMBOT |
| `js/mod-reconocedor.js` | Módulo Reconocer Thermomix y leer la placa (fotos) |
| `js/mod-control.js` | Módulo Panel del local: cartel, persiana, ventilación, alarma |
| `js/lib-*.js` | Librerías (PDF, nube, QR, NIIMBOT). Casi nunca cambian |
| `modelo/` | Modelo del reconocedor de fotos |
| `apple-touch-icon.png` | Icono para iPhone |
| `privacidad.html` | Información de protección de datos para clientes (se puede imprimir) |
| `sw.js` | Permite usar la app sin conexión y recibir actualizaciones |
| `manifest.webmanifest` | Permite instalar la app en móviles y ordenadores |
| `icon-192.png`, `icon-512.png` | Iconos de la app |
| `supabase.sql` | Script para crear la base de datos en Supabase (se ejecuta una vez) |
| `recogidas.sql` | Script de las recogidas de la web (se ejecuta una vez, después de `supabase.sql`) |
| `web-recogidas/` | Plugin de WordPress para masmasters.es: formulario, pago y envío a la app |
| `LEEME.md` | Este archivo |

Los datos de clientes **no** están en este repositorio: se guardan en cada aparato y en el proyecto de Supabase (servidores en la UE).
No subas nunca aquí copias de datos (`eldomtecs-sat-copia-*.json`, `eldomtecs-sat-datos.json`).

## Publicar en GitHub Pages
1. Sube todos estos archivos a la raíz del repositorio.
2. Settings → Pages → Deploy from a branch → rama `main`, carpeta `/ (root)` → Save.
3. La app queda en `https://TU-USUARIO.github.io/NOMBRE-DEL-REPOSITORIO/` y la página de protección de datos en `.../privacidad.html`.

## Actualizar
Sube solo los archivos que hayan cambiado (sustituyen a los anteriores) y **siempre también `sw.js`**, que trae un número nuevo (`VERSION`): así los aparatos reciben la actualización al abrir la app con conexión.

Desde la v40 la app está dividida en módulos (carpeta `js/`). Si un cambio afecta solo a un módulo, por ejemplo Usados, basta con subir `js/mod-usados.js` y `sw.js`. La versión de cada módulo se ve en la app: Ayuda → Acerca de.

La carpeta `js/` tiene que estar en el repositorio con ese mismo nombre, junto a `index.html`.

## Sincronizar móviles y ordenadores (Supabase)
1. Proyecto en supabase.com con región **Central EU (Frankfurt)**.
2. SQL Editor → New query → pega `supabase.sql` → Run.
3. Authentication → Users → Add user (marca *Auto Confirm User*).
4. Authentication → Sign In / Providers → desactiva *Allow new users to sign up*.
5. Project Settings → API: copia la *Project URL* y la clave *anon / publishable* (nunca la *service_role* / *secret*).
6. En la app: Ajustes → Sincronización → Conectar (primero en el PC con los datos buenos, después en el resto).

Instrucciones completas: «Manual instalacion ELDOMTECS SAT.pdf».
