-- session_refs is written at ingest, next to events: insert-only like them.
GRANT SELECT, INSERT ON session_refs TO thought_writer;
