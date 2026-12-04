-- Minecraft server flavors + Velocity proxy (PaperMC API resolves builds at
-- install time; version "latest" or a specific MC version like "1.21.4").

INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, memory_mb, cpu_percent, disk_mb) VALUES
('paper', 'Paper', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar paper.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"paper","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240),

('purpur', 'Purpur', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar purpur.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"purpur","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240),

('fabric', 'Fabric', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -XX:+UseG1GC -jar fabric-server-launch.jar nogui',
 '[{"type":"write_file","path":"eula.txt","content":"eula=true\n"},{"type":"fabric","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"2048","VERSION":"latest"}'::jsonb,
 25565, 2048, 100, 10240),

('velocity', 'Velocity (proxy)', 'latest', 'eclipse-temurin:21-jre',
 'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -jar velocity.jar',
 '[{"type":"velocity","version":"${VERSION}"}]'::jsonb,
 '{"MEMORY_MB":"1024","VERSION":"latest"}'::jsonb,
 25577, 1024, 50, 2048)
ON CONFLICT (game, version) DO NOTHING;
