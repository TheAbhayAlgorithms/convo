export function readAndMigrateStorage(newKey, legacyKey) {
  if (typeof window === 'undefined') return null;
  try {
    const existing = window.localStorage.getItem(newKey);
    if (existing !== null) {
      if (legacyKey) {
        try {
          window.localStorage.removeItem(legacyKey);
        } catch {
          // Ignore cleanup errors
        }
      }
      return existing;
    }
    if (legacyKey) {
      const legacy = window.localStorage.getItem(legacyKey);
      if (legacy !== null) {
        window.localStorage.setItem(newKey, legacy);
        window.localStorage.removeItem(legacyKey);
        return legacy;
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}
