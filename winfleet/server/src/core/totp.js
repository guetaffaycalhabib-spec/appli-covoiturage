// Double authentification TOTP (RFC 6238), compatible Google Authenticator, Microsoft Authenticator, etc.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function genererSecret() {
  const bytes = randomBytes(20);
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i + 5 <= bits.length; i += 5) out += ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}

function base32(secret) {
  let bits = '';
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export function codeTotp(secret, temps = Date.now(), pas = 30) {
  const compteur = Buffer.alloc(8);
  compteur.writeBigUInt64BE(BigInt(Math.floor(temps / 1000 / pas)));
  const h = createHmac('sha1', base32(secret)).update(compteur).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

/** Vérifie un code en tolérant un décalage d'une période (±30 s). */
export function verifierTotp(secret, code, temps = Date.now()) {
  const saisi = Buffer.from(String(code).padStart(6, '0'));
  return [-1, 0, 1].some((d) => {
    const attendu = Buffer.from(codeTotp(secret, temps + d * 30000));
    return attendu.length === saisi.length && timingSafeEqual(attendu, saisi);
  });
}

export function uriTotp(secret, compte) {
  return `otpauth://totp/WinFleet:${encodeURIComponent(compte)}?secret=${secret}&issuer=WinFleet`;
}
