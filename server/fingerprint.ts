// Fingerprints (contracts section 9). A linked model's fingerprint depends on the exporter version and
// on the CAD file's absolute path, size and modification time; never on the assembly file.

import { statSync } from 'node:fs';
import { sha256HexOfText } from '../shared/hash';

/** Fingerprint of a linked CAD file, or null when the file does not exist. */
export function linkedFingerprint(cadPath: string, exporterVersion: number): string | null {
  let st;
  try {
    st = statSync(cadPath, { bigint: true });
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  return sha256HexOfText(`linked\n${exporterVersion}\n${cadPath}\n${st.size}\n${st.mtimeNs}`);
}

/** Fingerprint of an uploaded CAD file from the SHA-256 of its bytes. */
export function uploadFingerprint(cadSha256: string, exporterVersion: number): string {
  return sha256HexOfText(`upload\n${exporterVersion}\n${cadSha256}`);
}

