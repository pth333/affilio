import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { loadConfig } from '#src/config/index.ts';
import { createDb } from '#src/db/index.ts';
import { ensureDefaultWorkspace } from '#src/db/seed.ts';
import { newId } from '#src/db/id.ts';
import { asset, channel, metricSnapshot, product, publication, render, video, videoVersion } from '#src/db/schema.ts';
import { runFfmpeg } from '#src/render/index.ts';
import { SPEC_SCHEMA_VERSION, validateSpec, type VideoSpec } from '#src/spec/index.ts';
import { specHash } from '#src/spec/hash.ts';
import { renderVideoKey } from '#src/storage/keys.ts';
import { createStorage } from '#src/storage/index.ts';

/**
 * Seed dữ liệu demo cho màn **Đăng tải** (khi AI hết neuron, chưa có video ready):
 * 2 video `ready` có mp4 final thật trong Storage + 1 kênh stub + 1 lần đăng kèm số liệu.
 * Chạy: `pnpm seed:publish` (idempotent — chạy lại không nhân đôi).
 * Xoá: `pnpm seed:publish --clean`.
 */

const DEMO_PRODUCTS = [
  { name: 'Demo Tai nghe Bluetooth', category: 'Phụ kiện', price: 289_000 },
  { name: 'Demo Bình giữ nhiệt 24h', category: 'Đồ gia dụng', price: 199_000 },
] as const;

const config = loadConfig();
const handle = createDb(config.DATABASE_URL, { max: 4, appName: 'seed-publish' });
const db = handle.db;
const storage = createStorage(config);
const clean = process.argv.includes('--clean');

function buildDemoSpec(productId: string, productName: string): VideoSpec {
  const voice = { provider: 'edge', name: 'vi-VN-HoaiMyNeural', rate: 1 };
  const result = validateSpec({
    schema: SPEC_SCHEMA_VERSION,
    product_id: productId,
    template: { id: 'demo-publish', version: 1 },
    edit: { textLayers: [], audioTracks: [], outputSize: '9:16' },
    music: null,
    scenes: [
      {
        id: 's1',
        role: 'hook',
        lock: null,
        narration: `Bạn đã thử ${productName} chưa?`,
        voice,
        visual: { type: 'ai_image', prompt: 'product on a bright desk, vertical 9:16', asset_id: null, motion: 'zoom_in' },
        mascot: null,
      },
      {
        id: 's2',
        role: 'benefit',
        lock: null,
        narration: 'Thiết kế gọn, dùng hằng ngày rất tiện và tiết kiệm thời gian.',
        voice,
        visual: { type: 'ai_image', prompt: 'product in daily use, warm light, vertical 9:16', asset_id: null, motion: 'zoom_out' },
        mascot: null,
      },
      {
        id: 's3',
        role: 'cta',
        lock: null,
        narration: 'Link mua mình để ở dưới video nhé, đang có ưu đãi.',
        voice,
        visual: { type: 'ai_image', prompt: 'product close-up with link in bio vibe, vertical 9:16', asset_id: null, motion: 'static' },
        mascot: null,
      },
    ],
  });
  if (!result.ok) throw new Error(`spec demo không hợp lệ: ${result.errors.join('; ')}`);
  return result.value;
}

/** Tạo mp4 demo 6 giây bằng ffmpeg để màn Đăng tải có video phát được. */
async function makeDemoMp4(): Promise<{ path: string; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'affilio-seed-'));
  const path = join(dir, 'demo-final.mp4');
  await runFfmpeg(
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=#1f2937:s=540x960:r=25',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:duration=6',
      '-t',
      '6',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '28',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-shortest',
      '-movflags',
      '+faststart',
      path,
    ],
    { bin: config.FFMPEG_BIN },
  );
  return { path, dir };
}

async function ensureDemoProduct(name: string, category: string, price: number): Promise<string> {
  const [existing] = await db
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.workspaceId, ctx.workspaceId), eq(product.name, name)));
  if (existing) return existing.id;
  const [row] = await db
    .insert(product)
    .values({
      id: newId('product'),
      workspaceId: ctx.workspaceId,
      name,
      brand: 'Demo Brand',
      price,
      affiliateUrl: 'https://shopee.vn/demo-affiliate',
      description: 'Sản phẩm demo để test luồng đăng tải (không phải dữ liệu thật).',
      category,
    })
    .returning({ id: product.id });
  if (!row) throw new Error('không tạo được product demo');
  return row.id;
}

