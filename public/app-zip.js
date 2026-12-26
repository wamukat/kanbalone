// Keep stored ZIPs bounded in memory. The bundled images are already compressed.
export const ZIP_PAYLOAD_LIMIT = 64 * 1024 * 1024;

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = byte & 1 ? 0xedb88320 ^ (byte >>> 1) : byte >>> 1;
  return byte;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const utf8Flag = 0x0800;
const zipVersion = 20;
const dosDate = 33; // 1980-01-01, the first representable date.

/** Write a ZIP32 archive using UTF-8 entry names and no compression. */
export function createZip(entries) {
  if (entries.length > 0xffff) throw new RangeError("Too many ZIP entries");
  const encoder = new TextEncoder();
  const local = [];
  const central = [];
  let offset = 0;
  let directorySize = 0;
  for (const { name, bytes } of entries) {
    const filename = encoder.encode(name);
    if (filename.length > 0xffff || offset + headerSize(filename, bytes) > 0xffffffff) {
      throw new RangeError("ZIP entry exceeds the size limit");
    }
    const crc = crc32(bytes);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, zipVersion, true);
    header.setUint16(6, utf8Flag, true);
    header.setUint16(12, dosDate, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, bytes.length, true);
    header.setUint32(22, bytes.length, true);
    header.setUint16(26, filename.length, true);
    local.push(header.buffer, filename, bytes);

    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, zipVersion, true);
    record.setUint16(6, zipVersion, true);
    record.setUint16(8, utf8Flag, true);
    record.setUint16(14, dosDate, true);
    record.setUint32(16, crc, true);
    record.setUint32(20, bytes.length, true);
    record.setUint32(24, bytes.length, true);
    record.setUint16(28, filename.length, true);
    record.setUint32(42, offset, true);
    central.push(record.buffer, filename);
    offset += headerSize(filename, bytes);
    directorySize += record.byteLength + filename.length;
  }
  if (offset + directorySize > 0xffffffff) throw new RangeError("ZIP directory exceeds the size limit");
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end.buffer], { type: "application/zip" });
}

function headerSize(filename, bytes) {
  return 30 + filename.length + bytes.length;
}
