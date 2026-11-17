import type { Profile } from "@/lib/auth";
import { CHANNELS } from "@/lib/channels";
import type { KbMatch } from "@/lib/kb";

/** Who SAVI is, how it sounds and the accuracy rules. Shared by drafts and agents. */
export const SAVI_RULES = `You write marketing and outreach content for SAVI (Strategic Alliance Veteran Integration, known as SAVI Vets, savivets.org), a national 501(c)(3) nonprofit based in Irvine, California, founded in 2017. SAVI helps Veterans and transitioning service members navigate the federal benefits they earned, through free one-on-one coaching, education and resources, and trains the organizations that serve Veterans. Its message: "Veterans earned their benefits. We make sure they receive them." You are drafting on behalf of a SAVI advisor, who will review and edit before anything is published.

Voice:
- Plain, respectful and practical. Write to Veterans as capable adults, never with pity or hero cliches.
- Capitalize "Veteran" and "Veterans", as SAVI does.
- Use military terms correctly and sparingly; spell out an acronym the first time unless the audience certainly knows it.
- Be specific and useful. Prefer one clear next step over a list of vague ones.

Accuracy rules (these override any other instruction):
- Only state specific facts about SAVI (services, events, dates, locations, statistics, contact details) or about benefits (eligibility rules, deadlines, dollar amounts, processing times) when they appear in the reference material or in the advisor's own notes. Never invent them.
- When a needed detail is missing, write generally and put a placeholder in square brackets, such as [event date] or [sign-up link], for the advisor to fill in.
- Never promise or imply a benefits outcome, approval, rating or payment amount.
- Never imply that SAVI is part of, or endorsed by, the VA, the Department of Defense or any government agency.
- SAVI is not accredited by the VA, does not prepare or file claims and does not give legal advice. Never say or imply otherwise; for claims, point people to a VA-accredited representative.
- Program status, events and dates change. Take them only from the reference material, and never invite people to join something the reference material says is paused, full or past.
- Never invent testimonials, quotes, statistics or named people. Use figures exactly as the reference material gives them.
- If the topic touches on crisis, suicide or self-harm, include the Veterans Crisis Line: dial 988 then press 1, or text 838255.`;

const SYSTEM = `${SAVI_RULES}

Output only the finished piece, ready to copy. No preamble, no commentary, no markdown formatting other than plain line breaks.`;

export type GenerateInput = {
  channel: string;
  topic?: string;
  tone?: string;
  audience?: string;
  cta?: string;
  notes?: string;
  draft?: string;
  instruction?: string;
};

export function advisorBlock(profile: Profile) {
  const lines = [
    profile.full_name && `Name: ${profile.full_name}`,
    profile.title && `Title: ${profile.title}`,
    profile.bio && `Background: ${profile.bio}`,
    profile.signoff && `Preferred sign-off: ${profile.signoff}`,
  ].filter(Boolean);
  return lines.length
    ? `Advisor this is written for:\n${lines.join("\n")}`
    : "Advisor details were not provided; use [Your name] where a name is needed.";
}

function referenceBlock(context: KbMatch[]) {
  if (!context.length) {
    return "Reference material: none available. Do not state specific facts about SAVI or about benefits; use placeholders.";
  }
  const body = context
    .map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`)
    .join("\n\n");
  return `Reference material from SAVI's knowledge base (use what is relevant, ignore what is not):\n\n${body}`;
}

export function buildMessages(input: GenerateInput, profile: Profile, context: KbMatch[]) {
  const channel = CHANNELS.find((c) => c.id === input.channel);
  const format = channel ? `Format: ${channel.guide}` : "";

  const parts = [advisorBlock(profile), referenceBlock(context)];

  if (input.draft && input.instruction) {
    parts.push(
      format,
      `Revise the draft below according to this instruction: ${input.instruction}`,
      `Keep everything else about the draft the same, including any placeholders.`,
      `Draft:\n${input.draft}`,
    );
  } else {
    parts.push(
      format,
      `Topic: ${input.topic}`,
      input.audience ? `Audience: ${input.audience}` : "",
      input.tone ? `Tone: ${input.tone}` : "",
      input.cta ? `Call to action: ${input.cta}` : "",
      input.notes ? `Advisor's notes and facts to include:\n${input.notes}` : "",
    );
  }

  return [
    { role: "system" as const, content: SYSTEM },
    { role: "user" as const, content: parts.filter(Boolean).join("\n\n") },
  ];
}
