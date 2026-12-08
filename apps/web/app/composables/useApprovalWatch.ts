// Theo dõi các video vừa được duyệt (hoặc duyệt lại) để báo cho người dùng khi render cuối thất bại.
// Tách khỏi trang review để toast vẫn hiện dù người dùng đã chuyển sang trang khác.
import { videoApi } from '~/api/video';
import { message } from '~/composables/useMessage';
import type { VideoStatus } from '~/types';
import { videoErrorMessage } from '~/utils/helpers';

interface WatchedApproval {
  videoId: string;
  productName: string;
  startedAt: number;
}

const CHECK_INTERVAL_MS = 8000;
/** Render cuối có thể chạy tới 30 phút; giữ theo dõi dư ra rồi bỏ để tránh poll mãi. */
const WATCH_TIMEOUT_MS = 45 * 60_000;

/** Các trạng thái coi như đã có kết quả, không cần theo dõi nữa (riêng `failed` báo lỗi, `ready` báo xong). */
const TERMINAL_STATUSES: readonly VideoStatus[] = ['pending_review', 'rejected', 'rejected_auto'];

const watched = ref<WatchedApproval[]>([]);
let timer: ReturnType<typeof setInterval> | null = null;

function stopTimer(): void {
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

function unwatch(videoId: string): void {
  watched.value = watched.value.filter((item) => item.videoId !== videoId);
  if (watched.value.length === 0) stopTimer();
}

/** Kiểm tra trạng thái từng video đang theo dõi; lỗi render → toast, xong/ quá hạn → bỏ theo dõi. */
async function checkWatched(): Promise<void> {
  if (watched.value.length === 0) {
    stopTimer();
    return;
  }
  const now = Date.now();
  await Promise.all(
    [...watched.value].map(async (item) => {
      try {
        const detail = await videoApi.getVideoDetail(item.videoId, { silent: true });
        if (detail.video.status === 'failed') {
          message.error(`Video “${item.productName}” chưa hoàn tất: ${videoErrorMessage(detail.video.failedReason)}`);
          unwatch(item.videoId);
        } else if (detail.video.status === 'ready' || detail.video.status === 'published') {
          message.success(`Video “${item.productName}” đã render xong. Vào mục Đăng tải để đăng lên nền tảng.`);
          unwatch(item.videoId);
        } else if (TERMINAL_STATUSES.includes(detail.video.status)) {
          unwatch(item.videoId);
        } else if (now - item.startedAt > WATCH_TIMEOUT_MS) {
          unwatch(item.videoId);
        }
      } catch {
        // Video bị xoá hoặc mất mạng: bỏ theo dõi để không poll mãi.
        unwatch(item.videoId);
      }
    }),
  );
}

export function useApprovalWatch() {
  /** Bắt đầu theo dõi một video vừa duyệt; gọi sau khi API duyệt thành công. */
  function watchApproval(videoId: string, productName: string): void {
    if (!videoId || watched.value.some((item) => item.videoId === videoId)) return;
    watched.value = [...watched.value, { videoId, productName, startedAt: Date.now() }];
    if (timer === null) timer = setInterval(() => void checkWatched(), CHECK_INTERVAL_MS);
  }

  return { watchApproval };
}
