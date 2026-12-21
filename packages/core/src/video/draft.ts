import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Executor, Tx } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { asset, product, productImage, video } from '#src/db/schema.ts';
import {
  narrationSeconds,
  REAL_ONLY_ROLES,
  SCENE_ROLES,
  SPEC_SCHEMA_VERSION,
  validateSpec,
  type Scene,
  type SceneRole,
  type ValidationResult,
  type VideoSpec,
} from '#src/spec/schema.ts';
import { startDraftWorkflow, type TemporalClient } from '#src/temporal/index.ts';
import { templateSceneMotion, type TemplateContent } from '#src/template/index.ts';
import { markVideoFailed, writeAudit, type Video } from '#src/video/index.ts';

export type DraftOutcome =
  | { ok: true; video: Video; workflowId: string }
  | { ok: false; reason: 'product_not_found'; message: string };

export interface RequestDraftParams {
  workspaceId: string;
  productId: string;
  channelId?: string | undefined;
  userId: string | null;
  template?: { id: string; version: number } | undefined;
}

/** Ghi video chờ xử lý sau khi caller đã kiểm tra sản phẩm trong cùng giao dịch. */
export async function insertDraftVideo(tx: Tx, params: RequestDraftParams & { batchId?: string }): Promise<Video> {
  const { workspaceId, productId, userId, template, batchId } = params;
  const [created] = await tx.insert(video).values({
    id: newId('video'),
    workspaceId,
    productId,
    channelId: params.channelId ?? null,
    batchId: batchId ?? null,
    status: 'queued',
    createdBy: userId,
    templateId: template?.id ?? null,
    templateVersion: template?.version ?? null,
  }).returning();
  if (!created) throw new Error('không tạo được video');
  await writeAudit(tx, {
    workspaceId,
    userId,
    action: 'video.create',
    targetType: 'video',
    targetId: created.id,
    data: { productId, ...(batchId ? { batchId } : {}) },
  });
  return created;
}

/**
 * Tạo video mới cho sản phẩm rồi start workflow viết nháp trên Temporal.
 * Start sau khi commit (worker phải thấy video); start lỗi thì đánh dấu video failed để không treo ở `queued`.
 */
export async function requestDraft(db: Db, temporal: TemporalClient, params: RequestDraftParams): Promise<DraftOutcome> {
  const { workspaceId, productId } = params;
  const created = await db.transaction(async (tx) => {
    const [p] = await tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.workspaceId, workspaceId), isNull(product.archivedAt)));
    if (!p) return null;

    return insertDraftVideo(tx, params);
  });
  if (!created) return { ok: false, reason: 'product_not_found', message: 'không tìm thấy sản phẩm' };

  try {
    const { workflowId } = await startDraftWorkflow(temporal, { workspaceId, videoId: created.id });
    return { ok: true, video: created, workflowId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await markVideoFailed(db, created.id, 'drafting', `không start được workflow: ${message}`);
    throw new Error(`không start được workflow viết nháp cho video ${created.id}`, { cause: err });
  }
}

// ───────────────────────── Kịch bản LLM → spec ─────────────────────────

export function buildDraftPrompt(p: { name: string; description: string | null; category: string | null }): string {
  return [`Sản phẩm: ${p.name}`, p.category ? `Danh mục: ${p.category}` : '', p.description ? `Mô tả: ${p.description}` : '']
    .filter(Boolean)
    .join('\n');
}

const storySchema = z.object({
  scenes: z.array(z.object({
    title: z.string().trim().optional(),
    description: z.string().trim().optional(),
    narration: z.string().trim().min(1),
    prompt: z.string().trim().min(1),
  }).transform((scene) => ({ ...scene, role: 'story' as const }))).min(1).max(20),
});

const llmScriptSchema = z.object({
  scenes: z
    .array(
      z.object({
        role: z.enum(SCENE_ROLES).catch('benefit'),
        narration: z.string().min(1),
        prompt: z.string().nullish(),
      }),
    )
    .min(1)
    .max(20),
});

/** Lấy khối JSON đầu tiên trong câu trả lời (LLM hay kèm chữ thừa hoặc ```json). */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  if (start < 0) throw new Error('câu trả lời LLM không chứa JSON');
  const end = text.lastIndexOf('}');
  // Thử bản "đến `}` cuối" trước (bỏ chữ thừa sau JSON), rồi tới bản tới hết chuỗi (JSON bị cắt cụt
  // vẫn có `}` bên trong nên không được cắt ở `}` cuối).
  const slices = end > start ? [text.slice(start, end + 1), text.slice(start)] : [text.slice(start)];
  let lastError: unknown;
  for (const slice of slices) {
    try {
      return JSON.parse(slice);
    } catch (err) {
      lastError = err;
    }
    // Hay gặp: model reasoning bị hết max_tokens → JSON đứt ở cuối. Chỉ vá khi chỗ đứt nằm NGOÀI
    // chuỗi (thiếu ngoặc/đuôi phẩy), không đoán nội dung khi cắt giữa chuỗi để tránh lưu chữ cụt.
    const repaired = repairTruncatedJson(slice);
    if (repaired !== null) {
      try {
        return JSON.parse(repaired);
      } catch (err) {
        lastError = err;
      }
    }
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  throw new Error(`JSON trả về không đọc được (có thể bị cắt do hết token): ${reason}`);
}

/**
 * Vá JSON bị cắt ở cuối: đóng ngoặc còn thiếu và bỏ dấu phẩy treo.
 * Trả null khi không chắc (đang ở giữa chuỗi, hoặc JSON đã cân bằng ngoặc mà vẫn lỗi).
 */
