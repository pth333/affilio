import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { DEFAULT_CF_IMAGE_MODEL } from "#src/config/index.ts";
import type { Db } from "#src/db/index.ts";
import { newId } from "#src/db/id.ts";
import { aiCallLog, quotaUsage, type AiPurpose } from "#src/db/schema.ts";
import { createTts, type TtsProvider } from "#src/providers/tts.ts";
import { STORY_SYSTEM_PROMPT } from "#src/template/index.ts";

export * from "#src/providers/tts.ts";

/**
 * Provider AI dùng chung một interface để đổi nhà cung cấp mà không sửa nghiệp vụ (mục 6 plan v4).
 * Mọi lời gọi đi qua callProvider(): giữ chỗ hạn mức → gọi → ghi ai_call_log.
 */

export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ProviderResult<T> {
  value: T;
  /** Đơn vị tiêu tốn thực tế (neurons/ký tự). */
  units: number;
}

export interface LlmProvider {
  readonly provider: string;
  readonly model: string;
  /** Ước lượng đơn vị trước khi gọi, để giữ chỗ hạn mức. */
  estimateUnits(req: LlmRequest): number;
  complete(
    req: LlmRequest,
    signal?: AbortSignal,
  ): Promise<ProviderResult<string>>;
}

export interface ImageRequest {
  prompt: string;
  width: number;
  height: number;
  steps: number;
  /** Ảnh tham chiếu (vd. ảnh sản phẩm) cho model image-to-image; model text-to-image bỏ qua. */
  reference?: { bytes: Buffer; mime: string };
}

export interface ImageGenProvider {
  readonly provider: string;
  readonly model: string;
  /** Model thực tế cho request: có ảnh tham chiếu thì ưu tiên model image-to-image (nếu cấu hình). */
  modelFor(hasReference: boolean): string;
  /** Có gửi được ảnh tham chiếu (image-to-image) hay chỉ text-to-image. */
  supportsReference(): boolean;
  estimateUnits(req: ImageRequest): number;
  generate(
    req: ImageRequest,
    signal?: AbortSignal,
  ): Promise<ProviderResult<Buffer>>;
}

export interface ClipGenProvider {
  readonly provider: string;
  readonly model: string;
  generate(
    prompt: string,
    durationSec: number,
    signal?: AbortSignal,
  ): Promise<ProviderResult<Buffer>>;
}

// ───────────────────────── Stub (dev/test, không cần khóa) ─────────────────────────

const STUB_ROLES = new Set([
  "hook",
  "intro",
  "problem",
  "benefit",
  "demo",
  "proof",
  "compare",
  "cta",
]);
/** Cảnh cần prompt ảnh AI; demo/proof bắt buộc dùng ảnh sản phẩm thật nên prompt = null. */
const STUB_AI_IMAGE_ROLES = new Set([
  "hook",
  "intro",
  "problem",
  "benefit",
  "compare",
]);

/** Đọc thứ tự cảnh mà template yêu cầu từ system prompt (dạng "1. hook — ..."). */
function stubRoles(system: string): string[] {
  const roles = Array.from(system.matchAll(/^\s*\d+\.\s*([a-z_]+)/gm))
    .map((match) => match[1] ?? "")
    .filter((role) => STUB_ROLES.has(role));
  return roles.length > 0 ? roles : ["hook", "benefit", "demo", "cta"];
}

function stubNarration(role: string, productName: string): string {
  switch (role) {
    case "hook":
      return `Bạn đã thử ${productName} chưa?`;
    case "intro":
      return `Hôm nay mình giới thiệu ${productName}.`;
    case "problem":
      return "Cách cũ khiến việc này mất thời gian hơn cần thiết.";
    case "benefit":
      return `${productName} giúp việc hằng ngày gọn gàng hơn hẳn.`;
    case "demo":
      return "Dùng rất đơn giản, chỉ vài bước là xong.";
    case "proof":
      return "Mình dùng thử hai tuần rồi, vẫn ổn định như ngày đầu.";
    case "compare":
      return "So với lựa chọn cùng giá, cái này chắc chắn hơn.";
    default:
      return "Link mua mình để ở phần mô tả nhé.";
  }
}

