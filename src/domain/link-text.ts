/**
 * Text carried in a URL fragment as `1.<base64url of raw deflate>`. Share links and owned-cards
 * links use it. The fragment never reaches a server, and decoding treats it as untrusted input:
 * its size is bounded before and during decompression.
 */
const formatVersion = '1.'

export type LinkTextLimits = {
  /** Characters after the fragment's prefix, the version included. */
  encodedLength: number
  /** Decompressed bytes, which also stops a decompression bomb early. */
  decodedBytes: number
}
export type LinkTextProblem = 'damaged' | 'tooLarge' | 'unknownVersion'

const toBase64Url = (bytes: Uint8Array) => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const fromBase64Url = (text: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

/** The transformed bytes, or null once they pass `limit`. */
async function transform(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
  limit = Infinity,
) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const output = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    output.set(chunk, offset)
    offset += chunk.length
  }
  return output
}

export async function encodeLinkText(text: string) {
  const bytes = new TextEncoder().encode(text)
  return `${formatVersion}${toBase64Url((await transform(bytes, new CompressionStream('deflate-raw')))!)}`
}

/** Decodes untrusted link text, or throws the error `fail` makes for what is wrong with it. */
export async function decodeLinkText(
  payload: string,
  limits: LinkTextLimits,
  fail: (problem: LinkTextProblem) => Error,
) {
  if (payload.length > limits.encodedLength) throw fail('tooLarge')
  if (!payload.startsWith(formatVersion)) throw fail('unknownVersion')
  let bytes: Uint8Array | null
  try {
    const compressed = fromBase64Url(payload.slice(formatVersion.length))
    if (!compressed) throw new TypeError('Not base64url')
    bytes = await transform(compressed, new DecompressionStream('deflate-raw'), limits.decodedBytes)
  } catch {
    throw fail('damaged')
  }
  if (!bytes) throw fail('tooLarge')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw fail('damaged')
  }
}
