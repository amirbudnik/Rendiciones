// Detecta si la app corre dentro de Claude (artifact en claude.ai) y obtiene
// las capacidades: usuario, base de datos, fotos, descargas y Claude (para leer boletas).
export async function detectClaude() {
  const empty = { inClaude: false };
  if (!window.claude?.use) return empty;
  const use = name => window.claude.use(name).catch(() => null);
  const [store, user, assets, sample, downloads] = await Promise.all(
    ['db', 'user', 'assets', 'sample', 'downloads'].map(use));

  // Quién está usando la app (cuenta de Claude con la que inició sesión).
  const uid = user ? await user.id().catch(() => null) : null;
  let me = null, isOwner = false, canWrite = null;
  if (user) {
    [me, isOwner, canWrite] = await Promise.all([
      user.me().catch(() => null),
      Promise.resolve(user.isOwner()).catch(() => false),
      Promise.resolve(user.can('data.write')).catch(() => null),
    ]);
  }

  let canImages = false;
  if (sample) {
    const limits = await sample.limits().catch(() => null);
    canImages = !!limits?.images;
  }
  return {
    inClaude: true,
    store: store && uid ? store : null,
    assets, uid,
    name: me?.name || '',
    avatarUrl: me?.avatarUrl || '',
    isOwner: !!isOwner,
    canWrite,            // false = solo lectura; null = no se sabe (se comprueba al guardar)
    sample: sample && canImages ? sample : null,
    downloads,
  };
}
