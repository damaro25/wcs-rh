import 'reflect-metadata';
import { createApp } from './bootstrap';
import { AppConfig } from './config/app-config.service';

async function main(): Promise<void> {
  const app = await createApp();
  const port = app.get(AppConfig).get('PORT');
  await app.listen({ port, host: '0.0.0.0' });
}

void main();
