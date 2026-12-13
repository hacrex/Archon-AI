package store

import (
	"context"
	"database/sql"
	"testing"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

func TestFailureInjectionPostgresUnavailable(t *testing.T) {
	db, err := sql.Open("pgx", "postgres://archon:archon@127.0.0.1:1/archon?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	repository, err := NewRepository(db, "00000000-0000-0000-0000-000000000001")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	if err := repository.Ready(ctx); err == nil {
		t.Fatal("expected PostgreSQL readiness failure")
	}
}
