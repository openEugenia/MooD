/** Fingerprints: the SHA-1 that git gives to a file with this content, via WebCrypto. */

const encoder = new TextEncoder();

function utf8(content: string): Uint8Array {
  return encoder.encode(content);
}

export async function gitBlobSha(content: string | Uint8Array): Promise<string> {
  const bytes = typeof content === "string" ? utf8(content) : content;
  const header = utf8(`blob ${bytes.byteLength}\0`);
  const buffer = new Uint8Array(header.byteLength + bytes.byteLength);
  buffer.set(header, 0);
  buffer.set(bytes, header.byteLength);
  const digest = await globalThis.crypto.subtle.digest("SHA-1", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Short form (7 characters, like `git log --oneline`), stored beside derived attributes. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7).toLowerCase();
}
