// Node 24 đọc TypeScript trực tiếp. Không khởi tạo config, DB hoặc Temporal.
import {
  BUSY_STATUSES, CHANNEL_STATUSES, DECISION_STATUS, FINAL_RENDER_STATUSES, OUTPUT_SIZE_STATUSES,
  PREVIEW_STATUSES, PUBLICATION_EVENTS, PUBLISHABLE_VIDEO_STATUSES, RESTORABLE_VIDEO_STATUSES,
  REVIEW_DECISIONS, SCENE_IMAGE_STATUSES, SCRIPT_STATUSES, SCRIPT_TRANSITIONS, VIDEO_STATUSES,
  VIDEO_TRANSITIONS, canPublishToChannel, canReviewVideo, canUseScript,
} from '../packages/core/src/state.ts';

const matrix = (statuses, describe) => Object.fromEntries(statuses.map((status) => [status, describe(status)]));
const model = {
  video: matrix(VIDEO_STATUSES, (status) => ({
    transitions: VIDEO_TRANSITIONS[status],
    workerBusy: BUSY_STATUSES.includes(status),
    decisionsWithCurrentVersion: Object.fromEntries(
      REVIEW_DECISIONS.filter((decision) => canReviewVideo(status, decision, 'current'))
        .map((decision) => [decision, DECISION_STATUS[decision]]),
    ),
    restore: RESTORABLE_VIDEO_STATUSES.includes(status),
    changeOutputSize: OUTPUT_SIZE_STATUSES.includes(status),
    changeSceneMedia: SCENE_IMAGE_STATUSES.includes(status),
    preview: PREVIEW_STATUSES.includes(status),
    finalRenderWithMatchingApprovedVersion: FINAL_RENDER_STATUSES.includes(status),
    publishWithFinalAsset: PUBLISHABLE_VIDEO_STATUSES.includes(status),
  })),
  script: matrix(SCRIPT_STATUSES, (status) => ({
    transitions: SCRIPT_TRANSITIONS[status],
    usableWithVersion: canUseScript(status, 'current'),
  })),
  publication: PUBLICATION_EVENTS,
  channel: matrix(CHANNEL_STATUSES, (status) => ({
    publishIfUnarchived: canPublishToChannel({ status, archivedAt: null }),
  })),
};
console.log(JSON.stringify(model, null, 2));
