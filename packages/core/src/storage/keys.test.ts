import { describe, expect, it } from 'vitest';
import {
  aiImageKey,
  isMediaLayoutKey,
  isWorkspaceMediaKey,
  productImageKey,
  remapLegacyStorageKey,
  renderVideoKey,
  sceneImageKey,
  sceneVideoKey,
} from '#src/storage/keys.ts';

const WS = 'ws_01M80RQZ5H976Q75QY89A8QQ78';
const OTHER_WS = 'ws_01M80RQZ5H976Q75QY89A8QQ00';

describe('khóa storage theo layout images/ – videos/', () => {
  it('ảnh luôn nằm dưới images/<ws>/, video dưới videos/<ws>/', () => {
    expect(aiImageKey(WS, 'abc.jpg')).toBe(`images/${WS}/ai/abc.jpg`);
    expect(productImageKey(WS, 'prd_1', 'x.png')).toBe(`images/${WS}/products/prd_1/x.png`);
    expect(sceneImageKey(WS, 'vid_1', 'y.jpg')).toBe(`images/${WS}/scenes/vid_1/y.jpg`);
    expect(renderVideoKey(WS, 'vid_1', 'vv_1-preview.mp4')).toBe(`videos/${WS}/renders/vid_1/vv_1-preview.mp4`);
    expect(sceneVideoKey(WS, 'vid_1', 'clip.mp4')).toBe(`videos/${WS}/scenes/vid_1/clip.mp4`);
  });

  it('bỏ dấu / thừa ở hai đầu segment', () => {
    expect(aiImageKey(WS, '/abc.jpg')).toBe(`images/${WS}/ai/abc.jpg`);
    expect(renderVideoKey(WS, 'vid_1', 'vv_1-final.mp4/')).toBe(`videos/${WS}/renders/vid_1/vv_1-final.mp4`);
  });
});

describe('remapLegacyStorageKey', () => {
  it('chuyển khóa layout cũ ws/<ws>/… sang images/ – videos/', () => {
    expect(remapLegacyStorageKey(`ws/${WS}/ai-images/hash.jpg`)).toBe(`images/${WS}/ai/hash.jpg`);
    expect(remapLegacyStorageKey(`ws/${WS}/products/prd_1/uuid.png`)).toBe(`images/${WS}/products/prd_1/uuid.png`);
    expect(remapLegacyStorageKey(`ws/${WS}/videos/vid_1/scenes/uuid.jpg`)).toBe(`images/${WS}/scenes/vid_1/uuid.jpg`);
    expect(remapLegacyStorageKey(`ws/${WS}/renders/vid_1/vv_1-preview.mp4`)).toBe(
      `videos/${WS}/renders/vid_1/vv_1-preview.mp4`,
    );
  });

  it('khóa đã ở layout mới hoặc lạ thì trả null để lệnh migrate bỏ qua', () => {
    expect(remapLegacyStorageKey(`images/${WS}/ai/hash.jpg`)).toBeNull();
    expect(remapLegacyStorageKey('templates/x.json')).toBeNull();
    expect(remapLegacyStorageKey(`ws/${WS}/la/unknown.jpg`)).toBeNull();
    expect(remapLegacyStorageKey(`ws/${WS}/renders`)).toBeNull();
  });
});

describe('isMediaLayoutKey', () => {
  it('nhận khóa đã đúng layout images/ – videos/ – audio/', () => {
    expect(isMediaLayoutKey(`images/${WS}/ai/hash.jpg`)).toBe(true);
    expect(isMediaLayoutKey(`videos/${WS}/renders/vid_1/x.mp4`)).toBe(true);
    expect(isMediaLayoutKey(`audio/${WS}/tts/x.mp3`)).toBe(true);
    expect(isMediaLayoutKey(`ws/${WS}/ai-images/hash.jpg`)).toBe(false);
    expect(isMediaLayoutKey('templates/x.json')).toBe(false);
  });
});

describe('isWorkspaceMediaKey', () => {
  it('chỉ cho tệp thuộc đúng workspace và đúng thư mục media', () => {
    expect(isWorkspaceMediaKey(`images/${WS}/ai/hash.jpg`, WS)).toBe(true);
    expect(isWorkspaceMediaKey(`videos/${WS}/renders/vid_1/x.mp4`, WS)).toBe(true);
    expect(isWorkspaceMediaKey(`audio/${WS}/tts/x.mp3`, WS)).toBe(true);
    expect(isWorkspaceMediaKey(`images/${OTHER_WS}/ai/hash.jpg`, WS)).toBe(false);
    expect(isWorkspaceMediaKey(`images/${WS}`, WS)).toBe(false);
    expect(isWorkspaceMediaKey(`images/ai/hash.jpg`, WS)).toBe(false);
    expect(isWorkspaceMediaKey(`templates/${WS}/x.json`, WS)).toBe(false);
  });

  it('vẫn chấp nhận layout cũ ws/<ws>/ trong giai đoạn chuyển tiếp', () => {
    expect(isWorkspaceMediaKey(`ws/${WS}/ai-images/hash.jpg`, WS)).toBe(true);
    expect(isWorkspaceMediaKey(`ws/${OTHER_WS}/ai-images/hash.jpg`, WS)).toBe(false);
  });
});
