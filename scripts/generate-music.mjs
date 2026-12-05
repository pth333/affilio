// Tạo 8 loop nhạc nền đơn giản bằng ffmpeg (không cần tệp bản quyền).
// Chạy: node scripts/generate-music.mjs  (đọc FFMPEG_BIN nếu có)
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ffmpegBin = process.env.FFMPEG_BIN ?? 'ffmpeg';
const outDir = resolve(process.cwd(), 'assets/music');
const SECONDS = 24;

/** Mỗi track: vài nốt sine + nhịp tremolo + fade đầu/cuối để nghe như loop nhạc nền. */
const TRACKS = {
  'lofi-sunset': { notes: [196, 246.9, 293.7], fade: 0.35, tremolo: 2.5, volume: 0.5 },
  'lofi-rain': { notes: [174.6, 220, 261.6], fade: 0.35, tremolo: 3, volume: 0.45 },
  'edm-pulse': { notes: [130.8, 196, 261.6], fade: 0.2, tremolo: 8, volume: 0.6 },
  'edm-night': { notes: [110, 164.8, 220], fade: 0.2, tremolo: 7, volume: 0.6 },
  'cinematic-rise': { notes: [98, 146.8, 196], fade: 0.5, tremolo: 1.5, volume: 0.55 },
  'cinematic-soft': { notes: [87.3, 130.8, 174.6], fade: 0.5, tremolo: 1.2, volume: 0.45 },
  'acoustic-morning': { notes: [261.6, 329.6, 392], fade: 0.3, tremolo: 2, volume: 0.5 },
  'acoustic-drive': { notes: [246.9, 311.1, 370], fade: 0.3, tremolo: 4, volume: 0.55 },
};

await mkdir(outDir, { recursive: true });
for (const [id, cfg] of Object.entries(TRACKS)) {
  const wave = cfg.notes.map((freq) => `sin(2*PI*${freq}*t)*${(cfg.volume / cfg.notes.length).toFixed(3)}`).join('+');
  const source = `aevalsrc=${wave}:s=44100:d=${SECONDS}`;
  const filters = [
    `tremolo=f=${cfg.tremolo}:d=${cfg.fade}`,
    `afade=t=in:st=0:d=1.5`,
    `afade=t=out:st=${SECONDS - 1.5}:d=1.5`,
    'volume=0.8',
  ].join(',');
  const output = resolve(outDir, `${id}.mp3`);
  await run(ffmpegBin, ['-y', '-f', 'lavfi', '-i', source, '-af', filters, '-c:a', 'libmp3lame', '-b:a', '128k', output]);
  console.log('music:', id);
}
console.log(`đã tạo ${Object.keys(TRACKS).length} track trong ${outDir}`);
