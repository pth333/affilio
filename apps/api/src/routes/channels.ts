import type { FastifyPluginAsync } from 'fastify';
import { publishController } from '#src/controllers/publish.controller.ts';

/** Kênh đăng bài: mỗi kênh giữ platform + tài khoản + credential cho worker. */
export const channelRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', publishController.channels);
  app.get('/overview', publishController.channelOverview);
  app.post('/', publishController.connectChannel);
  app.patch('/:id', publishController.editChannel);
  app.post('/:id/duplicate', publishController.copyChannel);
  app.get('/facebook/oauth/start', publishController.facebookStart);
  app.get('/facebook/oauth/callback', publishController.facebookCallback);
  app.get('/:id/facebook-videos', publishController.facebookVideos);
  app.delete('/:id', publishController.disconnectChannel);
};
