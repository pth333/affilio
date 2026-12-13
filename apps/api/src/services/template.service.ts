import { createTemplate, listTemplatePage, listTemplates, readTemplateContent, type Db, type Template, type TemplateContent } from '@affilio/core';

/**
 * Tầng nghiệp vụ của template (định dạng kịch bản): màn tạo video chọn được định dạng,
 * màn Định dạng & mẫu tạo thêm bản riêng của workspace.
 * Sửa template = thêm version mới trong DB, không sửa bản đang dùng.
 */

export interface TemplateItem {
  id: string;
  version: number;
  name: string;
  content: TemplateContent;
  /** true = template hệ thống (workspace_id null), không sửa/xoá được. */
  system: boolean;
}

function toItem(row: Template): TemplateItem {
  return {
    id: row.id,
    version: row.version,
    name: row.name,
    content: readTemplateContent(row),
    system: row.workspaceId === null,
  };
}

/** Template đang dùng được (hệ thống + của workspace), mỗi id lấy version mới nhất. */
export async function listTemplateItems(db: Db, workspaceId: string): Promise<TemplateItem[]> {
  const rows = await listTemplates(db, workspaceId);
  const seen = new Set<string>();
  const items: TemplateItem[] = [];
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    items.push(toItem(row));
  }
  return items;
}

export async function getTemplatePage(db: Db, workspaceId: string, options: Parameters<typeof listTemplatePage>[2]) {
  const result = await listTemplatePage(db, workspaceId, options);
  return { ...result, items: result.items.map(toItem) };
}

/** Tạo định dạng riêng của workspace từ nội dung người dùng khai báo (version 1). */
export async function createTemplateItem(
  db: Db,
  { workspaceId, name, content }: { workspaceId: string; name: string; content: TemplateContent },
): Promise<TemplateItem> {
  const row = await createTemplate(db, { workspaceId, name, content });
  return toItem(row);
}
