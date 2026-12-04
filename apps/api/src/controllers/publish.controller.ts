import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  channelParamsSchema,
  confirmPublicationSchema,
  connectChannelSchema,
  createPublicationSchema,
  publicationParamsSchema,
} from '#src/schemas.ts';
import {
  confirmPublished,
  connectChannel,
  disconnectChannel,
  getChannels,
  getPublications,
  getPublishQueue,
  publishNow,
} from '#src/services/publish.service.ts';
import { validate } from '#src/shared.ts';

/** Controller xuất bản: kênh, hàng đợi video đã render xong và bản ghi đăng. */
export const publishController = {
  /** Kênh đã nối của workspace (không kèm token). */
  async channels(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    return reply.send({ items: await getChannels(db, session.workspaceId) });
  },

  /** Nối kênh mới; dán accessToken khi đã có app OAuth, bỏ trống thì tạo kênh stub để chạy thử. */
  async connectChannel(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const body = validate(connectChannelSchema, req.body);
    const channel = await connectChannel(db, session.workspaceId, body);
    req.log.info({ channelId: channel.id, platform: channel.platform, mode: channel.mode }, 'đã nối kênh');
    return reply.status(201).send(channel);
  },

  async disconnectChannel(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const { id } = validate(channelParamsSchema, req.params);
    await disconnectChannel(db, session.workspaceId, id);
    return reply.status(204).send();
  },

  /** Video đã render xong, kèm caption/hashtag gợi ý và URL mp4 final. */
  async queue(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    return reply.send({ items: await getPublishQueue(db, session.workspaceId) });
  },

  /** Tạo bản ghi đăng và giao worker upload; trả 202 vì upload chạy nền. */
  async create(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session, temporal } = req.server.deps;
    const body = validate(createPublicationSchema, req.body);
    const result = await publishNow(db, temporal, session.workspaceId, body);
    req.log.info({ publicationId: result.publicationId, videoId: body.videoId }, 'đã giao đăng video');
    return reply.status(202).send(result);
  },

  /** Ghi nhận đã đăng tay ngoài hệ thống (dán link bài đăng). */
  async confirm(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const { id } = validate(publicationParamsSchema, req.params);
    const { url } = validate(confirmPublicationSchema, req.body);
    return reply.send(await confirmPublished(db, session.workspaceId, id, url));
  },

  /** Lịch sử đăng (mới nhất trước). */
  async history(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    return reply.send({ items: await getPublications(db, session.workspaceId) });
  },
};
