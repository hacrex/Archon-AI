package rag

import "testing"

func TestChunkAndRetrieve(t *testing.T) {
	chunks, err := ChunkDocument(Document{ID: "guide", Text: "alpha beta gamma delta epsilon"}, 3, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(chunks) != 2 || chunks[1].Text != "gamma delta epsilon" {
		t.Fatalf("chunks = %+v", chunks)
	}
	index := NewIndex()
	if err := index.Add(chunks...); err != nil {
		t.Fatal(err)
	}
	hits := index.Query("gamma", 1)
	if len(hits) != 1 || hits[0].Chunk.ID != "guide#0" {
		t.Fatalf("hits = %+v", hits)
	}
}

func TestChunkValidationAndStableRanking(t *testing.T) {
	if _, err := ChunkDocument(Document{ID: "", Text: "x"}, 2, 0); err == nil {
		t.Fatal("invalid document accepted")
	}
	index := NewIndex()
	_ = index.Add(Chunk{ID: "b", DocumentID: "d", Text: "cats dogs"}, Chunk{ID: "a", DocumentID: "d", Text: "cats"})
	hits := index.Query("cats", 2)
	if len(hits) != 2 || hits[0].Chunk.ID != "a" {
		t.Fatalf("hits = %+v", hits)
	}
}
