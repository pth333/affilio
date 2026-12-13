import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  addPublicationMetricsSchema,
  channelOverviewQuerySchema,
  channelParamsSchema,
  confirmPublicationSchema,
  connectChannelSchema,
  facebookCallbackQuerySchema,
  facebookStartQuerySchema,
  facebookVideosQuerySchema,
  metricsQuerySchema,
  numberedPageQuerySchema,
  publishQueueQuerySchema,
  createPublicationSchema,
  publicationParamsSchema,
  updateChannelSchema,
} from '#src/schemas.ts';
import {
  addMetrics as addMetricsService,
  confirmPublished,
  connectChannel,
  disconnectChannel,
  editChannel,
  facebookOAuthCallback,
  facebookOAuthCancel,
  facebookOAuthStart,
  getFacebookPageVideos,
  getChannels,
  getChannelPage,
  getChannelOverview,
  getMetrics,
  getPublications,
  getPublicationPage,
  getPublishQueue,
  getPublishQueuePage,
  publishNow,
} from '#src/services/publish.service.ts';
import { validate } from '#src/shared.ts';

/** Controller xuất bản: kênh, hàng đợi video đã render xong và bản ghi đăng. */
export const publishController = {
  /** Kênh đã nối của workspace (không kèm token). */
  async channels(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const query = validate(numberedPageQuerySchema, req.query);
    if (query.page !== undefined) return reply.send(await getChannelPage(db, session.workspaceId, { ...query, page: query.page }));
    return reply.send({ items: await getChannels(db, session.workspaceId) });
  },

  async channelOverview(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const query = validate(channelOverviewQuerySchema, req.query);
    return reply.send(await getChannelOverview(db, session.workspaceId, query));
  },

  async editChannel(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, session } = req.server.deps;
    const { id } = validate(channelParamsSchema, req.params);
    const body = validate(updateChannelSchema, req.body);
    return reply.send(await editChannel(db, session.workspaceId, id, body));
  },

  /** Nối kênh mới; dán accessToken khi đã có app OAuth, bỏ trống thì tạo kênh stub để chạy thử. */
  async connectChannel(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, config, session } = req.server.deps;
    const body = validate(connectChannelSchema, req.body);
    const channel = await connectChannel(db, session.workspaceId, body, { credentialsKey: config.CREDENTIALS_KEY });
    req.log.info({ channelId: channel.id, platform: channel.platform, mode: channel.mode }, 'đã nối kênh');
    return reply.status(201).send(channel);
  },

  /** Bắt đầu OAuth Facebook: trả URL đăng nhập (user không phải dán token). */
  async facebookStart(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { config, session } = req.server.deps;
    const { returnTo } = validate(facebookStartQuerySchema, req.query);
    return reply.send(facebookOAuthStart(config, session, returnTo));
  },

  /** Callback Facebook: lưu Page thành kênh rồi chuyển về trang đã mở kết nối. */
  async facebookCallback(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { db, config } = req.server.deps;
    // Người dùng bấm "Huỷ" trên Facebook → không có code, chỉ có error/error_description.
    const raw = req.query as Record<string, unknown>;
    if (typeof raw.error === 'string') {
      return reply.redirect(facebookOAuthCancel(config, typeof raw.state === 'string' ? raw.state : ''));
    }
    const query = validate(facebookCallbackQuerySchema, req.query);
    const result = await facebookOAuthCallback(db, config, query);
    if (result.failure) req.log.warn(result.failure, 'OAuth Facebook thất bại');
    else req.log.info({ pages: result.pages }, 'OAuth Facebook xong');
    return reply.redirect(result.redirectUrl);
  },

  /** Video đã đăng trên Page Facebook của một kênh (đọc bằng Page token đã mã hoá). */
  async facebookVideos(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(channelParamsSchema, req.params);
    const query = validate(facebookVideosQuerySchema, req.query);
    const { config, db, session } = req.server.deps;
    return reply.send(await getFacebookPageVideos(db, config, {
      workspaceId: session.workspaceId,
      channelId: id,
      ...query,
    }));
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
    const query = validate(publishQueueQuerySchema, req.query);
    if (query.page !== undefined) {
      return reply.send(await getPublishQueuePage(db, session.workspaceId, query.page, query.limit, query.unposted));
    }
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
    const query = validate(numberedPageQuerySchema, req.query);
    if (query.page !== undefined) return reply.send(await getPublicationPage(db, session.workspaceId, query.page, query.limit));
    return reply.send({ items: await getPublications(db, session.workspaceId) });
  },
  /** Nhập số liệu hiệu quả (views/clicks/orders/revenue) cho một lần đăng. */
  async addMetrics(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const { id } = validate(publicationParamsSchema, req.params);
    const body = validate(addPublicationMetricsSchema, req.body);
    const { db, session } = req.server.deps;
    const snapshot = await addMetricsService(db, session.workspaceId, id, body);
    return reply.status(201).send(snapshot);
  },

  /** Tổng hợp hiệu quả + bảng từng lần đăng (lần đo mới nhất). */
  async metrics(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    const query = validate(metricsQuerySchema, req.query);
    const { db, session } = req.server.deps;
    return reply.send(await getMetrics(db, session.workspaceId, query));
  },
};
