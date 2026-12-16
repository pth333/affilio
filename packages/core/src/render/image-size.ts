/**
 * Đọc kích thước ảnh trực tiếp từ bytes (PNG/JPEG/WebP) — không cần ffprobe hay thư viện ngoài.
 * Dùng để biết ảnh AI thực sự được sinh ra bao nhiêu pixel (model có thể bỏ qua width/height yêu cầu)
 * và để quyết định render cover (cắt) hay blur-pad (giữ nguyên nội dung).
 */
export interface ImageSize {
  width: number;
  height: number;
}

export function readImageSize(bytes: Buffer): ImageSize | null {
  // PNG: signature 8 byte + chunk IHDR bắt đầu ở byte 8; width ở 16, height ở 20 (big-endian).
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  // JPEG: quét marker tới khung SOF (SOF0..SOF15 trừ DHT/JPG/DAC).
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSize(bytes);

  // WebP: VP8X, VP8 nén mất dữ liệu và VP8L nén không mất dữ liệu.
  if (
    bytes.length >= 30 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = bytes.toString('ascii', 12, 16);
    if (chunk === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
    if (chunk === 'VP8 ' && bytes.subarray(23, 26).toString('hex') === '9d012a') {
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const dimensions = bytes.readUInt32LE(21);
      return { width: 1 + (dimensions & 0x3fff), height: 1 + ((dimensions >>> 14) & 0x3fff) };
    }
  }

  return null;
}

function jpegSize(bytes: Buffer): ImageSize | null {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    // Marker không có độ dài (SOI, RSTn, TEM) hoặc padding 0xFF.
    if (marker === undefined || marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) {
      offset += marker === 0xff ? 1 : 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // hết header mà chưa thấy SOF
    const length = bytes.readUInt16BE(offset + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
    offset += 2 + length;
  }
  return null;
}

/** Ảnh lệch tỉ lệ quá ngưỡng này so với khung xuất thì render phải pad thay vì cắt. */
export const ASPECT_PAD_TOLERANCE = 0.02;

/** True khi tỉ lệ ảnh lệch khung đích hơn 2% — lúc đó cắt cover sẽ mất nội dung. */
export function shouldPadImage(source: ImageSize, target: { width: number; height: number }): boolean {
  const sourceRatio = source.width / source.height;
  const targetRatio = target.width / target.height;
  return Math.abs(sourceRatio - targetRatio) / targetRatio > ASPECT_PAD_TOLERANCE;
}