async function ensureChannel(): Promise<string> {
  const [existing] = await db
    .select({ id: channel.id })
    .from(channel)
    .where(and(eq(channel.workspaceId, ctx.workspaceId), eq(channel.name, 'Page demo (stub)')));
  if (existing) return existing.id;
  const [row] = await db
    .insert(channel)
    .values({
      id: newId('channel'),
      workspaceId: ctx.workspaceId,
      platform: 'facebook',
      name: 'Page demo (stub)',
      account: '@demo-page',
      mode: 'stub',
      credentials: {},
      status: 'connected',
    })
    .returning({ id: channel.id });
  if (!row) throw new Error('không tạo được kênh demo');
  return row.id;
}

/** Video `ready` + version + mp4 final + dòng render; trả id video. */
async function ensureReadyVideo(prod: (typeof DEMO_PRODUCTS)[number]): Promise<string> {
  const productId = await ensureDemoProduct(prod.name, prod.category, prod.price);
  const [existing] = await db
    .select({ id: video.id })
    .from(video)
    .where(and(eq(video.workspaceId, ctx.workspaceId), eq(video.productId, productId)))
    .limit(1);
  if (existing) return existing.id;

  const videoId = newId('video');
  const versionId = newId('videoVersion');
  const spec = buildDemoSpec(productId, prod.name);
  const { path, dir } = await makeDemoMp4();
  try {
    const storageKey = renderVideoKey(ctx.workspaceId, videoId, `${versionId}-final.mp4`);
    const stored = await storage.putFile(storageKey, path);
    // ffmpeg tạo cùng nội dung nên sha trùng giữa 2 video demo → dùng lại asset đã có.
    const [insertedAsset] = await db
      .insert(asset)
      .values({
        id: newId('asset'),
        workspaceId: ctx.workspaceId,
        kind: 'render',
        storageKey: stored.key,
        sha256: stored.sha256,
        mime: 'video/mp4',
        productId,
        source: 'self',
        meta: { w: 540, h: 960, duration: 6 },
      })
      .onConflictDoNothing()
      .returning({ id: asset.id });
    const assetId =
      insertedAsset?.id ??
      (
        await db
          .select({ id: asset.id })
          .from(asset)
          .where(and(eq(asset.workspaceId, ctx.workspaceId), eq(asset.sha256, stored.sha256)))
          .limit(1)
      )[0]?.id;
    if (!assetId) throw new Error('không lưu được asset render demo');
    await db.insert(video).values({
      id: videoId,
      workspaceId: ctx.workspaceId,
      productId,
      status: 'ready',
      currentVersionId: versionId,
      approvedVersionId: versionId,
      templateId: 'demo-publish',
      templateVersion: 1,
      createdBy: ctx.userId,
    });
    await db.insert(videoVersion).values({
      id: versionId,
      videoId,
      versionNo: 1,
      spec,
      specHash: specHash(spec),
      source: 'ai_draft',
      authorUserId: ctx.userId,
      changeSummary: 'seed demo cho màn Đăng tải',
    });
    await db.insert(render).values({
      id: newId('render'),
      videoVersionId: versionId,
      kind: 'final',
      status: 'done',
      assetId,
      presetVersion: 1,
      finishedAt: new Date(),
    });
    return videoId;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Một lần đăng + số liệu cho video demo để test trang Hiệu quả. */
async function ensureDemoPublication(videoId: string, channelId: string): Promise<void> {
  const [existing] = await db
    .select({ id: publication.id })
    .from(publication)
    .where(and(eq(publication.workspaceId, ctx.workspaceId), eq(publication.videoId, videoId)))
    .limit(1);
  if (existing) return;

  const [version] = await db
    .select({ id: videoVersion.id })
    .from(videoVersion)
    .where(eq(videoVersion.videoId, videoId))
    .limit(1);
  if (!version) throw new Error('video demo thiếu version');

  const publicationId = newId('publication');
  const postedAt = new Date();
  await db.insert(publication).values({
    id: publicationId,
    workspaceId: ctx.workspaceId,
    videoId,
    videoVersionId: version.id,
    channelId,
    platform: 'facebook',
    account: '@demo-page',
    status: 'published',
    caption: 'Video demo — kiểm tra luồng đăng tải và số liệu hiệu quả.',
    url: 'https://www.facebook.com/demo-seed-video',
    externalId: 'demo_seed_video',
    postedAt,
    aiLabelOn: true,
  });
  await db.insert(metricSnapshot).values([
    {
      id: newId('metric'),
      publicationId,
      checkpoint: '24h',
      takenAt: new Date(postedAt.getTime() + 24 * 3600_000),
      views: 12_400,
      clicks: 640,
      orders: 23,
      revenue: 2_760_000,
      completionRate: 0.42,
    },
    {
      id: newId('metric'),
      publicationId,
      checkpoint: '7d',
      takenAt: new Date(postedAt.getTime() + 7 * 24 * 3600_000),
      views: 48_900,
      clicks: 2_180,
      orders: 74,
      revenue: 8_930_000,
      completionRate: 0.38,
    },
  ]);
}

async function cleanDemo(): Promise<void> {
  const products = await db
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.workspaceId, ctx.workspaceId), inArray(product.name, DEMO_PRODUCTS.map((p) => p.name))));
  const productIds = products.map((p) => p.id);
  if (productIds.length === 0) {
    console.log('không có dữ liệu demo để xoá');
    return;
  }
  const videos = await db
    .select({ id: video.id })
    .from(video)
    .where(inArray(video.productId, productIds));
  const videoIds = videos.map((v) => v.id);
  const publications = videoIds.length
    ? await db.select({ id: publication.id }).from(publication).where(inArray(publication.videoId, videoIds))
    : [];
  if (publications.length > 0) {
    await db.delete(metricSnapshot).where(inArray(metricSnapshot.publicationId, publications.map((p) => p.id)));
    await db.delete(publication).where(inArray(publication.id, publications.map((p) => p.id)));
  }
  if (videoIds.length > 0) {
    const versions = await db.select({ id: videoVersion.id }).from(videoVersion).where(inArray(videoVersion.videoId, videoIds));
    const versionIds = versions.map((v) => v.id);
    if (versionIds.length > 0) {
      const renders = await db.select().from(render).where(inArray(render.videoVersionId, versionIds));
      for (const row of renders) {
        if (row.assetId) {
          const [assetRow] = await db.select({ storageKey: asset.storageKey }).from(asset).where(eq(asset.id, row.assetId));
          if (assetRow) await storage.remove(assetRow.storageKey).catch(() => false);
          await db.delete(asset).where(eq(asset.id, row.assetId));
        }
      }
      await db.delete(render).where(inArray(render.videoVersionId, versionIds));
      await db.delete(videoVersion).where(inArray(videoVersion.id, versionIds));
    }
    await db.delete(video).where(inArray(video.id, videoIds));
  }
  await db.delete(product).where(inArray(product.id, productIds));
  await db.delete(channel).where(and(eq(channel.workspaceId, ctx.workspaceId), eq(channel.name, 'Page demo (stub)')));
  console.log(`đã xoá ${productIds.length} sản phẩm demo, ${videoIds.length} video demo và dữ liệu liên quan`);
}

const ctx = await ensureDefaultWorkspace(db, {
  workspaceName: config.SEED_WORKSPACE_NAME,
  userEmail: config.SEED_USER_EMAIL,
});

try {
  if (clean) {
    await cleanDemo();
  } else {
    const channelId = await ensureChannel();
    const created: string[] = [];
    for (const prod of DEMO_PRODUCTS) created.push(await ensureReadyVideo(prod));
    await ensureDemoPublication(created[1]!, channelId);
    console.log('Seed màn Đăng tải xong:');
    console.log(`- workspace: ${ctx.workspaceId}`);
    console.log(`- kênh stub: "Page demo (stub)"`);
    for (const [index, id] of created.entries()) {
      console.log(`- video ${index + 1}: ${id} (${index === 0 ? 'ready — chưa đăng' : 'ready — đã có 1 lần đăng + số liệu'})`);
    }
    console.log('Mở http://localhost:3001/publishing để test; xoá bằng: pnpm seed:publish --clean');
  }
} finally {
  await handle.close();
}
