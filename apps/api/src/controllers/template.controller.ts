import type { FastifyReply, FastifyRequest } from 'fastify';
import { createTemplateSchema } from '#src/schemas.ts';
import { createTemplateItem, listTemplateItems } from '#src/services/template.service.ts';
import { validate } from '#src/shared.ts';

/** Tầng controller của template: đọc danh sách và tạo định dạng riêng của workspace. */
export const templateController = {
  async list(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const items = await listTemplateItems(db, session.workspaceId);
    return reply.send({ items });
  },

  async create(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const body = validate(createTemplateSchema, req.body);
    const { db, session } = req.server.deps;
    const item = await createTemplateItem(db, {
      workspaceId: session.workspaceId,
      name: body.name,
      content: body.content,
    });
    return reply.status(201).send({ item });
  },
};
