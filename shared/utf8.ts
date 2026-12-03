// UTF-8 without TextEncoder/TextDecoder, so shared code depends on neither a DOM nor a Node API.

/** Encodes a string as UTF-8. Lone surrogates become U+FFFD. */
export function utf8Encode(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      } else {
        c = 0xfffd;
      }
    } else if (c >= 0xd800 && c <= 0xdfff) {
      c = 0xfffd;
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/**
 * Decodes UTF-8 bytes, BOM-tolerant: a leading byte order mark is dropped.
 * Invalid sequences become U+FFFD.
 */
export function utf8Decode(bytes: Uint8Array): string {
  let i = 0;
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) i = 3;
  const parts: string[] = [];
  let codes: number[] = [];
  const flush = () => {
    if (codes.length) {
      parts.push(String.fromCharCode(...codes));
      codes = [];
    }
  };
  while (i < bytes.length) {
    const b = bytes[i];
    let cp = 0xfffd;
    let need = 0;
    if (b < 0x80) cp = b;
    else if (b >= 0xc2 && b < 0xe0) { cp = b & 0x1f; need = 1; }
    else if (b >= 0xe0 && b < 0xf0) { cp = b & 0x0f; need = 2; }
    else if (b >= 0xf0 && b < 0xf5) { cp = b & 0x07; need = 3; }
    i++;
    let ok = true;
    for (let k = 0; k < need; k++) {
      const n = bytes[i];
      if (n === undefined || (n & 0xc0) !== 0x80) { ok = false; break; }
      cp = (cp << 6) | (n & 0x3f);
      i++;
    }
    if (!ok || (need === 2 && cp < 0x800) || (need === 3 && (cp < 0x10000 || cp > 0x10ffff)) || (cp >= 0xd800 && cp <= 0xdfff)) {
      cp = 0xfffd;
    }
    if (cp >= 0x10000) {
      cp -= 0x10000;
      codes.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      codes.push(cp);
    }
    if (codes.length > 8000) flush();
  }
  flush();
  return parts.join('');
}

/** Removes a leading U+FEFF from text that was decoded elsewhere. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
