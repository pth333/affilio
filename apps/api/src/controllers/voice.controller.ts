import { VOICE_CATALOG } from '@affilio/core';
import type { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Danh mục giọng đọc cho UI (template + màn preview). `activeProvider` cho biết TTS đang bật
 * để UI hiển thị đúng nhóm giọng; dữ liệu giọng vẫn nằm trong spec/template.
 */
export const voiceController = {
  async list(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { providers } = req.server.deps;
    return reply.send({ activeProvider: providers.tts.provider, voices: VOICE_CATALOG });
  },
};
