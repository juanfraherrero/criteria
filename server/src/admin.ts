// The server's admin CLI: organizations, members, tokens and repositories,
// straight against the database (as criteria_writer, DATABASE_URL). Run it
// where the API runs:
//   docker compose -f deploy/compose.yaml --env-file deploy/.env exec api node dist/admin.js help
// docs/organizations.md explains the model.
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DrizzleModule } from '@nestjs/drizzle';
import { drizzle } from 'drizzle-orm/node-postgres';
import { parseArgs } from 'node:util';
import { AuthModule } from './auth/auth.module.js';
import type { Organization } from './auth/auth.repository.js';
import { AuthService } from './auth/auth.service.js';
import { isRole, type Role } from './auth/rules.js';
import { EnvModule } from './env/env.module.js';
import { ENV, type Env } from './env/env.js';

@Module({
  imports: [
    EnvModule,
    DrizzleModule.forRootAsync({
      imports: [EnvModule],
      inject: [ENV],
      useFactory: (env: Env) => ({ drizzle, connection: env.DATABASE_URL }),
    }),
    AuthModule,
  ],
})
class AdminModule {}

const HELP = `criteria server admin

  init --org NAME --owner LOGIN [--slug SLUG] [--github-owner OWNER]...
        create the organization (or reuse it), make LOGIN its owner and print
        a token for them: the first step on a new server
  org list
  org create --name NAME [--slug SLUG] [--github-owner OWNER]...
  org owners --org SLUG --set OWNER[,OWNER…]   GitHub owners whose repos it claims
  member list   --org SLUG
  member add    --org SLUG --login LOGIN [--role member|admin|owner]
  member remove --org SLUG --login LOGIN       (also revokes their tokens there)
  token create  --org SLUG --login LOGIN [--name NAME]   prints the token once
  token list    --org SLUG
  token revoke  --id TOKEN_ID
  repo list     --org SLUG
  repo add      --org SLUG --repo OWNER/NAME
  repo remove   --org SLUG --repo OWNER/NAME
  user disable  --login LOGIN     signs them out everywhere, their tokens stop working
  user enable   --login LOGIN

LOGIN is the person's GitHub login: signing in with GitHub links to it.`;

