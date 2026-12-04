import type { FastifyReply, FastifyRequest } from 'fastify';
import { createProductSchema, idParamsSchema, pageQuerySchema, updateProductSchema } from '#src/schemas.ts';
import { archiveProduct, createProduct, listProductPage, updateProduct } from '#src/services/product.service.ts';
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

  /** Sửa hồ sơ sản phẩm; gửi trường nào sửa trường đó. */
  async update(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const body = validate(updateProductSchema, req.body);
    const { db, session } = req.server.deps;
    await updateProduct(db, { workspaceId: session.workspaceId, productId: id, input: body });
    return reply.status(204).send();
  },

  /** Lưu trữ mềm: sản phẩm biến khỏi thư viện, dữ liệu cũ vẫn đọc được. */
  async archive(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(idParamsSchema, req.params);
    const { db, session } = req.server.deps;
    await archiveProduct(db, { workspaceId: session.workspaceId, productId: id });
    return reply.status(204).send();
  },
};
