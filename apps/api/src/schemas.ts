import {
  FACEBOOK_OAUTH_RETURN_PATHS,
  MAX_VIDEO_BATCH_PRODUCTS,
  MOTIONS,
  OUTPUT_SIZES,
  PLATFORMS,
  REVIEW_DECISIONS,
  SCRIPT_NARRATION_MAX,
  SCRIPT_STATUSES,
  VIDEO_STATUSES,
  editSchema,
  templateContentSchema,
} from '@affilio/core';
import { z } from 'zod';

/**
 * Toàn bộ schema validate dữ liệu đầu vào của API. Controller chỉ làm việc với dữ liệu
 * đã qua các schema này nên service không phải kiểm tra lại kiểu.
 */

const MAX_ID_LENGTH = 64;
const idSchema = z.string().min(1).max(MAX_ID_LENGTH);
const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);

/** Tham số đường dẫn `:id`. */
export const idParamsSchema = z.object({ id: idSchema });

/** Tham số đường dẫn của một cảnh trong video. */
export const sceneParamsSchema = z.object({ id: idSchema, sceneId: idSchema });

/** Tham số đường dẫn của một version trong video. */
export const versionParamsSchema = z.object({ id: idSchema, versionId: idSchema });

/** Số trang bắt đầu từ 1. Các client cũ vẫn dùng được con trỏ. */
export const numberedPageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const pageQuerySchema = numberedPageQuerySchema.extend({
  cursor: idSchema.optional(),
});
export type NumberedPageQuery = z.infer<typeof numberedPageQuerySchema>;

export const productListQuerySchema = pageQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  category: z.string().trim().max(100).optional(),
});
export type ProductListQuery = z.infer<typeof productListQuerySchema>;

// ───────────────────────── Sản phẩm ─────────────────────────

export const createProductSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Thương hiệu/nhãn hiển thị; bỏ trống = UI suy ra từ tên. */
  brand: z.string().trim().max(100).optional(),
  /** Giá tham khảo (VND) để gợi ý sản phẩm theo mức giá của kênh. */
  price: z.number().int().min(0).max(10_000_000_000).optional(),
  affiliateUrl: httpUrl,
  sourceUrl: httpUrl.optional(),
  description: z.string().trim().max(5000).optional(),
  category: z.string().trim().max(100).optional(),
});
export type CreateProductInput = z.infer<typeof createProductSchema>;

/** Sửa hồ sơ sản phẩm: gửi trường nào sửa trường đó. */
export const updateProductSchema = createProductSchema.partial();
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

// ───────────────────────── Video ─────────────────────────

export const videoListQuerySchema = pageQuerySchema.extend({
  status: z.enum(VIDEO_STATUSES).optional(),
  channelId: idSchema.optional(),
  group: z.enum(['library', 'rendering', 'other']).optional(),
});
export type VideoListQuery = z.infer<typeof videoListQuerySchema>;

export const createVideoSchema = z.object({
  productId: idSchema,
  channelId: idSchema.optional(),
  /** Định dạng kịch bản (template); bỏ trống = template mặc định. */
  templateId: idSchema.optional(),
});
export type CreateVideoInput = z.infer<typeof createVideoSchema>;

export const createVideoBatchSchema = createVideoSchema.omit({ productId: true }).extend({
  requestId: z.uuid(),
  name: z.string().trim().min(1).max(120),
  productIds: z.array(idSchema).min(1).max(MAX_VIDEO_BATCH_PRODUCTS)
    .refine((ids) => new Set(ids).size === ids.length, 'Mỗi sản phẩm chỉ được chọn một lần'),
});
export type CreateVideoBatchInput = z.infer<typeof createVideoBatchSchema>;

/** `versionId` là bản người duyệt đang xem; service từ chối nếu đã có bản mới hơn. */
export const reviewVideoSchema = z.object({
  versionId: idSchema,
  decision: z.enum(REVIEW_DECISIONS),
});
export type ReviewVideoInput = z.infer<typeof reviewVideoSchema>;

export const addReviewNoteSchema = z.object({
  versionId: idSchema,
  sceneId: idSchema,
  text: z.string().trim().min(1).max(2000),
});
export type AddReviewNoteInput = z.infer<typeof addReviewNoteSchema>;

// ───────────────────────── Kịch bản ─────────────────────────

