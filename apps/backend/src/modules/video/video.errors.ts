/** Machine-readable error codes for video classes. */
export const VideoErrorCode = {
  /** More than 15 minutes before the start. */
  VIDEO_NOT_OPEN: 'VIDEO_NOT_OPEN',
  /** More than 15 minutes after the end. */
  VIDEO_CLOSED: 'VIDEO_CLOSED',
  /** LiveKit is not set up, refuses our credentials or can't be reached. */
  VIDEO_UNAVAILABLE: 'VIDEO_UNAVAILABLE',
} as const;
