import type { FastifyPluginAsync } from 'fastify';
import { subscribeRealtime } from '#src/realtime/bus.ts';

/**
 * SSE `GET /api/events`: giữ kết nối mở, đẩy sự kiện video/publication của workspace hiện tại.
 * Dùng thay cho polling khi render/đăng chạy nền.
 */
export const eventRoutes: FastifyPluginAsync = async (app) => {
  app.get('/events', (req, reply) => {
    const { session } = req.server.deps;
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      // Chặn proxy (Caddy/nginx/Nitro) buffer làm event tới trễ.
      'x-accel-buffering': 'no',
    });
    raw.write(': connected\n\n');

    const unsubscribe = subscribeRealtime(session.workspaceId, (event) => {
      raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });

    // Ping để giữ kết nối sống qua proxy và phát hiện client đã đóng.
    const keepAlive = setInterval(() => raw.write(': ping\n\n'), 15_000);
    req.raw.on('close', () => {
      clearInterval(keepAlive);
      unsubscribe();
    });
  });
};
