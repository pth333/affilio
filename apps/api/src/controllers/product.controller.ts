import type { FastifyReply, FastifyRequest } from 'fastify';
import { idParamsSchema, createProductSchema, pageQuerySchema } from '#src/schemas.ts';
import { updateProductSchema } from '#src/product.schemas.ts';
import {
  archiveProduct,
  createProduct,
  listProductPage,
  updateProduct,
} from '#src/services/product.service.ts';
import { validate } from '#src/shared.ts';

/**
 * Tầng controller của sản phẩm: nhận request, validate đầu vào, gọi service và trả response.
 * Không truy vấn DB, không chứa nghiệp vụ.
 */
export const productController = {
  async list(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const query = validate(pageQuerySchema, req.query);
    const { db, session } = req.server.deps;
    const page = await listProductPage(db, { workspaceId: session.workspaceId, ...query });
    return reply.send(page);
  },

  async create(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const body = validate(createProductSchema, req.body);
    const { db, session } = req.server.deps;
    const created = await createProduct(db, { workspaceId: session.workspaceId, ...body });
    return reply.status(201).send(created);
  },

  async update(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const input = validate(updateProductSchema, req.body);
    const { db, session } = req.server.deps;
    const updated = await updateProduct(db, { workspaceId: session.workspaceId, productId: id, input });
    return reply.send(updated);
  },

  async archive(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const { db, session } = req.server.deps;
    await archiveProduct(db, { workspaceId: session.workspaceId, productId: id });
    return reply.status(204).send();
  },
};
