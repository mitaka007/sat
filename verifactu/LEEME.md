# VERI*FACTU · preparado, sin usar

Estado: **DESACTIVADO**. La app no añade QR ni envía nada a Hacienda.
Fecha anunciada de obligación para sociedades: **octubre de 2028** (pendiente de publicarse en el BOE el día exacto).

## Qué está hecho

| Pieza | Dónde | Estado |
|---|---|---|
| Huella SHA-256 encadenada (alta y anulación) | `js/mod-verifactu.js` | Hecha. Coincide con los 3 ejemplos oficiales de la AEAT |
| QR tributario (URL `ValidarQR` con nif, numserie, fecha, importe) | `js/mod-verifactu.js` | Hecho. No se imprime mientras esté desactivado |
| Registro de alta y de anulación en XML + sobre SOAP | `js/mod-verifactu.js` | Hecho. Falta validarlo en el entorno de pruebas de la AEAT |
| Simulación con las facturas emitidas | Ajustes → Modo Dios | Hecha |
| Tabla de registros pendientes | `verifactu/tablas.sql` | Preparada, **no aplicada** |
| Función de envío con el certificado | `verifactu/funcion-envio.ts` | Preparada, **no desplegada** |

## Pasos para activarlo

1. Confirmar la fecha en el BOE y revisar con la gestoría los casos dudosos:
   - REBU: clave de régimen 03, base y cuota sobre el margen.
   - Rectificativas: tipo R1 o R5 «por diferencias».
2. Conseguir el **certificado electrónico de representante de ELDOMTECS, S.L.** (FNMT).
3. Aplicar `tablas.sql` en Supabase.
4. Guardar el certificado como **secreto** del servidor y desplegar la función. Nunca va en el código ni en GitHub.
5. Probar en el **entorno de pruebas** de la AEAT: emitir facturas de prueba y revisar las respuestas.
6. Firmar la **declaración responsable** (borrador abajo) y dejarla accesible.
7. Activar en la app (`DB.cfg.vf.on = true`, versión nueva). Desde ese momento:
   - cada factura lleva huella, QR y la leyenda «VERI*FACTU»;
   - el registro se envía a la AEAT al emitirla.

## Borrador · Declaración responsable del sistema informático de facturación

(Artículo 13 del Real Decreto 1007/2023 y artículo 15 de la Orden HAC/1177/2024)

- **Nombre del sistema informático:** ELDOMTECS SAT
- **Código identificador del sistema:** ES
- **Versión:** la vigente al activarlo (p. ej. v5x)
- **Componentes:** aplicación web instalable (PWA) que funciona en navegador, sin hardware específico. Base de datos en la nube y función de envío en servidor (Supabase, UE).
- **Funcionalidades:** emisión de facturas completas, simplificadas y rectificativas del servicio técnico y de bienes usados (incluido REBU).
- **Uso:** exclusivamente como sistema VERI*FACTU (remisión de todos los registros a la AEAT): **Sí**.
- **Varios obligados tributarios:** **No**. Solo lo usa ELDOMTECS, S.L.
- **Firma electrónica de registros:** no aplica, porque es un sistema VERI*FACTU. La comunicación con la AEAT se autentica con el certificado de la entidad.
- **Productor:** ELDOMTECS, S.L. · NIF B40500209 · C/ Almazora, 42 bajo · 46010 València
- **Declaración:** el productor declara que este sistema informático cumple lo dispuesto en:
  - el artículo 29.2.j) de la Ley 58/2003, General Tributaria;
  - el Reglamento aprobado por el Real Decreto 1007/2023;
  - la Orden HAC/1177/2024 y las especificaciones técnicas publicadas por la AEAT.
- **Lugar y fecha:** València, ____ de __________ de 20__
- **Firma:** ______________________ (administrador)

> Borrador para revisar con la gestoría antes de firmar. Debe incluirse o ser accesible desde el propio sistema en cada versión.
