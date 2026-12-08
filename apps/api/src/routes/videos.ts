import type { FastifyPluginAsync } from 'fastify';
import { videoController } from '#src/controllers/video.controller.ts';

/** Chỉ khai báo đường dẫn → controller. Validate, nghiệp vụ và truy vấn nằm ở các tầng dưới. */
export const videoRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', videoController.list);
  app.get('/:id', videoController.detail);
  app.get('/:id/versions', videoController.versions);
  app.get('/:id/versions/:versionId', videoController.versionDetail);
  app.post('/', videoController.create);
  app.post('/:id/review', videoController.review);
  app.post('/:id/notes', videoController.addNote);
  app.post('/:id/restore', videoController.restore);
  app.post('/:id/preview', videoController.requestPreview);
  app.patch('/:id/scenes/:sceneId', videoController.updateScene);
  app.post('/:id/scenes/:sceneId/image', { bodyLimit: 8 * 1024 * 1024 }, videoController.uploadSceneImage);
  // Clip 25 MB base64 ≈ 34 MB; bodyLimit riêng cho route này.
  app.post('/:id/scenes/:sceneId/video', { bodyLimit: 40 * 1024 * 1024 }, videoController.uploadSceneVideo);
  // Presign cho ảnh/clip cảnh: request nhỏ, bytes đi thẳng browser → R2, rồi confirm.
  app.post('/:id/scenes/:sceneId/image/presign', videoController.presignSceneImage);
  app.post('/:id/scenes/:sceneId/image/confirm', videoController.confirmSceneImage);
  app.post('/:id/scenes/:sceneId/video/presign', videoController.presignSceneVideo);
  app.post('/:id/scenes/:sceneId/video/confirm', videoController.confirmSceneVideo);
  app.post('/:id/scenes/:sceneId/image/generate', videoController.regenerateSceneImage);
  app.post('/:id/scenes/:sceneId/revise', videoController.reviseScene);
  app.patch('/:id/edit', videoController.updateEdit);
  app.patch('/:id/output-size', videoController.updateOutputSize);
  app.patch('/:id/voice', videoController.updateVoice);
};
