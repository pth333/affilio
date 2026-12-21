import { and, desc, eq, ilike, inArray, isNull, likePattern, lt, or, product, script, scriptVersion, sql, template, video } from '@affilio/core';
import type { Executor, ScriptOrigin, ScriptStatus, ScriptVersionSource } from '@affilio/core';

/**
 * Tầng repository của kịch bản: chỉ truy vấn DB, không chứa nghiệp vụ và không biết HTTP.
 * Thao tác ghi (tạo/sửa/chuyển trạng thái) nằm ở `@affilio/core` vì worker dùng chung.
 */

/** Dòng của danh sách kịch bản (kèm tên sản phẩm và số video đã tạo để UI không phải gọi thêm). */
export interface ScriptListItem {
  id: string;
  status: ScriptStatus;
  origin: ScriptOrigin;
  productId: string;
  productName: string;
  templateId: string | null;
  templateName: string | null;
  openingNarration: string | null;
  currentVersionId: string | null;
  /** Nguồn phiên bản hiện tại: `ai_draft` + chưa có video = "Mới" (người dùng chưa xem/sửa). */
  currentSource: ScriptVersionSource | null;
  failedReason: string | null;
  videoCount: number;
  updatedAt: Date;
  createdAt: Date;
}

export interface ListScriptsInput {
  workspaceId: string;
  status?: ScriptStatus | undefined;
  productId?: string | undefined;
  /** Tìm theo tên sản phẩm (không phân biệt hoa thường). */
  q?: string | undefined;
  limit: number;
  /** Id của dòng cuối trang trước. */
  cursor?: string | undefined;
}

function scriptFilters({ workspaceId, status, productId, q }: ListScriptsInput) {
  return and(
    eq(script.workspaceId, workspaceId),
    status ? eq(script.status, status) : sql`${script.status} <> 'archived'`,
    productId ? eq(script.productId, productId) : undefined,
    q ? ilike(product.name, likePattern(q)) : undefined,
  );
}

export async function countScripts(db: Executor, params: ListScriptsInput): Promise<number> {
  const [row] = await db.select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(script).innerJoin(product, eq(product.id, script.productId)).where(scriptFilters(params));
  return row?.total ?? 0;
}

/**
 * Lấy `limit + 1` dòng để tầng service biết còn trang sau.
 * Không chọn trạng thái thì ẩn kịch bản đã lưu trữ.
 */
export async function listScripts(
  db: Executor,
  params: ListScriptsInput,
  offset?: number,
): Promise<ScriptListItem[]> {
  return db
    .select({
      id: script.id,
      status: script.status,
      origin: script.origin,
      productId: script.productId,
      productName: product.name,
      templateId: script.templateId,
      templateName: sql<string | null>`case when ${script.idea} is not null then 'Từ ý tưởng' else ${template.name} end`,
      openingNarration: sql<string | null>`${scriptVersion.spec} #>> '{scenes,0,narration}'`,
      currentVersionId: script.currentVersionId,
      currentSource: scriptVersion.source,
      failedReason: script.failedReason,
      videoCount: sql<number>`(select count(*) from ${video} where ${video.scriptId} = ${script.id})::int`,
      updatedAt: script.updatedAt,
      createdAt: script.createdAt,
    })
    .from(script)
    .innerJoin(product, eq(product.id, script.productId))
    .leftJoin(scriptVersion, eq(scriptVersion.id, script.currentVersionId))
    .leftJoin(
      template,
      and(
        eq(template.id, script.templateId),
        eq(template.version, script.templateVersion),
        or(isNull(template.workspaceId), eq(template.workspaceId, script.workspaceId)),
      ),
    )
    .where(and(scriptFilters(params), offset === undefined && params.cursor ? lt(script.id, params.cursor) : undefined))
    .orderBy(desc(script.id))
    .limit(offset === undefined ? params.limit + 1 : params.limit)
    .offset(offset ?? 0);
}

/** Ưu tiên kịch bản AI đang viết, sau đó lấy trạng thái gần nhất của mỗi sản phẩm. */
export async function productAiScriptStatusMap(
  db: Executor,
  workspaceId: string,
  productIds: string[],
): Promise<Map<string, ScriptStatus>> {
  if (productIds.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([script.productId], { productId: script.productId, status: script.status })
    .from(script)
    .where(and(
      eq(script.workspaceId, workspaceId),
      eq(script.origin, 'ai'),
      inArray(script.productId, productIds),
      inArray(script.status, ['writing', 'ready', 'failed']),
    ))
    .orderBy(script.productId, desc(sql`${script.status} = 'writing'`), desc(script.updatedAt), desc(script.id));
  return new Map(rows.map((row) => [row.productId, row.status]));
}

/** Tên sản phẩm của kịch bản (trang chi tiết hiện kèm). */
export async function findProductName(
  db: Executor,
  { workspaceId, productId }: { workspaceId: string; productId: string },
): Promise<string | null> {
  const [row] = await db
    .select({ name: product.name })
    .from(product)
    .where(and(eq(product.id, productId), eq(product.workspaceId, workspaceId)));
  return row?.name ?? null;
}

/** Số video đã tạo từ kịch bản. */
export async function countScriptVideos(db: Executor, scriptId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(video)
    .where(eq(video.scriptId, scriptId));
  return row?.n ?? 0;
}
