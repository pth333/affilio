import { describe, expect, it } from 'vitest';
import { presignS3Url } from '#src/storage/presign.ts';

const base = {
  endpoint: 'https://acc123.r2.cloudflarestorage.com',
  bucket: 'affilio',
  accessKeyId: 'AKIAEXAMPLE',
  secretAccessKey: 'secret',
  key: 'videos/ws_1/scenes/vid_1/abc.mp4',
  method: 'PUT' as const,
  now: new Date('2026-12-07T12:00:00Z'),
};

describe('presignS3Url', () => {
  it('sinh URL SigV4 có đủ tham số và chữ ký 64 ký tự hex', () => {
    const url = new URL(presignS3Url(base));
    expect(url.pathname).toBe('/affilio/videos/ws_1/scenes/vid_1/abc.mp4');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Credential')).toBe('AKIAEXAMPLE/20261207/auto/s3/aws4_request');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261207T120000Z');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('cùng đầu vào cho cùng URL (không phụ thuộc thời gian chạy)', () => {
    expect(presignS3Url(base)).toBe(presignS3Url(base));
  });

  it('đổi key/phương thức thì chữ ký đổi', () => {
    const a = new URL(presignS3Url(base)).searchParams.get('X-Amz-Signature');
    const b = new URL(presignS3Url({ ...base, key: 'videos/ws_1/scenes/vid_1/def.mp4' })).searchParams.get('X-Amz-Signature');
    const c = new URL(presignS3Url({ ...base, method: 'GET' })).searchParams.get('X-Amz-Signature');
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
  });

  it('mã hoá ký tự đặc biệt trong key và kẹp thời hạn 60s–7 ngày', () => {
    const url = new URL(presignS3Url({ ...base, key: 'images/ws 1/a b.jpg', expiresInSec: 10 }));
    expect(url.pathname).toBe('/affilio/images/ws%201/a%20b.jpg');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    const long = new URL(presignS3Url({ ...base, expiresInSec: 999_999 }));
    expect(long.searchParams.get('X-Amz-Expires')).toBe(String(7 * 24 * 3600));
  });
});
