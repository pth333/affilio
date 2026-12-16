import { describe, expect, it } from 'vitest';
import { validSpec } from '#src/test/fixtures.ts';
import { aiImageSize } from '#src/render/images.ts';
import { buildColorSceneArgs, buildImageSceneArgs, buildRecordedNarrationArgs, buildVideoSceneArgs, clipSceneDuration, imageKey, motionFilter, recordedSceneDurations, RENDER_PRESETS, renderPreset, renderSpecHash, sceneHash } from '#src/render/index.ts';

describe('render với bản thu lời thoại', () => {
  it.each([25, 30])('chia cảnh theo tỷ lệ và giữ đủ thời lượng bản thu ở %i fps', (fps) => {
    const total = 7.123;
    const durations = recordedSceneDurations([2, 4, 6], total, fps);
    const frames = durations.map((seconds) => Math.round(seconds * fps));
    expect(frames.reduce((sum, count) => sum + count, 0)).toBe(Math.ceil(total * fps));
    expect(frames[0]).toBeLessThan(frames[1] ?? 0);
    expect(frames[1]).toBeLessThan(frames[2] ?? 0);
    expect(recordedSceneDurations([1, 3, 2, 1, 1, 2], 1, fps).every((seconds) => seconds >= 0.2)).toBe(true);
  });

  it('giữ hình đã dựng và chỉ lấy tiếng từ bản thu', () => {
    const args = buildRecordedNarrationArgs({ input: 'video.mp4', narration: 'voice.m4a', output: 'out.mp4' });
    const streams = args.flatMap((arg, index) => arg === '-map' ? [args[index + 1]] : []);
    expect(streams).toEqual(['0:v:0', '1:a:0']);
    expect(args.slice(args.indexOf('-c:v'), args.indexOf('-c:v') + 2)).toEqual(['-c:v', 'copy']);
  });
});

describe('renderPreset theo tỉ lệ xuất', () => {
  it('đổi kích thước theo tỉ lệ, giữ nguyên codec/fps/crf', () => {
    expect(renderPreset('preview', '9:16')).toMatchObject({ width: 540, height: 960, fps: 25, crf: 30 });
    expect(renderPreset('preview', '16:9')).toMatchObject({ width: 960, height: 540 });
    expect(renderPreset('preview', '1:1')).toMatchObject({ width: 540, height: 540 });
    expect(renderPreset('final', '4:5')).toMatchObject({ width: 1080, height: 1350, fps: 30, crf: 20 });
  });

  it('kích thước luôn chẵn (libx264 yêu cầu)', () => {
    for (const size of ['9:16', '16:9', '1:1', '4:5'] as const) {
      for (const name of ['preview', 'final'] as const) {
        const preset = renderPreset(name, size);
        expect(preset.width % 2).toBe(0);
        expect(preset.height % 2).toBe(0);
      }
    }
  });
});

describe('aiImageSize theo tỉ lệ xuất', () => {
  it('ảnh yêu cầu bám theo khung xuất, giữ steps', () => {
    expect(aiImageSize('9:16')).toMatchObject({ width: 768, height: 1344, steps: 4 });
    expect(aiImageSize('16:9')).toMatchObject({ width: 1344, height: 768 });
    expect(aiImageSize('1:1')).toMatchObject({ width: 1024, height: 1024 });
    expect(aiImageSize('4:5')).toMatchObject({ width: 1024, height: 1280 });
  });

  it('kích thước là bội số của 8 (yêu cầu của model ảnh)', () => {
    for (const size of ['9:16', '16:9', '1:1', '4:5'] as const) {
      const { width, height } = aiImageSize(size);
      expect(width % 8).toBe(0);
      expect(height % 8).toBe(0);
    }
  });
});

