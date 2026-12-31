# Rendiciones

App para el teléfono que simplifica las rendiciones de gastos.

## Qué hace

- **Registrar cada gasto** con: foto de la boleta (cámara o galería), monto, fecha, concepto, categoría y N° de boleta (opcional).
- **Lectura automática de la boleta con IA**: al sacar la foto, completa solo el monto, la fecha, el concepto, el N° de boleta y la categoría (ver más abajo).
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

## Usarla dentro de Claude (con tu cuenta, sin clave de API)

La app también se publica como artifact en claude.ai (`claude.html`). Abierta desde Claude (web o app del teléfono):

- La lectura de boletas usa **tu cuenta de Claude** (tu plan), sin clave de API. La primera vez Claude pide permiso.
- Los gastos se guardan en tu cuenta (espacio privado tuyo dentro del artifact) y las fotos como archivos del artifact, así que los ves desde cualquier dispositivo.
- El PDF y el CSV se descargan con el botón de descarga de Claude.

### Compartirla con el equipo

Cada persona entra con **su propia cuenta de Claude**: la app la reconoce (nombre y foto arriba a la derecha) y le da un espacio privado. Nadie ve los gastos de otro, ni siquiera quien administra la app. La lectura de boletas usa el plan de Claude de cada persona.

- La primera vez, cada persona ve una bienvenida para poner su nombre (el que sale en el PDF) y parte con las categorías del dueño de la app. Si el dueño cambia sus categorías, los demás ven en Ajustes el botón «Usar las categorías del equipo».
- Para invitar: botón **Compartir** del artifact en Claude. Dentro de una organización de Claude (Team/Enterprise), compártela con permiso de colaborador. A alguien fuera de la organización, invítalo por correo como editor.
- Quien no ha iniciado sesión, o solo tiene permiso para ver, recibe una pantalla que le explica qué hacer. No se le permite cargar gastos.
- Para liberar espacio, las fotos de una rendición cerrada se borran solas 2 meses después del cierre (se mantienen monto, fecha, concepto y categoría). No aplica al dueño de la app, cuyas fotos se guardan siempre. Los gastos pendientes nunca pierden su foto.
- Las fotos se suben como archivos del artifact. Quien administra el artifact (dueño y editores) puede ver la lista de archivos subidos; los datos de cada gasto sí son privados.

`claude.html` se genera desde `index.html` con `python3 scripts/build_claude_html.py`; ambos comparten el mismo CSS y JavaScript.

## Lectura automática de boletas (versión instalable, con clave de API)

Usa Claude (de Anthropic) para leer la foto. Para activarla:

1. Crea una cuenta en [console.anthropic.com](https://console.anthropic.com), carga saldo y genera una clave de API.
2. En la app: **Ajustes → Lectura automática de boletas** → pega la clave.

Cada lectura cuesta aprox. 1 a 2 centavos de dólar. La clave se guarda solo en el teléfono (no va en los respaldos) y la foto se envía directamente a la API de Anthropic. Si escribiste algún campo a mano antes de que termine la lectura, no se reemplaza; el botón **✨ Leer boleta** vuelve a leerla y reemplaza todo. Sin internet o sin clave, los datos se ingresan a mano como siempre.

## Flujo de uso

1. Cada vez que gastas: **＋** → *Tomar foto* → revisa lo que completó la lectura automática (o escríbelo) → **Guardar**.
2. Al rendir: pestaña **Resumen** → copia los montos por categoría a la plataforma → **Generar PDF** → súbelo (o compártelo por correo/WhatsApp) → confirma para marcar los gastos como rendidos.

## Desarrollo

Sin build: HTML, CSS y JavaScript plano. Para probar localmente:

```sh
python3 -m http.server 8000
# abrir http://localhost:8000
```

Librerías incluidas en `vendor/`: [jsPDF](https://github.com/parallax/jsPDF) y [jspdf-autotable](https://github.com/simonbengtsson/jsPDF-AutoTable) (MIT) y el [SDK de Anthropic para TypeScript](https://github.com/anthropics/anthropic-sdk-typescript) 1.8.0 (MIT), empaquetado con esbuild en `vendor/anthropic-sdk.mjs`.