function repairTruncatedJson(text: string): string | null {
  let inString = false;
  let escaped = false;
  const open: string[] = [];
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') open.push('}');
    else if (ch === '[') open.push(']');
    else if (ch === '}' || ch === ']') {
      if (open.pop() !== ch) return null;
    }
  }
  if (inString || open.length === 0) return null;
  const body = text.trimEnd().replace(/,$/, '');
  return body + open.reverse().join('');
}

export interface AssembleSpecInput {
  /** Các cảnh theo thứ tự: role, lời thoại, prompt ảnh (null/không có = ưu tiên ảnh sản phẩm). */
  scenes: readonly (Pick<Scene, 'role' | 'narration' | 'title' | 'description'> & { prompt?: string | null | undefined })[];
  productId: string;
  productImageIds: readonly string[];
  voice: { provider: string; name: string; language?: string | undefined };
  template?: { id: string; version: number } | undefined;
  /** Nội dung template để lấy hiệu ứng mặc định cho từng cảnh; thiếu thì không hiệu ứng. */
  templateContent?: TemplateContent | undefined;
}

/**
 * Ghép danh sách cảnh thành VideoSpec hợp lệ (dùng chung cho AI viết và người dùng tự viết):
 * - cảnh demo/proof hoặc cảnh không có prompt dùng ảnh sản phẩm thật (xoay vòng)
 * - không có ảnh sản phẩm thì bỏ cảnh demo/proof, còn lại dùng ảnh AI
 */
export function assembleSpec(input: AssembleSpecInput): ValidationResult<VideoSpec> {
  const images = input.productImageIds;
  let imageIdx = 0;
  const scenes: Scene[] = [];
  input.scenes.forEach((s, i) => {
    const role = s.role;
    const realOnly = REAL_ONLY_ROLES.includes(role);
    const useProductImage = images.length > 0 && (realOnly || !s.prompt);
    if (realOnly && !useProductImage) return;
    // Hiệu ứng do template quyết định; người dùng đổi được sau đó ở hộp duyệt.
    const motion = input.templateContent ? templateSceneMotion(input.templateContent, i) : 'static';
    scenes.push({
      id: `s${scenes.length + 1}`,
      role,
      ...(s.title ? { title: s.title } : {}),
      ...(s.description ? { description: s.description } : {}),
      lock: null,
      narration: s.narration.trim(),
      // Lưu sẵn thời lượng ước tính để timeline/render dùng cùng một nguồn; sửa lời thoại sẽ tính lại.
      duration: narrationSeconds(s.narration.trim()),
      voice: {
        provider: input.voice.provider,
        name: input.voice.name,
        ...(input.voice.language ? { language: input.voice.language } : {}),
        rate: 1,
      },
      visual: useProductImage
        ? { type: 'image', asset_id: images[imageIdx++ % images.length] ?? null, motion }
        : { type: 'ai_image', prompt: s.prompt ?? `photorealistic ${role} scene, product centered, vertical 9:16`, asset_id: null, motion },
      mascot: null,
    });
  });

  return validateSpec({
    schema: SPEC_SCHEMA_VERSION,
    product_id: input.productId,
    template: input.template ?? { id: 'default', version: 1 },
    music: null,
    scenes,
  });
}

export interface BuildSpecInput extends Omit<AssembleSpecInput, 'scenes'> {
  llmText: string;
  /**
   * Định dạng bắt buộc theo template: đúng số cảnh và đúng role theo thứ tự.
   * Bỏ trống thì lấy role do LLM trả về.
   */
  roles?: readonly SceneRole[];
  story?: boolean;
}

/** Ghép kịch bản LLM thành VideoSpec: role lấy theo template (nếu có), narration/prompt lấy từ LLM. */
export function buildDraftSpec(input: BuildSpecInput): ValidationResult<VideoSpec> {
  let script: z.infer<typeof llmScriptSchema> | z.infer<typeof storySchema>;
  try {
    const schema = input.story ? storySchema : llmScriptSchema;
    const parsed = schema.safeParse(extractJson(input.llmText));
    if (!parsed.success) return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
    script = parsed.data;
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }

  if (input.roles && input.roles.length !== script.scenes.length) {
    return {
      ok: false,
      errors: [`AI trả ${script.scenes.length} cảnh nhưng template cần ${input.roles.length} cảnh`],
    };
  }

  return assembleSpec({
    productId: input.productId,
    productImageIds: input.productImageIds,
    voice: input.voice,
    template: input.template,
    templateContent: input.templateContent,
    scenes: script.scenes.map((scene, i) => ({ ...scene, role: input.roles?.[i] ?? scene.role })),
  });
}

/**
 * Ảnh sản phẩm thật dùng cho cảnh image, theo đúng thứ tự trong thư viện (bảng `product_image`).
 * `asset` giữ tệp, `product_image` giữ liên kết + thứ tự nên một ảnh có thể dùng cho nhiều sản phẩm.
 */
export async function productImageIds(db: Executor, workspaceId: string, productId: string): Promise<string[]> {
  const rows = await db
    .select({ id: productImage.assetId })
    .from(productImage)
    .innerJoin(asset, eq(asset.id, productImage.assetId))
    .where(and(eq(productImage.workspaceId, workspaceId), eq(productImage.productId, productId)))
    .orderBy(asc(productImage.position), asc(productImage.id));
  return rows.map((r) => r.id);
}
