package objectstore

import "testing"

func TestMemoryStorePutGetDeleteCopiesData(t *testing.T) {
	store := NewMemoryStore()
	input := []byte("private report")
	if err := store.Put("reports", "2026/summary.txt", input); err != nil {
		t.Fatal(err)
	}
	input[0] = 'X'
	got, err := store.Get("reports", "2026/summary.txt")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "private report" {
		t.Fatalf("stored object was aliased: %q", got)
	}
	got[0] = 'Y'
	again, err := store.Get("reports", "2026/summary.txt")
	if err != nil {
		t.Fatal(err)
	}
	if string(again) != "private report" {
		t.Fatalf("returned object was aliased: %q", again)
	}
	if err := store.Delete("reports", "2026/summary.txt"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Get("reports", "2026/summary.txt"); err == nil {
		t.Fatal("deleted object was still returned")
	}
}

func TestMemoryStoreRejectsUnsafeKeys(t *testing.T) {
	store := NewMemoryStore()
	if err := store.Put("reports", "../secrets.txt", []byte("no")); err == nil {
		t.Fatal("unsafe object key was accepted")
	}
}