/** Trả kịch bản JSON theo đúng định dạng template để chạy trọn luồng mà không tốn hạn mức. */
export class StubLlm implements LlmProvider {
  readonly provider = "stub";
  readonly model = "stub-llm";

  estimateUnits(): number {
    return 0;
  }

  async complete(req: LlmRequest): Promise<ProviderResult<string>> {
    const productName =
      /Sản phẩm:\s*(.+)/.exec(req.prompt)?.[1]?.trim() ?? "sản phẩm";
    if (req.system === STORY_SYSTEM_PROMPT) {
      const scenes = [
        { title: "Chiếc hộp biết chạy", narration: "Mít vừa giấu xong món quà thì cái hộp tự chạy!", prompt: "a moving gift box" },
        { title: "Cuộc đuổi bắt", narration: "Cậu đuổi theo, cái hộp lại chui tọt xuống gầm giường.", prompt: "a boy chasing a box under a bed" },
        { title: "Cái đuôi ló ra", narration: "Một cái đuôi thò ra. Thì ra Mướp cũng muốn được gói làm quà!", prompt: "a cat tail sticking out of a box" },
        { title: "Hai món quà", narration: `Mẹ nhận được ${productName}. Còn Mướp nhận luôn cái hộp.`, prompt: "a happy mother and a cat in a box" },
      ].map((scene) => ({ ...scene, prompt: `${scene.prompt}, vertical 9:16` }));
      return { value: JSON.stringify({ scenes }), units: 0 };
    }
    const script = {
      scenes: stubRoles(req.system).map((role) => ({
        role,
        narration: stubNarration(role, productName),
        prompt: STUB_AI_IMAGE_ROLES.has(role)
          ? `product photo for ${role} scene, vertical 9:16, soft light`
          : null,
      })),
    };
    return { value: JSON.stringify(script), units: 0 };
  }
}

/** PNG 1×1 trong suốt, đủ để luồng render chạy thử. */
const STUB_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

export class StubImageGen implements ImageGenProvider {
  readonly provider = "stub";
  readonly model = "stub-image";

  modelFor(): string {
    return this.model;
  }

  supportsReference(): boolean {
    return false;
  }

  estimateUnits(): number {
    return 0;
  }

  async generate(): Promise<ProviderResult<Buffer>> {
    return { value: STUB_PNG, units: 0 };
  }
}

// ───────────────────────── Cloudflare Workers AI ─────────────────────────

const cfEnvelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ message: z.string() }).loose()).default([]),
  result: z.unknown(),
});
const cfTextResult = z.object({ response: z.string() }).loose();
const cfImageResult = z.object({ image: z.string() }).loose();

export interface CloudflareOptions {
  /** Bỏ trống được nếu dùng `urlTemplate` (proxy/worker riêng không cần account id). */
  accountId?: string;
  apiToken: string;
  model: string;
  /** Model image-to-image dùng khi có ảnh tham chiếu (ưu tiên hơn `model`). */
  i2iModel?: string;
  /** URL Workers AI tuỳ biến; hỗ trợ placeholder ${CF_ACCOUNT_ID}, ${CF_MODEL}, ${CF_IMAGE_MODEL}. */
  urlTemplate?: string;
  /** Ép tên field ảnh tham chiếu (bỏ trống = tự dò input_image/image/init_image). */
  imageRefField?: string;
  timeoutMs?: number;
}

/**
 * URL gọi Cloudflare Workers AI: dùng `urlTemplate` nếu có (thay placeholder), không thì ghép
 * `https://api.cloudflare.com/client/v4/accounts/<accountId>/ai/run/<model>` như tài liệu.
 */
