import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { shouldPadImage, type ImageSize } from '#src/render/image-size.ts';
import { sha256, stableStringify } from '#src/spec/hash.ts';
import type { Motion, OutputSize, Scene, VideoSpec } from '#src/spec/schema.ts';

/** Đổi preset render (độ phân giải, codec, filter…) thì tăng số này để cache cảnh cũ không bị dùng nhầm. */
export const RENDER_PRESET_VERSION = 1;

export interface RenderPreset {
  name: 'preview' | 'final';
  width: number;
  height: number;
  fps: number;
  crf: number;
  x264Preset: string;
}

/** Codec/fps/crf theo loại bản render; kích thước lấy theo tỉ lệ xuất của từng phiên bản. */
export const RENDER_PRESETS: Record<RenderPreset['name'], RenderPreset> = {
  preview: { name: 'preview', width: 540, height: 960, fps: 25, crf: 30, x264Preset: 'veryfast' },
  final: { name: 'final', width: 1080, height: 1920, fps: 30, crf: 20, x264Preset: 'medium' },
};

/** Kích thước thật theo tỉ lệ xuất: preview cạnh ngắn 540, final 1080 (đều là số chẵn để libx264 không lỗi). */
export const OUTPUT_SIZE_DIMENSIONS: Record<OutputSize, { preview: readonly [number, number]; final: readonly [number, number] }> = {
  '9:16': { preview: [540, 960], final: [1080, 1920] },
  '16:9': { preview: [960, 540], final: [1920, 1080] },
  '1:1': { preview: [540, 540], final: [1080, 1080] },
  // 540×675 lệch 1px so với 4:5 nên làm tròn lên 676 để chiều cao chẵn (libx264 + yuv420p bắt buộc).
  '4:5': { preview: [540, 676], final: [1080, 1350] },
};

/** Preset đầy đủ cho một lần render: codec theo `name`, kích thước theo tỉ lệ xuất. */
export function renderPreset(name: RenderPreset['name'], outputSize: OutputSize = '9:16'): RenderPreset {
  const [width, height] = OUTPUT_SIZE_DIMENSIONS[outputSize][name];
  return { ...RENDER_PRESETS[name], width, height };
}

/**
 * Khóa cache của cả một bản render: cùng spec + cùng tỉ lệ + cùng preset thì mp4 dùng lại được,
 * kể cả khi nó thuộc phiên bản khác (đổi khung hình rồi quay lại không phải render lại).
 */
export function renderSpecHash(spec: VideoSpec, preset: RenderPreset): string {
  return sha256(
    stableStringify({
      spec,
      preset: {
        name: preset.name,
        width: preset.width,
        height: preset.height,
        fps: preset.fps,
        crf: preset.crf,
        x264Preset: preset.x264Preset,
      },
      presetVersion: RENDER_PRESET_VERSION,
    }),
  );
}

// ───────────────────────── Hash cache ─────────────────────────

export interface SceneHashInput {
  scene: Scene;
  /** Model sinh ảnh AI, bắt buộc với ai_image/ai_clip chưa có asset. */
  imageModel?: string;
  subtitleStyle: string;
  presetName: RenderPreset['name'];
  /** Tỉ lệ xuất — khác tỉ lệ là khác khung hình nên phải khác hash. */
  outputSize?: OutputSize;
}

/** Thiếu một đầu vào trong hash là sẽ dùng nhầm cache cũ (mục 7 plan v4). */
export function sceneHash({ scene, imageModel, subtitleStyle, presetName, outputSize }: SceneHashInput): string {
  const visualSource = scene.visual.asset_id
    ? { asset_id: scene.visual.asset_id }
    : { prompt: scene.visual.prompt ?? null, model: imageModel ?? null };
  return sha256(
    stableStringify({
      narration: scene.narration,
      voice: scene.voice,
      visualType: scene.visual.type,
      visualSource,
      visualVariant: scene.visual.variant ?? null,
      motion: scene.visual.motion,
      mascot: scene.mascot ?? null,
      subtitleStyle,
      duration: scene.duration,
      preset: presetName,
      outputSize: outputSize ?? '9:16',
      presetVersion: RENDER_PRESET_VERSION,
    }),
  );
}