export const scriptListQuerySchema = pageQuerySchema.extend({
  status: z.enum(SCRIPT_STATUSES).optional(),
  productId: idSchema.optional(),
  /** Tìm theo tên sản phẩm. */
  q: z.string().trim().max(200).optional(),
});
export type ScriptListQuery = z.infer<typeof scriptListQuerySchema>;

/** Lời thoại theo đúng thứ tự cảnh (hình ảnh tự gán, không sửa ở đây). */
const narrationScenesSchema = z
  .array(z.object({ narration: z.string().trim().min(1).max(SCRIPT_NARRATION_MAX) }))
  .min(1)
  .max(20);

/** Giao worker AI viết kịch bản cho nhiều sản phẩm (mỗi sản phẩm một kịch bản). */
export const createAiScriptsSchema = z.object({
  productIds: z.array(idSchema).min(1).max(20),
  templateId: idSchema.optional(),
  idea: z.string().trim().min(1).max(1500).optional(),
}).refine((body) => Boolean(body.idea) !== Boolean(body.templateId), {
  message: 'Chọn một định dạng hoặc nhập ý tưởng cho câu chuyện.',
});
export type CreateAiScriptsInput = z.infer<typeof createAiScriptsSchema>;

/** Người dùng tự viết kịch bản. */
export const createManualScriptSchema = z.object({
  productId: idSchema,
  templateId: idSchema,
  scenes: narrationScenesSchema,
});
export type CreateManualScriptInput = z.infer<typeof createManualScriptSchema>;

/** Không có revision thì viết lại toàn bộ như trước. */
export const regenerateScriptSchema = z.object({
  revision: z.object({
    versionId: idSchema,
    prompt: z.string().trim().min(1).max(1500),
  }).optional(),
}).strict();

/** Sửa lời thoại trên đúng phiên bản đang xem. */
export const updateScriptSchema = z.object({
  versionId: idSchema,
  scenes: narrationScenesSchema,
});
export type UpdateScriptInput = z.infer<typeof updateScriptSchema>;

/** Tạo video từ đúng phiên bản kịch bản người dùng đang xem. */
export const createVideoFromScriptSchema = z.object({
  versionId: idSchema,
  channelId: idSchema.optional(),
  narration: z.object({
    format: z.enum(['mp3', 'wav', 'm4a']),
    base64: z.string().min(4).max(4 * Math.ceil((10 * 1024 * 1024) / 3)),
  }).optional(),
});

// ───────────────────────── Ảnh sản phẩm ─────────────────────────

/** Data URL base64 do trình duyệt tạo từ File; chỉ nhận png/jpeg/webp. */
export const uploadProductImageSchema = z.object({
  dataUrl: z
    .string()
    .max(8_000_000, 'Ảnh tối đa 5 MB')
    .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Ảnh phải là data URL base64 (png, jpeg hoặc webp)'),
  alt: z.string().trim().max(200).optional(),
  /** Bỏ trống: ảnh đầu tiên của sản phẩm tự thành ảnh chính. */
  isPrimary: z.boolean().optional(),
});
export type UploadProductImageInput = z.infer<typeof uploadProductImageSchema>;

export const productImageParamsSchema = z.object({ id: idSchema, imageId: idSchema });

/** Khóa tệp trên đường dẫn `/api/media/*` (chứa dấu `/` nên dùng wildcard). */
export const mediaParamsSchema = z.object({ '*': z.string().min(1).max(1024) });


/** Người duyệt sửa tay lời thoại (và tuỳ chọn hiệu ứng) của một cảnh (tạo phiên bản mới). */
export const updateSceneSchema = z.object({
  versionId: idSchema,
  narration: z.string().trim().min(1).max(400),
  /** Bỏ trống = giữ hiệu ứng hiện tại của cảnh. */
  motion: z.enum(MOTIONS).optional(),
});
export type UpdateSceneInput = z.infer<typeof updateSceneSchema>;