export function buildCloudflareUrl(
  opts: Pick<CloudflareOptions, "accountId" | "urlTemplate">,
  model: string,
): string {
  const accountId = encodeURIComponent(opts.accountId ?? "");
  if (opts.urlTemplate) {
    return opts.urlTemplate
      .replaceAll("${CF_ACCOUNT_ID}", accountId)
      .replaceAll("${CF_MODEL}", model)
      .replaceAll("${CF_IMAGE_MODEL}", model);
  }
  return `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
}

/**
 * Body gửi Cloudflare: JSON cho hầu hết model, `multipart/form-data` cho dòng FLUX.2
 * (flux-2-klein chỉ nhận multipart, gửi JSON sẽ bị "required properties at '/' are 'multipart'").
 */
type CfBody = { json: unknown } | { form: FormData };

/** Model ảnh chỉ nhận multipart/form-data (dòng FLUX.2 trở lên). */
const CF_MULTIPART_IMAGE_MODEL = /flux-2/i;

/**
 * Model nhận `width`/`height` để sinh ảnh đúng tỉ lệ. flux-1-schnell không nhận (luôn trả ảnh vuông)
 * nên không gửi kèm để tránh bị từ chối body.
 */
const CF_SIZED_IMAGE_MODEL = /flux-2|stable-diffusion|sdxl/i;

function imageForm(req: ImageRequest, includeSize: boolean, refField?: string): FormData {
  const form = new FormData();
  form.append("prompt", req.prompt);
  if (includeSize) {
    form.append("width", String(req.width));
    form.append("height", String(req.height));
  }
  if (req.reference && refField) {
    const ext = req.reference.mime.includes("png") ? "png" : req.reference.mime.includes("webp") ? "webp" : "jpg";
    form.append(refField, new Blob([new Uint8Array(req.reference.bytes)], { type: req.reference.mime }), `reference.${ext}`);
  }
  return form;
}

/**
 * Tên field ảnh đầu vào mà Workers AI có thể dùng cho dòng flux-2; dò lần lượt và nhớ field chạy được
 * để các ảnh sau không phải thử lại (tránh tốn 1 request lỗi mỗi lần).
 */
const CF_REF_FIELDS = ["input_image_0", "input_image", "image", "init_image"] as const;
const cfRefFieldByModel = new Map<string, string>();

function isMultipartError(err: unknown): boolean {
  return err instanceof Error && /multipart/i.test(err.message);
}

async function cfRun(
  opts: CloudflareOptions,
  body: CfBody,
  signal?: AbortSignal,
): Promise<unknown> {
  const url = buildCloudflareUrl(opts, opts.model);
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 60_000);
  const isForm = "form" in body;
  const requestBody = isForm ? body.form : JSON.stringify(body.json);
  const res = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${opts.apiToken}`,
      // FormData tự đặt content-type kèm boundary; đặt tay sẽ làm hỏng request.
      ...(isForm ? {} : { "content-type": "application/json" }),
    },
    body: requestBody,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });

  try {
    const json: unknown = await res.json().catch((err: unknown) => {
      throw new Error(`Cloudflare trả về không phải JSON (HTTP ${res.status})`, {
        cause: err,
      });
    });
    const envelope = cfEnvelope.safeParse(json);
    if (!envelope.success)
      throw new Error(`Cloudflare trả về sai định dạng (HTTP ${res.status})`);
    if (!res.ok || !envelope.data.success) {
      const msg =
        envelope.data.errors.map((e) => e.message).join("; ") ||
        `HTTP ${res.status}`;
      throw new Error(`Cloudflare lỗi: ${msg}`);
    }
    return envelope.data.result;
  } catch (err) {
    console.error(JSON.stringify({
      event: "cloudflare_request_failed",
      model: opts.model,
      endpoint: opts.urlTemplate ? "custom" : "cloudflare",
      status: res.status,
      cfRay: res.headers?.get("cf-ray"),
      contentType: isForm ? "multipart/form-data" : "application/json",
      requestBody: requestBody instanceof FormData
        ? Array.from(requestBody, ([field, value]) => ({
            field,
            value: typeof value === "string"
              ? value
              : { name: value.name, type: value.type, size: value.size },
          }))
        : requestBody,
      error: err instanceof Error ? err.message : String(err),
    }));
    throw err;
  }
}

/** Ước lượng thô: ~4 ký tự/token, neurons tỉ lệ với token. Chỉ để giữ chỗ, số thật ghi sau. */
const NEURONS_PER_1K_TOKENS = 30;

export class CloudflareLlm implements LlmProvider {
  readonly provider = "cloudflare";
  readonly model: string;

  constructor(private readonly opts: CloudflareOptions) {
    this.model = opts.model;
  }

