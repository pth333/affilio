import { describe, expect, it } from 'vitest';
import { resolveVoiceForProvider, voiceGenderOf, voiceOption, voiceSignature, voicesForProvider } from '#src/voice/index.ts';

describe('voiceSignature', () => {
  it('ổn định với cùng lựa chọn và đổi khi name/language/rate/provider khác', () => {
    const base = { provider: 'edge', name: 'vi-VN-HoaiMyNeural', language: 'vi-VN', rate: 1 };
    expect(voiceSignature(base)).toBe(voiceSignature({ ...base }));
    expect(voiceSignature(base)).not.toBe(voiceSignature({ ...base, name: 'vi-VN-NamMinhNeural' }));
    expect(voiceSignature(base)).not.toBe(voiceSignature({ ...base, language: 'en-US' }));
    expect(voiceSignature(base)).not.toBe(voiceSignature({ ...base, rate: 1.2 }));
    expect(voiceSignature(base)).not.toBe(voiceSignature({ ...base, provider: 'google-cloud' }));
  });

  it('coi language/rate thiếu là mặc định (null/1) để so sánh không bị lệch', () => {
    expect(voiceSignature({ provider: 'edge', name: 'vi-VN-HoaiMyNeural' })).toBe(
      voiceSignature({ provider: 'edge', name: 'vi-VN-HoaiMyNeural', language: undefined, rate: 1 }),
    );
  });
});

describe('danh mục giọng đọc', () => {
  it('có giọng cho cả google-cloud và edge, tiếng Việt', () => {
    const cloud = voicesForProvider('google-cloud');
    const edge = voicesForProvider('edge');
    expect(cloud.length).toBeGreaterThan(0);
    expect(edge.length).toBeGreaterThan(0);
    expect(cloud.every((voice) => voice.language === 'vi-VN')).toBe(true);
    expect(voiceOption('vi-VN-Neural2-A')?.gender).toBe('female');
  });

  it('suy giới tính từ tên giọng (catalog, tên Edge cũ, chuỗi nam)', () => {
    expect(voiceGenderOf('vi-VN-Neural2-D')).toBe('male');
    expect(voiceGenderOf('vi-VN-HoaiMyNeural')).toBe('female');
    expect(voiceGenderOf('namminh')).toBe('male');
    expect(voiceGenderOf('giọng-lạ')).toBeUndefined();
  });
});

describe('resolveVoiceForProvider', () => {
  it('giọng cùng provider thì dùng nguyên, giữ language trong spec', () => {
    expect(resolveVoiceForProvider('google-cloud', { name: 'vi-VN-Wavenet-A', language: 'vi-VN' })).toEqual({
      name: 'vi-VN-Wavenet-A',
      language: 'vi-VN',
    });
  });

  it('đổi provider thì map theo giới tính (NamMinh ↔ Neural2-D)', () => {
    expect(resolveVoiceForProvider('google-cloud', { name: 'vi-VN-NamMinhNeural' }).name).toBe('vi-VN-Neural2-D');
    expect(resolveVoiceForProvider('edge', { name: 'vi-VN-Neural2-A' }).name).toBe('vi-VN-HoaiMyNeural');
  });

  it('giọng lạ hoặc provider đặc biệt thì giữ tên gốc, language fallback vi-VN', () => {
    expect(resolveVoiceForProvider('google-cloud', { name: 'vi-VN-Custom-X' })).toEqual({
      name: 'vi-VN-Custom-X',
      language: 'vi-VN',
    });
    expect(resolveVoiceForProvider('google', { name: 'vi-VN-Neural2-D', language: 'vi-VN' }).name).toBe('vi-VN-Neural2-D');
  });
});
