import 'reflect-metadata';
import { NestFastifyApplication } from '@nestjs/platform-fastify';
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { SeedResult } from '../../prisma/seed';
import { DEMO_PASSWORD } from '../../prisma/seed';
import { createApp } from '../../src/bootstrap';

export const SEED: SeedResult = JSON.parse(
  readFileSync(join(__dirname, '.seed-result.json'), 'utf8'),
);
export const PASSWORD = DEMO_PASSWORD;

export async function startApp(): Promise<NestFastifyApplication> {
  const app = await createApp({ logger: false });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

export function api(app: NestFastifyApplication): ReturnType<typeof request> {
  return request(app.getHttpServer());
}

export async function loginAs(
  app: NestFastifyApplication,
  login: string,
  password = PASSWORD,
): Promise<string> {
  const res = await api(app).post('/api/v1/auth/login').send({ login, password });
  if (res.status !== 200)
    throw new Error(`Login ${login} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.accessToken as string;
}

export function prisma(): PrismaClient {
  return new PrismaClient();
}
