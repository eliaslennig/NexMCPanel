// Per-game icon: emoji on a themed gradient tile. Minecraft-only panel.
const GAMES: Record<string, { emoji: string; bg: string }> = {
  minecraft_java: { emoji: '⛏️', bg: 'from-emerald-500/40 to-emerald-800/10' },
  minecraft_bedrock: { emoji: '🟦', bg: 'from-sky-500/40 to-sky-800/10' },
  paper: { emoji: '📄', bg: 'from-zinc-400/40 to-zinc-700/10' },
  purpur: { emoji: '🟣', bg: 'from-purple-500/40 to-purple-800/10' },
  fabric: { emoji: '🧶', bg: 'from-rose-500/40 to-rose-800/10' },
  folia: { emoji: '🍃', bg: 'from-green-500/40 to-green-800/10' },
  velocity: { emoji: '⚡', bg: 'from-yellow-400/40 to-amber-700/10' },
  waterfall: { emoji: '💧', bg: 'from-cyan-500/40 to-cyan-800/10' },
  travertine: { emoji: '🏛️', bg: 'from-stone-400/40 to-stone-700/10' },
  bungeecord: { emoji: '🎗️', bg: 'from-red-500/40 to-red-800/10' },
  forge: { emoji: '⚒️', bg: 'from-orange-500/40 to-orange-800/10' },
  neoforge: { emoji: '🔩', bg: 'from-indigo-500/40 to-indigo-800/10' },
  spigot: { emoji: '🧱', bg: 'from-amber-600/40 to-amber-900/10' },
  quilt: { emoji: '🪡', bg: 'from-teal-500/40 to-teal-800/10' },
};

export function gameIcon(game: string): { emoji: string; bg: string } {
  return GAMES[game] ?? { emoji: '🎮', bg: 'from-[var(--color-accent)]/40 to-[var(--color-accent)]/10' };
}

export function GameIcon({ game, size = 40 }: { game: string; size?: number }) {
  const g = gameIcon(game);
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${g.bg}`}
      style={{ width: size, height: size, fontSize: size * 0.5 }}
    >
      {g.emoji}
    </div>
  );
}
