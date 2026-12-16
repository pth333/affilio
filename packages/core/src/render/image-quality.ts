import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readImageSize, shouldPadImage } from '#src/render/image-size.ts';
import { OUTPUT_SIZE_DIMENSIONS, runFfmpeg } from '#src/render/index.ts';
import type { OutputSize } from '#src/spec/schema.ts';

const MIN_SHORT_EDGE = 540;
const MAX_PIXELS = 16_777_216;
const MAX_BYTES = 16 * 1024 * 1024;
const REFERENCE_MAX_EDGE = 511;
const FORMATS = {
  png: { mime: 'image/png', demuxer: 'png_pipe' },
  jpg: { mime: 'image/jpeg', demuxer: 'jpeg_pipe' },
  webp: { mime: 'image/webp', demuxer: 'webp_pipe' },
} as const;

function detectFormat(bytes: Buffer): keyof typeof FORMATS | null {
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export class AiImageQualityError extends Error {
  constructor(scene: number, reason: string, options?: ErrorOptions) {
    super(`Ảnh AI cảnh ${scene}: ${reason} Hãy tạo lại ảnh hoặc tải ảnh phù hợp cho cảnh này.`, options);
    this.name = 'AiImageQualityError';
  }
}

/** Kiểm tra metadata thật trước khi cấp ảnh cho renderer. */
export function inspectAiImage(
  bytes: Buffer,
  { scene, outputSize, stub = false }: { scene: number; outputSize: OutputSize; stub?: boolean },
) {
  const ext = detectFormat(bytes);
  const size = readImageSize(bytes);
  if (!ext || !size || !size.width || !size.height) {
    throw new AiImageQualityError(scene, 'Tệp rỗng, sai định dạng hoặc không đọc được kích thước.');
  }
  const { width, height } = size;
  if (!stub) {
    if (Math.min(width, height) < MIN_SHORT_EDGE) {
      throw new AiImageQualityError(scene, `Ảnh ${width}×${height} quá nhỏ. Cạnh ngắn phải có ít nhất ${MIN_SHORT_EDGE} px.`);
    }
    if (bytes.length > MAX_BYTES || width * height > MAX_PIXELS) {
      throw new AiImageQualityError(scene, 'Ảnh vượt giới hạn 16 MiB hoặc khoảng 16,8 triệu pixel.');
    }
    const [targetWidth, targetHeight] = OUTPUT_SIZE_DIMENSIONS[outputSize].final;
    if (shouldPadImage(size, { width: targetWidth, height: targetHeight })) {
      throw new AiImageQualityError(scene, `Ảnh ${width}×${height} lệch tỉ lệ khung xuất ${outputSize} hơn 2%.`);
    }
  }
  return { ext, ...FORMATS[ext], ...size };
}

async function withImageFile<T>(
  bytes: Buffer,
  ext: string,
  operation: (path: string, dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'affilio-image-'));
  try {
    const path = join(dir, `frame.${ext}`);
    await writeFile(path, bytes);
    return await operation(path, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type ImageFfmpegOptions = { ffmpegBin?: string | undefined; signal?: AbortSignal | undefined };

/** Đọc trọn một khung hình để bắt lỗi mà header ảnh hợp lệ vẫn có thể bỏ sót. */
export async function validateAiImage(bytes: Buffer, options: Parameters<typeof inspectAiImage>[1] & ImageFfmpegOptions) {
  const info = inspectAiImage(bytes, options);
  if (options.stub) return info;

  await withImageFile(bytes, info.ext, async (path) => {
    try {
      await runFfmpeg([
        '-xerror', '-err_detect', 'explode', '-max_pixels', String(MAX_PIXELS), '-protocol_whitelist', 'file',
        '-f', info.demuxer, '-i', path, '-map', '0:v:0', '-frames:v', '1', '-abort_on', 'empty_output', '-f', 'null', '-',
      ], {
        ...(options.ffmpegBin ? { bin: options.ffmpegBin } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch (error) {
      if (options.signal?.aborted || (error instanceof Error && 'code' in error)) throw error;
      throw new AiImageQualityError(options.scene, 'Không giải mã được hình ảnh.', { cause: error });
    }
  });
  return info;
}

/** Workers AI FLUX.2 yêu cầu mỗi cạnh ảnh tham chiếu nhỏ hơn 512 px. */
export async function prepareFluxReference(image: { bytes: Buffer; mime: string }, { ffmpegBin, signal }: ImageFfmpegOptions) {
  const size = readImageSize(image.bytes);
  if (size && Math.max(size.width, size.height) <= REFERENCE_MAX_EDGE) return image;
  const ext = detectFormat(image.bytes);
  if (!ext) throw new Error('Không đọc được định dạng ảnh sản phẩm tham chiếu.');
  return withImageFile(image.bytes, ext, async (path, dir) => {
    const output = join(dir, 'reference.png');
    await runFfmpeg([
      '-protocol_whitelist', 'file', '-f', FORMATS[ext].demuxer, '-i', path,
      '-vf', `scale=${REFERENCE_MAX_EDGE}:${REFERENCE_MAX_EDGE}:force_original_aspect_ratio=decrease`,
      '-frames:v', '1', '-c:v', 'png', '-threads', '1', output,
    ], { ...(ffmpegBin ? { bin: ffmpegBin } : {}), ...(signal ? { signal } : {}) });
    return { bytes: await readFile(output), mime: 'image/png' };
  });
}
