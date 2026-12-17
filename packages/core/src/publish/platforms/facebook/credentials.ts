import type { ChannelRow } from '#src/publish/types.ts';

export interface FacebookCredentials {
  pageId?: string;
  accessToken?: string;
  graphVersion?: string;
}

export function readFacebookPageCredentials(channel: ChannelRow) {
  const credentials = channel.credentials as FacebookCredentials;
  return {
    pageId: (credentials.pageId ?? channel.account ?? '').trim(),
    accessToken: (credentials.accessToken ?? '').trim(),
    graphVersion: credentials.graphVersion,
  };
}
