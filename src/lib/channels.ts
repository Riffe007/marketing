export const CHANNELS = [
  {
    id: "linkedin",
    label: "LinkedIn post",
    guide:
      "A LinkedIn post of 120-220 words. Open with a strong first line, use short paragraphs, end with a clear call to action and 3-5 relevant hashtags.",
  },
  {
    id: "facebook",
    label: "Facebook post",
    guide:
      "A Facebook post of 60-130 words. Conversational and community-minded, one clear call to action, at most 2 hashtags.",
  },
  {
    id: "instagram",
    label: "Instagram caption",
    guide:
      "An Instagram caption of 50-120 words with a hook in the first line, then a blank line and 5-8 hashtags. Add one line at the very end starting with 'Image idea:' suggesting a photo or graphic.",
  },
  {
    id: "x",
    label: "X / short post",
    guide: "A single post of no more than 280 characters including any hashtags. No thread.",
  },
  {
    id: "email",
    label: "Email",
    guide:
      "An outreach email. The first line must be 'Subject: ...' (under 60 characters), then a blank line, then a 120-220 word body with a greeting, one clear call to action and a sign-off.",
  },
  {
    id: "newsletter",
    label: "Newsletter article",
    guide:
      "A newsletter article. The first line is a headline, then 300-450 words with 2-3 short subheadings and a closing call to action.",
  },
] as const;

export type ChannelId = (typeof CHANNELS)[number]["id"];

export const CHANNEL_IDS = CHANNELS.map((c) => c.id) as readonly string[];

export function channelLabel(id: string) {
  return CHANNELS.find((c) => c.id === id)?.label ?? id;
}

export const TONES = [
  "Warm and encouraging",
  "Direct and practical",
  "Professional",
  "Celebratory",
  "Timely reminder",
] as const;

export const AUDIENCES = [
  "Transitioning service members",
  "Veterans",
  "Military spouses and families",
  "Employers and partners",
  "Donors and supporters",
  "Volunteers",
] as const;

/** Content moves through these in order. Only an approver can move it past in_review. */
export const STATUSES = ["draft", "in_review", "approved", "posted"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  draft: "Draft",
  in_review: "Awaiting approval",
  approved: "Approved",
  posted: "Posted",
};

/** What to call an item: approved content with a date is "Scheduled". */
export function statusLabel(status: string, scheduledFor?: string | null) {
  if (status === "approved" && scheduledFor) return "Scheduled";
  return STATUS_LABELS[status as Status] ?? status;
}
