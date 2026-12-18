import { z } from "zod";

export const DEFAULT_CF_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";

export const FB_GRAPH_VERSION = "v27.0";
export const FB_DEFAULT_SCOPES = [
  "pages_show_list",
  "pages_manage_posts",
  "pages_read_engagement",
  "pages_manage_engagement",
] as const;

/** Chuỗi rỗng trong .env coi như không đặt. */
const optionalString = z
  .string()
  .optional()
  .transform((v) =>
    v === undefined || v.trim() === "" ? undefined : v.trim(),
  );

const boolString = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((v) => v === "true" || v === "1");

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  DATABASE_URL: z.string().url(),

  API_HOST: z.string().default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().default(3100),
  MIGRATE_ON_START: boolString,

  WORKER_ID: optionalString,
  WORKER_LLM_CONCURRENCY: z.coerce.number().int().min(1).default(2),
  WORKER_RENDER_CONCURRENCY: z.coerce.number().int().min(1).default(1),

  TEMPORAL_ADDRESS: z.string().default("localhost:7233"),
  TEMPORAL_NAMESPACE: z.string().default("default"),

  STORAGE_DRIVER: z.enum(["local", "r2"]).default("local"),
  STORAGE_DIR: z.string().default("./storage"),
  /** Cloudflare R2 (S3-compatible). Bắt buộc khi STORAGE_DRIVER=r2. */
  R2_ACCOUNT_ID: optionalString,
  R2_ACCESS_KEY_ID: optionalString,
  R2_SECRET_ACCESS_KEY: optionalString,
  R2_BUCKET: optionalString,
  /** Mặc định https://<account>.r2.cloudflarestorage.com; đặt nếu dùng endpoint S3 khác. */
  R2_ENDPOINT: optionalString,
  /** Cache local để ffmpeg/tiến trình khác đọc tệp; R2 vẫn là nơi lưu chính. */
  R2_CACHE_DIR: z.string().default("./storage-cache"),

  /** Đường dẫn/binary FFmpeg; đổi nếu không nằm trong PATH. */
  FFMPEG_BIN: z.string().default("ffmpeg"),
  /** ffprobe (cùng bộ với FFmpeg) — dùng để đọc độ dài ảnh/audio. */
  FFPROBE_BIN: z.string().default("ffprobe"),

  /** TTS: auto = Cloud nếu có cấu hình → Edge → Google → im lặng; edge; google; google-cloud; stub. */
  TTS_PROVIDER: z
    .enum(["auto", "edge", "google", "google-cloud", "stub"])
    .default("auto"),
  TTS_LANGUAGE: z.string().default("vi"),
  /** Google Cloud Text-to-Speech: dùng API key hoặc service account JSON (đường dẫn hoặc nội dung JSON). */
  GOOGLE_TTS_API_KEY: optionalString,
  GOOGLE_TTS_CREDENTIALS: optionalString,
  /** Mã ngôn ngữ Cloud TTS (khác `TTS_LANGUAGE` của Google Translate). */
  GOOGLE_TTS_LANGUAGE: z.string().default("vi-VN"),
  /** Tên giọng Cloud cho nữ/nam; template đang lưu tên Edge nên được map sang hai giọng này. */
  GOOGLE_TTS_VOICE_FEMALE: z.string().default("vi-VN-Neural2-A"),
  GOOGLE_TTS_VOICE_MALE: z.string().default("vi-VN-Neural2-D"),
  /** Thư mục font .ttf/.otf cho chữ burn vào video (tương đối tính từ gốc repo). */
  FONT_DIR: z.string().default("./assets/fonts"),
  /** Thư mục nhạc nền `<track>.mp3` cho mix nhạc. */
  MUSIC_DIR: z.string().default("./assets/music"),

  SEED_WORKSPACE_NAME: z.string().default("My Channel"),
  SEED_USER_EMAIL: z.string().email().default("admin@gmail.com"),

  CF_ACCOUNT_ID: optionalString,
  CF_API_TOKEN: optionalString,
  CF_MODEL: z.string().default("@cf/meta/llama-3.1-8b-instruct"),
  CF_IMAGE_MODEL: z.string().default(DEFAULT_CF_IMAGE_MODEL),
  CF_DAILY_NEURONS: z.coerce.number().int().min(0).default(10_000),
  CF_WORKER_AI_URL: optionalString,
  /** Tên field ảnh tham chiếu cho flux-2 (bỏ trống = tự dò input_image/image/init_image). */
  CF_IMAGE_REF_FIELD: optionalString,

  /** Facebook App (OAuth) để user bấm "Kết nối Facebook" thay vì dán token tay. */
  FB_APP_ID: optionalString,
  FB_APP_SECRET: optionalString,
  FB_OAUTH_REDIRECT: z
    .string()
    .default("http://localhost:3100/api/channels/facebook/oauth/callback"),
  FB_OAUTH_SCOPES: z.string().default(FB_DEFAULT_SCOPES.join(",")),
  FB_GRAPH_VERSION: z.string().default(FB_GRAPH_VERSION),
  /** Key AES-256-GCM mã hoá credential kênh (base64/hex 32 byte). Bỏ trống = lưu plaintext (dev). */
  CREDENTIALS_KEY: optionalString,
  /** URL web để redirect về sau khi OAuth xong. */
  WEB_APP_URL: z.string().default("http://localhost:3001"),
  /** Model image-to-image ưu tiên khi có ảnh sản phẩm; bỏ trống = dùng CF_IMAGE_MODEL nếu model đó hỗ trợ. */
  CF_IMAGE_I2I_MODEL: optionalString,

  GROQ_API_KEY: optionalString,
  GROQ_MODEL: z.string().default("openai/gpt-oss-120b"),
  GROQ_BASE_URL: z.string().url().default("https://api.groq.com/openai/v1"),
  /**
   * Trần token cho phần sinh nội dung. gpt-oss là model reasoning nên token bị tiêu cả cho suy luận;
   * để thấp (vd. 800) thì JSON kịch bản bị cắt cụt giữa chừng → parse lỗi.
   */
  LLM_SCRIPT_MAX_TOKENS: z.coerce
    .number()
    .int()
    .min(256)
    .max(32_000)
    .default(3000),
  LLM_REVISE_MAX_TOKENS: z.coerce
    .number()
    .int()
    .min(256)
    .max(32_000)
    .default(2000),
});

