import type { FastifyPluginAsync } from 'fastify';
import { publishController } from '#src/controllers/publish.controller.ts';

/** Hàng đợi đăng + lịch sử. `POST /` tạo bản ghi đăng rồi để worker upload. */
export const publicationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', publishController.history);
  app.get('/queue', publishController.queue);
  app.post('/', publishController.create);
  app.post('/:id/confirm', publishController.confirm);
  app.post('/:id/metrics', publishController.addMetrics);
  app.get('/metrics/overview', publishController.metrics);
};