  estimateUnits(req: LlmRequest): number {
    const tokens =
      (req.system.length + req.prompt.length) / 4 + (req.maxTokens ?? 800);
    return Math.ceil((tokens / 1000) * NEURONS_PER_1K_TOKENS);
  }

  async complete(
    req: LlmRequest,
    signal?: AbortSignal,
  ): Promise<ProviderResult<string>> {
    const result = await cfRun(
      this.opts,
      {
        json: {
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.prompt },
          ],
          max_tokens: req.maxTokens ?? 800,
          temperature: req.temperature ?? 0.7,
        },
      },
      signal,
    );
    const parsed = cfTextResult.safeParse(result);
    if (!parsed.success)
      throw new Error("Cloudflare LLM không trả về trường response");
    return { value: parsed.data.response, units: this.estimateUnits(req) };
  }
}

export interface GroqOptions {
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export const GROQ_DEFAULT_BASE_URL = "https://api.groq.com/openai/v1";

/** Groq trả theo chuẩn OpenAI: `choices[0].message.content` + `usage.total_tokens`. */
const groqCompletionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z.object({ total_tokens: z.number().optional() }).optional(),
});

/** Gọi Groq (một request chat completion); trả nội dung kịch bản + số token đã dùng. */
async function groqRun(
  opts: GroqOptions,
  body: unknown,
  signal?: AbortSignal,
): Promise<{ content: string; tokens: number | null }> {
  const baseUrl = (opts.baseUrl ?? GROQ_DEFAULT_BASE_URL).replace(/\/+$/, "");
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 60_000);
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${opts.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });

  const json: unknown = await res.json().catch((err: unknown) => {
    throw new Error(`Groq trả về không phải JSON (HTTP ${res.status})`, {
      cause: err,
    });
  });
  if (!res.ok) {
    const detail =
      typeof json === "object" && json !== null && "error" in json
        ? JSON.stringify((json as { error: unknown }).error).slice(0, 300)
        : `HTTP ${res.status}`;
    throw new Error(`Groq lỗi: ${detail}`);
  }
  const parsed = groqCompletionSchema.safeParse(json);
  if (!parsed.success)
    throw new Error(`Groq trả về sai định dạng (HTTP ${res.status})`);
  const choice = parsed.data.choices[0];
  const content = choice?.message.content;
  if (!content) {
    // Model reasoning (gpt-oss) có thể tiêu hết max_tokens cho phần suy luận → content rỗng.
    throw new Error(
      `Groq không trả về nội dung (finish_reason: ${choice?.finish_reason ?? 'không rõ'}) - thử tăng max_tokens hoặc giảm độ dài yêu cầu`,
    );
  }
  return { content, tokens: parsed.data.usage?.total_tokens ?? null };
}

/**
 * LLM qua Groq (API tương thích OpenAI) — dùng cho bước viết kịch bản.
 * `units` trả về là token (Groq tính tiền theo token) để `ai_call_log` phản ánh chi phí thật.
 */
export class GroqLlm implements LlmProvider {
  readonly provider = "groq";
  readonly model: string;

  constructor(private readonly opts: GroqOptions) {
    this.model = opts.model;
  }

  /** Ước lượng token (~4 ký tự/token) + phần sinh ra, để giữ chỗ hạn mức trước khi gọi. */
  estimateUnits(req: LlmRequest): number {
    return Math.ceil(
      (req.system.length + req.prompt.length) / 4 + (req.maxTokens ?? 800),
    );
  }

  async complete(
    req: LlmRequest,
    signal?: AbortSignal,
  ): Promise<ProviderResult<string>> {
    const { content, tokens } = await groqRun(
      this.opts,
      {
        model: this.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
        max_tokens: req.maxTokens ?? 800,
        temperature: req.temperature ?? 0.7,
      },
      signal,
    );
    return { value: content, units: tokens ?? this.estimateUnits(req) };
  }
}

export class CloudflareImageGen implements ImageGenProvider {
  readonly provider = "cloudflare";
  readonly model: string;

  constructor(private readonly opts: CloudflareOptions) {
    this.model = opts.model;
  }

