// Theo dõi video vừa được duyệt (hoặc vừa tạo) để toast khi render cuối xong/lỗi.
// Dùng SSE (`/api/events`) thay cho polling 8 giây như trước — worker báo trạng thái là toast ngay.
import { videoApi } from '~/api/video';
import { message } from '~/composables/useMessage';
import type { RealtimeEvent, VideoStatus } from '~/types';
import { videoErrorMessage } from '~/utils/helpers';
import { PUBLISHABLE_VIDEO_STATUSES } from '#affilio-state';

interface WatchedApproval {
  videoId: string;
  productName: string;
  timeout: ReturnType<typeof setTimeout>;
  revision: number;
  shouldNotify: () => boolean;
  onSettled: Set<(status: VideoStatus | null) => void>;
}

const WATCH_TIMEOUT_MS = 45 * 60_000;
const TERMINAL_STATUSES: readonly VideoStatus[] = ['pending_review', 'rejected', 'rejected_auto'];
const watched = new Map<string, WatchedApproval>();
let source: EventSource | null = null;

function unwatch(item: WatchedApproval, status: VideoStatus | null): void {
  if (watched.get(item.videoId) !== item) return;
  clearTimeout(item.timeout);
  watched.delete(item.videoId);
  if (!watched.size) {
    source?.close();
    source = null;
  }
  for (const callback of item.onSettled) callback(status);
}

async function detailOf(videoId: string) {
  try {
    return await videoApi.getVideoDetail(videoId, { silent: true });
  } catch {
    return null;
  }
}

/** Một event mới hơn luôn thắng lần đồng bộ đang chờ API, kể cả khi theo dõi lại cùng ID. */
async function sync(item: WatchedApproval, status?: VideoStatus): Promise<void> {
  const revision = ++item.revision;
  const detail = !status || status === 'failed' ? await detailOf(item.videoId) : null;
  if (watched.get(item.videoId) !== item || item.revision !== revision) return;
  const current = detail?.video.status ?? status;
  if (!current) return; // Lỗi mạng tạm thời, tiếp tục nghe SSE.
  if (current === 'failed') {
    if (item.shouldNotify()) message.error(`Video “${item.productName}” chưa hoàn tất: ${videoErrorMessage(detail?.video.failedReason ?? null)}`);
  } else if (PUBLISHABLE_VIDEO_STATUSES.includes(current)) {
    if (item.shouldNotify()) message.success(`Video “${item.productName}” đã render xong. Vào mục Đăng tải để đăng lên nền tảng.`);
  } else if (!TERMINAL_STATUSES.includes(current)) {
    return;
  }
  unwatch(item, current);
}

function ensureSource(): void {
  if (source) return;
  const connection = new EventSource('/api/events');
  source = connection;
  connection.addEventListener('video', ((messageEvent: MessageEvent<string>) => {
    if (source !== connection) return;
    try {
      const event = JSON.parse(messageEvent.data) as RealtimeEvent;
      if (event.type !== 'video') return;
      const item = watched.get(event.videoId);
      if (item) void sync(item, event.status);
    } catch {
      // Bỏ qua dữ liệu không hợp lệ.
    }
  }) as EventListener);
  connection.addEventListener('open', () => {
    if (source === connection) for (const item of watched.values()) void sync(item);
  });
}

export function useApprovalWatch() {
  function watchApproval(
    videoId: string,
    productName: string,
    shouldNotify = () => true,
    onSettled?: (status: VideoStatus | null) => void,
  ): () => void {
    if (!videoId) return () => undefined;
    const existing = watched.get(videoId);
    if (existing) {
      if (onSettled) existing.onSettled.add(onSettled);
      return () => { if (onSettled) existing.onSettled.delete(onSettled); };
    }
    const item: WatchedApproval = {
      videoId, productName, revision: 0, shouldNotify,
      onSettled: new Set(onSettled ? [onSettled] : []),
      timeout: setTimeout(() => unwatch(item, null), WATCH_TIMEOUT_MS),
    };
    watched.set(videoId, item);
    ensureSource();
    // Nếu dùng lại kết nối đang mở thì sẽ không có sự kiện open cho video mới.
    if (source?.readyState === EventSource.OPEN) void sync(item);
    return () => { if (onSettled) item.onSettled.delete(onSettled); };
  }

  return { watchApproval };
}
