package store

// Postgres is where records will go. It's commented out on purpose while the
// database doesn't exist yet: nothing here is compiled or imported, so the
// hooks can't fail on it. To enable it:
//   1. go get github.com/jackc/pgx/v5 and uncomment the code below;
//   2. create the table (schema below);
//   3. in cmd/thought/hook.go swap store.JSONL for store.Postgres and delete
//      jsonl.go (see its TODO(db)).
//
// CREATE TABLE thought_events (
//   id              BIGSERIAL PRIMARY KEY,
//   kind            TEXT NOT NULL,          -- hook | transcript
//   agent           TEXT NOT NULL,          -- claude | codex
//   received_at     TIMESTAMPTZ NOT NULL,
//   host            TEXT,
//   session_id      TEXT,
//   event           TEXT,
//   tool_name       TEXT,
//   tool_use_id     TEXT,
//   agent_id        TEXT,
//   cwd             TEXT,
//   transcript_path TEXT,
//   source          TEXT,
//   payload         JSONB,                  -- hook stdin
//   line            JSONB                   -- transcript line
// );
// CREATE INDEX ON thought_events (session_id, received_at);
//
// import (
// 	"context"
// 	"time"
//
// 	"github.com/jackc/pgx/v5/pgxpool"
// )
//
// type postgres struct{ pool *pgxpool.Pool }
//
// func Postgres(url string) (Store, error) {
// 	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
// 	defer cancel()
// 	pool, err := pgxpool.New(ctx, url)
// 	if err != nil {
// 		return nil, err
// 	}
// 	return postgres{pool: pool}, nil
// }
//
// func (p postgres) Write(recs ...event.Record) error {
// 	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
// 	defer cancel()
// 	for _, r := range recs {
// 		_, err := p.pool.Exec(ctx, `INSERT INTO thought_events
// 			(kind, agent, received_at, host, session_id, event, tool_name, tool_use_id, agent_id, cwd, transcript_path, source, payload, line)
// 			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
// 			r.Kind, r.Agent, r.ReceivedAt, r.Host, r.SessionID, r.Event, r.ToolName, r.ToolUseID,
// 			r.AgentID, r.Cwd, r.TranscriptPath, r.Source, nullJSON(r.Payload), nullJSON(r.Line))
// 		if err != nil {
// 			return err
// 		}
// 	}
// 	return nil
// }
//
// func nullJSON(b []byte) any {
// 	if len(b) == 0 {
// 		return nil
// 	}
// 	return string(b)
// }
