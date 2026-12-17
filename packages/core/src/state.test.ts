import { describe, expect, it } from 'vitest';
import {
  BUSY_STATUSES, DECISION_STATUS, PUBLICATION_EVENTS, PUBLISHABLE_VIDEO_STATUSES, RESTORABLE_VIDEO_STATUSES,
  REVIEW_DECISIONS, SCRIPT_STATUSES, VIDEO_STATUSES, canPublishToChannel, canReviewVideo, canRunFinalRender,
  canTransition, canTransitionScript, canUseScript, draftOutcome,
} from '#src/state.ts';

describe('quy tắc trạng thái dùng chung', () => {
  it('chỉ duyệt lại video lỗi còn phiên bản, không từ chối hoặc yêu cầu sửa lại', () => {
    for (const status of VIDEO_STATUSES) {
      for (const decision of REVIEW_DECISIONS) {
        expect(canReviewVideo(status, decision, null)).toBe(false);
        const allowed = canReviewVideo(status, decision, 'v1');
        expect(allowed).toBe(status === 'pending_review' || (status === 'failed' && decision === 'approve'));
        if (allowed) expect(canTransition(status, DECISION_STATUS[decision])).toBe(true);
      }
    }
  });

  it('khôi phục quay về chờ duyệt và preview của phiên bản đang duyệt có thể thất bại', () => {
    for (const status of RESTORABLE_VIDEO_STATUSES) {
      expect(BUSY_STATUSES).not.toContain(status);
      expect(canTransition(status, 'pending_review')).toBe(true);
    }
    expect(new Set(VIDEO_STATUSES.filter((status) => canTransition(status, 'failed'))))
      .toEqual(new Set([...BUSY_STATUSES, 'pending_review']));
  });

  it('quyết định dựng preview nhất quán với trạng thái đã lưu kể cả khi luật thay đổi', () => {
    expect(draftOutcome(true, false)).toEqual({ status: 'previewing', preview: true });
    expect(draftOutcome(false, false)).toEqual({ status: 'rejected_auto', preview: false });
    for (const confirmed of [true, false]) {
      expect(draftOutcome(confirmed, true)).toEqual({ status: 'previewing', preview: true });
    }
  });

  it('tác vụ render đầu tiên và retry phải khớp bản hiện tại và bản đã duyệt', () => {
    for (const status of VIDEO_STATUSES) {
      const video = { status, currentVersionId: 'v2', approvedVersionId: 'v2' };
      expect(canRunFinalRender(video, 'v2')).toBe(status === 'approved' || status === 'rendering');
      expect(canRunFinalRender(video, 'v1')).toBe(false);
      expect(canRunFinalRender({ ...video, approvedVersionId: 'v1' }, 'v2')).toBe(false);
    }
  });

  it('kịch bản viết tay có thể tạo ở ready, AI viết xong mới dùng, đã lưu trữ thì dừng', () => {
    for (const status of SCRIPT_STATUSES) {
      expect(canUseScript(status, null)).toBe(false);
      expect(canUseScript(status, 'v1')).toBe(status === 'ready');
      for (const target of SCRIPT_STATUSES) {
        const allowed = status === 'writing'
          ? target === 'ready' || target === 'failed'
          : status !== 'archived' && (target === 'writing' || target === 'archived');
        expect(canTransitionScript(status, target)).toBe(allowed);
      }
    }
  });

  it('cho đăng nhiều kênh, chỉ dùng kênh đang kết nối và chưa lưu trữ', () => {
    expect(PUBLISHABLE_VIDEO_STATUSES).toEqual(['ready', 'published']);
    expect(canPublishToChannel({ status: 'connected', archivedAt: null })).toBe(true);
    expect(canPublishToChannel({ status: 'connected', archivedAt: new Date() })).toBe(false);
    expect(canPublishToChannel({ status: 'expired', archivedAt: null })).toBe(false);
    expect(canPublishToChannel({ status: 'disabled', archivedAt: null })).toBe(false);
  });

  it('cho phép retry và xác nhận tay, kết quả worker muộn không thể ghi đè bài đã đăng', () => {
    const { claim, complete, confirm, fail, reject, uncertain } = PUBLICATION_EVENTS;
    expect(claim.from).toContain(fail.to);
    expect(claim.from).not.toContain(claim.to);
    expect(claim.from).not.toContain(uncertain.to);
    expect(fail.from).not.toContain(claim.to);
    expect(complete.from).toContain(claim.to);
    expect(complete.from).toContain(uncertain.to);
    expect(reject.from).toContain(uncertain.to);
    expect(confirm.from).toContain('queued');
    expect(confirm.from).toContain('published');
    for (const worker of [claim, complete, fail, reject, uncertain]) expect(worker.from).not.toContain('published');
  });
});
