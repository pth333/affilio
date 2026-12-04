import { isWorkspaceMediaKey, normalizeStorageKey } from '@affilio/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { mediaParamsSchema } from '#src/schemas.ts';
import { notFound, validate } from '#src/shared.ts';

/** Đuôi tệp → MIME; đủ cho các loại tệp app ghi ra Storage (ảnh, clip, nhạc, TTS, bản render). */
const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
};

/**
 * Tầng controller phục vụ tệp trong Storage (ảnh sản phẩm, clip, bản render…).
 * Không truy vấn DB: MIME suy ra từ đuôi tệp, quyền truy cập kiểm tra bằng tiền tố khóa.
 */
export const mediaController = {
  async get(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { '*': rawKey } = validate(mediaParamsSchema, req.params);
    const { storage, session } = req.server.deps;

    let key: string;
    try {
      key = normalizeStorageKey(decodeURIComponent(rawKey));
    } catch {
      throw notFound('Không tìm thấy tệp');
    }

    // Tệp luôn nằm dưới `<loại>/<workspaceId>/…` (ảnh/video/audio) nên chỉ phục vụ đúng workspace
    // hiện tại; layout cũ `ws/<workspaceId>/…` được chấp nhận tới khi chạy xong `storage:push`.
    if (!isWorkspaceMediaKey(key, session.workspaceId)) throw notFound('Không tìm thấy tệp');

    const data = await storage.get(key);
    if (!data) throw notFound('Không tìm thấy tệp');

    const ext = key.split('.').pop()?.toLowerCase() ?? '';
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    // Khóa chứa ULID/uuid nên nội dung của một khóa là bất biến → cache dài hạn ở client/CDN.
    const cacheHeaders = {
      'accept-ranges': 'bytes',
      'cache-control': 'public, max-age=31536000, immutable',
    } as const;

    // Video mp4 cần Range để tua tới cảnh khi bấm timeline; chỉ hỗ trợ một khoảng mỗi request.
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      const size = data.byteLength;
      if (!match) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }
      const [, startText = '', endText = ''] = match;
      if (!startText && !endText) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }

      let start: number;
      let end: number;
      if (!startText) {
        // Dạng `bytes=-N`: N byte cuối tệp.
        const suffix = Number(endText);
        start = Math.max(0, size - suffix);
        end = size - 1;
      } else {
        start = Number(startText);
        end = endText ? Math.min(Number(endText), size - 1) : size - 1;
      }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || start > end) {
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      }

      const chunk = data.subarray(start, end + 1);
      return reply
        .code(206)
        .headers({
          ...cacheHeaders,
          'content-range': `bytes ${start}-${end}/${size}`,
          'content-length': chunk.byteLength,
        })
        .type(mime)
        .send(chunk);
    }

    return reply.headers({ ...cacheHeaders, 'content-length': data.byteLength }).type(mime).send(data);
  },
};
