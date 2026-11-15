// Detecta si la app corre dentro de Claude (artifact en claude.ai) y obtiene
// las capacidades: base de datos, fotos, descargas y Claude (para leer boletas).
export async function detectClaude() {
  const empty = { inClaude: false };
  if (!window.claude?.use) return empty;
  const use = name => window.claude.use(name).catch(() => null);
  const [store, user, assets, sample, downloads] = await Promise.all(
    ['db', 'user', 'assets', 'sample', 'downloads'].map(use));
  const uid = user ? await user.id().catch(() => null) : null;
  let canImages = false;
  if (sample) {
    const limits = await sample.limits().catch(() => null);
    canImages = !!limits?.images;
  }
  return {
    inClaude: !!(store || sample || downloads),
    store: store && uid && assets ? store : null,
    assets, uid,
    sample: sample && canImages ? sample : null,
    downloads,
  };
}
