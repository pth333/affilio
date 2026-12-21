import { describe, expect, it } from 'vitest';
import { mergeNarrations } from '#src/script/index.ts';
import { applyScriptRevision } from '#src/script/revision.ts';
import { validSpec } from '#src/test/fixtures.ts';
import type { TemplateContent } from '#src/template/index.ts';
import { assembleSpec } from '#src/video/draft.ts';

describe('chỉnh kịch bản nhiều lượt', () => {
  it('sửa tiếp trên bản mới, giữ lời thoại và ảnh ở các cảnh khác', () => {
    const source = validSpec();
    const first = applyScriptRevision(source, JSON.stringify({ changes: [{ id: 's2', narration: 'Tuyết rơi rồi!' }] }));
    if (!first.ok) throw new Error(first.errors.join());
    const next = applyScriptRevision(first.value, JSON.stringify({
      changes: [{ id: 'new', narration: 'Mở cửa ra xem!', prompt: 'snowy garden' }],
      order: ['s2', 'new', 's1'],
    }));
    if (!next.ok) throw new Error(next.errors.join());
    expect(next.value.scenes[0]?.narration).toBe('Tuyết rơi rồi!');
    expect(next.value.scenes[0]?.visual).toEqual(source.scenes[1]?.visual);
    expect(next.value.scenes[1]?.role).toBe('story');
    expect(next.value.scenes[2]?.narration).toBe(source.scenes[0]?.narration);
  });

  it('từ chối phản hồi sai mã cảnh, trùng cảnh hoặc không thay đổi', () => {
    for (const patch of [{ changes: [{ id: 's99', narration: 'Sai' }] }, { changes: [], order: ['s1', 's1'] }, { changes: [] }]) {
      expect(() => applyScriptRevision(validSpec(), JSON.stringify(patch))).toThrow();
    }
  });
});

describe('assembleSpec (kịch bản tự viết)', () => {
  const base = { productId: 'prd_1', voice: { provider: 'stub', name: 'vi' } };
  const scenes = [
    { role: 'hook', narration: '  Bạn đã thử bình giữ nhiệt này chưa?  ' },
    { role: 'demo', narration: 'Đổ đá từ sáng tới tối vẫn còn.' },
    { role: 'cta', narration: 'Link mua ở dưới video nhé.' },
  ] as const;

  it('cảnh không có prompt dùng ảnh sản phẩm xoay vòng, lời thoại được trim', () => {
    const r = assembleSpec({ ...base, productImageIds: ['ast_1', 'ast_2'], scenes });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => [s.role, s.visual.type, s.visual.asset_id])).toEqual([
      ['hook', 'image', 'ast_1'],
      ['demo', 'image', 'ast_2'],
      ['cta', 'image', 'ast_1'],
    ]);
    expect(r.value.scenes[0]?.narration).toBe('Bạn đã thử bình giữ nhiệt này chưa?');
  });

  it('sản phẩm chưa có ảnh: bỏ cảnh demo, cảnh khác dùng ảnh AI', () => {
    const r = assembleSpec({ ...base, productImageIds: [], scenes });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => [s.id, s.role, s.visual.type])).toEqual([
      ['s1', 'hook', 'ai_image'],
      ['s2', 'cta', 'ai_image'],
    ]);
  });

  it('lời thoại rỗng thì spec không hợp lệ', () => {
    const r = assembleSpec({ ...base, productImageIds: ['ast_1'], scenes: [{ role: 'hook', narration: '   ' }] });
    expect(r.ok).toBe(false);
  });

  it('hiệu ứng lấy theo template: cảnh khai báo riêng trước, còn lại theo mặc định template', () => {
    const templateContent: TemplateContent = {
      scenes: [
        { role: 'hook', motion: 'zoom_in' },
        { role: 'demo', motion: 'static' },
        { role: 'cta' },
      ],
      tone: 'thân thiện',
      voice: { provider: 'stub', name: 'vi' },
      maxSentencesPerScene: 2,
      motion: 'pan_left',
    };
    const r = assembleSpec({ ...base, productImageIds: ['ast_1'], templateContent, scenes });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => s.visual.motion)).toEqual(['zoom_in', 'static', 'pan_left']);
  });

  it('không có template thì không tự gán hiệu ứng', () => {
    const r = assembleSpec({ ...base, productImageIds: ['ast_1'], scenes });
    if (!r.ok) throw new Error(r.errors.join('; '));
    expect(r.value.scenes.map((s) => s.visual.motion)).toEqual(['static', 'static', 'static']);
  });
});

describe('mergeNarrations (sửa kịch bản)', () => {
  it('chỉ đổi lời thoại cảnh bị sửa, khóa user_edit, giữ nguyên hình ảnh', () => {
    const spec = validSpec();
    const narrations = spec.scenes.map((s) => s.narration);
    narrations[1] = '  Lời thoại mới cho cảnh demo.  ';
    const r = mergeNarrations(spec, narrations);
    if (!r.ok) throw new Error(r.message);
    expect(r.spec.scenes[1]?.narration).toBe('Lời thoại mới cho cảnh demo.');
    expect(r.spec.scenes[1]?.lock).toBe('user_edit');
    expect(r.spec.scenes[1]?.visual).toEqual(spec.scenes[1]?.visual);
    expect(r.spec.scenes[0]).toEqual(spec.scenes[0]);
    expect(r.spec.scenes[2]).toEqual(spec.scenes[2]);
  });

  it('lệch số cảnh hoặc lời thoại rỗng thì báo lỗi', () => {
    const spec = validSpec();
    expect(mergeNarrations(spec, ['một cảnh']).ok).toBe(false);
    expect(mergeNarrations(spec, spec.scenes.map(() => ' ')).ok).toBe(false);
  });
});
