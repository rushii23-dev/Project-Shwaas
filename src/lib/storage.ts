/**
 * localStorage wrapper. Storage can be unavailable (private mode, quota, blocked
 * cookies) and its contents are user-editable, so reads return `unknown`: every
 * caller must validate before use (see guards.ts, parseProfile, parsePlace).
 */

export const STORAGE_PREFIX = "shwaas:";
export const storageKey = (name: string): string => `${STORAGE_PREFIX}${name}`;

export function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  const payload = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, payload);
  } catch {
    // If quota is full while writing cache data, clear cache entries and retry once.
    if (!key.startsWith(storageKey("cache:"))) return;
    try {
      clearPrefix(storageKey("cache:"));
      window.localStorage.setItem(key, payload);
    } catch {
      /* quota or disabled storage: the app keeps working from memory */
    }
  }
}

export function removeKey(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function clearPrefix(prefix: string): void {
  const keys: string[] = [];
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i);
    if (k?.startsWith(prefix)) keys.push(k);
  }
  keys.forEach((k) => {
    window.localStorage.removeItem(k);
  });
}

/** Remove everything Shwaas stored on this device. */
export function clearAll(): void {
  try {
    clearPrefix(STORAGE_PREFIX);
  } catch {
    /* ignore */
  }
}
