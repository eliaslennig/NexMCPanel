-- Additional game templates + UDP port support for templates.

ALTER TABLE templates ADD COLUMN IF NOT EXISTS udp_ports INTEGER[] NOT NULL DEFAULT '{}';

-- Minecraft Bedrock (image-based; itzg image manages its own config)
INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, udp_ports, memory_mb, cpu_percent, disk_mb)
VALUES (
  'minecraft_bedrock', 'Minecraft Bedrock', 'latest',
  'itzg/minecraft-bedrock-server:latest', '', '[]'::jsonb,
  '{"EULA":"TRUE","VERSION":"latest","GAMEMODE":"survival","DIFFICULTY":"normal","SERVER_NAME":"NEX Bedrock Server"}'::jsonb,
  19132, '{19132}', 2048, 100, 5120
) ON CONFLICT (game, version) DO NOTHING;

-- Valheim dedicated server
INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, udp_ports, memory_mb, cpu_percent, disk_mb)
VALUES (
  'valheim', 'Valheim', 'latest',
  'lloesche/valheim-server:latest', '', '[]'::jsonb,
  '{"SERVER_NAME":"NEX Valheim","WORLD":"Dedicated","PASSWORD":"changeme","PUBLIC":0}'::jsonb,
  2456, '{2456,2457,2458}', 4096, 200, 10240
) ON CONFLICT (game, version) DO NOTHING;

-- Counter-Strike 2 dedicated server
INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, udp_ports, memory_mb, cpu_percent, disk_mb)
VALUES (
  'cs2', 'Counter-Strike 2', 'latest',
  'joedwards32/cs2:latest', '', '[]'::jsonb,
  '{"SERVERNAME":"NEX CS2 Server","RCON_PASSWORD":"changeme","MAP":"de_dust2","MAXPLAYERS":"10","GOTV":"true"}'::jsonb,
  27015, '{27015}', 4096, 200, 20480
) ON CONFLICT (game, version) DO NOTHING;

-- 7 Days to Die dedicated server
INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, udp_ports, memory_mb, cpu_percent, disk_mb)
VALUES (
  '7dtd', '7 Days to Die', 'latest',
  'luigie2k/7dtd-server:latest', '', '[]'::jsonb,
  '{"ServerName":"NEX 7DTD","ServerPassword":"","ServerMaxPlayerCount":"8","ServerWorld":"NEXWorld"}'::jsonb,
  26900, '{26900}', 6144, 200, 20480
) ON CONFLICT (game, version) DO NOTHING;
