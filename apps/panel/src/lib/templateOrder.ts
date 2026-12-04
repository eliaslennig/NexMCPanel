// Display order: vanilla/hybrids first, proxies last.
export const TEMPLATE_ORDER = ['minecraft_java', 'paper', 'purpur', 'folia', 'fabric', 'forge', 'neoforge', 'spigot', 'quilt', 'minecraft_bedrock', 'velocity', 'waterfall', 'travertine', 'bungeecord'];

export function sortTemplates<T extends { game: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const ia = TEMPLATE_ORDER.indexOf(a.game);
    const ib = TEMPLATE_ORDER.indexOf(b.game);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
  });
}
