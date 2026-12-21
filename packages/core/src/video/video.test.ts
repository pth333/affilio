import { describe, expect, it } from 'vitest';
import { VIDEO_STATUSES } from '#src/db/schema.ts';
import type { TemplateContent } from '#src/template/index.ts';
import { buildDraftSpec, extractJson } from '#src/video/draft.ts';
import { canFinalRender, canTransition, versionContentHash, VIDEO_TRANSITIONS } from '#src/video/index.ts';

describe('máy trạng thái video', () => {
  it('khai báo đủ mọi trạng thái và chỉ trỏ tới trạng thái có thật', () => {
    expect(Object.keys(VIDEO_TRANSITIONS).sort()).toEqual([...VIDEO_STATUSES].sort());
    for (const targets of Object.values(VIDEO_TRANSITIONS)) {
      for (const t of targets) expect(VIDEO_STATUSES).toContain(t);
    }
  });

  it('không render khi chưa duyệt; published là trạng thái cuối', () => {
    expect(canTransition('pending_review', 'rendering')).toBe(false);
    expect(canTransition('approved', 'rendering')).toBe(true);
    expect(VIDEO_TRANSITIONS.published).toHaveLength(0);
  });

  it('canFinalRender chỉ đúng khi bản đã duyệt là bản hiện tại', () => {
    expect(canFinalRender({ status: 'approved', approvedVersionId: 'v1', currentVersionId: 'v1' })).toBe(true);
    expect(canFinalRender({ status: 'approved', approvedVersionId: 'v1', currentVersionId: 'v2' })).toBe(false);
    expect(canFinalRender({ status: 'pending_review', approvedVersionId: 'v1', currentVersionId: 'v1' })).toBe(false);
    expect(canFinalRender({ status: 'approved', approvedVersionId: null, currentVersionId: null })).toBe(false);
  });
});

