-- pgvector, for similarity search over embeddings (the embeddings table).
-- Needs an image that ships it: deploy/compose.yaml uses pgvector/pgvector:pg18.
-- Runs as the database owner (thought_admin), before the tables that use it.
CREATE EXTENSION IF NOT EXISTS vector;