  /** Model dùng được ảnh reference (chỉ dòng flux-2 nhận multipart input_image), ưu tiên i2iModel. */
  private referenceModel(): string | null {
    if (this.opts.i2iModel && CF_MULTIPART_IMAGE_MODEL.test(this.opts.i2iModel)) return this.opts.i2iModel;
    if (CF_MULTIPART_IMAGE_MODEL.test(this.model)) return this.model;
    return null;
  }

  /** Có ảnh reference + có model nhận ảnh → dùng model đó; ngược lại dùng model chính (text-to-image). */
  modelFor(hasReference: boolean): string {
    return hasReference ? (this.referenceModel() ?? this.model) : this.model;
  }

  supportsReference(): boolean {
    return this.referenceModel() !== null;
  }

  estimateUnits(req: ImageRequest): number {
    // flux-1-schnell: ~4.8 neurons/512x512 tile + ~9.6/step (ước lượng, xem bảng giá CF).
    const tiles = Math.ceil((req.width * req.height) / (512 * 512));
    return Math.ceil(tiles * 4.8 + req.steps * 9.6);
  }

  async generate(
    req: ImageRequest,
    signal?: AbortSignal,
  ): Promise<ProviderResult<Buffer>> {
    // Ưu tiên image-to-image: có ảnh reference + có model i2i thì dùng model i2i;
    // không có thì fallback text-to-image bằng model chính.
    const model = this.modelFor(Boolean(req.reference));
    const opts: CloudflareOptions = model === this.opts.model ? this.opts : { ...this.opts, model };
    const includeSize = CF_SIZED_IMAGE_MODEL.test(model);
    const json: CfBody = {
      json: { prompt: req.prompt, steps: req.steps, ...(includeSize ? { width: req.width, height: req.height } : {}) },
    };
    const form: CfBody = { form: imageForm(req, includeSize) };

    const parse = (value: unknown): ProviderResult<Buffer> => {
      const parsed = cfImageResult.safeParse(value);
      if (!parsed.success) throw new Error("Cloudflare image không trả về trường image");
      return { value: Buffer.from(parsed.data.image, "base64"), units: this.estimateUnits(req) };
    };

    // Ảnh tham chiếu (image-to-image) chỉ gửi được qua multipart của dòng flux-2.
    // Tên field khác nhau giữa các bản model → thử lần lượt và nhớ field chạy được.
    if (req.reference && CF_MULTIPART_IMAGE_MODEL.test(model)) {
      const preferred = this.opts.imageRefField ?? cfRefFieldByModel.get(model);
      const fields = preferred ? [preferred, ...CF_REF_FIELDS.filter((field) => field !== preferred)] : [...CF_REF_FIELDS];
      let lastError: unknown;
      for (const field of fields) {
        try {
          const result = await cfRun(opts, { form: imageForm(req, includeSize, field) }, signal);
          cfRefFieldByModel.set(model, field);
          return parse(result);
        } catch (err) {
          lastError = err;
          const text = err instanceof Error ? err.message : String(err);
          // Chỉ thử field tiếp khi lỗi do model không nhận field/ảnh đó; lỗi mạng/hạn mức thì dừng.
          if (!/400|bad input|invalid|unknown|unexpected|required/i.test(text)) throw err;
        }
      }
      throw lastError instanceof Error ? lastError : new Error("Cloudflare không nhận ảnh tham chiếu");
    }

    // FLUX.2 chỉ nhận multipart; các model cũ (flux-1-schnell, SDXL) nhận JSON.
    // Nếu model lạ báo cần multipart thì gửi lại dạng form đúng một lần.
    let result: unknown;
    if (CF_MULTIPART_IMAGE_MODEL.test(model)) {
      result = await cfRun(opts, form, signal);
    } else {
      try {
        result = await cfRun(opts, json, signal);
      } catch (err) {
        if (!isMultipartError(err)) throw err;
        result = await cfRun(opts, form, signal);
      }
    }

    return parse(result);
  }
}

export interface ProviderSet {
  llm: LlmProvider;
  image: ImageGenProvider;
  tts: TtsProvider;
  /** Hạn mức ngày theo provider; không có = không giới hạn (stub). */
  dailyLimits: Record<string, number>;
}

const DEFAULT_CF_LLM_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const DEFAULT_CF_DAILY_NEURONS = 10_000;
const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