describe('chọn cover hay blur-pad theo kích thước ảnh', () => {
  const preset = renderPreset('preview', '9:16');
  const base = { image: 'a.jpg', output: 'o.mp4', durationSec: 3, motion: 'zoom_in' as const, preset };

  it('ảnh lệch tỉ lệ (vuông) dùng filter_complex có blur + map [v]', () => {
    const args = buildImageSceneArgs({ ...base, sourceSize: { width: 1024, height: 1024 } });
    expect(args).toContain('-filter_complex');
    expect(args.join(' ')).toContain('gblur');
    expect(args).toContain('[v]');
    expect(args).not.toContain('-vf');
  });

  it('ảnh lệch tỉ lệ + có audio thì map thêm track tiếng', () => {
    const args = buildImageSceneArgs({ ...base, audio: 'a.mp3', sourceSize: { width: 1024, height: 1024 } });
    expect(args.join(' ')).toContain('-map 1:a');
  });

  it('ảnh đúng tỉ lệ khung thì vẫn cover bằng -vf', () => {
    const args = buildImageSceneArgs({ ...base, sourceSize: { width: 768, height: 1344 } });
    expect(args).toContain('-vf');
    expect(args.join(' ')).not.toContain('gblur');
  });

  it('không biết kích thước thì giữ hành vi cũ (cover)', () => {
    const args = buildImageSceneArgs({ ...base, motion: 'static' });
    expect(args).toContain('-vf');
  });

  it('khai báo framerate cho ảnh tĩnh để số frame khớp preset', () => {
    const args = buildImageSceneArgs({ ...base });
    expect(args).toContain('-framerate');
    expect(args[args.indexOf('-framerate') + 1]).toBe('25');
  });
});

describe('canvas phóng to trước zoompan (chống giật)', () => {
  it('preview dùng canvas 4×, final 3×', () => {
    const preview = buildImageSceneArgs({
      image: 'a.jpg',
      output: 'o.mp4',
      durationSec: 3,
      motion: 'zoom_in',
      preset: renderPreset('preview', '9:16'),
      sourceSize: { width: 768, height: 1344 },
    });
    expect(preview.join(' ')).toContain('scale=2160:3840');

    const final = buildImageSceneArgs({
      image: 'a.jpg',
      output: 'o.mp4',
      durationSec: 3,
      motion: 'zoom_in',
      preset: renderPreset('final', '9:16'),
      sourceSize: { width: 1080, height: 1920 },
    });
    expect(final.join(' ')).toContain('scale=3240:5760');
  });
});

describe('thời lượng cảnh clip', () => {
  it('clip dài hơn thời lượng phân cảnh thì cắt theo phân cảnh', () => {
    expect(clipSceneDuration(8, 56)).toBe(8);
  });

  it('clip ngắn hơn thì giữ nguyên clip (không loop tiếng)', () => {
    expect(clipSceneDuration(8, 3)).toBe(3);
  });

  it('luôn tối thiểu 0.5 giây', () => {
    expect(clipSceneDuration(0.1, 5)).toBe(0.5);
  });
});

describe('cảnh dựng từ clip (ghép video)', () => {
  const preset = renderPreset('preview', '9:16');
  const base = { clip: 'clip.mp4', output: 'o.mp4', durationSec: 4.2, preset };

  it('giữ tiếng của clip: map 0:a:0, không chèn track im lặng', () => {
    const args = buildVideoSceneArgs({ ...base, hasAudio: true });
    expect(args).toContain('-map');
    expect(args.join(' ')).toContain('0:a:0');
    expect(args.join(' ')).not.toContain('anullsrc');
  });

  it('clip không tiếng: chèn anullsrc và map track im lặng để concat đồng nhất', () => {
    const args = buildVideoSceneArgs({ ...base, hasAudio: false });
    expect(args.join(' ')).toContain('anullsrc=channel_layout=stereo:sample_rate=48000');
    expect(args.join(' ')).toContain('1:a:0');
  });

  it('chuẩn hoá khung/fps/codec theo preset và cắt đúng độ dài', () => {
    const args = buildVideoSceneArgs({ ...base, hasAudio: true });
    expect(args.join(' ')).toContain('scale=540:960');
    expect(args.join(' ')).toContain('fps=25');
    expect(args).toContain('4.200');
    expect(args.join(' ')).toContain('libx264');
    expect(args.join(' ')).toContain('aac');
  });
});

describe('audio mọi cảnh phải giống nhau để concat -c copy không hỏng tiếng', () => {
  const preset = renderPreset('preview', '9:16');
  const base = { image: 'a.jpg', output: 'o.mp4', durationSec: 3, motion: 'static' as const, preset };

  it('cảnh ảnh không có TTS vẫn có track im lặng 48k stereo', () => {
    const args = buildImageSceneArgs({ ...base });
    expect(args.join(' ')).toContain('anullsrc=channel_layout=stereo:sample_rate=48000');
    expect(args.join(' ')).toContain('-map 1:a:0');
    expect(args.join(' ')).toContain('-ar 48000');
    expect(args.join(' ')).toContain('-ac 2');
    expect(args).not.toContain('-an');
  });

  it('cảnh ảnh có TTS được resample 48k và đệm apad', () => {
    const args = buildImageSceneArgs({ ...base, audio: 'tts.mp3' });
    expect(args.join(' ')).toContain('-af apad');
    expect(args.join(' ')).toContain('-ar 48000');
    expect(args.join(' ')).toContain('-map 1:a:0');
  });

  it('cảnh màu dự phòng cũng có audio 48k để concat đồng nhất', () => {
    const args = buildColorSceneArgs({ color: '#000', output: 'o.mp4', durationSec: 2, preset });
    expect(args.join(' ')).toContain('anullsrc');
    expect(args.join(' ')).toContain('-map 1:a:0');
    expect(args.join(' ')).toContain('-af apad');
  });
});