export type AppConfig = z.infer<typeof envSchema> & {
  /** Có token Cloudflare + (account id hoặc URL Workers AI tuỳ biến) thì gọi thật, không thì dùng Stub. */
  cloudflareEnabled: boolean;
};

let cached: AppConfig | undefined;

/** Đọc và validate biến môi trường một lần; sai thì dừng ngay khi khởi động. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (cached && env === process.env) return cached;
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Cấu hình môi trường không hợp lệ:\n${issues}`);
  }
  const config: AppConfig = {
    ...parsed.data,
    // Token là bắt buộc để xác thực; account id có thể bỏ trống nếu dùng CF_WORKER_AI_URL (proxy/worker riêng).
    cloudflareEnabled: Boolean(
      parsed.data.CF_API_TOKEN &&
      (parsed.data.CF_ACCOUNT_ID || parsed.data.CF_WORKER_AI_URL),
    ),
  };
  if (config.STORAGE_DRIVER === "r2") {
    const missing = [
      config.R2_ACCESS_KEY_ID ? null : "R2_ACCESS_KEY_ID",
      config.R2_SECRET_ACCESS_KEY ? null : "R2_SECRET_ACCESS_KEY",
      config.R2_BUCKET ? null : "R2_BUCKET",
      config.R2_ACCOUNT_ID || config.R2_ENDPOINT
        ? null
        : "R2_ACCOUNT_ID hoặc R2_ENDPOINT",
    ].filter((item): item is string => Boolean(item));
    if (missing.length > 0)
      throw new Error(`Thiếu cấu hình R2: ${missing.join(", ")}`);
  }
  if (env === process.env) cached = config;
  return config;
}
