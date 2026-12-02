/**
 * SHA-256 hash of a string using the Web Crypto API.
 * Returns a lowercase hex digest of the UTF-8 encoding.
 *
 * This is a browser-native, server-free implementation (CARD-3, no upload).
 */
export async function sha256Hex(text: string): Promise<string> {
  const encoder = new TextEncoder()
  const data = encoder.encode(text)
  const hashBuffer = await crypto.subtle.digest('SHA-256', data)
  const hashArray = Array.from(new Uint8Array(hashBuffer))
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Synchronous hex digest using a simple djb2-style hash.
 * Used only in test environments where Web Crypto is unavailable.
 * NOT cryptographically secure — do not use in production paths.
 */
export function djb2Hex(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash) ^ text.charCodeAt(i)
    hash = hash >>> 0 // keep unsigned 32-bit
  }
  return hash.toString(16).padStart(8, '0')
}
