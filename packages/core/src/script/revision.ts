import { z } from 'zod';
import { specHash } from '#src/spec/hash.ts';
import { narrationSeconds, validateSpec, type Scene, type VideoSpec } from '#src/spec/schema.ts';
import { extractJson } from '#src/video/draft.ts';

export const REVISION_SYSTEM_PROMPT = [
  'Bạn là biên tập viên kịch bản tiếng Việt. Chỉnh bản hiện tại theo yêu cầu mới nhất, giữ các chi tiết và câu chữ người dùng không yêu cầu sửa. Các yêu cầu cũ chỉ là ngữ cảnh.',
  'Nếu cần sáng tạo, kể bằng hành động, chi tiết và lời thoại tự nhiên, giữ mạch truyện và đặc điểm nhân vật. Không bịa công dụng, giá, ưu đãi. Không tự thêm lời mời mua.',
  'Trả duy nhất JSON chứa các cảnh cần sửa, ví dụ {"changes":[{"id":"s2","narration":"Lời mới"}]}. Dùng đúng id. Chỉ gửi trường cần đổi: title, description, narration (tiếng Việt, tối đa 400 ký tự), prompt (ảnh tiếng Anh vertical 9:16).',
  'Chỉ khi thêm, xóa hoặc đảo cảnh, gửi thêm order là danh sách toàn bộ id theo thứ tự cuối. Cảnh mới có id mới, narration và prompt. Ví dụ {"changes":[{"id":"new1","narration":"...","prompt":"..."}],"order":["s1","new1","s2"]}. Xóa cảnh bằng cách bỏ id khỏi order. Giữ 1–20 cảnh.',
].join('\n');

export function revisionContext(spec: VideoSpec, prompt: string, previous: string[]): string {
  const scenes = spec.scenes.map(({ id, title, description, narration, visual }, index) => ({
    number: index + 1, id, title, description, narration, prompt: visual.prompt,
  }));
  return JSON.stringify({ previous, scenes, prompt });
}

const revisionSchema = z.object({
  changes: z.array(z.object({
    id: z.string().min(1),
    title: z.string().trim().optional(),
    description: z.string().trim().optional(),
    narration: z.string().trim().min(1).max(400).optional(),
    prompt: z.string().trim().min(1).optional(),
  })).max(20),
  order: z.array(z.string()).min(1).max(20).optional(),
});

export function applyScriptRevision(spec: VideoSpec, text: string) {
  const { changes, order } = revisionSchema.parse(extractJson(text));
  const ids = order ?? spec.scenes.map((scene) => scene.id);
  const edits = new Map(changes.map((change) => [change.id, change]));
  if (edits.size !== changes.length || new Set(ids).size !== ids.length || changes.some(({ id }) => !ids.includes(id))) {
    throw new Error('AI trả về mã cảnh trùng hoặc ngoài kịch bản.');
  }
  const scenes = ids.map((id, index): Scene => {
    const original = spec.scenes.find((scene) => scene.id === id);
    const edit = edits.get(id);
    if (!original && (!edit?.narration || !edit.prompt)) throw new Error('Cảnh mới thiếu lời hoặc mô tả ảnh.');
    const narration = edit?.narration ?? original?.narration;
    const voice = original?.voice ?? spec.scenes[0]?.voice;
    if (!narration || !voice) throw new Error('Thiếu dữ liệu lời thoại.');
    const scene: Scene = original ? { ...original } : {
      id, role: 'story', voice, narration, lock: null, duration: narrationSeconds(narration, voice.rate),
      visual: { type: 'ai_image', asset_id: null, motion: 'static', prompt: edit?.prompt },
    };
    if (edit?.title) scene.title = edit.title;
    if (edit?.description) scene.description = edit.description;
    if (edit?.prompt && edit.prompt !== scene.visual.prompt && scene.visual.type === 'ai_image') {
      scene.visual = { ...scene.visual, prompt: edit.prompt, asset_id: null };
    }
    if (scene.narration !== narration) {
      scene.narration = narration;
      scene.duration = narrationSeconds(narration, voice.rate);
    }
    scene.id = `s${index + 1}`;
    return scene;
  });
  if (specHash(scenes) === specHash(spec.scenes)) throw new Error('AI chưa thay đổi kịch bản. Hãy mô tả cụ thể hơn.');
  return validateSpec({ ...spec, scenes });
}
