export type FeedbackKind = 'idea' | 'problem' | 'praise' | 'question';
export type FeedbackStatus = 'new' | 'reviewed' | 'closed';

export interface AdminFeedback {
  id: string;
  workspace: string;
  tenantId: string;
  kind: FeedbackKind;
  rating: number | null;
  message: string;
  page: string | null;
  status: FeedbackStatus;
  teamNote: string | null;
  createdAt: string;
  from: string;
  email: string;
}

export const KIND_LABELS: Record<FeedbackKind, string> = {
  problem: 'Problem',
  idea: 'Idea',
  question: 'Question',
  praise: 'Praise',
};
export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: 'New',
  reviewed: 'Reviewed',
  closed: 'Closed',
};

export interface BetaMetrics {
  days: number;
  workspaces: {
    tenantId: string;
    workspace: string;
    createdAt: string;
    activeDays: number;
    lastActive: string | null;
    events: Record<string, number>;
  }[];
}

/** Columns on the beta metrics page: event name → heading (docs/launch/BETA_METRICS.md). */
export const METRIC_COLUMNS = [
  ['property.created', 'Properties added'],
  ['booking.created', 'Bookings'],
  ['bookings.imported', 'Booking imports'],
  ['ical_feed.added', 'iCal feeds'],
  ['pricing.applied', 'Prices applied'],
  ['report.viewed', 'Reports viewed'],
  ['member.invited', 'Invites'],
  ['feedback.sent', 'Feedback'],
] as const;
