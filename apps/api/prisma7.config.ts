import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma does not read .env on its own; Node can.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Absent while only `prisma generate` runs (CI type checks, Docker build).
    url: process.env['DATABASE_URL'] ?? 'postgresql://unset:unset@127.0.0.1:1/unset',
  },
});