/** Upload clip thật (mp4/webm/mov) cho một cảnh — đường "ghép video" không dùng ảnh. */
export const uploadSceneVideoSchema = z.object({
  versionId: idSchema,
  dataUrl: z
    .string()
    .max(34_000_000, 'Clip tối đa 25 MB')
    .regex(/^data:video\/(?:mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/, 'Clip phải là data URL base64 (mp4, webm hoặc mov)'),
});
export type UploadSceneVideoInput = z.infer<typeof uploadSceneVideoSchema>;

/** Cấp URL PUT cho client (presign) — khai báo loại tệp + kích thước để server chặn sớm. */
export const presignUploadSchema = z.object({
  contentType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime']),
  sizeBytes: z.coerce.number().int().positive().max(30 * 1024 * 1024),
});
export type PresignUploadInput = z.infer<typeof presignUploadSchema>;

/** Presign cho cảnh: cần thêm version để khoá đúng bản đang sửa. */
export const presignSceneUploadSchema = presignUploadSchema.extend({ versionId: idSchema });
export type PresignSceneUploadInput = z.infer<typeof presignSceneUploadSchema>;

/** Xác nhận ảnh sản phẩm đã PUT lên storage theo key do server cấp. */
export const confirmProductImageSchema = z.object({
  key: z.string().min(10).max(500),
  alt: z.string().trim().max(200).optional(),
  isPrimary: z.boolean().optional(),
});
export type ConfirmProductImageInput = z.infer<typeof confirmProductImageSchema>;

/** Xác nhận ảnh/clip cảnh đã PUT lên storage theo key do server cấp. */
export const confirmSceneUploadSchema = z.object({
  versionId: idSchema,
  key: z.string().min(10).max(500),
});
export type ConfirmSceneUploadInput = z.infer<typeof confirmSceneUploadSchema>;

/** Đổi giọng đọc cho cả video; giọng lưu vào spec (nguồn chính), env chỉ là fallback. */
export const updateVideoVoiceSchema = z.object({
  versionId: idSchema,
  name: z.string().trim().min(1).max(80),
  language: z.string().trim().min(2).max(10).optional(),
  rate: z.number().min(0.5).max(2).optional(),
});
export type UpdateVideoVoiceInput = z.infer<typeof updateVideoVoiceSchema>;

/** Upload ảnh thật cho một cảnh trong video đang chờ duyệt. */
export const uploadSceneImageSchema = z.object({
  versionId: idSchema,
  dataUrl: z
    .string()
    .max(8_000_000, 'Ảnh tối đa 5 MB')
    .regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'Ảnh phải là data URL base64 (png, jpeg hoặc webp)'),
});
export type UploadSceneImageInput = z.infer<typeof uploadSceneImageSchema>;

/** Đổi prompt ảnh AI của một cảnh rồi sinh lại ảnh (lời thoại giữ nguyên). */
export const generateSceneImageSchema = z.object({
  versionId: idSchema,
  prompt: z.string().trim().min(3, 'Prompt ảnh tối thiểu 3 ký tự').max(1024),
});
export type GenerateSceneImageInput = z.infer<typeof generateSceneImageSchema>;

/** Lớp chữ/nhạc tuỳ chọn; mảng rỗng = không chèn. */
export const updateVideoEditSchema = z.object({
  versionId: idSchema,
  edit: editSchema,
});
export type UpdateVideoEditInput = z.infer<typeof updateVideoEditSchema>;

/** Đổi kích thước xuất; ready/failed sẽ quay về chờ duyệt. */
export const updateOutputSizeSchema = z.object({
  versionId: idSchema,
  size: z.enum(OUTPUT_SIZES),
});
export type UpdateOutputSizeInput = z.infer<typeof updateOutputSizeSchema>;

/** Khôi phục một phiên bản cũ thành version mới. */
export const restoreVideoSchema = z.object({ versionId: idSchema });
export type RestoreVideoInput = z.infer<typeof restoreVideoSchema>;

/** Dựng preview (mp4) cho phiên bản đang xem khi chưa có render. */
export const previewVideoSchema = z.object({ versionId: idSchema });
export type PreviewVideoInput = z.infer<typeof previewVideoSchema>;

/** Nhờ AI viết lại một cảnh, kèm chỉ dẫn tuỳ chọn. */
export const reviseSceneSchema = z.object({
  versionId: idSchema,
  instruction: z.string().trim().max(1000).optional(),
});
export type ReviseSceneInput = z.infer<typeof reviseSceneSchema>;

// ───────────────────────── Định dạng kịch bản ─────────────────────────

/** Tạo định dạng riêng của workspace; nội dung validate bằng schema của core. */
export const createTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  content: templateContentSchema,
});
export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export const templateListQuerySchema = numberedPageQuerySchema.extend({ tab: z.enum(['system', 'mine']).optional() });

