import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Role } from '@prisma/client';
import { newId, passwordSchema } from '@wcs-rh/shared';
import { AppModule } from '../app.module';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Creates the first super-administrator of a new installation. It only works while no
 * super-administrator exists, so it cannot be used to take over a running system.
 *
 *   ADMIN_LOGIN=admin.si ADMIN_PASSWORD='...' node dist/cli/create-admin.js
 *   (Docker: docker compose exec -e ADMIN_LOGIN=... -e ADMIN_PASSWORD=... api node dist/cli/create-admin.js)
 *
 * The password is temporary: it must be changed at first sign-in.
 */
async function main(): Promise<void> {
  const login = (process.env.ADMIN_LOGIN ?? '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!/^[a-z0-9._@-]{3,254}$/.test(login))
    throw new Error('ADMIN_LOGIN is missing or invalid (letters, digits, . _ @ -).');
  if (!passwordSchema.safeParse(password).success) {
    throw new Error('ADMIN_PASSWORD must have at least 10 characters, with letters and digits.');
  }

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    const prisma = app.get(PrismaService);
    if ((await prisma.userAccount.count({ where: { role: Role.SUPER_ADMIN } })) > 0) {
      throw new Error(
        'A super-administrator already exists. Use the Users screen to create other accounts.',
      );
    }
    const id = newId();
    const passwordHash = await app.get(PasswordService).hash(password);
    await prisma.$transaction(async (tx) => {
      await tx.userAccount.create({
        data: {
          id,
          login,
          displayName: 'Administrateur SI',
          role: Role.SUPER_ADMIN,
          passwordHash,
          mustChangePassword: true,
        },
      });
      await app.get(AuditService).record(
        {
          actor: { id: null, login: 'system:create-admin', role: null },
          action: 'CREATE',
          entity: 'user_account',
          entityId: id,
          after: { login, role: Role.SUPER_ADMIN },
        },
        tx,
      );
    });
    process.stdout.write(
      `Super-administrator "${login}" created. Change the password at first sign-in.\n`,
    );
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
});
