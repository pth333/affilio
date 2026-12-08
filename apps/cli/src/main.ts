import { parseArgs } from 'node:util';
import {
  and,
  asset,
  createDb,
  createLocalStorageFromConfig,
  createR2StorageFromConfig,
  createR2StorageOptions,
  createTemporalClient,
  desc,
  ensureDefaultWorkspace,
  eq,
  isMediaLayoutKey,
  loadConfig,
  newId,
  product,
  putR2BucketCors,
  render,
  remapLegacyStorageKey,
  requestDraft,
  REVIEW_DECISIONS,
  reviewVideo,
  startRenderFinalWorkflow,
  TASK_QUEUES,
  video,
  VIDEO_STATUSES,
  videoCheck,
  videoVersion,
  type Db,
  type DefaultContext,
  type TemporalClient,
  type TemporalHandle,
} from '@affilio/core';
import { z } from 'zod';

/**
 * CLI `affilio` — thao tác trực tiếp trên DB (cùng nghiệp vụ với API), dùng khi chưa có UI hoặc để debug.
 * Chạy: pnpm cli <lệnh> [tham số]
 */

const HELP = `Cách dùng: pnpm cli <lệnh> [tham số]

  product:add --name <tên> --url <link affiliate> [--desc <mô tả>] [--category <danh mục>]
  product:list
  draft <productId>                 tạo video mới và start workflow viết nháp
  list [--status <trạng thái>]      liệt kê video
  show <videoId>                    xem chi tiết video + spec hiện tại
  review <videoId> <approve|reject|needs_changes>
  workflows [--status <trạng thái>] xem workflow trên Temporal (Running|Completed|Failed|…)
  storage:push [--dry-run] [--prune]  đẩy tệp trong STORAGE_DIR lên R2 theo layout images/ – videos/ và trỏ DB sang khóa mới
  storage:cors --origins <url1,url2>  đặt CORS cho bucket R2 để browser PUT được qua presigned URL
  render:errors  liệt kê các bản render lỗi gần đây kèm lý do (debug khi UI không hiện)
`;

type Command = (ctx: {
  db: Db;
  session: DefaultContext;
  /** Chỉ kết nối Temporal khi lệnh cần. */
  temporal: () => Promise<TemporalClient>;
  positionals: string[];
  values: Values;
}) => Promise<void>;
type Values = Record<string, string | boolean | undefined>;

function str(values: Values, key: string): string | undefined {
  const v = values[key];
  return typeof v === 'string' ? v : undefined;
}

function required(value: string | undefined, label: string): string {
  if (!value) throw usageError(`thiếu ${label}`);
  return value;
}

/** Đánh dấu lỗi do người dùng nhập sai — in thông báo ngắn thay vì stack trace. */
const USAGE = Symbol('usage');

function usageError(message: string): Error {
  return new Error(message, { cause: USAGE });
}

const productInput = z.object({
  name: z.string().trim().min(1).max(200),
  affiliateUrl: z.url({ protocol: /^https?$/ }),
  description: z.string().trim().max(5000).optional(),
  category: z.string().trim().max(100).optional(),
});

/** Giá trị hợp lệ của ExecutionStatus trong visibility query — whitelist để không ghép chuỗi tuỳ ý vào query. */
const WORKFLOW_STATUSES = ['Running', 'Completed', 'Failed', 'Canceled', 'Terminated', 'TimedOut', 'ContinuedAsNew'] as const;