const fail = (message: string): never => {
  console.error(`error: ${message}`);
  process.exit(1);
};

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      org: { type: 'string' },
      name: { type: 'string' },
      slug: { type: 'string' },
      owner: { type: 'string' },
      'github-owner': { type: 'string', multiple: true },
      set: { type: 'string' },
      login: { type: 'string' },
      role: { type: 'string' },
      repo: { type: 'string' },
      id: { type: 'string' },
    },
  });
  const [cmd, sub] = positionals;
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(HELP);
    return;
  }

  const app = await NestFactory.createApplicationContext(AdminModule, {
    logger: ['error'],
  });
  const auth = app.get(AuthService);
  const repo = auth.repository;
  const need = (name: keyof typeof values): string =>
    (values[name] as string | undefined) ?? fail(`--${name} is required`);
  const orgOf = async (): Promise<Organization> =>
    (await repo.organization(need('org'))) ??
    fail(`no organization ${values.org}`);
  const userOf = async (login: string) =>
    (await repo.userByLogin(login)) ?? fail(`no user ${login}`);
  const role = (): Role => {
    const r = values.role ?? 'member';
    return isRole(r) ? r : fail('--role is member, admin or owner');
  };

  try {
    switch (`${cmd} ${sub ?? ''}`.trim()) {
      case 'init': {
        const name = need('org');
        const login = need('owner');
        const owners = values['github-owner'] ?? [];
        const org =
          (await repo.organization(values.slug ?? name)) ??
          (await auth.createOrganization({
            name,
            slug: values.slug,
            githubOwners: owners,
          }));
        const user = await auth.addMember(org.id, login, 'owner');
        const { token } = await auth.issueToken(user.id, org.id, 'setup');
        console.log(`organization  ${org.name} (${org.slug})`);
        console.log(`owner         ${user.login}`);
        console.log(
          `github owners ${org.githubOwners.join(', ') || '(any repository)'}`,
        );
        console.log(`token         ${token}`);
        console.log(
          '\nThe token is shown once. Use it to sign in to the UI, or on your machine:',
        );
        console.log(
          `  criteria install --server ${process.env.PUBLIC_URL || '<server URL>'} --token ${token}`,
        );
        break;
      }
      case 'org list':
        for (const o of await repo.organizations())
          console.log(
            `${o.slug}\t${o.name}\t${o.githubOwners.join(',') || '-'}`,
          );
        break;
      case 'org create': {
        const o = await auth.createOrganization({
          name: need('name'),
          slug: values.slug,
          githubOwners: values['github-owner'] ?? [],
        });
        console.log(`created ${o.slug} (${o.id})`);
        break;
      }
      case 'org owners': {
        const o = await orgOf();
        const set = need('set')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const updated = await auth.setGithubOwners(o.id, set);
        console.log(
          `${updated.slug}: ${updated.githubOwners.join(', ') || '(any repository)'}`,
        );
        break;
      }
      case 'member list':
        for (const m of await repo.members((await orgOf()).id))
          console.log(`${m.login}\t${m.role}\t${m.name ?? ''}`);
        break;
      case 'member add': {
        const o = await orgOf();
        const u = await auth.addMember(o.id, need('login'), role());
        console.log(`${u.login} is ${role()} of ${o.slug}`);
        break;
      }
      case 'member remove': {
        const o = await orgOf();
        const u = await userOf(need('login'));
        await auth.removeMember(
          {
            organizationId: o.id,
            organizationSlug: o.slug,
            userId: null,
            login: null,
            role: 'owner',
            via: 'ui',
            superadmin: true,
          },
          u.id,
        );
        console.log(`${u.login} removed from ${o.slug}`);
        break;
      }
      case 'token create': {
        const o = await orgOf();
        const u = await userOf(need('login'));
        if (!(await repo.roleOf(o.id, u.id)))
          fail(`${u.login} is not a member of ${o.slug}`);
        const { id, token } = await auth.issueToken(
          u.id,
          o.id,
          values.name ?? 'token',
        );
        console.log(`id    ${id}`);
        console.log(`token ${token}`);
        break;
      }
      case 'token list':
        for (const t of await repo.tokens((await orgOf()).id))
          console.log(
            `${t.id}\t${t.login}\t${t.name}\t${t.prefix}…\t${t.revokedAt ? 'revoked' : t.lastUsedAt ? `used ${t.lastUsedAt.toISOString()}` : 'unused'}`,
          );
        break;
      case 'token revoke':
        console.log(
          (await repo.revokeToken(need('id')))
            ? 'revoked'
            : 'no such active token',
        );
        break;
      case 'repo list':
        for (const r of await repo.repositories((await orgOf()).id))
          console.log(`${r.fullName}\t${r.source}`);
        break;
      case 'repo add': {
        const o = await orgOf();
        await auth.addRepository(o.id, need('repo'));
        console.log(`${values.repo} belongs to ${o.slug}`);
        break;
      }
      case 'repo remove': {
        const o = await orgOf();
        console.log(
          (await repo.releaseRepository(need('repo'), o.id))
            ? 'removed'
            : 'not a repository of it',
        );
        break;
      }
      case 'user disable':
      case 'user enable': {
        const u = await userOf(need('login'));
        await repo.setUserDisabled(u.id, sub === 'disable');
        console.log(`${u.login} ${sub}d`);
        break;
      }
      default:
        fail(`unknown command: ${positionals.join(' ')}\n\n${HELP}`);
    }
  } catch (e) {
    fail((e as Error).message);
  } finally {
    await app.close();
  }
}

await main();