export function ttsKey(narration: string, voice: Scene['voice']): string {
  return sha256(stableStringify({ narration, voice }));
}

export function imageKey(input: {
  model: string;
  prompt: string;
  width: number;
  height: number;
  steps: number;
  /** Biến thể (nút Tạo lại ảnh) để cùng prompt vẫn sinh ảnh mới. */
  variant?: string | undefined;
}): string {
  return sha256(
    stableStringify({
      model: input.model,
      prompt: input.prompt,
      width: input.width,
      height: input.height,
      steps: input.steps,
      ...(input.variant ? { variant: input.variant } : {}),
    }),
  );
}

// ───────────────────────── Lệnh FFmpeg ─────────────────────────

const ZOOM_MAX = 1.25;

/** Biểu thức zoompan (`z`, `x`, `y`) cho 5 kiểu chuyển động. */
function motionExpression(motion: Motion, frames: number): string {
  const step = ((ZOOM_MAX - 1) / Math.max(frames, 1)).toFixed(6);
  const center = `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
  switch (motion) {
    case 'static':
      return `z='1':${center}`;
    case 'zoom_in':
      return `z='min(zoom+${step},${ZOOM_MAX})':${center}`;
    case 'zoom_out':
      return `z='if(eq(on,0),${ZOOM_MAX},max(zoom-${step},1))':${center}`;
    case 'pan_left':
      return `z='${ZOOM_MAX}':x='(iw-iw/zoom)*(1-on/${frames})':y='ih/2-(ih/zoom/2)'`;
    case 'pan_right':
      return `z='${ZOOM_MAX}':x='(iw-iw/zoom)*on/${frames}':y='ih/2-(ih/zoom/2)'`;
  }
}

/** Filter cover (ảnh gần đúng tỉ lệ khung): phủ kín khung rồi cắt phần thừa rất nhỏ. */
export function motionFilter(motion: Motion, frames: number, width: number, height: number, fps: number): string {
  const expr = motionExpression(motion, frames);
  // Phóng ảnh gấp 2 trước khi zoompan để chuyển động mượt, không giật pixel.
  return [
    `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase`,
    `crop=${width * 2}:${height * 2}`,
    `zoompan=${expr}:d=${frames}:s=${width}x${height}:fps=${fps}`,
    'format=yuv420p',
  ].join(',');
}

/**
 * Filter cho ảnh lệch tỉ lệ với khung xuất (vd. ảnh AI vuông 1024×1024 render 16:9): nền là chính
 * ảnh đó phóng to + làm mờ, ảnh gốc đặt giữa (blur-pad) để **không cắt mất nội dung**, rồi mới zoompan.
 * Trả chuỗi filter_complex, cần map thêm nhãn `[v]`.
 */
export function padMotionFilter(motion: Motion, frames: number, width: number, height: number, fps: number): string {
  const canvasWidth = width * 2;
  const canvasHeight = height * 2;
  const expr = motionExpression(motion, frames);
  return [
    `[0:v]split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=increase,crop=${canvasWidth}:${canvasHeight},gblur=sigma=25[bg]`,
    `[fgsrc]scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=decrease[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,zoompan=${expr}:d=${frames}:s=${width}x${height}:fps=${fps},format=yuv420p[v]`,
  ].join(';');
}

export interface ImageSceneArgs {
  image: string;
  audio?: string;
  output: string;
  durationSec: number;
  motion: Motion;
  preset: RenderPreset;
  /** Kích thước ảnh gốc (đọc từ file); biết thì chọn được cover hay blur-pad. */
  sourceSize?: ImageSize;
}

/** Cảnh ảnh tĩnh + chuyển động (+ giọng đọc nếu có). */
export function buildImageSceneArgs({ image, audio, output, durationSec, motion, preset, sourceSize }: ImageSceneArgs): string[] {
  const frames = Math.max(1, Math.round(durationSec * preset.fps));
  const args = ['-y', '-loop', '1', '-i', image];
  if (audio) args.push('-i', audio);
  // Ảnh lệch tỉ lệ >2% thì blur-pad để không cắt nội dung; cùng tỉ lệ thì cover cho kín khung.
  if (sourceSize && shouldPadImage(sourceSize, preset)) {
    args.push('-filter_complex', padMotionFilter(motion, frames, preset.width, preset.height, preset.fps));
    args.push('-map', '[v]');
    if (audio) args.push('-map', '1:a');
  } else {
    args.push('-vf', motionFilter(motion, frames, preset.width, preset.height, preset.fps));
  }
  args.push('-t', durationSec.toFixed(3));
  args.push('-c:v', 'libx264', '-preset', preset.x264Preset, '-crf', String(preset.crf), '-r', String(preset.fps));
  if (audio) args.push('-c:a', 'aac', '-b:a', '128k', '-shortest');
  else args.push('-an');
  args.push('-movflags', '+faststart', output);
  return args;
}

/** Cảnh dự phòng khi cảnh không có ảnh (vd. ai_clip chưa có provider sinh clip): nền màu đặc. */
export function buildColorSceneArgs({ color, output, durationSec, preset }: { color: string; output: string; durationSec: number; preset: RenderPreset }): string[] {
  return [
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${preset.width}x${preset.height}:r=${preset.fps}`,
    '-t',
    durationSec.toFixed(3),
    '-c:v',
    'libx264',
    '-preset',
    preset.x264Preset,
    '-crf',
    String(preset.crf),
    '-pix_fmt',
    'yuv420p',
    '-an',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Ghi file danh sách cho concat demuxer của FFmpeg (dùng `/` để khỏi vướng escape trên Windows). */
export async function writeConcatList(listPath: string, clips: readonly string[]): Promise<void> {
  const body = clips.map((clip) => `file '${clip.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n');
  await writeFile(listPath, `${body}\n`, 'utf8');
}

/** Ghép các clip cùng preset thành một video; `-c copy` nên không re-encode (nhanh, không giảm chất lượng). */
export function buildConcatArgs({ listPath, output }: { listPath: string; output: string }): string[] {
  return ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', output];
}

export interface MascotOverlayArgs {  scene: string;
  mascotClip: string;
  output: string;
  position: 'right_mid' | 'left_mid';
  from: number;
  to: number;
  preset: RenderPreset;
}

/** Chồng clip mascot nền trong suốt (WebM VP9 alpha) lên cảnh, ở hai bên giữa khung để không đè phụ đề. */
export function buildMascotOverlayArgs({ scene, mascotClip, output, position, from, to, preset }: MascotOverlayArgs): string[] {
  const mascotWidth = Math.round(preset.width / 3);
  const margin = Math.round(preset.width * 0.04);
  const x = position === 'right_mid' ? `W-w-${margin}` : String(margin);
  const filter =
    `[1:v]scale=${mascotWidth}:-1,setpts=PTS+${from}/TB[m];` +
    `[0:v][m]overlay=${x}:H*0.30:enable='between(t,${from},${to})'[v]`;
  return [
    '-y',
    '-i',
    scene,
    '-c:v',
    'libvpx-vp9',
    '-i',
    mascotClip,
    '-filter_complex',
    filter,
    '-map',
    '[v]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    preset.x264Preset,
    '-crf',
    String(preset.crf),
    '-c:a',
    'copy',
    output,
  ];
}

/** Chạy ffmpeg; lỗi thì ném kèm đuôi stderr để dễ debug. */
export function runFfmpeg(args: string[], { bin = 'ffmpeg', signal }: { bin?: string; signal?: AbortSignal } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-hide_banner', '-loglevel', 'error', ...args], {
      stdio: ['ignore', 'ignore', 'pipe'],
      ...(signal ? { signal } : {}),
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg thoát mã ${code}: ${stderr.trim()}`));
    });
  });
}
