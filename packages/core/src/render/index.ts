import { spawn } from 'node:child_process';
import { stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveFromRepo } from '#src/paths.ts';
import { shouldPadImage, type ImageSize } from '#src/render/image-size.ts';
import { sha256, stableStringify } from '#src/spec/hash.ts';
import type { Motion, OutputSize, Scene, TextFont, TextLayer, VideoSpec } from '#src/spec/schema.ts';

/** Đổi preset render (độ phân giải, codec, filter…) thì tăng số này để cache cảnh cũ không bị dùng nhầm. */
export const RENDER_PRESET_VERSION = 4;

/**
 * Thời lượng một cảnh clip: luôn theo **thời lượng phân cảnh** (spec hoặc ước lượng từ lời thoại),
 * không lấy nguyên độ dài clip. Clip dài hơn thì cắt bớt; clip ngắn hơn thì giữ nguyên clip
 * (không loop tiếng, tránh lặp lời).
 */
export function clipSceneDuration(sceneDurationSec: number, clipDurationSec: number): number {
  return Math.max(0.5, Math.min(sceneDurationSec, clipDurationSec));
}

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
      ...(spec.scenes.some((scene) => scene.visual.type === 'ai_image') ? { aiImagePolicy: 1 } : {}),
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

/**
 * Khóa cache giọng đọc. `provider` phải là provider TTS đang bật (vd. `google-cloud`, `edge`) để
 * đổi nhà cung cấp là sinh lại audio thay vì dùng lại file MP3 của provider cũ.
 */
export function ttsKey(narration: string, voice: Scene['voice'], provider?: string): string {
  return sha256(stableStringify({ narration, voice, ...(provider ? { provider } : {}) }));
}