const COMMANDS: Record<string, Command> = {
  async 'product:add'({ db, session, values }) {
    const input = productInput.parse({
      name: str(values, 'name'),
      affiliateUrl: str(values, 'url'),
      description: str(values, 'desc'),
      category: str(values, 'category'),
    });
    const [row] = await db
      .insert(product)
      .values({ id: newId('product'), workspaceId: session.workspaceId, ...input })
      .returning({ id: product.id, name: product.name });
    console.log(`Đã thêm sản phẩm ${row?.id} — ${row?.name}`);
  },

  async 'product:list'({ db, session }) {
    const rows = await db
      .select({ id: product.id, name: product.name, category: product.category, createdAt: product.createdAt })
      .from(product)
      .where(eq(product.workspaceId, session.workspaceId))
      .orderBy(desc(product.id))
      .limit(50);
    console.table(rows);
  },

  async draft({ db, session, temporal, positionals }) {
    const productId = required(positionals[0], 'productId');
    const result = await requestDraft(db, await temporal(), { workspaceId: session.workspaceId, productId, userId: session.userId });
    if (!result.ok) throw usageError(result.message);
    console.log(`Đã tạo video ${result.video.id}, workflow ${result.workflowId} (chạy worker để xử lý)`);
  },

  async list({ db, session, values }) {
    const status = z.enum(VIDEO_STATUSES).optional().parse(str(values, 'status'));
    const rows = await db
      .select({ id: video.id, status: video.status, product: product.name, failed: video.failedReason, updatedAt: video.updatedAt })
      .from(video)
      .innerJoin(product, eq(product.id, video.productId))
      .where(and(eq(video.workspaceId, session.workspaceId), status ? eq(video.status, status) : undefined))
      .orderBy(desc(video.id))
      .limit(50);
    console.table(rows);
  },

  async show({ db, session, positionals }) {
    const videoId = required(positionals[0], 'videoId');
    const [v] = await db
      .select()
      .from(video)
      .where(and(eq(video.id, videoId), eq(video.workspaceId, session.workspaceId)));
    if (!v) throw usageError('không tìm thấy video');
    const [version, check] = await Promise.all([
      v.currentVersionId ? db.select().from(videoVersion).where(eq(videoVersion.id, v.currentVersionId)) : Promise.resolve([]),
      v.currentVersionId
        ? db.select().from(videoCheck).where(eq(videoCheck.videoVersionId, v.currentVersionId)).orderBy(desc(videoCheck.createdAt)).limit(1)
        : Promise.resolve([]),
    ]);
    console.log(JSON.stringify({ video: v, version: version[0] ?? null, check: check[0] ?? null }, null, 2));
  },

  async review({ db, session, temporal, positionals }) {
    const videoId = required(positionals[0], 'videoId');
    const decision = z.enum(REVIEW_DECISIONS).parse(positionals[1]);
    const [v] = await db
      .select({ currentVersionId: video.currentVersionId })
      .from(video)
      .where(and(eq(video.id, videoId), eq(video.workspaceId, session.workspaceId)));
    if (!v?.currentVersionId) throw usageError('video không tồn tại hoặc chưa có phiên bản');
    const result = await reviewVideo(db, { workspaceId: session.workspaceId, videoId, userId: session.userId, versionId: v.currentVersionId, decision });
    if (!result.ok) throw usageError(result.message);
    if (decision === 'approve') {
      await startRenderFinalWorkflow(await temporal(), { workspaceId: session.workspaceId, videoId, versionId: v.currentVersionId });
    }
    console.log(`Video ${videoId} → ${result.video.status}`);
  },

  async workflows({ temporal, values }) {
    const status = z.enum(WORKFLOW_STATUSES).optional().parse(str(values, 'status'));
    const client = await temporal();
    // Lọc theo task queue của app; Temporal chưa gắn workspace nên lệnh này thấy mọi workspace.
    const query = [`TaskQueue = '${TASK_QUEUES.video}'`, status ? `ExecutionStatus = '${status}'` : ''].filter(Boolean).join(' AND ');
    const rows: Record<string, string | undefined>[] = [];
    for await (const wf of client.workflow.list({ query })) {
      rows.push({ id: wf.workflowId, type: wf.type, status: wf.status.name, start: wf.startTime.toISOString(), close: wf.closeTime?.toISOString() });
      if (rows.length >= 30) break;
    }
    console.table(rows);
  },

  /**
   * Đẩy mọi tệp media trong `STORAGE_DIR` lên R2: tệp layout cũ `ws/<ws>/…` được đổi sang
   * `images/` – `videos/` (kèm cập nhật `asset.storage_key`); tệp đã đúng layout thì đẩy nguyên khóa
   * — quan trọng với ảnh sinh ra sau khi đổi layout nhưng trước khi bật R2, nếu bỏ qua chúng sẽ 404.
   * Idempotent: chạy lại sau khi lỗi giữa đường vẫn an toàn. Mặc định giữ tệp cũ ở đĩa; `--prune` để xoá.
   */
  /**
   * Đặt CORS cho bucket R2 để browser PUT/GET được qua presigned URL. Thiếu CORS thì client
   * tự fallback về upload base64 qua API (chậm hơn nhưng vẫn chạy).
   */
  async 'storage:cors'({ values }) {
    const config = loadConfig();
    const origins = (str(values, 'origins') ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);
    if (origins.length === 0) throw new Error('thiếu --origins (vd. --origins http://localhost:3001)');
    await putR2BucketCors(createR2StorageOptions(config), { origins });
    console.log(`Đã đặt CORS cho bucket ${config.R2_BUCKET ?? '(R2_BUCKET)'}: ${origins.join(', ')}`);
  },

  /** Liệt kê bản render lỗi gần đây kèm lý do — để biết hỏng ở đâu khi UI không hiện. */
  async 'render:errors'({ db }) {
    const rows = await db
      .select({
        id: render.id,
        kind: render.kind,
        error: render.error,
        versionId: render.videoVersionId,
        videoId: videoVersion.videoId,
        createdAt: render.createdAt,
      })
      .from(render)
      .innerJoin(videoVersion, eq(videoVersion.id, render.videoVersionId))
      .where(eq(render.status, 'failed'))
      .orderBy(desc(render.createdAt))
      .limit(20);
    if (rows.length === 0) {
      console.log('Không có bản render lỗi.');
      return;
    }
    for (const row of rows) {
      console.log(`${row.createdAt.toISOString()} ${row.kind} video=${row.videoId} version=${row.versionId} | ${row.error ?? '(không có error)'}`);
    }
  },

  async 'storage:push'({ db, values }) {
    const dryRun = values['dry-run'] === true;
    const prune = values['prune'] === true;
    const config = loadConfig();
    const source = createLocalStorageFromConfig(config);
    const target = createR2StorageFromConfig(config);

    let migrated = 0;
    let uploaded = 0;
    let skipped = 0;
    let rowsUpdated = 0;
    for (const localKey of await source.list()) {
      const legacyKey = remapLegacyStorageKey(localKey);
      // Tệp đã đúng layout (app ghi sau khi đổi layout) vẫn phải đẩy, chỉ khác là không đổi khóa/DB.
      const remapped = legacyKey ?? null;
      const targetKey = remapped ?? (isMediaLayoutKey(localKey) ? localKey : null);
      if (!targetKey) {
        skipped += 1;
        continue;
      }
      if (remapped) migrated += 1;
      else uploaded += 1;
      if (dryRun) {
        console.log(remapped ? `${localKey}\n  → ${targetKey}` : `${localKey}  (giữ nguyên khóa)`);
        continue;
      }
      // Thứ tự cố ý: R2 trước (idempotent) → bản local → DB sau cùng, để lỗi giữa đường không mất dữ liệu.
      await target.putFile(targetKey, source.path(localKey));
      if (!remapped) continue;
      await source.putFile(targetKey, source.path(localKey));
      const updated = await db
        .update(asset)
        .set({ storageKey: targetKey })
        .where(eq(asset.storageKey, localKey))
        .returning({ id: asset.id });
      rowsUpdated += updated.length;
      if (prune) await source.remove(localKey);
    }

    if (dryRun) {
      console.log(
        `(dry-run) ${migrated} tệp đổi sang layout images/ – videos/, ${uploaded} tệp đã đúng layout sẽ đẩy nguyên khóa, bỏ qua ${skipped} tệp không phải media`,
      );
      return;
    }
    console.log(
      `Đã đẩy lên R2 (bucket ${config.R2_BUCKET}): ${migrated} tệp đổi layout + ${uploaded} tệp giữ khóa, cập nhật ${rowsUpdated} dòng asset, bỏ qua ${skipped} tệp không phải media.`,
    );
    if (!prune) console.log('Tệp cũ vẫn còn ở đĩa (bản dự phòng); chạy lại với --prune nếu muốn xoá.');
  },
};

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: 'string' },
      url: { type: 'string' },
      desc: { type: 'string' },
      category: { type: 'string' },
      status: { type: 'string' },
      'dry-run': { type: 'boolean' },
      prune: { type: 'boolean' },
      origins: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [name, ...rest] = positionals;
  const command = name ? COMMANDS[name] : undefined;
  if (!command || values.help) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }

  const config = loadConfig();
  const handle = createDb(config.DATABASE_URL, { max: 2, appName: 'affilio-cli' });
  let temporalHandle: Promise<TemporalHandle> | undefined;
  const temporal = async (): Promise<TemporalClient> => {
    temporalHandle ??= createTemporalClient(config);
    return (await temporalHandle).client;
  };
  try {
    const session = await ensureDefaultWorkspace(handle.db, { workspaceName: config.SEED_WORKSPACE_NAME, userEmail: config.SEED_USER_EMAIL });
    await command({ db: handle.db, session, temporal, positionals: rest, values });
    return 0;
  } catch (err) {
    if (err instanceof Error && err.cause === USAGE) {
      console.error(`Lỗi: ${err.message}`);
      return 1;
    }
    if (err instanceof z.ZodError) {
      console.error(`Tham số không hợp lệ:\n${z.prettifyError(err)}`);
      return 1;
    }
    throw err;
  } finally {
    // Kết nối Temporal lỗi thì lỗi đó đã được ném từ lệnh, ở đây chỉ dọn kết nối đã mở.
    await Promise.all([handle.close(), temporalHandle?.then((t) => t.close(), () => undefined)]);
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  },
);