describe('buildDraftSpec', () => {
  const script = {
    scenes: [
      { role: 'hook', narration: 'Mùa hè nóng quá, nước đá tan nhanh phải không?', prompt: 'sweaty person summer' },
      { role: 'demo', narration: 'Bình này giữ đá cả ngày, mình test thật luôn nè.', prompt: null },
      { role: 'lạ', narration: 'Thép không gỉ, nhẹ, bỏ túi xách vừa khít.', prompt: null },
      { role: 'cta', narration: 'Bấm link dưới video để mua với giá tốt nhé.', prompt: 'call to action banner' },
    ],
  };
  const llmText = `Đây là kịch bản:\n\`\`\`json\n${JSON.stringify(script)}\n\`\`\``;
  const base = { llmText, productId: 'prd_1', voice: { provider: 'stub', name: 'vi' } };

  it.each([1, 3, 8, 20])('giữ %i cảnh tự do, không bắt buộc vai trò hay CTA', (count) => {
    const scenes = Array.from({ length: count }, (_, index) => ({
      title: `Dấu chân ${index}`, description: 'Tuyết rơi', narration: 'Ai vừa đi qua đây?', prompt: 'snow',
    }));
    const result = buildDraftSpec({ ...base, story: true, productImageIds: [], llmText: JSON.stringify({ scenes }) });
    if (!result.ok) throw new Error(result.errors.join('; '));
    expect(result.value.scenes).toHaveLength(count);
    expect(result.value.scenes.map(({ title }) => title)).toEqual(scenes.map(({ title }) => title));
    expect(result.value.scenes.every((scene) => scene.role === 'story' && scene.description === 'Tuyết rơi')).toBe(true);
  });

  it('từ chối cảnh truyện thiếu mô tả ảnh', () => {
    const llmText = JSON.stringify({ scenes: [{ narration: 'Đêm Giáng sinh', prompt: ' ' }] });
    expect(buildDraftSpec({ ...base, llmText, story: true, productImageIds: [] }).ok).toBe(false);
  });

  it('dùng ảnh thật xoay vòng cho cảnh demo/không prompt, ảnh AI cho cảnh có prompt', () => {
    const r = buildDraftSpec({ ...base, productImageIds: ['ast_1', 'ast_2'] });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => [s.role, s.visual.type, s.visual.asset_id])).toEqual([
      ['hook', 'ai_image', null],
      ['demo', 'image', 'ast_1'],
      ['benefit', 'image', 'ast_2'],
      ['cta', 'ai_image', null],
    ]);
  });

  it('không có ảnh sản phẩm thì bỏ cảnh demo/proof', () => {
    const r = buildDraftSpec({ ...base, productImageIds: [] });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => s.role)).toEqual(['hook', 'benefit', 'cta']);
    expect(r.value.scenes.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('lưu duration ước tính cho từng cảnh (không để null)', () => {
    const r = buildDraftSpec({ ...base, productImageIds: [] });
    if (!r.ok) throw new Error(r.errors.join('; '));
    for (const scene of r.value.scenes) {
      expect(typeof scene.duration).toBe('number');
      expect(scene.duration).toBeGreaterThanOrEqual(1.5);
      expect(scene.duration).toBeLessThanOrEqual(30);
    }
  });

  it('LLM trả rác thì báo lỗi, không ném', () => {
    expect(buildDraftSpec({ ...base, llmText: 'xin lỗi tôi không làm được', productImageIds: [] }).ok).toBe(false);
    expect(buildDraftSpec({ ...base, llmText: '{"scenes": []}', productImageIds: [] }).ok).toBe(false);
    expect(() => extractJson('không có json')).toThrow();
  });

  it('JSON bị cắt cụt ở cuối (hết token) vẫn đọc được nếu đứt ngoài chuỗi', () => {
    const json = '{"scenes":[{"role":"hook","narration":"câu mở"}]}';
    // mất `]}` ở cuối: vẫn còn `}` bên trong nên phải vá ngoặc, không được cắt ở `}` cuối.
    expect(extractJson(json.slice(0, -2))).toEqual({ scenes: [{ role: 'hook', narration: 'câu mở' }] });
    // đuôi phẩy treo trước khi đóng ngoặc
    expect(extractJson('{"scenes":[{"role":"hook"}],')).toEqual({ scenes: [{ role: 'hook' }] });
  });

  it('JSON bị cắt giữa chuỗi thì báo lỗi rõ ràng, không lưu chữ cụt', () => {
    expect(() => extractJson('{"scenes":[{"role":"hook","narration":"câu mở bị cắt')).toThrow(/JSON/);
  });

  it('hiệu ứng mỗi cảnh lấy từ template, không tự gán vòng lặp', () => {
    const templateContent: TemplateContent = {
      scenes: [
        { role: 'hook', motion: 'zoom_out' },
        { role: 'demo', motion: 'static' },
        { role: 'benefit' },
        { role: 'cta' },
      ],
      tone: 'thân thiện',
      voice: { provider: 'stub', name: 'vi' },
      maxSentencesPerScene: 2,
      motion: 'zoom_in',
    };
    const r = buildDraftSpec({ ...base, productImageIds: ['ast_1', 'ast_2'], templateContent });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => s.visual.motion)).toEqual(['zoom_out', 'static', 'zoom_in', 'zoom_in']);
  });
});

describe('versionContentHash', () => {
  it('bỏ qua lock và duration dẫn xuất để nhận ra nội dung quay lại bản cũ', () => {
    const draft = buildDraftSpec({
      llmText: '{"scenes":[{"role":"hook","narration":"câu mở đầu"}]}',
      productId: 'prd_1',
      voice: { provider: 'stub', name: 'vi' },
      productImageIds: ['ast_1'],
    });
    if (!draft.ok) throw new Error(draft.errors.join('; '));
    const spec = draft.value;
    const reverted = structuredClone(spec);
    const first = reverted.scenes[0];
    if (!first) throw new Error('thiếu cảnh');
    first.lock = 'user_edit';
    first.duration = 99;
    expect(versionContentHash(reverted)).toBe(versionContentHash(spec));

    const changedNarration = structuredClone(spec);
    changedNarration.scenes[0]!.narration = 'lời thoại khác';
    expect(versionContentHash(changedNarration)).not.toBe(versionContentHash(spec));

    const changedImage = structuredClone(spec);
    changedImage.scenes[0]!.visual = { ...changedImage.scenes[0]!.visual, asset_id: 'asset_khac' };
    expect(versionContentHash(changedImage)).not.toBe(versionContentHash(spec));
  });
});
