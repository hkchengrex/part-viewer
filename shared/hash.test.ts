import { describe, expect, it } from 'vitest';
import { Sha256, sha256Hex, sha256HexOfText } from './hash';
import { stripBom, utf8Decode, utf8Encode } from './utf8';

describe('sha256Hex', () => {
  it('matches known digests (FIPS 180-4 examples)', () => {
    expect(sha256Hex(new Uint8Array(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256HexOfText('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256HexOfText('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(sha256HexOfText('The quick brown fox jumps over the lazy dog')).toBe(
      'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592',
    );
  });

  it('one million "a" (multi-block)', () => {
    expect(sha256Hex(new Uint8Array(1_000_000).fill(0x61))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('incremental updates give the same digest at every split, including block boundaries', () => {
    const data = new Uint8Array(200);
    for (let i = 0; i < data.length; i++) data[i] = (i * 31) & 0xff;
    const whole = sha256Hex(data);
    for (const split of [0, 1, 55, 56, 63, 64, 65, 119, 128, 199, 200]) {
      const h = new Sha256().update(data.subarray(0, split)).update(data.subarray(split));
      expect(h.digestHex()).toBe(whole);
    }
  });

  it('non-ASCII text is hashed as UTF-8', () => {
    // sha256("é") with é = C3 A9
    expect(sha256HexOfText('é')).toBe(sha256Hex(Uint8Array.from([0xc3, 0xa9])));
  });
});

describe('utf8', () => {
  it('round-trips ASCII, accents, CJK and astral characters', () => {
    for (const s of ['', 'abc', 'Deckel ö', '磁性盒', 'a😀b']) expect(utf8Decode(utf8Encode(s))).toBe(s);
    expect([...utf8Encode('é')]).toEqual([0xc3, 0xa9]);
    expect([...utf8Encode('😀')]).toEqual([0xf0, 0x9f, 0x98, 0x80]);
  });

  it('drops a leading BOM and replaces invalid sequences', () => {
    expect(utf8Decode(Uint8Array.from([0xef, 0xbb, 0xbf, 0x41]))).toBe('A');
    expect(utf8Decode(Uint8Array.from([0x41, 0xff, 0x42]))).toBe('A�B');
    expect(stripBom('﻿x')).toBe('x');
  });
});
