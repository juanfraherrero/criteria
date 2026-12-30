# Security

Criteria stores what coding agents saw: prompts, file contents, command
output and any secret that passed through them. We take reports seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private reporting:
[Report a vulnerability](https://github.com/juanfraherrero/criteria/security/advisories/new).
Include what you found, how to reproduce it and the version (`criteria
version`, and the server's commit or release). We'll acknowledge it and keep
you posted until it's fixed.

## Supported versions

The latest release and `main`. Fixes aren't backported.

## Running it safely

- Serve the server over HTTPS (`deploy/setup.sh --domain`). Plain HTTP only
  on a private network.
- Treat `~/.criteria/` on each machine and the database as sensitive.
- Revoke tokens you don't use (Settings → Tokens); remove people who leave
  (their tokens stop at once).
- The access model and its guarantees: [docs/organizations.md](docs/organizations.md#security-notes).
