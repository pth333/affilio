import { describe, expect, it } from 'vitest';
import { inspectAiImage } from '#src/render/image-quality.ts';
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

describe('policy đầu ra ảnh AI', () => {
  it('chặn ảnh ngang và ảnh vuông khi video xuất 9:16', () => {
    const options = { scene: 2, outputSize: '9:16' } as const;
    expect(() => inspectAiImage(jpegBytes(1344, 768), options)).toThrow('Ảnh AI cảnh 2: Ảnh 1344×768 lệch tỉ lệ khung xuất 9:16');
    expect(() => inspectAiImage(pngBytes(1024, 1024), options)).toThrow('lệch tỉ lệ khung xuất 9:16');
  });

  it('chấp nhận kích thước model yêu cầu cho từng tỉ lệ xuất', () => {
    expect(inspectAiImage(pngBytes(768, 1344), { scene: 1, outputSize: '9:16' })).toMatchObject({ width: 768, height: 1344 });
    expect(inspectAiImage(jpegBytes(1344, 768), { scene: 1, outputSize: '16:9' }).mime).toBe('image/jpeg');
    expect(inspectAiImage(pngBytes(1024, 1280), { scene: 1, outputSize: '4:5' }).height).toBe(1280);
    expect(inspectAiImage(pngBytes(1024, 1024), { scene: 1, outputSize: '1:1' }).width).toBe(1024);
  });

  it('chặn ảnh quá nhỏ và từ chối tệp không có header ảnh hợp lệ', () => {
    const options = { scene: 1, outputSize: '9:16' } as const;
    expect(() => inspectAiImage(pngBytes(360, 640), options)).toThrow('Cạnh ngắn phải có ít nhất 540 px');
    expect(() => inspectAiImage(Buffer.from('not an image'), options)).toThrow('không đọc được kích thước');
  });
});
