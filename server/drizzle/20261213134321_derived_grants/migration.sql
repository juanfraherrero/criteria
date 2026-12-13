-- The derived tables are recomputed from events and GitHub, so the app
-- (thought_writer) may update and delete them. events stays append-only.
GRANT SELECT, INSERT, UPDATE, DELETE ON features, attempts, attempt_sessions, embeddings TO thought_writer;
