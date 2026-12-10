// Theo dõi video vừa được duyệt (hoặc vừa tạo) để toast khi render cuối xong/lỗi.
// Dùng SSE (`/api/events`) thay cho polling 8 giây như trước — worker báo trạng thái là toast ngay.
import { videoApi } from '~/api/video';
import { message } from '~/composables/useMessage';
import type { RealtimeEvent, VideoStatus } from '~/types';
import { videoErrorMessage } from '~/utils/helpers';

interface WatchedApproval {
  videoId: string;
  productName: string;
  startedAt: number;
}

/** Render cuối có thể chạy tới 30 phút; giữ theo dõi dư ra rồi bỏ cho khỏi treo vô hạn. */
const WATCH_TIMEOUT_MS = 45 * 60_000;

/** Trạng thái coi như có kết quả (không cần theo dõi nữa): riêng failed/ready có toast. */
const TERMINAL_STATUSES: readonly VideoStatus[] = ['pending_review', 'rejected', 'rejected_auto'];

const watched = ref<WatchedApproval[]>([]);
let source: EventSource | null = null;

function unwatch(videoId: string): void {
  watched.value = watched.value.filter((item) => item.videoId !== videoId);
  if (watched.value.length === 0 && source) {
    source.close();
    source = null;
  }
}

async function detailOf(videoId: string) {
  try {
    return await videoApi.getVideoDetail(videoId, { silent: true });
  } catch {
    return null;
  }
}

/** Xử lý một trạng thái mới của video đang theo dõi (toast + bỏ theo dõi khi xong). */
async function settle(item: WatchedApproval, status: string, failedReason?: string | null): Promise<void> {
  if (status === 'failed') {
    const detail = failedReason ? null : await detailOf(item.videoId);
    message.error(`Video “${item.productName}” chưa hoàn tất: ${videoErrorMessage(failedReason ?? detail?.video.failedReason ?? null)}`);
    unwatch(item.videoId);
    return;
  }
  if (status === 'ready' || status === 'published') {
    message.success(`Video “${item.productName}” đã render xong. Vào mục Đăng tải để đăng lên nền tảng.`);
    unwatch(item.videoId);
    return;
  }
  if (TERMINAL_STATUSES.includes(status as VideoStatus)) {
    unwatch(item.videoId);
    return;
  }
  if (Date.now() - item.startedAt > WATCH_TIMEOUT_MS) unwatch(item.videoId);
}

async function handleVideoEvent(event: Extract<RealtimeEvent, { type: 'video' }>): Promise<void> {
  const item = watched.value.find((entry) => entry.videoId === event.videoId);
  if (!item) return;
  await settle(item, event.status);
}

/** Kết nối lại (hoặc mở lần đầu) thì đồng bộ trạng thái đang theo dõi — không bỏ lỡ event khi mất mạng. */
async function resyncWatched(): Promise<void> {
  await Promise.all(
    [...watched.value].map(async (item) => {
      const detail = await detailOf(item.videoId);
      if (!detail) {
        unwatch(item.videoId);
        return;
      }
      await settle(item, detail.video.status, detail.video.failedReason);
    }),
  );
}

function ensureSource(): void {
  if (source) return;
  source = new EventSource('/api/events');
  source.addEventListener('video', ((messageEvent: MessageEvent<string>) => {
    try {
      const event = JSON.parse(messageEvent.data) as RealtimeEvent;
      if (event.type === 'video') void handleVideoEvent(event);
    } catch {
      // Payload lạ thì bỏ qua.
    }
  }) as EventListener);
  source.addEventListener('open', () => {
    if (watched.value.length > 0) void resyncWatched();
  });
}

export function useApprovalWatch() {
  /** Bắt đầu theo dõi một video vừa tạo/duyệt; gọi sau khi API trả thành công. */
  function watchApproval(videoId: string, productName: string): void {
    if (!videoId || watched.value.some((item) => item.videoId === videoId)) return;
    // Dọn mục quá hạn trước khi thêm mới (không cần timer riêng).
    const now = Date.now();
    watched.value = [
      ...watched.value.filter((item) => now - item.startedAt <= WATCH_TIMEOUT_MS),
      { videoId, productName, startedAt: now },
    ];
    ensureSource();
  }

  return { watchApproval };
}
