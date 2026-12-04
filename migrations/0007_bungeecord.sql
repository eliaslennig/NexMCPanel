-- BungeeCord proxy (official builds from SpigotMC GitHub releases).
INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, memory_mb, cpu_percent, disk_mb) VALUES
('bungeecord', 'BungeeCord (proxy)', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -jar BungeeCord.jar',
 '[{"type":"bungeecord","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"1024","VERSION":"latest"}'::jsonb,
 25577, 1024, 50, 2048)
ON CONFLICT (game, version) DO NOTHING;
