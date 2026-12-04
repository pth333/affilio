import type { FastifyPluginAsync } from 'fastify';
import { publishController } from '#src/controllers/publish.controller.ts';

/** Kênh đăng bài: mỗi kênh giữ platform + tài khoản + credential cho worker. */
export const channelRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', publishController.channels);
  app.post('/', publishController.connectChannel);
  app.delete('/:id', publishController.disconnectChannel);
};
