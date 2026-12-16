import type { FastifyReply, FastifyRequest } from 'fastify';
import { createVideoBatchSchema, idParamsSchema, numberedPageQuerySchema } from '#src/schemas.ts';
import { dispatchVideoBatch, getVideoBatchDetail, getVideoBatchList, prepareVideoBatch } from '#src/services/video-batch.service.ts';
import { validate } from '#src/shared.ts';

async function dispatch(req: FastifyRequest, id: string) {
  const { db, temporal, session } = req.server.deps;
  const result = await dispatchVideoBatch(db, temporal, session.workspaceId, id);
  if ('error' in result) req.log.warn({ err: result.error, batchId: id }, 'chưa khởi chạy được lô video');
  return { id, started: result.started };
}

export const videoBatchController = {
  list(req: FastifyRequest) {
    const { db, session } = req.server.deps;
    return getVideoBatchList(db, session.workspaceId, validate(numberedPageQuerySchema, req.query));
  },

  detail(req: FastifyRequest) {
    const { db, session } = req.server.deps;
    const { id } = validate(idParamsSchema, req.params);
    return getVideoBatchDetail(db, session.workspaceId, id);
  },

  async create(req: FastifyRequest, reply: FastifyReply) {
    const { db, session } = req.server.deps;
    const input = validate(createVideoBatchSchema, req.body);
    const id = await prepareVideoBatch(db, session.workspaceId, session.userId, input);
    return reply.status(202).send(await dispatch(req, id));
  },

  async start(req: FastifyRequest, reply: FastifyReply) {
    const { id } = validate(idParamsSchema, req.params);
    return reply.status(202).send(await dispatch(req, id));
  },
};
