import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asset, deriveFfprobeBin, newId, probeDuration, recordedNarrationKey, runFfmpeg, type Db, type Storage, type VideoSpec } from '@affilio/core';
import { findAssetBySha } from '#src/repositories/asset.repository.ts';
import { badRequest } from '#src/shared.ts';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_SECONDS = 180;
const INPUT_FORMATS = { mp3: 'mp3', wav: 'wav', m4a: 'mov' } as const;

export interface RecordedNarrationUpload {
  format: keyof typeof INPUT_FORMATS;
  base64: string;
}

export async function saveRecordedNarration(
  db: Db,
  { storage, config }: { storage: Storage; config: { FFMPEG_BIN: string; FFPROBE_BIN: string } },
  workspaceId: string,
  upload: RecordedNarrationUpload,
): Promise<NonNullable<VideoSpec['recordedNarration']>> {
  const bytes = Buffer.from(upload.base64, 'base64');
  if (!bytes.length || bytes.toString('base64') !== upload.base64) throw badRequest('Tệp lời thoại không hợp lệ');
  if (bytes.length > MAX_BYTES) throw badRequest('Tệp lời thoại tối đa 10 MB');

  const directory = await mkdtemp(join(tmpdir(), 'affilio-narration-'));
  try {
    const input = join(directory, 'input');
    const output = join(directory, 'narration.m4a');
    await writeFile(input, bytes);
    const signal = AbortSignal.timeout(30_000);
    const ffprobeBin = config.FFPROBE_BIN === 'ffprobe' ? deriveFfprobeBin(config.FFMPEG_BIN) : config.FFPROBE_BIN;
    let durationSec: number;
    try {
      await runFfmpeg([
        '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file', '-f', INPUT_FORMATS[upload.format], '-i', input,
        '-map', '0:a:0', '-map_metadata', '-1', '-t', String(MAX_SECONDS + 1), '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', output,
      ], { bin: config.FFMPEG_BIN, signal });
      durationSec = await probeDuration(output, { bin: ffprobeBin, signal });
    } catch {
      throw badRequest('Không đọc được tệp lời thoại. Hãy thử một tệp MP3, WAV hoặc M4A khác.');
    }
    if (durationSec < 1 || durationSec > MAX_SECONDS) throw badRequest('Lời thoại phải dài từ 1 giây đến 3 phút');

    const id = newId('asset');
    const storageKey = recordedNarrationKey(workspaceId, `${id}.m4a`);
    const stored = await storage.putFile(storageKey, output);
    const [created] = await db.insert(asset).values({
      id, workspaceId, kind: 'recorded_narration', storageKey, sha256: stored.sha256,
      mime: 'audio/mp4', source: 'self', meta: { duration: durationSec },
    }).onConflictDoNothing().returning({ id: asset.id });
    if (created) return { assetId: created.id, durationSec };
    const existing = await findAssetBySha(db, { workspaceId, sha256: stored.sha256 });
    if (!existing) throw new Error('Không lưu được bản thu lời thoại');
    if (!await storage.head(existing.storageKey)) await storage.putFile(existing.storageKey, output);
    await storage.remove(storageKey);
    return { assetId: existing.id, durationSec };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
