// Lectura automática de la boleta con Claude (visión + salida estructurada).
// La llamada va directo del teléfono a la API de Anthropic con la clave del usuario,
// guardada solo en este dispositivo.
import { blobToDataURL } from './util.js';

const MODEL = 'claude-opus-5-5';
let sdkPromise;
const loadSdk = () => (sdkPromise ??= import('../vendor/anthropic-sdk.mjs').then(m => m.Anthropic));

function buildSchema(categories) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['is_receipt', 'amount', 'date', 'category', 'concept', 'doc_number'],
    properties: {
      is_receipt: { type: 'boolean', description: 'true si la imagen es una boleta, factura, ticket o comprobante de pago' },
      amount: { type: 'number', description: 'Monto TOTAL pagado. 0 si no se puede leer.' },
      date: { type: 'string', description: 'Fecha de emisión en formato YYYY-MM-DD. Cadena vacía si no se puede leer.' },
      category: { type: 'string', enum: categories, description: 'Categoría de gasto más adecuada' },
      concept: { type: 'string', description: 'Descripción breve del gasto (máx. 6 palabras), incluyendo el comercio. Ej: "Almuerzo Restaurante El Parrón"' },
      doc_number: { type: 'string', description: 'Número o folio de la boleta/factura. Cadena vacía si no aparece.' },
    },
  };
}

export class ScanError extends Error {}

function buildPrompt(currency) {
  return `Extrae los datos de esta boleta para una rendición de gastos.
- Moneda esperada: ${currency}. En Chile y otros países hispanos el punto separa miles ("12.990" = 12990) y la coma separa decimales.
- Usa el TOTAL final pagado (con impuestos y propina si está incluida), no subtotales ni el IVA.
- Las fechas suelen venir como día/mes/año. Devuélvela como YYYY-MM-DD.
- Elige la categoría de la lista que mejor corresponda al tipo de comercio o producto (por ejemplo, una estación de servicio es combustible).`;
}

function normalize(out, categories) {
  if (!out || typeof out !== 'object') throw new ScanError('Respuesta inesperada al leer la boleta.');
  if (out.is_receipt === false) throw new ScanError('La foto no parece ser una boleta.');
  const amount = Number(out.amount);
  return {
    amount: amount > 0 ? amount : null,
    date: /^\d{4}-\d{2}-\d{2}$/.test(out.date) ? out.date : null,
    category: categories.includes(out.category) ? out.category : null,
    concept: String(out.concept ?? '').trim() || null,
    docNumber: String(out.doc_number ?? '').trim() || null,
  };
}

// Lectura usando la cuenta de Claude del usuario (app abierta dentro de claude.ai).
async function scanWithClaudeAccount(sample, blob, { categories, currency }) {
  const prompt = `${buildPrompt(currency)}

Responde solo con un objeto JSON con estos campos:
{"is_receipt": boolean, "amount": number (total pagado; 0 si no se lee), "date": "YYYY-MM-DD" ("" si no se lee), "category": una de ${JSON.stringify(categories)}, "concept": "descripción breve, máx. 6 palabras, con el comercio", "doc_number": "folio o número de boleta" ("" si no aparece)}
Ejemplo: {"is_receipt": true, "amount": 12990, "date": "2026-11-10", "category": "${categories[0]}", "concept": "Almuerzo Restaurante El Parrón", "doc_number": "458712"}`;
  try {
    const out = await sample.json(prompt, { images: blob, effort: 'low' });
    return normalize(out, categories);
  } catch (err) {
    if (err instanceof ScanError) throw err;
    const msg = {
      not_granted: 'No diste permiso para usar Claude en esta app. Puedes activarlo en el menú de permisos del artifact.',
      sampling_disabled: 'Tu cuenta no tiene Claude disponible para esta app.',
      rate_limited: 'Llegaste al límite de uso de tu cuenta de Claude por ahora. Intenta más tarde.',
      session_expired: 'Tu sesión de Claude expiró. Vuelve a iniciar sesión.',
      image_rejected: 'No se pudo usar esta foto. Prueba con otra.',
      refused: 'No se pudo analizar esta imagen.',
      invalid_json: 'Respuesta inesperada al leer la boleta. Toca "Leer boleta" para intentar de nuevo.',
      cancelled: 'Lectura cancelada.',
    }[err?.code];
    throw new ScanError(msg || 'No se pudo leer la boleta. Completa los datos a mano.');
  }
}

export async function scanReceipt(blob, { apiKey, sample, categories, currency }) {
  if (sample) return scanWithClaudeAccount(sample, blob, { categories, currency });
  const Anthropic = await loadSdk();
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 90_000 });
  const dataUrl = await blobToDataURL(blob);
  const [, mediaType, data] = dataUrl.match(/^data:(.+?);base64,(.*)$/);

  const prompt = buildPrompt(currency);

  let msg;
  try {
    msg = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: buildSchema(categories) },
      },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data } },
          { type: 'text', text: prompt },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new ScanError('La clave de API no es válida. Revísala en Ajustes.');
    if (err instanceof Anthropic.PermissionDeniedError) throw new ScanError('La clave de API no tiene permiso para usar este modelo.');
    if (err instanceof Anthropic.RateLimitError) throw new ScanError('Demasiadas solicitudes o sin saldo en la cuenta de Anthropic. Intenta en un momento.');
    if (err instanceof Anthropic.APIConnectionError) throw new ScanError('Sin conexión a internet: completa los datos a mano.');
    if (err instanceof Anthropic.APIError) throw new ScanError(`Error de la API (${err.status ?? '?'}): no se pudo leer la boleta.`);
    throw err;
  }

  if (msg.stop_reason === 'refusal') throw new ScanError('No se pudo analizar esta imagen.');
  if (msg.stop_reason === 'max_tokens') throw new ScanError('Respuesta incompleta; intenta de nuevo.');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  let out;
  try {
    out = JSON.parse(text);
  } catch {
    throw new ScanError('Respuesta inesperada al leer la boleta.');
  }
  return normalize(out, categories);
}
