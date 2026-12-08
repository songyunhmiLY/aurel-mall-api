export const FEEDBACK_STATUSES = ['unread', 'processing', 'done'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_CONTENT_MAX = 2000;
export const FEEDBACK_CONTACT_MAX = 128;
export const FEEDBACK_HANDLED_BY_MAX = 50;
export const FEEDBACK_NOTE_MAX = 500;