export function imageKey(input: {
  model: string;
  prompt: string;
  width: number;
  height: number;
  steps: number;
  /** Biến thể (nút Tạo lại ảnh) để cùng prompt vẫn sinh ảnh mới. */
  variant?: string | undefined;
  /** Asset ảnh tham chiếu (ảnh sản phẩm) — đổi ảnh sản phẩm thì phải sinh lại. */
  reference?: string | undefined;
}): string {
  return sha256(
    stableStringify({
      model: input.model,
      prompt: input.prompt,
      width: input.width,
      height: input.height,
      steps: input.steps,
      ...(input.variant ? { variant: input.variant } : {}),
      ...(input.reference ? { reference: input.reference } : {}),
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

/**
 * Hệ số phóng ảnh trước khi `zoompan`. `zoompan` cắt khung theo pixel nguyên nên canvas càng lớn thì
 * bước zoom/pan càng mịn; đo thực tế (độ lệch chuẩn của sai phân frame, càng thấp càng mượt):
 *   preview 2× (cũ) 0.447 → 4× 0.240  |  final 2× (cũ) 0.255 → 3× 0.180
 * Preview rẻ nên dùng 4×; final 4× tốn RAM gấp đôi mà gần như không mượt hơn 3× nên dừng ở 3×.
 */
export const CANVAS_SCALE: Record<RenderPreset['name'], number> = { preview: 4, final: 3 };

/** Filter cover (ảnh gần đúng tỉ lệ khung): phủ kín khung rồi cắt phần thừa rất nhỏ. */
export function motionFilter(
  motion: Motion,
  frames: number,
  width: number,
  height: number,
  fps: number,
  canvasScale = 2,
): string {
  const expr = motionExpression(motion, frames);
  const canvasWidth = width * canvasScale;
  const canvasHeight = height * canvasScale;
  return [
    `scale=${canvasWidth}:${canvasHeight}:force_original_aspect_ratio=increase`,
    `crop=${canvasWidth}:${canvasHeight}`,
    `zoompan=${expr}:d=${frames}:s=${width}x${height}:fps=${fps}`,
    'format=yuv420p',
  ].join(',');
}

/**
 * Filter cho ảnh lệch tỉ lệ với khung xuất (vd. ảnh AI vuông 1024×1024 render 16:9): nền là chính
 * ảnh đó phóng to + làm mờ, ảnh gốc đặt giữa (blur-pad) để **không cắt mất nội dung**, rồi mới zoompan.
 * Blur chạy ở kích thước đích rồi mới phóng lên canvas cho rẻ (blur trên canvas 4× rất tốn CPU).
 * Trả chuỗi filter_complex, cần map thêm nhãn `[v]`.
 */
export function padMotionFilter(
  motion: Motion,
  frames: number,
  width: number,
  height: number,
  fps: number,
  canvasScale = 2,
): string {
  const canvasWidth = width * canvasScale;
  const canvasHeight = height * canvasScale;
  const expr = motionExpression(motion, frames);
  return [
    `[0:v]split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=20,scale=${canvasWidth}:${canvasHeight}[bg]`,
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
  // Ảnh tĩnh: khai báo đúng framerate để số frame vào khớp preset (tránh lệch nhịp 25 vs 30fps).
  const args = ['-y', '-loop', '1', '-framerate', String(preset.fps), '-i', image];
  // Mọi cảnh phải có audio AAC 48kHz stereo giống nhau, nếu không concat -c copy sẽ hỏng track tiếng.
  if (audio) args.push('-i', audio);
  else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  const canvasScale = CANVAS_SCALE[preset.name];
  // Ảnh lệch tỉ lệ >2% thì blur-pad để không cắt nội dung; cùng tỉ lệ thì cover cho kín khung.
  if (sourceSize && shouldPadImage(sourceSize, preset)) {
    args.push('-filter_complex', padMotionFilter(motion, frames, preset.width, preset.height, preset.fps, canvasScale));
    args.push('-map', '[v]', '-map', '1:a:0');
  } else {
    args.push('-vf', motionFilter(motion, frames, preset.width, preset.height, preset.fps, canvasScale));
    args.push('-map', '0:v:0', '-map', '1:a:0');
  }
  args.push('-t', durationSec.toFixed(3));
  args.push('-c:v', 'libx264', '-preset', preset.x264Preset, '-crf', String(preset.crf), '-r', String(preset.fps));
  // `apad` đệm im lặng cho đủ độ dài cảnh (TTS thường ngắn hơn) để track tiếng khớp hình.
  args.push('-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-af', 'apad');
  args.push('-shortest', '-movflags', '+faststart', output);
  return args;
}

/** Cảnh dự phòng khi cảnh không có ảnh (vd. ai_clip chưa có provider sinh clip): nền màu đặc. */
export function buildColorSceneArgs({ color, audio, output, durationSec, preset }: { color: string; audio?: string; output: string; durationSec: number; preset: RenderPreset }): string[] {
  const args = ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${preset.width}x${preset.height}:r=${preset.fps}`];
  if (audio) args.push('-i', audio);
  else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  args.push('-map', '0:v:0', '-map', '1:a:0');
  args.push('-t', durationSec.toFixed(3));
  args.push('-c:v', 'libx264', '-preset', preset.x264Preset, '-crf', String(preset.crf), '-pix_fmt', 'yuv420p');
  args.push('-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-af', 'apad');
  args.push('-shortest', '-movflags', '+faststart', output);
  return args;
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

/** Chia thời lượng bản thu theo nhịp tương đối của kịch bản và làm tròn theo khung hình. */
export function recordedSceneDurations(planned: number[], durationSec: number, fps: number): number[] {
  const minFrames = Math.ceil(fps * 0.2);
  const frames = Math.max(0, Math.ceil(durationSec * fps) - planned.length * minFrames);
  const total = planned.reduce((sum, seconds) => sum + seconds, 0);
  let elapsed = 0;
  let previous = 0;
  return planned.map((seconds) => {
    elapsed += seconds;
    const boundary = Math.round(frames * elapsed / total);
    const duration = (minFrames + boundary - previous) / fps;
    previous = boundary;
    return duration;
  });
}

export function buildRecordedNarrationArgs({ input, narration, output }: { input: string; narration: string; output: string }): string[] {
  return [
    '-y', '-i', input, '-i', narration, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-af', 'apad', '-shortest', '-movflags', '+faststart', output,
  ];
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

// ───────────────────────── Chữ burn vào video (drawtext) ─────────────────────────

/** File font Windows có sẵn cho từng font thiết kế (đều hỗ trợ tiếng Việt). */
const SYSTEM_FONT_FALLBACKS: Record<TextFont, readonly string[]> = {
  'be-vietnam': ['segoeui.ttf', 'arial.ttf'],
  montserrat: ['arialbd.ttf', 'seguisb.ttf', 'segoeui.ttf'],
  nunito: ['segoeui.ttf', 'arial.ttf'],
  oswald: ['impact.ttf', 'arialbd.ttf'],
  playfair: ['georgia.ttf', 'times.ttf'],
  lora: ['georgia.ttf', 'times.ttf'],
  dancing: ['segoesc.ttf', 'georgiai.ttf', 'georgia.ttf'],
};
const WINDOWS_FONT_DIR = 'C:\\Windows\\Fonts';

async function isFile(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

/**
 * Tìm file font cho một lớp chữ: `fontDir/<font>.ttf|otf` trước, sau đó font hệ thống Windows.
 * Trả null nếu không có file nào (lớp chữ đó bị bỏ qua, không làm chết render).
 */
export async function resolveFontPath(
  font: TextFont,
  options: { fontDir?: string; platform?: NodeJS.Platform } = {},
): Promise<string | null> {
  const dir = resolveFromRepo(options.fontDir ?? './assets/fonts');
  for (const ext of ['ttf', 'otf']) {
    for (const name of new Set([font, font.replace(/-/g, ''), font.replace(/-/g, '_')])) {
      const candidate = join(dir, `${name}.${ext}`);
      if (await isFile(candidate)) return candidate;
    }
  }
  if ((options.platform ?? process.platform) !== 'win32') return null;
  for (const file of SYSTEM_FONT_FALLBACKS[font]) {
    const candidate = join(WINDOWS_FONT_DIR, file);
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

/** Escape giá trị cho drawtext (`\`, `:`, `'`, `%`) và bỏ xuống dòng. */
export function escapeDrawtext(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'").replace(/%/g, '\\%').replace(/\r?\n/g, ' ');
}

export interface TextFiltersOptions {
  layers: readonly TextLayer[];
  width: number;
  height: number;
  fontDir?: string;
  platform?: NodeJS.Platform;
}

/**
 * Chuỗi filter drawtext cho các lớp chữ. Spec chưa có thời điểm nên mọi lớp hiện suốt video.
 * `size` trong spec tính theo canvas rộng 1080 → quy đổi theo độ rộng preset thật.
 */
export async function buildTextFilters({ layers, width, height: _height, fontDir, platform }: TextFiltersOptions): Promise<string> {
  const filters: string[] = [];
  for (const layer of layers) {
    const fontPath = await resolveFontPath(layer.font, {
      ...(fontDir ? { fontDir } : {}),
      ...(platform ? { platform } : {}),
    });
    if (!fontPath) continue;
    const size = Math.max(10, Math.round((layer.size * width) / 1080));
    const x = '(w-text_w)/2';
    const y = layer.position === 'top' ? 'h*0.12' : layer.position === 'center' ? '(h-text_h)/2' : 'h-text_h-h*0.12';
    const box = layer.background ? ':box=1:boxcolor=black@0.45:boxborderw=14' : '';
    filters.push(
      `drawtext=fontfile='${fontPath.replace(/\\/g, '/').replace(/:/g, '\\:')}':text='${escapeDrawtext(layer.content)}':fontsize=${size}:fontcolor=${layer.color}:x=${x}:y=${y}${box}`,
    );
  }
  return filters.join(',');
}

export interface TextBurnArgs {
  input: string;
  output: string;
  /** Chuỗi filter drawtext (từ `buildTextFilters`). */
  filters: string;
  preset: RenderPreset;
}

/** Xuất lại video có chữ (phải re-encode hình; audio copy nguyên). */
export function buildTextBurnArgs({ input, output, filters, preset }: TextBurnArgs): string[] {
  return [
    '-y',
    '-i',
    input,
    '-vf',
    filters,
    '-c:v',
    'libx264',
    '-preset',
    preset.x264Preset,
    '-crf',
    String(preset.crf),
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'copy',
    '-movflags',
    '+faststart',
    output,
  ];
}

// ───────────────────────── Nhạc nền ─────────────────────────

export interface MusicMixTrack {
  path: string;
  /** 0..1, lấy từ `AudioLayer.volume`. */
  volume: number;
}

/**
 * Mix nhạc nền vào audio hiện có (giọng đọc): amix với weight theo âm lượng,
 * `duration=first` để nhạc tự cắt theo video, `-shortest` chốt theo hình.
 */
export function buildMusicMixArgs({ input, tracks, output }: { input: string; tracks: readonly MusicMixTrack[]; output: string }): string[] {
  const inputs = tracks.flatMap((track) => ['-stream_loop', '-1', '-i', track.path]);
  const weights = ['1', ...tracks.map((track) => Math.min(1, Math.max(0, track.volume)).toFixed(2))].join(' ');
  const mixInputs = ['[0:a]', ...tracks.map((_, index) => `[${index + 1}:a]`)].join('');
  const filter = `${mixInputs}amix=inputs=${tracks.length + 1}:duration=first:dropout_transition=0:weights='${weights}'[a]`;
  return [
    '-y',
    '-i',
    input,
    ...inputs,
    '-filter_complex',
    filter,
    '-map',
    '0:v',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-shortest',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Tìm file nhạc thật cho các lớp nhạc trong `spec.edit` (thiếu file thì bỏ qua, không làm chết render). */
export async function resolveMusicTracks(
  musicDir: string,
  layers: readonly { track: string; volume: number }[],
): Promise<MusicMixTrack[]> {
  const dir = resolveFromRepo(musicDir);
  const tracks: MusicMixTrack[] = [];
  for (const layer of layers) {
    for (const ext of ['mp3', 'm4a', 'wav']) {
      const path = join(dir, `${layer.track}.${ext}`);
      if (await isFile(path)) {
        tracks.push({ path, volume: layer.volume });
        break;
      }
    }
  }
  return tracks;
}

/** ffprobe đi kèm ffmpeg: suy ra từ FFMPEG_BIN khi người dùng không đặt FFPROBE_BIN riêng. */
export function deriveFfprobeBin(ffmpegBin: string): string {
  return /ffmpeg(\.exe)?$/i.test(ffmpegBin) ? ffmpegBin.replace(/ffmpeg(\.exe)?$/i, (m) => m.replace(/ffmpeg/i, 'ffprobe')) : 'ffprobe';
}

/** Thông tin cần cho việc ghép clip: độ dài thật, có sẵn track tiếng và độ dài từng stream. */
export interface MediaInfo {
  durationSec: number;
  hasAudio: boolean;
  /** Độ dài stream video/audio riêng (nếu đọc được) — dùng để phát hiện track tiếng bị hỏng. */
  videoDurationSec?: number;
  audioDurationSec?: number;
}

/**
 * Đọc độ dài + có audio bằng ffprobe (một lần gọi). Cảnh clip dùng độ dài thật của clip và
 * giữ nguyên tiếng của clip (video AI reference-to-video đã có sẵn giọng đọc).
 */
export function probeMediaInfo(
  path: string,
  { bin = 'ffprobe', signal }: { bin?: string; signal?: AbortSignal } = {},
): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration', '-of', 'json', path], {
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(signal ? { signal } : {}),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string };
          streams?: { codec_type?: string; duration?: string }[];
        };
        const durationSec = Number.parseFloat(parsed.format?.duration ?? '');
        if (code !== 0 || !Number.isFinite(durationSec)) {
          throw new Error(`ffprobe không đọc được media ${path}: ${stderr.trim()}`);
        }
        const streamDuration = (type: string): number | undefined => {
          const stream = (parsed.streams ?? []).find((item) => item.codec_type === type);
          const value = Number.parseFloat(stream?.duration ?? '');
          return Number.isFinite(value) ? value : undefined;
        };
        const videoDurationSec = streamDuration('video');
        const audioDurationSec = streamDuration('audio');
        resolve({
          durationSec,
          hasAudio: (parsed.streams ?? []).some((stream) => stream.codec_type === 'audio'),
          ...(videoDurationSec !== undefined ? { videoDurationSec } : {}),
          ...(audioDurationSec !== undefined ? { audioDurationSec } : {}),
        });
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

export interface VideoSceneArgs {
  /** Tệp clip nguồn (mp4/webm). */
  clip: string;
  output: string;
  durationSec: number;
  preset: RenderPreset;
  /** Clip có tiếng riêng không; không có thì chèn track im lặng để mọi clip cùng cấu trúc stream. */
  hasAudio: boolean;
  padVideo?: boolean;
}

/** Lỗi giải mã ffmpeg (chuỗi rỗng = sạch) — bắt file render hỏng mà ffprobe vẫn đọc được metadata. */
function decodeErrorSummary(path: string, { bin, signal }: { bin: string; signal?: AbortSignal }): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-v', 'error', '-i', path, '-f', 'null', '-'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      ...(signal ? { signal } : {}),
    });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve(code === 0 ? stderr.trim() : stderr.trim() || `ffmpeg thoát mã ${code}`);
    });
  });
}

