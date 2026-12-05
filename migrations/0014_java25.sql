-- Minecraft 26.1+ requires Java 25; temurin:25-jre runs older versions too.
UPDATE templates SET image = 'eclipse-temurin:25-jre'
WHERE image = 'eclipse-temurin:21-jre';
