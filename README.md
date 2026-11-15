# Rendiciones

App para el teléfono que simplifica las rendiciones de gastos.

## Qué hace

- **Registrar cada gasto** con: foto de la boleta (cámara o galería), monto, fecha, concepto, categoría y N° de boleta (opcional).
- **Resumen por categoría** de los gastos pendientes: toca un monto para copiarlo y pegarlo en la plataforma.
- **PDF de la rendición** listo para subir: tabla resumen por categoría, tabla de detalle numerada y luego una página por boleta con su foto (numerada igual que en la tabla).
- **Exportar CSV** (se abre en Excel) con el detalle y el resumen.
- **Cerrar la rendición**: los gastos pasan a "rendidos" y la rendición queda en el historial, donde puedes volver a descargar el PDF o reabrirla.
- **Categorías editables**, moneda configurable (CLP por defecto) y **respaldo/restauración** en un archivo.
- Funciona **sin internet** y los datos (incluidas las fotos) quedan guardados **solo en tu teléfono**.

## Cómo instalarla en el teléfono

Es una aplicación web instalable (PWA): no necesita App Store ni Play Store.

1. Publícala con GitHub Pages: en el repositorio, *Settings → Pages → Build and deployment → Source: Deploy from a branch*, elige la rama y la carpeta `/ (root)` y guarda. En un par de minutos quedará en `https://<usuario>.github.io/<repositorio>/`.
   (GitHub Pages en repositorios privados requiere un plan pago; si el repo es gratuito, debe ser público. Igual tus gastos nunca se suben: quedan en el teléfono.)
2. Abre esa dirección en el teléfono:
   - **iPhone (Safari):** botón Compartir → *Agregar a pantalla de inicio*.
   - **Android (Chrome):** menú ⋮ → *Instalar aplicación* / *Agregar a la pantalla principal*.

## Flujo de uso

1. Cada vez que gastas: **＋** → *Tomar foto* → monto, concepto, categoría → **Guardar**.
2. Al rendir: pestaña **Resumen** → copia los montos por categoría a la plataforma → **Generar PDF** → súbelo (o compártelo por correo/WhatsApp) → confirma para marcar los gastos como rendidos.

## Desarrollo

Sin build: HTML, CSS y JavaScript plano. Para probar localmente:

```sh
python3 -m http.server 8000
# abrir http://localhost:8000
```

Librerías incluidas en `vendor/`: [jsPDF](https://github.com/parallax/jsPDF) y [jspdf-autotable](https://github.com/simonbengtsson/jsPDF-AutoTable) (licencia MIT).