/**
 * Kiểm tra bản render trước khi lưu: có track tiếng, độ dài audio khớp video, decode sạch.
 * Ném lỗi rõ ràng để activity fail và `video.failed_reason` hiện lên UI — không để người dùng
 * nhận một file mp4 "phát được nửa chừng rồi dừng" mà không biết vì sao.
 */
export async function validateRenderOutput(
  path: string,
  { ffmpegBin = 'ffmpeg', ffprobeBin = 'ffprobe', signal }: { ffmpegBin?: string; ffprobeBin?: string; signal?: AbortSignal } = {},
): Promise<{ videoDurationSec: number; audioDurationSec: number }> {
  const info = await probeMediaInfo(path, { bin: ffprobeBin, ...(signal ? { signal } : {}) });
  const video = info.videoDurationSec ?? info.durationSec;
  const audio = info.audioDurationSec;
  if (!info.hasAudio || audio === undefined) throw new Error('bản render không có track tiếng');
  const tolerance = Math.max(0.5, video * 0.02);
  if (Math.abs(video - audio) > tolerance) {
    throw new Error(`track tiếng lệch với hình: video ${video.toFixed(2)}s, audio ${audio.toFixed(2)}s`);
  }
  const decodeError = await decodeErrorSummary(path, { bin: ffmpegBin, ...(signal ? { signal } : {}) });
  if (decodeError) {
    throw new Error(`file render bị lỗi giải mã: ${decodeError.split('\n').slice(0, 2).join(' | ')}`);
  }
  return { videoDurationSec: video, audioDurationSec: audio };
}

