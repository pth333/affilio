import { describe, expect, it } from 'vitest';
import { createTts, splitForTts } from '#src/providers/tts.ts';
import { EDGE_VI_VOICES, rateToPercent, resolveEdgeVoice } from '#src/providers/tts-edge.ts';
import { clampSpeakingRate, resolveGoogleVoice } from '#src/providers/tts-google-cloud.ts';

describe('resolveGoogleVoice', () => {
  it('map tên Edge trong template sang giọng Cloud nữ/nam', () => {
    expect(resolveGoogleVoice('vi-VN-HoaiMyNeural')).toBe('vi-VN-Neural2-A');
    expect(resolveGoogleVoice('vi-VN-NamMinhNeural')).toBe('vi-VN-Neural2-D');
  });

  it('cho phép override giọng Cloud qua cấu hình', () => {
    expect(resolveGoogleVoice('vi-VN-HoaiMyNeural', { female: 'vi-VN-Wavenet-A' })).toBe('vi-VN-Wavenet-A');
    expect(resolveGoogleVoice('vi-VN-NamMinhNeural', { male: 'vi-VN-Wavenet-D' })).toBe('vi-VN-Wavenet-D');
  });

  it('nhận thẳng tên Cloud hợp lệ, tên lạ thì rơi về giọng nữ', () => {
    expect(resolveGoogleVoice('vi-VN-Wavenet-A')).toBe('vi-VN-Wavenet-A');
    expect(resolveGoogleVoice('vi-VN-Neural2-D')).toBe('vi-VN-Neural2-D');
    expect(resolveGoogleVoice('giọng-lạ')).toBe('vi-VN-Neural2-A');
    expect(resolveGoogleVoice(undefined)).toBe('vi-VN-Neural2-A');
  });
});

describe('clampSpeakingRate', () => {
  it('kẹp trong 0.25–4 và chịu số hỏng', () => {
    expect(clampSpeakingRate(1)).toBe(1);
    expect(clampSpeakingRate(1.5)).toBe(1.5);
    expect(clampSpeakingRate(0.1)).toBe(0.25);
    expect(clampSpeakingRate(9)).toBe(4);
    expect(clampSpeakingRate(Number.NaN)).toBe(1);
  });
});

describe('createTts với Google Cloud', () => {
  it('google-cloud thiếu cấu hình thì báo lỗi rõ', () => {
    expect(() => createTts({ mode: 'google-cloud' })).toThrow(/GOOGLE_TTS/);
  });

  it('có API key thì provider là google-cloud', () => {
    expect(createTts({ mode: 'google-cloud', googleCloud: { apiKey: 'key' } }).provider).toBe('google-cloud');
  });

  it('auto + có cấu hình Cloud thì ưu tiên Cloud hơn Edge', () => {
    expect(createTts({ googleCloud: { apiKey: 'key' } }).provider).toBe('google-cloud');
    expect(createTts().provider).toBe('edge');
  });
});

describe('resolveEdgeVoice', () => {
  it('nhận đúng short name template đang lưu', () => {
    expect(resolveEdgeVoice('vi-VN-HoaiMyNeural')).toBe('vi-VN-HoaiMyNeural');
    expect(resolveEdgeVoice('vi-VN-NamMinhNeural')).toBe('vi-VN-NamMinhNeural');
  });

  it('nhận tên ngắn/không dấu để dữ liệu cũ vẫn chạy', () => {
    expect(resolveEdgeVoice('namminh')).toBe('vi-VN-NamMinhNeural');
    expect(resolveEdgeVoice('Nam')).toBe('vi-VN-NamMinhNeural');
    expect(resolveEdgeVoice('hoaimy')).toBe('vi-VN-HoaiMyNeural');
    expect(resolveEdgeVoice('nữ')).toBe('vi-VN-HoaiMyNeural');
  });

  it('rỗng hoặc lạ thì rơi về giọng nữ mặc định thay vì lỗi', () => {
    expect(resolveEdgeVoice(undefined)).toBe('vi-VN-HoaiMyNeural');
    expect(resolveEdgeVoice('  ')).toBe('vi-VN-HoaiMyNeural');
    expect(resolveEdgeVoice('giọng-la')).toBe('vi-VN-HoaiMyNeural');
  });

  it('mọi giọng khai báo đều có nhãn tiếng Việt', () => {
    for (const [name, label] of Object.entries(EDGE_VI_VOICES)) {
      expect(name).toMatch(/^vi-VN-.+Neural$/);
      expect(label.length).toBeGreaterThan(0);
    }
  });
});

describe('rateToPercent', () => {
  it('quy đổi tốc độ đọc sang phần trăm SSML', () => {
    expect(rateToPercent(1)).toBe('+0%');
    expect(rateToPercent(1.2)).toBe('+20%');
    expect(rateToPercent(0.8)).toBe('-20%');
  });

  it('kẹp trong khoảng 0.5–2 và chịu được số hỏng', () => {
    expect(rateToPercent(0.1)).toBe('-50%');
    expect(rateToPercent(3)).toBe('+100%');
    expect(rateToPercent(Number.NaN)).toBe('+0%');
  });
});

describe('createTts', () => {
  it('chọn provider theo cấu hình, mặc định ưu tiên Edge (đa giọng)', () => {
    expect(createTts({ mode: 'stub' }).provider).toBe('stub');
    expect(createTts({ mode: 'google' }).provider).toBe('google');
    expect(createTts({ mode: 'edge' }).provider).toBe('edge');
    expect(createTts().provider).toBe('edge');
  });
});

describe('splitForTts', () => {
  it('câu ngắn giữ nguyên, câu dài cắt theo dấu câu rồi ghép', () => {
    expect(splitForTts('Xin chào.')).toEqual(['Xin chào.']);
    const long = `${'Đây là một câu khá dài để thử cắt. '.repeat(8)}Kết thúc.`;
    const chunks = splitForTts(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join(' ').replace(/\s+/g, ' ')).toBe(long.replace(/\s+/g, ' '));
    expect(chunks.every((chunk) => chunk.length <= 180)).toBe(true);
  });
});
