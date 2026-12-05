import { describe, expect, it } from 'vitest';
import { ASPECT_PAD_TOLERANCE, readImageSize, shouldPadImage } from '#src/render/image-size.ts';

/** PNG tối thiểu: 8 byte signature + IHDR chứa width/height (parser chỉ đọc tới offset 24). */
function pngBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(29);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes.fill(0x08, 24, 25);
  return bytes;
}

/** JPEG tối thiểu: SOI + marker SOF0 (chứa height/width) + EOI. */
function jpegBytes(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(24);
  bytes.writeUInt16BE(0xffd8, 0);
  bytes.writeUInt16BE(0xffc0, 2);
  bytes.writeUInt16BE(17, 4); // độ dài segment SOF0
  bytes.writeUInt8(8, 6); // precision
  bytes.writeUInt16BE(height, 7);
  bytes.writeUInt16BE(width, 9);
  bytes.writeUInt16BE(0xffd9, 20);
  return bytes;
}

describe('readImageSize', () => {
  it('đọc width/height từ PNG', () => {
    expect(readImageSize(pngBytes(1024, 1024))).toEqual({ width: 1024, height: 1024 });
  });

  it('đọc width/height từ JPEG', () => {
    expect(readImageSize(jpegBytes(1344, 768))).toEqual({ width: 1344, height: 768 });
  });

  it('bytes lạ thì trả null thay vì đoán bừa', () => {
    expect(readImageSize(Buffer.from('không phải ảnh'))).toBeNull();
    expect(readImageSize(Buffer.alloc(0))).toBeNull();
  });
});

describe('shouldPadImage', () => {
  it('ảnh cùng tỉ lệ khung thì cover (không pad)', () => {
    expect(shouldPadImage({ width: 768, height: 1344 }, { width: 540, height: 960 })).toBe(false);
    expect(shouldPadImage({ width: 1024, height: 1024 }, { width: 540, height: 540 })).toBe(false);
  });

  it('ảnh vuông render khung dọc/ngang thì phải pad để không cắt nội dung', () => {
    expect(shouldPadImage({ width: 1024, height: 1024 }, { width: 540, height: 960 })).toBe(true);
    expect(shouldPadImage({ width: 1024, height: 1024 }, { width: 960, height: 540 })).toBe(true);
  });

  it('lệch dưới ngưỡng thì vẫn cover', () => {
    const almost = { width: 540 + Math.round(540 * ASPECT_PAD_TOLERANCE * 0.5), height: 960 };
    expect(shouldPadImage(almost, { width: 540, height: 960 })).toBe(false);
  });
});
