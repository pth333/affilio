import type { FastifyPluginAsync } from 'fastify';
import { templateController } from '#src/controllers/template.controller.ts';

/** Định dạng kịch bản (template): màn tạo video chọn, màn Định dạng & mẫu tạo bản riêng. */
export const templateRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', templateController.list);
  app.post('/', templateController.create);
};
