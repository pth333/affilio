import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptCredentials,
  encryptCredentials,
  generateCredentialsKey,
  isEncryptedCredentials,
  parseCredentialsKey,
} from '#src/publish/index.ts';

describe('credential kênh — mã hoá', () => {
  const key = randomBytes(32);

  it('mã hoá rồi giải mã trả lại đúng dữ liệu', () => {
    const encrypted = encryptCredentials({ pageId: 'p1', accessToken: 'secret-token' }, key);
    expect(isEncryptedCredentials(encrypted)).toBe(true);
    expect(decryptCredentials(encrypted, key)).toEqual({ pageId: 'p1', accessToken: 'secret-token' });
  });

  it('sai key thì không giải mã được', () => {
    const encrypted = encryptCredentials({ accessToken: 'x' }, key);
    expect(() => decryptCredentials(encrypted, randomBytes(32))).toThrow();
  });

  it('đã mã hoá mà thiếu CREDENTIALS_KEY thì báo rõ', () => {
    const encrypted = encryptCredentials({ accessToken: 'x' }, key);
    expect(() => decryptCredentials(encrypted, null)).toThrow(/CREDENTIALS_KEY/);
  });

  it('credential plaintext cũ vẫn đọc được (backward compat)', () => {
    expect(decryptCredentials({ accessToken: 'old' }, null)).toEqual({ accessToken: 'old' });
    expect(decryptCredentials(null, null)).toEqual({});
  });

  it('parse key base64/hex; sai độ dài thì lỗi', () => {
    expect(parseCredentialsKey(generateCredentialsKey())).toHaveLength(32);
    expect(parseCredentialsKey(key.toString('hex'))).toHaveLength(32);
    expect(parseCredentialsKey(undefined)).toBeNull();
    expect(() => parseCredentialsKey('AAAA')).toThrow(/32 byte/);
  });
});
