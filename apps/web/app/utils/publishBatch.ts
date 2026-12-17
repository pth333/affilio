import type { CreatePublicationBody } from '~/api/publish';
import type { PublishChannel, PublishQueueItem } from '~/types';

export interface PublishDraft {
  caption: string;
  hashtags: string;
}

export function draftFromVideo(video: PublishQueueItem): PublishDraft {
  return { caption: video.caption, hashtags: video.hashtags.join(' ') };
}

export function formatPublishCaption({ caption, hashtags }: PublishDraft): string | undefined {
  const tags = hashtags.trim().split(/\s+/)
    .filter((tag) => tag.length > 1)
    .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`));
  return [caption.trim(), tags.join(' ')].filter(Boolean).join('\n\n') || undefined;
}

export interface PublishTarget {
  key: string;
  versionId: string;
  body: CreatePublicationBody;
  videoName: string;
  channelName: string;
}

export function buildPublishTargets(
  videos: Iterable<PublishQueueItem>,
  channels: Pick<PublishChannel, 'id' | 'name'>[],
  drafts: ReadonlyMap<string, PublishDraft>,
  submitted: ReadonlySet<string>,
): PublishTarget[] {
  const targets: PublishTarget[] = [];
  for (const video of videos) {
    if (!video.videoUrl) continue;
    const caption = formatPublishCaption(drafts.get(video.versionId) ?? draftFromVideo(video));
    for (const channel of channels) {
      const key = `${video.versionId}:${channel.id}`;
      if (submitted.has(key)) continue;
      targets.push({
        key,
        versionId: video.versionId,
        body: { videoId: video.videoId, channelId: channel.id, ...(caption ? { caption } : {}) },
        videoName: video.productName,
        channelName: channel.name,
      });
    }
  }
  return targets;
}

export async function enqueuePublishTargets(
  targets: readonly PublishTarget[],
  enqueue: (body: CreatePublicationBody) => Promise<unknown>,
) {
  const sent: PublishTarget[] = [];
  const failed: { target: PublishTarget; error: unknown }[] = [];
  for (const target of targets) {
    try {
      await enqueue(target.body);
      sent.push(target);
    } catch (error) {
      failed.push({ target, error });
    }
  }
  return { sent, failed };
}
