CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  company TEXT NOT NULL,
  purpose TEXT NOT NULL,
  locale TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE (email, purpose)
);

-- Count only new access requests. Repeated registrations do not fire AFTER INSERT.
CREATE TABLE IF NOT EXISTS waitlist_stats (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  total INTEGER NOT NULL
);
INSERT OR IGNORE INTO waitlist_stats
SELECT 1, COUNT(*) FROM requests WHERE purpose = 'access';

CREATE TRIGGER IF NOT EXISTS waitlist_add AFTER INSERT ON requests
WHEN NEW.purpose = 'access'
BEGIN
  UPDATE waitlist_stats SET total = total + 1 WHERE id = 1;
END;
CREATE TRIGGER IF NOT EXISTS waitlist_remove AFTER DELETE ON requests
WHEN OLD.purpose = 'access'
BEGIN
  UPDATE waitlist_stats SET total = total - 1 WHERE id = 1;
END;
