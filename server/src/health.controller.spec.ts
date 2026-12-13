import { ServiceUnavailableException } from '@nestjs/common';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { HealthController } from './health.controller.js';

async function controllerWith(execute: () => Promise<unknown>) {
  const module = await Test.createTestingModule({
    controllers: [HealthController],
    providers: [{ provide: getDrizzleToken(), useValue: { execute } }],
  }).compile();
  return module.get(HealthController);
}

describe('HealthController', () => {
  it('is ok when the database answers', async () => {
    const health = await controllerWith(
      vi.fn().mockResolvedValue({ rows: [] }),
    );
    await expect(health.check()).resolves.toEqual({ status: 'ok' });
  });

  it('is unavailable when the database does not', async () => {
    const health = await controllerWith(
      vi.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    );
    await expect(health.check()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
