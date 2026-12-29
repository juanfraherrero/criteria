-- The app (criteria_writer) manages organizations, people, their tokens and
-- repositories: unlike events, these rows change (a token is revoked, a member
-- leaves), so the writer may update and delete them. docs/organizations.md.
GRANT SELECT, INSERT, UPDATE, DELETE ON organizations, users, memberships, api_tokens, device_codes, repositories TO criteria_writer;
