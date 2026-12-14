import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useReviewStore } from '~/stores/review';

const api = vi.hoisted(() => ({
  getVideoDetail: vi.fn(), getVersionDetail: vi.fn(), getVersions: vi.fn(), getVideos: vi.fn(),
  submitReview: vi.fn(), updateEdit: vi.fn(),
}));
vi.mock('~/api/video', () => ({ videoApi: api }));
vi.mock('~/api/voice', () => ({ voiceApi: {} }));
vi.mock('~/composables/useApprovalWatch', () => ({ useApprovalWatch: () => ({ watchApproval: vi.fn() }) }));
vi.mock('~/composables/useMessage', () => ({ message: { success: vi.fn(), error: vi.fn() } }));

function detail(id: string, versionId: string) {
  return {
    video: { id, status: 'pending_review', currentVersionId: versionId },
    product: { name: id },
    version: { id: versionId },
  };
}

describe('hộp duyệt', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.resetAllMocks();
    api.getVersions.mockResolvedValue({ versions: [] });
    api.getVideos.mockResolvedValue({ items: [] });
  });

  it('phân biệt lỗi tải và hộp thư trống, thử lại thành công', async () => {
    const store = useReviewStore();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    api.getVideos.mockRejectedValueOnce(new Error('offline'));
    try {
      const loading = store.refreshInbox();
      expect(store.inboxState).toBe('loading');
      await loading;
      expect(store.inboxState).toBe('error');
      await store.refreshInbox();
      expect(store.inboxState).toBe('loaded');
      expect(store.totalCount).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('đổi video xoá quyền duyệt cũ ngay, kể cả khi quay lại cùng ID', async () => {
    const store = useReviewStore();
    const old = Promise.withResolvers<unknown>();
    api.getVideoDetail.mockResolvedValueOnce(detail('a', 'v1')).mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(detail('b', 'v2')).mockResolvedValueOnce(detail('a', 'v3'));
    await store.selectVideo('a');
    expect(store.canApprove).toBe(true);
    const refresh = store.loadDetail();
    const next = store.selectVideo('b');
    expect(store.canApprove).toBe(false);
    await next;
    await store.selectVideo('a');
    old.resolve(detail('a', 'v1'));
    await refresh;
    expect(store.detail?.version?.id).toBe('v3');
  });

  it('phản hồi cũ không tắt chỉ báo tải hay mở lại lịch sử đã đóng', async () => {
    const store = useReviewStore();
    store.selectedId = 'a';
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    api.getVersionDetail.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const a = store.loadVersionDetail('v1');
    const b = store.loadVersionDetail('v2');
    first.resolve({ version: { id: 'v1' } });
    await a;
    expect(store.loadingVersionDetail).toBe(true);
    expect(store.versionDetail).toBeNull();
    store.clearVersionDetail();
    second.resolve({ version: { id: 'v2' } });
    await b;
    expect(store.loadingVersionDetail).toBe(false);
    expect(store.versionDetail).toBeNull();
  });

  it('bỏ tick khi phiên bản đã chọn thay đổi, giữ tick nếu chỉ tải lại', async () => {
    const store = useReviewStore();
    let version = 'v1';
    api.getVideos.mockImplementation(async ({ status }) => ({
      items: status === 'pending_review' ? [detail('a', version).video] : [],
    }));
    await store.refreshInbox();
    store.toggleForApproval('a');
    await store.refreshInbox();
    expect(store.selectedForApproval).toEqual(['a']);
    version = 'v2';
    await store.refreshInbox();
    await store.approveSelected();
    expect(store.selectedForApproval).toEqual([]);
    expect(api.submitReview).not.toHaveBeenCalled();
  });

  it('chặn duyệt hàng loạt khi đang gửi quyết định, mở lại sau lỗi', async () => {
    const store = useReviewStore();
    api.getVideoDetail.mockResolvedValue(detail('a', 'v1'));
    await store.selectVideo('a');
    api.getVideos.mockImplementation(async ({ status }) => ({
      items: status === 'pending_review' ? [detail('a', 'v1').video] : [],
    }));
    await store.refreshInbox();
    store.toggleForApproval('a');
    const pending = Promise.withResolvers<void>();
    api.submitReview.mockReturnValue(pending.promise);
    const decision = store.submitDecision('approve');
    expect(store.busy).toBe(true);
    await store.approveSelected();
    expect(api.submitReview).toHaveBeenCalledTimes(1);
    pending.reject(new Error('offline'));
    expect(await decision).toBe(false);
    expect(store.busy).toBe(false);
    expect(store.canApprove).toBe(true);
  });

  it('hiện kết quả lưu trong preview của video được chỉnh sửa', async () => {
    const store = useReviewStore();
    const edit = { textLayers: [], audioTracks: [], outputSize: '9:16' as const };
    api.getVideoDetail.mockResolvedValueOnce(detail('a', 'v1')).mockResolvedValueOnce(detail('a', 'v2'))
      .mockResolvedValueOnce(detail('b', 'v3'));
    await store.selectVideo('a');

    api.updateEdit.mockRejectedValueOnce(new Error('Không lưu được')).mockResolvedValueOnce({ versionId: 'v2' });
    expect(await store.saveEdit(edit)).toBe(false);
    expect(api.updateEdit).toHaveBeenCalledWith('a', { versionId: 'v1', edit }, { silent: true });
    expect(store.previewFeedback).toMatchObject({ type: 'error', text: 'Không lưu được' });
    expect(await store.saveEdit(edit)).toBe(true);
    expect(store.previewFeedback).toMatchObject({ type: 'success' });

    await store.selectVideo('b');
    expect(store.previewFeedback).toBeNull();
  });
});