/**
 * Cảnh dựng từ clip: chuẩn hoá khung/fps/codec giống các cảnh khác rồi cắt đúng `durationSec`.
 * Giữ nguyên tiếng của clip (không sinh TTS đè) — đây là đường "ghép video" chính.
 * Mọi clip xuất ra đều có 1 video + 1 audio AAC cùng thông số để concat `-c copy` không lỗi.
 */
export function buildVideoSceneArgs({ clip, output, durationSec, preset, hasAudio, padVideo = false }: VideoSceneArgs): string[] {
  const args = ['-y', '-i', clip];
  if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  args.push(
    '-vf',
    `scale=${preset.width}:${preset.height}:force_original_aspect_ratio=increase,crop=${preset.width}:${preset.height},fps=${preset.fps},format=yuv420p${padVideo ? ',tpad=stop_mode=clone:stop=-1' : ''}`,
  );
  args.push('-t', Math.max(0.2, durationSec).toFixed(3));
  args.push('-c:v', 'libx264', '-preset', preset.x264Preset, '-crf', String(preset.crf), '-r', String(preset.fps));
  args.push('-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-af', 'apad');
  args.push('-map', '0:v:0', '-map', hasAudio ? '0:a:0' : '1:a:0');
  args.push('-shortest', '-movflags', '+faststart', output);
  console.log(`buildVideoSceneArgs: ${args.join(' ')}`);
  return args;
}

/** Đọc độ dài (giây) của một tệp media bằng ffprobe. */export function probeDuration(path: string, { bin = 'ffprobe', signal }: { bin?: string; signal?: AbortSignal } = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path], {
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(signal ? { signal } : {}),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      const value = Number.parseFloat(stdout.trim());
      if (code === 0 && Number.isFinite(value)) resolve(value);
      else reject(new Error(`ffprobe không đọc được độ dài ${path}: ${stderr.trim()}`));
    });
  });
}
