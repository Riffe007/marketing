/** Icon gradients available to agents (and used by the built-in apps). */
export const ICON_COLORS: Record<string, [string, string]> = {
  navy: ["#1c8fd0", "#04235c"],
  gold: ["#fbb945", "#d98708"],
  green: ["#4cc38a", "#1f8f5a"],
  red: ["#f0705f", "#c0392b"],
  purple: ["#9b7bea", "#5b3fc4"],
  teal: ["#3fc5d0", "#17808f"],
  orange: ["#ffab4a", "#e06a1b"],
  slate: ["#8a96a8", "#4a5568"],
};

export const AGENT_EMOJIS = ["🤖", "📣", "✉️", "📅", "🎖️", "🤝", "📰", "💡", "🧭", "🙏", "📊", "🎯"];

export function iconGradient(colors: [string, string]) {
  return `linear-gradient(145deg, ${colors[0]}, ${colors[1]})`;
}
