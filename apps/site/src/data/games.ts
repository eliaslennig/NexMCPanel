import paper from '../assets/games/paper.png';
import vanilla from '../assets/games/minecraft_java.png';
import purpur from '../assets/games/purpur.svg';
import folia from '../assets/games/folia.svg';
import fabric from '../assets/games/fabric.png';
import forge from '../assets/games/forge.png';
import neoforge from '../assets/games/neoforge.png';
import spigot from '../assets/games/spigot.png';
import quilt from '../assets/games/quilt.png';
import bedrock from '../assets/games/minecraft_bedrock.svg';
import velocity from '../assets/games/velocity.png';
import waterfall from '../assets/games/waterfall.png';
import travertine from '../assets/games/travertine.png';
import bungeecord from '../assets/games/bungeecord.png';

export interface Game { name: string; img: string; note?: string }

export const games: Game[] = [
  { name: 'Paper', img: paper, note: 'default MC' },
  { name: 'Vanilla', img: vanilla, note: 'java' },
  { name: 'Purpur', img: purpur },
  { name: 'Folia', img: folia, note: 'multithreaded' },
  { name: 'Fabric', img: fabric },
  { name: 'Forge', img: forge },
  { name: 'NeoForge', img: neoforge },
  { name: 'Spigot', img: spigot },
  { name: 'Quilt', img: quilt },
  { name: 'Bedrock', img: bedrock },
  { name: 'Velocity', img: velocity },
  { name: 'Waterfall', img: waterfall },
  { name: 'Travertine', img: travertine },
  { name: 'BungeeCord', img: bungeecord },
];
