import { describe, expect, it } from 'vitest';
import { buildCloudflareUrl, createProviders, nextUtcMidnight, StubLlm, utcDay } from '#src/providers/index.ts';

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
