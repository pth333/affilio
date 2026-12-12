import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useApprovalWatch } from '~/composables/useApprovalWatch';

const mocks = vi.hoisted(() => ({ detail: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('~/api/video', () => ({ videoApi: { getVideoDetail: mocks.detail } }));
vi.mock('~/composables/useMessage', () => ({ message: mocks }));

class FakeSource extends EventTarget {
  static OPEN = 1;
  static latest: FakeSource;
  readyState = 0;
  close = vi.fn();

  constructor() {
    super();
    FakeSource.latest = this;
  }

  video(videoId: string, status: string) {
    this.dispatchEvent(new MessageEvent('video', { data: JSON.stringify({ type: 'video', videoId, status }) }));
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeSource);
});
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('kết quả API chậm không ghi đè sự kiện SSE mới hơn hoặc báo hai lần', async () => {
  const pending = Promise.withResolvers<unknown>();
  mocks.detail.mockReturnValueOnce(pending.promise);
  useApprovalWatch().watchApproval('a', 'A');
  FakeSource.latest.video('a', 'failed');
  FakeSource.latest.video('a', 'ready');
  pending.resolve({ video: { status: 'failed' } });
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.success).toHaveBeenCalledOnce();
  expect(mocks.error).not.toHaveBeenCalled();
  expect(FakeSource.latest.close).toHaveBeenCalledOnce();
});

it('đồng bộ khi thêm vào kết nối đang mở, không bỏ theo dõi sau lỗi mạng tạm thời', async () => {
  const { watchApproval } = useApprovalWatch();
  watchApproval('a', 'A');
  FakeSource.latest.readyState = FakeSource.OPEN;
  mocks.detail.mockRejectedValueOnce(new Error('offline'));
  FakeSource.latest.dispatchEvent(new Event('open'));
  mocks.detail.mockResolvedValueOnce({ video: { status: 'ready' } });
  watchApproval('b', 'B');
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.success).toHaveBeenCalledOnce();
  expect(FakeSource.latest.close).not.toHaveBeenCalled();
  FakeSource.latest.video('a', 'pending_review');
  expect(FakeSource.latest.close).toHaveBeenCalledOnce();
});

it('tự đóng kết nối sau 45 phút ngay cả khi không có sự kiện', () => {
  useApprovalWatch().watchApproval('a', 'A');
  vi.advanceTimersByTime(45 * 60_000);
  expect(FakeSource.latest.close).toHaveBeenCalledOnce();
});
