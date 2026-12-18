/**
 * Minimal dependency-free ZIP writer/reader for continuity bundles.
 *
 * Writer emits STORE (uncompressed) entries only: session videos are already
 * compressed, and a no-build-step app should not vendor a deflate encoder.
 * Reader accepts STORE entries, plus DEFLATE entries when the platform
 * provides DecompressionStream (so bundles re-zipped by desktop tools still
 * import). Entry names are validated by the caller; this module additionally
 * rejects absolute paths, parent-directory segments, backslashes, and
 * duplicate names so a hostile archive can never smuggle a path traversal.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

// Import limits. Export checks the same values so it never produces a backup
// that this reader would refuse.
export const MAX_IMPORT_ENTRIES = 64;
export const MAX_IMPORT_ENTRY_BYTES = 512 * 1024 * 1024;
export const MAX_IMPORT_TOTAL_BYTES = 1024 * 1024 * 1024;

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isSafeZipEntryName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 512 &&
    !name.startsWith('/') && !name.includes('\\') && !name.includes('\0') &&
    !name.split('/').some(segment => segment === '..' || segment === '.');
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * @param {Array<{name: string, data: Uint8Array}>} entries
 * @returns {Uint8Array} a complete .zip archive (STORE entries)
 */
export function createZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    if (!isSafeZipEntryName(name)) throw new Error(`Unsafe zip entry name: ${name}`);
    if (!(data instanceof Uint8Array)) throw new Error(`Zip entry ${name} is not bytes`);
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // STORE
    local.setUint16(10, 0, true); // mod time
    local.setUint16(12, 0x21, true); // mod date 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(10, 0, true);
    dir.setUint16(12, 0, true);
    dir.setUint16(14, 0x21, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, nameBytes.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let pos = 0;
  for (const chunk of [...chunks, ...central, new Uint8Array(end.buffer)]) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress DEFLATE zip entries; re-export from KineLab instead.');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Parse a zip archive into a Map of entry name -> Uint8Array.
 * Throws on structural corruption, unsafe/duplicate names, unsupported
 * compression, CRC mismatch, or entries exceeding the size caps.
 */
export async function readZip(bytes, { maxEntries = MAX_IMPORT_ENTRIES, maxEntryBytes = MAX_IMPORT_ENTRY_BYTES,
  maxTotalBytes = MAX_IMPORT_TOTAL_BYTES } = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw new Error('Not a zip file (too small).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate End Of Central Directory (scan the trailing comment window).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end-of-directory record).');
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (count > maxEntries) throw new Error(`Zip has ${count} entries; at most ${maxEntries} are accepted.`);
  if (centralOffset >= bytes.length) throw new Error('Corrupt zip (directory offset out of range).');

  const entries = new Map();
  let total = 0;
  let pos = centralOffset;
  for (let n = 0; n < count; n++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Corrupt zip (bad directory entry).');
    }
    const method = view.getUint16(pos + 10, true);
    const expectedCrc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (!isSafeZipEntryName(name)) throw new Error(`Unsafe zip entry name rejected: ${name}`);
    if (entries.has(name)) throw new Error(`Duplicate zip entry rejected: ${name}`);
    if (size > maxEntryBytes) throw new Error(`Zip entry ${name} exceeds the size limit.`);
    total += size;
    if (total > maxTotalBytes) throw new Error('Zip contents exceed the total size limit.');
    if (name.endsWith('/')) continue; // directory placeholder

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Corrupt zip (bad local header for ${name}).`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    if (compressed.length !== compressedSize) throw new Error(`Corrupt zip (truncated ${name}).`);
    let data;
    if (method === 0) data = new Uint8Array(compressed);
    else if (method === 8) data = await inflateRaw(compressed);
    else throw new Error(`Unsupported zip compression method ${method} for ${name}.`);
    if (data.length !== size) throw new Error(`Corrupt zip (size mismatch for ${name}).`);
    if (crc32(data) !== expectedCrc) throw new Error(`Corrupt zip (checksum mismatch for ${name}).`);
    entries.set(name, data);
  }
  return entries;
}