/**
 * Chọn provider theo biến môi trường:
 * - LLM (viết kịch bản): Groq nếu có `GROQ_API_KEY` → Cloudflare nếu đủ khoá → Stub.
 * - Ảnh: luôn Cloudflare nếu đủ khoá (Groq không sinh ảnh) → Stub.
 */
export function createProviders(config: {
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  GROQ_BASE_URL?: string;
  cloudflareEnabled?: boolean;
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  CF_MODEL?: string;
  CF_IMAGE_MODEL?: string;
  CF_DAILY_NEURONS?: number;
  /** URL Workers AI tuỳ biến (thay cho account id + endpoint mặc định). */
  CF_WORKER_AI_URL?: string;
  /** Ép tên field ảnh tham chiếu cho flux-2; bỏ trống = tự dò. */
  CF_IMAGE_REF_FIELD?: string;
  /** Model image-to-image ưu tiên khi có ảnh sản phẩm; không có thì dùng CF_IMAGE_MODEL. */
  CF_IMAGE_I2I_MODEL?: string;
  /** TTS: `auto` thử Cloud (nếu cấu hình) → Edge → Google rồi fallback im lặng. */
  TTS_PROVIDER?: "auto" | "edge" | "google" | "google-cloud" | "stub";
  TTS_LANGUAGE?: string;
  GOOGLE_TTS_API_KEY?: string;
  GOOGLE_TTS_CREDENTIALS?: string;
  GOOGLE_TTS_LANGUAGE?: string;
  GOOGLE_TTS_VOICE_FEMALE?: string;
  GOOGLE_TTS_VOICE_MALE?: string;
}): ProviderSet {
  const apiToken = config.CF_API_TOKEN;
  const accountId = config.CF_ACCOUNT_ID ?? "";
  const urlTemplate = config.CF_WORKER_AI_URL;
  const cloudflare =
    config.cloudflareEnabled && apiToken && (accountId || urlTemplate)
      ? {
          accountId,
          apiToken,
          ...(urlTemplate ? { urlTemplate } : {}),
          ...(config.CF_IMAGE_REF_FIELD ? { imageRefField: config.CF_IMAGE_REF_FIELD } : {}),
        }
      : null;
  const groqKey = config.GROQ_API_KEY?.trim();

  const llm: LlmProvider = groqKey
    ? new GroqLlm({
        apiKey: groqKey,
        model: config.GROQ_MODEL ?? DEFAULT_GROQ_MODEL,
        ...(config.GROQ_BASE_URL ? { baseUrl: config.GROQ_BASE_URL } : {}),
      })
    : cloudflare
      ? new CloudflareLlm({
          ...cloudflare,
          model: config.CF_MODEL ?? DEFAULT_CF_LLM_MODEL,
        })
      : new StubLlm();

  return {
    llm,
    image: cloudflare
      ? new CloudflareImageGen({
          ...cloudflare,
          model: config.CF_IMAGE_MODEL ?? DEFAULT_CF_IMAGE_MODEL,
          ...(config.CF_IMAGE_I2I_MODEL ? { i2iModel: config.CF_IMAGE_I2I_MODEL } : {}),
        })
      : new StubImageGen(),
    tts: createTts({
      mode: config.TTS_PROVIDER ?? "auto",
      ...(config.TTS_LANGUAGE ? { language: config.TTS_LANGUAGE } : {}),
      googleCloud: {
        ...(config.GOOGLE_TTS_API_KEY ? { apiKey: config.GOOGLE_TTS_API_KEY } : {}),
        ...(config.GOOGLE_TTS_CREDENTIALS ? { credentials: config.GOOGLE_TTS_CREDENTIALS } : {}),
        language: config.GOOGLE_TTS_LANGUAGE,
        voices: { female: config.GOOGLE_TTS_VOICE_FEMALE, male: config.GOOGLE_TTS_VOICE_MALE },
      },
    }),
    dailyLimits: cloudflare
      ? { cloudflare: config.CF_DAILY_NEURONS ?? DEFAULT_CF_DAILY_NEURONS }
      : {},
  };
}

// ───────────────────────── callProvider: hạn mức + log ─────────────────────────

