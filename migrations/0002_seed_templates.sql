-- Seed the initial Minecraft Java Edition template.
-- Install steps are executed by the agent; "${VERSION}" is substituted with
-- the user-selected version at server creation time.

INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, memory_mb, cpu_percent, disk_mb)
VALUES (
  'minecraft_java',
  'Minecraft Java Edition',
  'latest',
  'eclipse-temurin:21-jre',
  'java -Xms${MEMORY_MB}M -Xmx${MEMORY_MB}M -jar server.jar nogui',
  '[
    {"type":"mkdir","path":"world"},
    {"type":"write_file","path":"eula.txt","content":"eula=true\n"},
    {"type":"write_file","path":"server.properties","content":"motd=A NEX Minecraft Server\nserver-port=${PORT}\n"},
    {"type":"minecraft_java","version":"${VERSION}"}
  ]'::jsonb,
  '{"MEMORY_MB":"1024","PORT":"25565"}'::jsonb,
  25565,
  2048,
  100,
  10240
)
ON CONFLICT (game, version) DO NOTHING;
