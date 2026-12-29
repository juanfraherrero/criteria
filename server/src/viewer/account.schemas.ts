import { z } from 'zod';

const repo = z.string().regex(/^[\w.-]+\/[\w.-]+$/, 'repo must be owner/name');
const login = z.string().trim().min(1).max(39);
const role = z.enum(['owner', 'admin', 'member']);

export const switchOrgSchema = z.strictObject({ organizationId: z.uuid() });
export type SwitchOrg = z.infer<typeof switchOrgSchema>;

export const deviceDecisionSchema = z.strictObject({
  code: z.string().trim().min(8).max(12),
  approve: z.boolean(),
  login: login.optional(), // the master password names whose device it is
});
export type DeviceDecision = z.infer<typeof deviceDecisionSchema>;

export const deviceCodeParam = z.string().trim().min(8).max(12);

export const ownersSchema = z.strictObject({
  owners: z.array(z.string().trim().min(1).max(39)).max(50),
});
export type Owners = z.infer<typeof ownersSchema>;

export const addMemberSchema = z.strictObject({
  login,
  role: role.default('member'),
});
export type AddMember = z.infer<typeof addMemberSchema>;

export const roleSchema = z.strictObject({ role });
export type RoleChange = z.infer<typeof roleSchema>;

export const repoBodySchema = z.strictObject({ repo });
export type RepoBody = z.infer<typeof repoBodySchema>;
export const repoQuery = z.strictObject({ repo });
export type RepoQ = z.infer<typeof repoQuery>;

export const newTokenSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  login: login.optional(), // owners and admins create tokens for others (bots, CI)
});
export type NewToken = z.infer<typeof newTokenSchema>;

export const newOrgSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().min(1).max(40).optional(),
  githubOwners: z.array(z.string().trim().min(1).max(39)).max(50).default([]),
});
export type NewOrg = z.infer<typeof newOrgSchema>;
