-- More game templates (community-maintained OCI images; env defaults are
-- passed through to the image's own configuration mechanism).

INSERT INTO templates (game, name, version, image, startup, install_steps, env_defaults, default_port, udp_ports, memory_mb, cpu_percent, disk_mb) VALUES
('terraria', 'Terraria', 'latest', 'cm2network/terraria:latest', '', '[]'::jsonb,
 '{"SERVERNAME":"NEX Terraria"}'::jsonb, 7777, '{}', 4096, 100, 10240),
('palworld', 'Palworld', 'latest', 'thijsvanloef/palworld-server-docker:latest', '', '[]'::jsonb,
 '{"SERVERNAME":"NEX Palworld","SERVERDESCRIPTION":"A NEX hosted world","ADMINPASSWORD":"admin","SERVERPASSWORD":"","MAXPLAYERS":"32"}'::jsonb,
 8211, '{8211}', 8192, 200, 20480),
('rust', 'Rust', 'latest', 'didstopia/rust-server:latest', '', '[]'::jsonb,
 '{"RUST_SERVER_LEVEL":"Procedural Map","RUST_SERVER_WORLD_SIZE":"3000","RUST_SERVER_MAXPLAYERS":"50","RUST_SERVER_SAVEDIR":"/data","RUST_SERVER_DESCRIPTION":"NEX Rust server"}'::jsonb,
 28015, '{28015}', 10240, 200, 40960),
('ark', 'ARK: Survival Ascended', 'latest', 'cm2network/ark:latest', '', '[]'::jsonb,
 '{}'::jsonb, 7777, '{7777}', 16384, 400, 102400),
('conan_exiles', 'Conan Exiles', 'latest', 'cm2network/conan-exiles:latest', '', '[]'::jsonb,
 '{}'::jsonb, 7777, '{7777}', 12288, 300, 61440),
('eco', 'Eco', 'latest', 'cm2network/eco:latest', '', '[]'::jsonb,
 '{}'::jsonb, 3000, '{3000}', 8192, 200, 20480),
('project_zomboid', 'Project Zomboid', 'latest', 'cm2network/project-zomboid:latest', '', '[]'::jsonb,
 '{}'::jsonb, 16261, '{16261}', 8192, 200, 20480),
('dayz', 'DayZ', 'latest', 'cm2network/dayz:latest', '', '[]'::jsonb,
 '{}'::jsonb, 2302, '{2302,2303,2304,2305}', 12288, 300, 40960),
('factorio', 'Factorio', 'latest', 'factoriotools/factorio:stable', '', '[]'::jsonb,
 '{}'::jsonb, 34197, '{}', 4096, 100, 10240),
('v_rising', 'V Rising', 'latest', 'cm2network/v-rising:latest', '', '[]'::jsonb,
 '{}'::jsonb, 9876, '{9876}', 8192, 200, 20480)
ON CONFLICT (game, version) DO NOTHING;
