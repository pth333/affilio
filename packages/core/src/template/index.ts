import { and, asc, desc, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { pageBounds, type Db } from '#src/db/index.ts';
import { newId } from '#src/db/id.ts';
import { template } from '#src/db/schema.ts';
import { MOTIONS, SCENE_ROLES, type Motion } from '#src/spec/schema.ts';

/**
 * Template = "định dạng kịch bản": thứ tự cảnh, giọng điệu, giọng đọc.
 * Nội dung template được ghép vào prompt cho LLM nên đổi định dạng = thêm version mới.
 */

export const templateContentSchema = z.object({
  /** Các cảnh theo đúng thứ tự muốn có trong kịch bản. */
  scenes: z
    .array(
      z.object({
        role: z.enum(SCENE_ROLES),
        /** Gợi ý nội dung cho cảnh này (đưa nguyên văn vào prompt). */
        brief: z.string().min(1).optional(),
        /** Hiệu ứng riêng cho cảnh này; bỏ trống = dùng `motion` của template. */
        motion: z.enum(MOTIONS).optional(),
      }),
    )
    .min(1)
    .max(12),
  tone: z.string().min(1).default('thân thiện, thuyết phục, không cam kết quá đà'),
  voice: z
    .object({
      provider: z.string().min(1),
      name: z.string().min(1),
      /** Ngôn ngữ BCP-47; bỏ trống thì provider tự suy ra từ tên giọng. */
      language: z.string().min(2).max(10).optional(),
    })
    .default({ provider: 'edge', name: 'vi-VN-HoaiMyNeural' }),
  /** Số câu tối đa mỗi cảnh. */
  maxSentencesPerScene: z.number().int().min(1).max(4).default(2),
  /**
   * Hiệu ứng chuyển động mặc định cho cảnh (zoom/pan). Đây là nơi duy nhất quyết định
   * hiệu ứng khi người dùng chưa chọn gì — render không tự gán.
   */
  motion: z.enum(MOTIONS).default('static'),
});
export type TemplateContent = z.infer<typeof templateContentSchema>;

/** Hiệu ứng của cảnh thứ `index`: ưu tiên khai báo riêng của cảnh, sau đó tới mặc định template. */
export function templateSceneMotion(content: TemplateContent, index: number): Motion {
  return content.scenes[index]?.motion ?? content.motion;
}

export type Template = typeof template.$inferSelect;

/** Template mặc định dùng khi video không chọn template hoặc template hỏng. */
export const FALLBACK_CONTENT: TemplateContent = {
  scenes: [
    { role: 'hook', brief: 'Nêu vấn đề hoặc điểm đau của người xem' },
    { role: 'problem', brief: 'Vì sao cách thông thường không giải quyết được' },
    { role: 'benefit', brief: 'Điểm mạnh chính, cụ thể, có số liệu nếu có' },
    { role: 'demo', brief: 'Cảnh quay thật cách dùng sản phẩm' },
    { role: 'cta', brief: 'Mời bấm link ở bio, nêu ưu đãi nếu có' },
  ],
  tone: 'thân thiện, thuyết phục, không cam kết quá đà',
  voice: { provider: 'edge', name: 'vi-VN-HoaiMyNeural' },
  maxSentencesPerScene: 2,
  motion: 'static',
};

export const DEFAULT_TEMPLATE_ID = 'tpl-ugc';

/** Template hệ thống (workspace_id null) được seed khi khởi động. */
export const DEFAULT_TEMPLATES: readonly { id: string; name: string; content: TemplateContent }[] = [
  {
    id: DEFAULT_TEMPLATE_ID,
    name: 'Review trải nghiệm (UGC)',
    content: {
      scenes: [
        { role: 'hook', brief: 'Nêu đúng nỗi đau người xem đang gặp', motion: 'zoom_in' },
        { role: 'problem', brief: 'Cách thông thường thất bại ở đâu', motion: 'zoom_in' },
        { role: 'benefit', brief: 'Điểm mạnh chính, càng cụ thể càng tốt', motion: 'zoom_in' },
        { role: 'demo', brief: 'Cảnh quay thật, thao tác sử dụng sản phẩm', motion: 'static' },
        { role: 'cta', brief: 'Mời bấm link ở bio, nhắc ưu đãi nếu có', motion: 'zoom_out' },
      ],
      tone: 'như người thật review, gần gũi, không quảng cáo lộ liễu',
      voice: { provider: 'edge', name: 'vi-VN-HoaiMyNeural' },
      maxSentencesPerScene: 2,
      motion: 'zoom_in',
    },
  },
  {
    id: 'tpl-top3',
    name: 'Top 3 lý do',
    content: {
      scenes: [
        { role: 'hook', brief: 'Hứa hẹn 3 lý do khiến người xem phải xem hết', motion: 'zoom_in' },
        { role: 'benefit', brief: 'Lý do thứ nhất, cụ thể và dễ hiểu', motion: 'pan_right' },
        { role: 'benefit', brief: 'Lý do thứ hai', motion: 'pan_right' },
        { role: 'proof', brief: 'Bằng chứng thật: ảnh sản phẩm, phản hồi người dùng', motion: 'static' },
        { role: 'cta', brief: 'Kết lại bằng lời mời mua kèm ưu đãi', motion: 'zoom_in' },
      ],
      tone: 'dứt khoát, liệt kê nhanh, nhiều thông tin',
      voice: { provider: 'edge', name: 'vi-VN-NamMinhNeural' },
      maxSentencesPerScene: 2,
      motion: 'zoom_in',
    },
  },
  {
    id: 'tpl-before-buy',
    name: 'Cảnh báo trước khi mua',
    content: {
      scenes: [
        { role: 'hook', brief: 'Cảnh báo: đừng mua nếu chưa biết điều này', motion: 'zoom_in' },
        { role: 'problem', brief: 'Sai lầm thường gặp khi chọn sản phẩm loại này', motion: 'zoom_out' },
        { role: 'benefit', brief: 'Sản phẩm này khác gì, giải quyết đúng vấn đề đó', motion: 'zoom_in' },
        { role: 'cta', brief: 'Chốt bằng link mua an toàn, chính hãng', motion: 'static' },
      ],
      tone: 'cảnh báo nhưng thiện chí, đáng tin',
      voice: { provider: 'edge', name: 'vi-VN-HoaiMyNeural' },
      maxSentencesPerScene: 2,
      motion: 'zoom_in',
    },
  },
  {
    id: 'tpl-compare',
    name: 'So sánh A vs B',
    content: {
      scenes: [
        { role: 'hook', brief: 'Đặt câu hỏi: nên chọn cái nào?', motion: 'zoom_in' },
        { role: 'compare', brief: 'So sánh trực tiếp hai lựa chọn cùng phân khúc', motion: 'pan_left' },
        { role: 'proof', brief: 'Bằng chứng thật để kết luận', motion: 'static' },
        { role: 'cta', brief: 'Kết luận + link mua sản phẩm được chọn', motion: 'static' },
      ],
      tone: 'khách quan, có so sánh, không dìm hàng quá đà',
      voice: { provider: 'edge', name: 'vi-VN-NamMinhNeural' },
      maxSentencesPerScene: 3,
      motion: 'zoom_in',
    },
  },
];

/** Ghi các template hệ thống nếu chưa có (idempotent). */
export async function seedDefaultTemplates(db: Db): Promise<void> {
  for (const item of DEFAULT_TEMPLATES) {
    await db
      .insert(template)
      .values({ id: item.id, version: 1, workspaceId: null, name: item.name, status: 'active', content: item.content })
      .onConflictDoNothing();
  }
  // Bản seed trước khi có trường hiệu ứng thì bổ sung `motion` (giữ nguyên version), để video mới
  // lấy đúng hiệu ứng mặc định của template thay vì rơi về "không hiệu ứng".
  for (const item of DEFAULT_TEMPLATES) {
    const where = and(eq(template.id, item.id), eq(template.version, 1), isNull(template.workspaceId));
    const [row] = await db.select({ content: template.content }).from(template).where(where);
    if (row && !('motion' in row.content)) await db.update(template).set({ content: item.content }).where(where);
  }
}

/** Template đang dùng được: hệ thống (workspace_id null) + của workspace, chỉ bản active. */
export async function listTemplates(db: Db, workspaceId: string): Promise<Template[]> {
  return db
    .select()
    .from(template)
    .where(and(eq(template.status, 'active'), or(isNull(template.workspaceId), eq(template.workspaceId, workspaceId))))
    .orderBy(asc(template.name), desc(template.version));
}

export async function listTemplatePage(
  db: Db, workspaceId: string, { page, limit, tab }: { page: number; limit: number; tab?: 'system' | 'mine' | undefined },
) {
  const scope = tab === 'system' ? isNull(template.workspaceId) : tab === 'mine' ? eq(template.workspaceId, workspaceId)
    : or(isNull(template.workspaceId), eq(template.workspaceId, workspaceId));
  const latest = db.selectDistinctOn([template.id]).from(template)
    .where(and(eq(template.status, 'active'), scope))
    .orderBy(template.id, desc(template.version)).as('latest_template');
  const { offset, pagination } = pageBounds(page, limit, await db.$count(latest));
  const items = await db.select().from(latest)
    .orderBy(tab === 'mine' ? desc(latest.createdAt) : asc(latest.name), asc(latest.id)).limit(limit).offset(offset);
  return { items, pagination };
}

/** Tạo định dạng riêng của workspace (version 1, active); hệ thống dùng `workspace_id = null`. */
export async function createTemplate(
  db: Db,
  { workspaceId, name, content }: { workspaceId: string; name: string; content: TemplateContent },
): Promise<Template> {
  const [row] = await db
    .insert(template)
    .values({ id: newId('template'), version: 1, workspaceId, name, status: 'active', content })
    .returning();
  if (!row) throw new Error('Không tạo được định dạng kịch bản');
  return row;
}

/** Template theo id, lấy version cao nhất đang active. */
export async function findTemplate(
  db: Db,
  { templateId, workspaceId }: { templateId: string; workspaceId: string },
): Promise<Template | undefined> {
  const [row] = await db
    .select()
    .from(template)
    .where(
      and(
        eq(template.id, templateId),
        eq(template.status, 'active'),
        or(isNull(template.workspaceId), eq(template.workspaceId, workspaceId)),
      ),
    )
    .orderBy(desc(template.version))
    .limit(1);
  return row;
}

/** Đọc nội dung template; template hỏng/thiếu trường thì quay về định dạng mặc định. */
export function readTemplateContent(row: Template): TemplateContent {
  const parsed = templateContentSchema.safeParse(row.content);
  return parsed.success ? parsed.data : FALLBACK_CONTENT;
}

/** Nội dung template đang dùng cho một video (null = dùng mặc định). */
export async function templateContentFor(db: Db, workspaceId: string, templateId: string | null): Promise<TemplateContent> {
  if (!templateId) return FALLBACK_CONTENT;
  const row = await findTemplate(db, { templateId, workspaceId });
  return row ? readTemplateContent(row) : FALLBACK_CONTENT;
}

/** Mô tả định dạng cho LLM, sinh từ nội dung template. */
export function templatePrompt(content: TemplateContent): string {
  return [
    `Kịch bản có đúng ${content.scenes.length} cảnh, theo thứ tự:`,
    ...content.scenes.map((scene, index) => `${index + 1}. ${scene.role}${scene.brief ? ` — ${scene.brief}` : ''}`),
    `Giọng điệu: ${content.tone}.`,
    `Mỗi cảnh tối đa ${content.maxSentencesPerScene} câu.`,
    'Cảnh cuối phải là lời kêu gọi hành động (cta).',
  ].join('\n');
}

export const STORY_SYSTEM_PROMPT = [
  'Bạn là biên kịch phim ngắn. Hãy biến ý tưởng của người dùng thành một câu chuyện riêng cho sản phẩm này. Tôn trọng những chi tiết họ đã chọn. Khi họ chỉ đưa một chủ đề, hãy mạnh dạn tưởng tượng phần còn lại.',
  'Bạn tự quyết định thể loại, nhân vật, góc nhìn, diễn biến, số cảnh và cách kết thúc. Ưu tiên những chi tiết cụ thể khiến khán giả hình dung được chuyện đang xảy ra và muốn biết tiếp theo sẽ thế nào.',
  'Để sản phẩm xuất hiện tự nhiên và có ý nghĩa trong câu chuyện. Bạn có thể kết thúc mà không mời mua. Chỉ dùng thông tin có căn cứ về tính năng, giá và ưu đãi.',
  'Trả duy nhất JSON {"scenes":[{"title":"Tên cảnh tự đặt","description":"Hành động nhìn thấy trong cảnh","narration":"Lời kể hoặc thoại","prompt":"English image prompt"}]}.',
  'Viết bằng tiếng Việt, riêng prompt ảnh dùng tiếng Anh, khung dọc 9:16, nhất quán nhân vật và sản phẩm tham chiếu. Chỉ narration được đọc thành tiếng. Mỗi cảnh cần lời đọc và prompt ảnh.',
  'Giới hạn kỹ thuật của video: 8–90 giây, tối đa 20 cảnh, mỗi cảnh tối đa 400 ký tự lời đọc.',
].join('\n');

export function buildDraftSystemPrompt(content: TemplateContent, mode: 'template' | 'story' = 'template'): string {
  if (mode === 'story') return STORY_SYSTEM_PROMPT;
  return [
    'Bạn viết kịch bản video ngắn dọc (TikTok/Reels) bán hàng affiliate bằng tiếng Việt.',
    'Trả về DUY NHẤT một JSON: {"scenes":[{"role":"hook|intro|problem|benefit|demo|proof|compare|cta","narration":"...","prompt":"english image prompt hoặc null"}]}',
    templatePrompt(content),
    'Cảnh demo/proof dùng ảnh thật nên prompt = null.',
    'Các cảnh khác sẽ được sinh ảnh TỪ ẢNH SẢN PHẨM THẬT làm tham chiếu: prompt tiếng Anh chỉ mô tả bối cảnh, góc chụp, hành động, ánh sáng; KHÔNG mô tả sản phẩm khác, không đổi hình dáng/màu sắc/logo; sản phẩm luôn là chủ thể chính.',
    'Prompt ảnh ngắn 1–2 câu, có "vertical 9:16", không yêu cầu chữ trong ảnh.',
    'Không cam kết quá đà (100%, khỏi hẳn, tốt nhất thế giới…).',
  ].join('\n');
}
