-- Live notes: the app writes notes and updates their counters (votes, merges,
-- refutations); votes and deliveries are append-only. nextval needs USAGE.
GRANT SELECT, INSERT, UPDATE ON notes TO criteria_writer;
GRANT SELECT, INSERT ON note_votes, note_deliveries TO criteria_writer;
GRANT USAGE, SELECT ON SEQUENCE notes_rev_seq TO criteria_writer;
GRANT SELECT ON notes, note_votes, note_deliveries TO criteria_reader;
