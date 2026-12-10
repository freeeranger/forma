const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Short random id that is always a valid CSS identifier start (letter prefix). */
export function newId(prefix = "n"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let s = prefix;
  for (const b of bytes) s += ALPHABET[b % 36];
  return s;
}

export function isValidId(id: string): boolean {
  return /^[A-Za-z][\w-]{0,63}$/.test(id);
}
