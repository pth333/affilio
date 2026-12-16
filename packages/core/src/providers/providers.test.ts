import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildCloudflareUrl,
  CloudflareImageGen,
  createProviders,
  nextUtcMidnight,
  StubLlm,
  utcDay,
} from '#src/providers/index.ts';

describe('mốc hạn mức theo ngày UTC', () => {
  it('nextUtcMidnight là 00:00 UTC hôm sau', () => {
    expect(nextUtcMidnight(new Date('2026-03-31T23:59:00Z')).toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });

  it('utcDay lấy ngày theo UTC', () => {
    expect(utcDay(new Date('2026-03-31T23:59:00Z'))).toBe('2026-03-31');
  });
});

describe('createProviders — chọn LLM theo biến môi trường', () => {
  it('có GROQ_API_KEY thì LLM là Groq, ảnh vẫn stub khi thiếu Cloudflare', () => {
    const set = createProviders({ GROQ_API_KEY: 'gsk_test', GROQ_MODEL: 'openai/gpt-oss-120b' });

    expect(set.llm.provider).toBe('groq');
    expect(set.llm.model).toBe('openai/gpt-oss-120b');
    expect(set.image.provider).toBe('stub');
  });

  it('có cả Groq và Cloudflare: kịch bản qua Groq, ảnh qua Cloudflare', () => {
    const set = createProviders({
      GROQ_API_KEY: 'gsk_test',
      cloudflareEnabled: true,
      CF_ACCOUNT_ID: 'acc',
      CF_API_TOKEN: 'tok',
    });

    expect(set.llm.provider).toBe('groq');
    expect(set.image.provider).toBe('cloudflare');
    expect(set.dailyLimits.cloudflare).toBeGreaterThan(0);
  });

  it('không có Groq thì fallback Cloudflare; thiếu hết thì StubLlm', () => {
    const cloudflare = createProviders({ cloudflareEnabled: true, CF_ACCOUNT_ID: 'acc', CF_API_TOKEN: 'tok' });
    expect(cloudflare.llm.provider).toBe('cloudflare');

    const none = createProviders({});
    expect(none.llm).toBeInstanceOf(StubLlm);
    expect(none.image.provider).toBe('stub');
  });

  it('dùng CF_WORKER_AI_URL làm endpoint khi có URL tuỳ biến', () => {
    const url = buildCloudflareUrl(
      { accountId: 'acc', urlTemplate: 'https://proxy.local/accounts/${CF_ACCOUNT_ID}/ai/run/${CF_IMAGE_MODEL}' },
      '@cf/black-forest-labs/flux-1-schnell',
    );
    expect(url).toBe('https://proxy.local/accounts/acc/ai/run/@cf/black-forest-labs/flux-1-schnell');

    // Không có URL tuỳ biến thì ghép endpoint mặc định.
    expect(buildCloudflareUrl({ accountId: 'acc' }, 'model-x')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acc/ai/run/model-x',
    );
  });
});

describe('CloudflareImageGen — định dạng body theo dòng model', () => {
  const captured: RequestInit[] = [];
  const imageB64 = Buffer.from('png-bytes').toString('base64');

  function mockFetch(): void {
    captured.length = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      captured.push(init);
      return { ok: true, status: 200, json: async () => ({ success: true, result: { image: imageB64 } }) };
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('flux-2 gửi multipart/form-data (không đặt content-type JSON)', async () => {
    mockFetch();
    const gen = new CloudflareImageGen({ accountId: 'acc', apiToken: 'tok', model: '@cf/black-forest-labs/flux-2-klein-9b' });

    const out = await gen.generate({ prompt: 'desk lamp', width: 768, height: 1344, steps: 4 });

    expect(out.value.toString()).toBe('png-bytes');
    expect(captured).toHaveLength(1);
    const init = captured[0];
    expect(init?.body).toBeInstanceOf(FormData);
    expect((init?.body as FormData).get('prompt')).toBe('desk lamp');
    expect((init?.headers as Record<string, string>)['content-type']).toBeUndefined();
  });

  it('flux-1-schnell vẫn gửi JSON', async () => {
    mockFetch();
    const gen = new CloudflareImageGen({ accountId: 'acc', apiToken: 'tok', model: '@cf/black-forest-labs/flux-1-schnell' });

    await gen.generate({ prompt: 'desk lamp', width: 768, height: 1344, steps: 4 });

    const init = captured[0];
    expect(typeof init?.body).toBe('string');
    expect((init?.headers as Record<string, string>)['content-type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ prompt: 'desk lamp', steps: 4 });
  });
});
describe('CloudflareImageGen — ảnh tham chiếu (image-to-image)', () => {
  it('flux-2 gửi ảnh tham chiếu và tự đổi field khi model từ chối', async () => {
    const bodies: FormData[] = [];
    let calls = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(init.body as FormData);
      calls += 1;
      if (calls === 1) {
        return {
          ok: false,
          status: 400,
          json: async () => ({ success: false, errors: [{ message: 'unknown field input_image_0' }] }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, result: { image: Buffer.from('ref-png').toString('base64') } }) };
    });

    const gen = new CloudflareImageGen({ accountId: 'acc', apiToken: 'tok', model: '@cf/black-forest-labs/flux-2-klein-9b' });
    const out = await gen.generate({
      prompt: 'earbuds on desk',
      width: 768,
      height: 1344,
      steps: 4,
      reference: { bytes: Buffer.from('product'), mime: 'image/jpeg' },
    });

    expect(out.value.toString()).toBe('ref-png');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.get('input_image_0')).toBeInstanceOf(File);
    expect(bodies[1]?.get('input_image')).toBeInstanceOf(File);
    expect(bodies[1]?.get('prompt')).toBe('earbuds on desk');
    vi.unstubAllGlobals();
  });

  it('flux-1 (text-only) bỏ qua ảnh tham chiếu', async () => {
    const seen: RequestInit[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      seen.push(init);
      return { ok: true, status: 200, json: async () => ({ success: true, result: { image: Buffer.from('png').toString('base64') } }) };
    });
    const gen = new CloudflareImageGen({ accountId: 'acc', apiToken: 'tok', model: '@cf/black-forest-labs/flux-1-schnell' });
    await gen.generate({ prompt: 'lamp', width: 768, height: 1344, steps: 4, reference: { bytes: Buffer.from('x'), mime: 'image/jpeg' } });
    expect(typeof seen[0]?.body).toBe('string');
    vi.unstubAllGlobals();
  });
});
