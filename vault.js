// Dedicated worker. Its lifetime ends on lock.
const PBKDF2_ITERATIONS = 250000
const b64 = {
  decode(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/')
    while (str.length % 4) str += '='
    const bin = atob(str)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return bytes
  },
}

function deriveKey(passphrase, salt) {
  return crypto.subtle
    .importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'])
    .then((baseKey) =>
      crypto.subtle.deriveKey(
        { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt'],
      ),
    )
}

async function decryptVault(cipherB64, passphrase) {
  const bytes = b64.decode(cipherB64)
  const salt = bytes.slice(1, 17)
  const iv = bytes.slice(17, 29)
  const cipherBytes = bytes.slice(29)
  const key = await deriveKey(passphrase, salt)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes)
  return JSON.parse(new TextDecoder().decode(plain))
}

if (typeof document === 'undefined') {
  let secret
  self.onmessage = async ({ data: { id, pass, blob, warm } }) => {
    try {
      if (pass || warm) {
        if (!self.ENCRYPTED_VAULT) {
          self.window = self
          importScripts('data.js')
        }
        if (warm) return self.postMessage({ id })
        const items = await decryptVault(self.ENCRYPTED_VAULT, pass)
        secret = pass
        self.ENCRYPTED_VAULT = null
        self.postMessage({ id, items })
      } else self.postMessage({ id, info: await decryptVault(blob, secret) })
    } catch {
      self.postMessage({ id, error: true })
    }
  }
}
