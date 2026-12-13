// Package rag provides a small knowledge-ingestion and retrieval boundary.
package rag

import (
	"errors"
	"sort"
	"strings"
	"sync"
	"unicode"
)

type Document struct{ ID, Text string }
type Chunk struct {
	ID, DocumentID, Text string
	Position             int
}
type Hit struct {
	Chunk Chunk
	Score int
}

func ChunkDocument(doc Document, size, overlap int) ([]Chunk, error) {
	if doc.ID == "" || strings.TrimSpace(doc.Text) == "" {
		return nil, errors.New("document ID and text are required")
	}
	if size <= 0 || overlap < 0 || overlap >= size {
		return nil, errors.New("invalid chunk size or overlap")
	}
	words := strings.Fields(doc.Text)
	var chunks []Chunk
	for pos, start := 0, 0; start < len(words); pos++ {
		end := start + size
		if end > len(words) {
			end = len(words)
		}
		chunks = append(chunks, Chunk{ID: doc.ID + "#" + itoa(pos), DocumentID: doc.ID, Text: strings.Join(words[start:end], " "), Position: pos})
		if end == len(words) {
			break
		}
		start = end - overlap
	}
	return chunks, nil
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	b := make([]byte, 0, 12)
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	return string(b)
}

// Index is an in-memory lexical fallback for local development and tests.
type Index struct {
	mu     sync.RWMutex
	chunks map[string]Chunk
}

func NewIndex() *Index { return &Index{chunks: make(map[string]Chunk)} }
func (i *Index) Add(chunks ...Chunk) error {
	if i == nil {
		return errors.New("index is required")
	}
	i.mu.Lock()
	defer i.mu.Unlock()
	for _, c := range chunks {
		if c.ID == "" || c.Text == "" {
			return errors.New("chunk ID and text are required")
		}
		i.chunks[c.ID] = c
	}
	return nil
}
func (i *Index) Query(text string, limit int) []Hit {
	if i == nil || limit <= 0 {
		return nil
	}
	terms := terms(text)
	i.mu.RLock()
	defer i.mu.RUnlock()
	hits := make([]Hit, 0)
	for _, c := range i.chunks {
		score := 0
		for _, term := range terms {
			if strings.Contains(strings.ToLower(c.Text), term) {
				score++
			}
		}
		if score > 0 {
			hits = append(hits, Hit{Chunk: c, Score: score})
		}
	}
	sort.Slice(hits, func(a, b int) bool {
		if hits[a].Score != hits[b].Score {
			return hits[a].Score > hits[b].Score
		}
		return hits[a].Chunk.ID < hits[b].Chunk.ID
	})
	if len(hits) > limit {
		hits = hits[:limit]
	}
	return hits
}
func terms(s string) []string {
	var out []string
	for _, word := range strings.FieldsFunc(strings.ToLower(s), func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }) {
		if len(word) > 1 {
			out = append(out, word)
		}
	}
	return out
}
