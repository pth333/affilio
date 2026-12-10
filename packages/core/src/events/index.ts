import { sql } from 'drizzle-orm';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { Executor } from '#src/db/index.ts';

/**
 * Sự kiện thời gian thực giữa worker/API và client (SSE).
 * Truyền qua Postgres NOTIFY để worker (tiến trình riêng) báo được cho API mà không cần HTTP nội bộ;
 * NOTIFY trong transaction chỉ phát sau khi commit nên client không thấy trạng thái "nửa vời".
 */

export const REALTIME_CHANNEL = 'affilio_events';

export const realtimeEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('video'),
    workspaceId: z.string().min(1),
    videoId: z.string().min(1),
    status: z.string().min(1),
    versionId: z.string().nullable().optional(),
  }),
  z.object({
    type: z.literal('publication'),
    workspaceId: z.string().min(1),
    publicationId: z.string().min(1),
    videoId: z.string().min(1),
    status: z.string().min(1),
  }),
]);
export type RealtimeEvent = z.infer<typeof realtimeEventSchema>;

/** Gửi sự kiện; lỗi chỉ log ngầm — sự kiện là phụ, không được làm hỏng nghiệp vụ chính. */
export async function notifyRealtime(db: Executor, event: RealtimeEvent): Promise<void> {
  try {
    await db.execute(sql`select pg_notify(${REALTIME_CHANNEL}, ${JSON.stringify(event)})`);
  } catch {
    // Bỏ qua: client sẽ tự đồng bộ lại khi mở trang/kết nối lại SSE.
  }
}

/** Lắng nghe sự kiện (PG LISTEN); trả hàm huỷ đăng ký để gọi khi API tắt. */
export async function listenRealtime(
  client: Sql,
  onEvent: (event: RealtimeEvent) => void,
): Promise<() => Promise<void>> {
  const subscription = await client.listen(REALTIME_CHANNEL, (payload: string) => {
    try {
      const parsed = realtimeEventSchema.safeParse(JSON.parse(payload));
      if (parsed.success) onEvent(parsed.data);
    } catch {
      // Payload lạ (không phải do app phát) — bỏ qua.
    }
  });
  return async () => {
    await subscription.unlisten();
  };
}
