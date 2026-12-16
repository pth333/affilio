import type { FastifyPluginAsync } from 'fastify';
import { videoBatchController } from '#src/controllers/video-batch.controller.ts';

export const videoBatchRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', videoBatchController.list);
  app.post('/', videoBatchController.create);
  app.get('/:id', videoBatchController.detail);
  app.post('/:id/start', videoBatchController.start);
};
