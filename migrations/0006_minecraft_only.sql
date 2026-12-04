-- NexMCPanel: Minecraft-only template set.
-- Removes all non-Minecraft games and adds the remaining server flavors:
-- Folia, Waterfall, Travertine (PaperMC Fill API), Forge, NeoForge, Spigot
-- (installer-based, run inside a throwaway Java container), Quilt.

DELETE FROM templates
WHERE game NOT IN (
  'minecraft_java', 'minecraft_bedrock',
  'paper', 'purpur', 'fabric', 'velocity',
  'folia', 'waterfall', 'travertine',
  'forge', 'neoforge', 'spigot', 'quilt'
);

INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, memory_mb, cpu_percent, disk_mb) VALUES

('folia', 'Folia', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar folia.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"folia","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240),

('waterfall', 'Waterfall (proxy)', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -jar waterfall.jar',
 '[{"type":"waterfall","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"1024","VERSION":"latest"}'::jsonb,
 25577, 1024, 50, 2048),

('travertine', 'Travertine (proxy)', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -jar travertine.jar',
 '[{"type":"travertine","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"1024","VERSION":"latest"}'::jsonb,
 25577, 1024, 50, 2048),

('forge', 'Forge', 'latest', 'eclipse-temurin:21-jre',
 'sh run.sh nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"forge","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"4096","VERSION":"latest"}'::jsonb,
 25565, 4096, 100, 20480),

('neoforge', 'NeoForge', 'latest', 'eclipse-temurin:21-jre',
 'sh run.sh nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"neoforge","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"4096","VERSION":"latest"}'::jsonb,
 25565, 4096, 100, 20480),

('spigot', 'Spigot', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar spigot.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"spigot","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240),

('quilt', 'Quilt', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar quilt-server-launch.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"quilt","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240)
ON CONFLICT (game, version) DO NOTHING;
