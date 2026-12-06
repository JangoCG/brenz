export function newId(prefix: string): string {
  const random = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return `${prefix}_${random}`;
}

export const now = () => new Date().toISOString();
