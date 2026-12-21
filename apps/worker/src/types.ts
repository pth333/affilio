import type { AppConfig, Db, Logger, ProviderSet, Storage } from '@affilio/core';

export interface WorkerDeps {
  db: Db;
  config: AppConfig;
  providers: ProviderSet;
  storage: Storage;
  logger: Logger;
}

/** Kết quả activity viết nháp — workflow dựa vào đây để đi tiếp, chờ hạn mức hoặc dừng. */
export type DraftResult =
  | { kind: 'skipped'; reason: string }
  /** Hết hạn mức AI: workflow ngủ tới retryAt rồi thử lại, không tính lần thử. */
  | { kind: 'deferred'; retryAt: string }
  /** passed điều khiển bước dựng preview. Kết quả kiểm luật riêng được lưu trong videoCheck. */
  | { kind: 'drafted'; versionId: string; passed: boolean };

/** Kết quả activity AI viết kịch bản (thư viện kịch bản) — xong thì kịch bản sang `ready`. */
export type ScriptResult =
  | { kind: 'skipped'; reason: string }
  | { kind: 'deferred'; retryAt: string }
  | { kind: 'scripted'; versionId: string };

/** Kết quả activity AI sửa cảnh — cùng cách xử lý hạn mức như viết nháp. */
export type ReviseResult =
  | { kind: 'skipped'; reason: string }
  | { kind: 'deferred'; retryAt: string }
  | { kind: 'revised'; versionId: string };

export type RenderResult = { kind: 'done' } | { kind: 'skipped'; reason: string };

export interface RenderPreviewInput {
  workspaceId: string;
  videoId: string;
  versionId: string;
}

export interface MarkScriptFailedInput {
  revisionVersionId?: string;
  scriptId: string;
  reason: string;
}

export interface MarkFailedInput {
  versionId?: string;
  videoId: string;
  step: string;
  reason: string;
}
