import type { FastifyPluginAsync } from 'fastify';
import { voiceController } from '#src/controllers/voice.controller.ts';

/** Danh mục giọng đọc cho dropdown ở template và màn preview. */
export const voiceRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', voiceController.list);
};