export function utcDay(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Hạn mức ngày reset lúc 00:00 UTC — thời điểm thử lại khi hết hạn mức. */
export function nextUtcMidnight(now: Date = new Date()): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  );
}

export interface CallContext {
  workspaceId: string;
  purpose: AiPurpose;
  provider: string;
  model: string;
  estUnits: number;
  /** undefined = không giới hạn. */
  dailyLimit: number | undefined;
  jobId?: string;
  videoId?: string;
  /** Lưu prompt vào log để debug (cắt ngắn). */
  prompt?: string;
}

export type CallOutcome<T> =
  | { ok: true; value: T; units: number }
  | { ok: false; reason: "quota_exceeded"; retryAt: Date };

const LOG_TEXT_LIMIT = 4000;

/** Giữ chỗ hạn mức nguyên tử: chỉ cộng khi reserved + used + est ≤ limit. */
async function reserveQuota(
  db: Db,
  ctx: CallContext,
  day: string,
  limit: number,
): Promise<boolean> {
  await db
    .insert(quotaUsage)
    .values({ workspaceId: ctx.workspaceId, provider: ctx.provider, day })
    .onConflictDoNothing();
  const rows = await db
    .update(quotaUsage)
    .set({ reserved: sql`${quotaUsage.reserved} + ${ctx.estUnits}` })
    .where(
      and(
        eq(quotaUsage.workspaceId, ctx.workspaceId),
        eq(quotaUsage.provider, ctx.provider),
        eq(quotaUsage.day, day),
        sql`${quotaUsage.reserved} + ${quotaUsage.used} + ${ctx.estUnits} <= ${limit}`,
      ),
    )
    .returning({ day: quotaUsage.day });
  return rows.length > 0;
}

async function settleQuota(
  db: Db,
  ctx: CallContext,
  day: string,
  usedUnits: number,
): Promise<void> {
  await db
    .update(quotaUsage)
    .set({
      reserved: sql`greatest(${quotaUsage.reserved} - ${ctx.estUnits}, 0)`,
      used: sql`${quotaUsage.used} + ${usedUnits}`,
    })
    .where(
      and(
        eq(quotaUsage.workspaceId, ctx.workspaceId),
        eq(quotaUsage.provider, ctx.provider),
        eq(quotaUsage.day, day),
      ),
    );
}

export async function callProvider<T>(
  db: Db,
  ctx: CallContext,
  fn: () => Promise<ProviderResult<T>>,
  describeOutput: (value: T) => string = () => "",
): Promise<CallOutcome<T>> {
  const day = utcDay();
  const limited = ctx.dailyLimit !== undefined && ctx.estUnits > 0;
  if (
    limited &&
    ctx.dailyLimit !== undefined &&
    !(await reserveQuota(db, ctx, day, ctx.dailyLimit))
  ) {
    return { ok: false, reason: "quota_exceeded", retryAt: nextUtcMidnight() };
  }

  const started = performance.now();
  const base = {
    workspaceId: ctx.workspaceId,
    jobId: ctx.jobId ?? null,
    videoId: ctx.videoId ?? null,
    purpose: ctx.purpose,
    provider: ctx.provider,
    model: ctx.model,
    prompt: ctx.prompt?.slice(0, LOG_TEXT_LIMIT) ?? null,
  };
  try {
    const result = await fn();
    const latencyMs = Math.round(performance.now() - started);
    if (limited) await settleQuota(db, ctx, day, result.units);
    await db.insert(aiCallLog).values({
      ...base,
      id: newId("aiCall"),
      units: result.units,
      latencyMs,
      status: "ok",
      output: describeOutput(result.value).slice(0, LOG_TEXT_LIMIT) || null,
    });
    return { ok: true, value: result.value, units: result.units };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    const message = err instanceof Error ? err.message : String(err);
    // Lỗi thì trả lại phần giữ chỗ; vẫn ghi log để thấy tỉ lệ lỗi theo provider.
    if (limited) await settleQuota(db, ctx, day, 0);
    await db
      .insert(aiCallLog)
      .values({
        ...base,
        id: newId("aiCall"),
        units: 0,
        latencyMs,
        status: "error",
        error: message.slice(0, LOG_TEXT_LIMIT),
      });
    throw err;
  }
}