describe('renderSpecHash (cache bản render)', () => {
  const spec = validSpec();
  const preview9x16 = renderPreset('preview', '9:16');

  it('ổn định với cùng spec + cùng tỉ lệ', () => {
    expect(renderSpecHash(spec, preview9x16)).toBe(renderSpecHash(spec, preview9x16));
  });

  it('khác tỉ lệ hoặc khác bản render là khác khóa', () => {
    const preview16x9 = renderPreset('preview', '16:9');
    expect(renderSpecHash(spec, preview16x9)).not.toBe(renderSpecHash(spec, preview9x16));
    expect(renderSpecHash(spec, renderPreset('final', '9:16'))).not.toBe(renderSpecHash(spec, preview9x16));
  });

  it('spec khác nội dung (đổi tỉ lệ trong edit) thì khóa khác', () => {
    const resized = { ...spec, edit: { textLayers: [], audioTracks: [], outputSize: '16:9' as const } };
    expect(renderSpecHash(resized, preview9x16)).not.toBe(renderSpecHash(spec, preview9x16));
  });
});

describe('sceneHash', () => {
  const scene = validSpec().scenes[1];
  if (!scene) throw new Error('thiếu cảnh');
  const base = { scene, subtitleStyle: 'default', presetName: 'preview' as const };

  it('ổn định và đổi theo mọi đầu vào ảnh hưởng render', () => {
    const h = sceneHash(base);
    expect(sceneHash(base)).toBe(h);
    expect(sceneHash({ ...base, presetName: 'final' })).not.toBe(h);
    expect(sceneHash({ ...base, subtitleStyle: 'bold' })).not.toBe(h);
    expect(sceneHash({ ...base, scene: { ...scene, narration: 'khác' } })).not.toBe(h);
    expect(sceneHash({ ...base, scene: { ...scene, visual: { ...scene.visual, motion: 'pan_left' } } })).not.toBe(h);
    expect(sceneHash({ ...base, outputSize: '16:9' })).not.toBe(h);
  });

  it('cảnh có asset thì model ảnh không ảnh hưởng hash', () => {
    expect(sceneHash({ ...base, imageModel: 'a' })).toBe(sceneHash({ ...base, imageModel: 'b' }));
  });
});

describe('ffmpeg args', () => {
  it('motionFilter sinh đủ chuỗi filter cho mọi kiểu chuyển động', () => {
    for (const m of ['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right'] as const) {
      const f = motionFilter(m, 75, 540, 960, 25);
      expect(f).toContain('zoompan=');
      expect(f).toContain('s=540x960');
      expect(f.endsWith('format=yuv420p')).toBe(true);
    }
  });

  it('có audio thì dùng file đó, không có thì chèn track im lặng (không dùng -an)', () => {
    const preset = RENDER_PRESETS.preview;
    const withAudio = buildImageSceneArgs({ image: 'a.jpg', audio: 'a.mp3', output: 'o.mp4', durationSec: 3, motion: 'static', preset });
    expect(withAudio).toEqual(expect.arrayContaining(['-i', 'a.mp3', '-shortest']));
    expect(withAudio.at(-1)).toBe('o.mp4');
    const silent = buildImageSceneArgs({ image: 'a.jpg', output: 'o.mp4', durationSec: 3, motion: 'static', preset });
    expect(silent.join(' ')).toContain('anullsrc');
    expect(silent).toContain('-shortest');
    expect(silent).not.toContain('-an');
  });
});
describe('imageKey — ảnh tham chiếu', () => {
  const base = { model: 'flux-2', prompt: 'lamp', width: 768, height: 1344, steps: 4 };
  it('đổi ảnh tham chiếu thì khoá cache đổi', () => {
    expect(imageKey({ ...base, reference: 'a_1' })).not.toBe(imageKey({ ...base, reference: 'a_2' }));
    expect(imageKey(base)).not.toBe(imageKey({ ...base, reference: 'a_1' }));
  });
});