// ───────────────────────── Đăng tải ─────────────────────────

/** Nối kênh thủ công bằng token của nền tảng. */
export const connectChannelSchema = z.object({
  platform: z.enum(PLATFORMS),
  name: z.string().trim().min(1).max(80),
  account: z.string().trim().max(80).optional(),
  accessToken: z.string().trim().min(1).max(4000),
  refreshToken: z.string().trim().min(1).max(4000).optional(),
}).refine((input) => input.platform !== 'facebook' || !!input.account, {
  path: ['account'], message: 'Kênh Facebook cần Page ID',
});
export type ConnectChannelInput = z.infer<typeof connectChannelSchema>;

export const updateChannelSchema = z.object({
  category: z.string().trim().min(1).max(100).nullable().optional(),
  series: z.string().trim().min(1).max(200).nullable().optional(),
  tone: z.string().trim().min(1).max(500).nullable().optional(),
  followers: z.number().int().min(0).max(2_147_483_647).nullable().optional(),
  archived: z.boolean().optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), { message: 'Cần thông tin để cập nhật kênh' });
export type UpdateChannelInput = z.infer<typeof updateChannelSchema>;

export const channelOverviewQuerySchema = numberedPageQuerySchema.extend({
  days: z.coerce.number().int().min(1).max(90).optional(),
  channelId: idSchema.optional(),
  tab: z.enum(['active', 'archived']).optional(),
});
export const publishQueueQuerySchema = numberedPageQuerySchema.extend({
  unposted: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
});

/** Đăng một video đã render xong lên kênh (channelId) hoặc chỉ ghi nhận nền tảng (platform). */
export const createPublicationSchema = z
  .object({
    videoId: idSchema,
    channelId: idSchema.optional(),
    platform: z.enum(PLATFORMS).optional(),
    /** Bỏ trống = dùng caption gợi ý từ spec. */
    caption: z.string().trim().max(2200).optional(),
  })
  .refine((value) => Boolean(value.channelId || value.platform), {
    message: 'cần channelId hoặc platform',
    path: ['channelId'],
  });
export type CreatePublicationInput = z.infer<typeof createPublicationSchema>;

/** Người dùng đăng tay ngoài hệ thống rồi dán link vào để ghi nhận. */
export const confirmPublicationSchema = z.object({ url: z.url({ protocol: /^https?$/ }).max(2000) });
export type ConfirmPublicationInput = z.infer<typeof confirmPublicationSchema>;

/** Tham số đường dẫn của một kênh/bản ghi đăng. */
export const channelParamsSchema = z.object({ id: idSchema });
export const publicationParamsSchema = z.object({ id: idSchema });
/** Nhập số liệu hiệu quả cho một lần đăng (views bắt buộc, các chỉ số khác tuỳ chọn). */
export const addPublicationMetricsSchema = z.object({
  checkpoint: z.enum(['1h', '24h', '7d', 'manual']),
  views: z.coerce.number().int().min(0),
  clicks: z.coerce.number().int().min(0).optional(),
  orders: z.coerce.number().int().min(0).optional(),
  revenue: z.coerce.number().min(0).optional(),
  completionRate: z.coerce.number().min(0).max(1).optional(),
});
export type AddPublicationMetricsInput = z.infer<typeof addPublicationMetricsSchema>;

/** Lọc bảng hiệu quả. */
export const metricsQuerySchema = numberedPageQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  channelId: idSchema.optional(),
});
export const facebookStartQuerySchema = z.object({ returnTo: z.enum(FACEBOOK_OAUTH_RETURN_PATHS).optional() });

/** Query Facebook trả về cho callback OAuth (`code` + `state` đã ký). */
export const facebookCallbackQuerySchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});
export type FacebookCallbackQuery = z.infer<typeof facebookCallbackQuerySchema>;
/** Số video Page lấy về từ Facebook (tab Đã đăng). */
export const facebookVideosQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  after: z.string().min(1).max(4096).optional(),
  before: z.string().min(1).max(4096).optional(),
}).refine(({ after, before }) => !(after && before), { message: 'Chỉ chọn một hướng phân trang' });
export type FacebookVideosQuery = z.infer<typeof facebookVideosQuerySchema>;
