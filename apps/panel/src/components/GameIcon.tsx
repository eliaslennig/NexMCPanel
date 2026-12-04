// Official logos per Minecraft server type, downloaded from each project's
// official site/GitHub. Rendered contain-fit on a themed gradient tile.
import javaLogo from '../assets/logos/minecraft_java.png';
import bedrockLogo from '../assets/logos/minecraft_bedrock.svg';
import paperLogo from '../assets/logos/paper.png';
import purpurLogo from '../assets/logos/purpur.svg';
import foliaLogo from '../assets/logos/folia.svg';
import fabricLogo from '../assets/logos/fabric.png';
import forgeLogo from '../assets/logos/forge.jpg';
import neoforgeLogo from '../assets/logos/neoforge.png';
import spigotLogo from '../assets/logos/spigot.png';
import quiltLogo from '../assets/logos/quilt.png';
import velocityLogo from '../assets/logos/velocity.png';
import waterfallLogo from '../assets/logos/waterfall.png';
import travertineLogo from '../assets/logos/travertine.png';
import bungeecordLogo from '../assets/logos/bungeecord.png';

const LOGOS: Record<string, string> = {
  minecraft_java: javaLogo,
  minecraft_bedrock: bedrockLogo,
  paper: paperLogo,
  purpur: purpurLogo,
  folia: foliaLogo,
  fabric: fabricLogo,
  forge: forgeLogo,
  neoforge: neoforgeLogo,
  spigot: spigotLogo,
  quilt: quiltLogo,
  velocity: velocityLogo,
  waterfall: waterfallLogo,
  travertine: travertineLogo,
  bungeecord: bungeecordLogo,
};

const FALLBACK: Record<string, { emoji: string; bg: string }> = {
  minecraft_java: { emoji: '⛏️', bg: 'from-emerald-500/40 to-emerald-800/10' },
  minecraft_bedrock: { emoji: '🟦', bg: 'from-sky-500/40 to-sky-800/10' },
  paper: { emoji: '📄', bg: 'from-zinc-400/40 to-zinc-700/10' },
  purpur: { emoji: '🟣', bg: 'from-purple-500/40 to-purple-800/10' },
  folia: { emoji: '🍃', bg: 'from-green-500/40 to-green-800/10' },
  fabric: { emoji: '🧶', bg: 'from-rose-500/40 to-rose-800/10' },
  forge: { emoji: '⚒️', bg: 'from-orange-500/40 to-orange-800/10' },
  neoforge: { emoji: '🔩', bg: 'from-indigo-500/40 to-indigo-800/10' },
  spigot: { emoji: '🧱', bg: 'from-amber-600/40 to-amber-900/10' },
  quilt: { emoji: '🪡', bg: 'from-teal-500/40 to-teal-800/10' },
  velocity: { emoji: '⚡', bg: 'from-yellow-400/40 to-amber-700/10' },
  waterfall: { emoji: '💧', bg: 'from-cyan-500/40 to-cyan-800/10' },
  travertine: { emoji: '🏛️', bg: 'from-stone-400/40 to-stone-700/10' },
  bungeecord: { emoji: '🎗️', bg: 'from-red-500/40 to-red-800/10' },
};

export function GameIcon({ game, size = 40 }: { game: string; size?: number }) {
  const logo = LOGOS[game];
  const fb = FALLBACK[game] ?? { emoji: '🎮', bg: 'from-[var(--color-accent)]/40 to-[var(--color-accent)]/10' };
  return (
    <div
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br ${fb.bg}`}
      style={{ width: size, height: size }}
    >
      {logo ? (
        <img src={logo} alt="" draggable={false}
          className="h-full w-full object-contain"
          style={{ padding: size * 0.14 }} />
      ) : (
        <span style={{ fontSize: size * 0.5 }}>{fb.emoji}</span>
      )}
    </div>
  );
}
