package objectstore

import (
	"errors"
	"sync"
)

// MemoryStore is a process-local object store intended for tests and local
// development. It is not durable and must not be used as a production backend.
type MemoryStore struct {
	mu      sync.RWMutex
	objects map[string][]byte
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{objects: make(map[string][]byte)}
}

func (s *MemoryStore) Put(bucket, key string, data []byte) error {
	if s == nil {
		return errors.New("object store is required")
	}
	if err := validateObjectPath(bucket, key); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.objects == nil {
		s.objects = make(map[string][]byte)
	}
	s.objects[objectPath(bucket, key)] = append([]byte(nil), data...)
	return nil
}

func (s *MemoryStore) Get(bucket, key string) ([]byte, error) {
	if s == nil {
		return nil, errors.New("object store is required")
	}
	if err := validateObjectPath(bucket, key); err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	data, ok := s.objects[objectPath(bucket, key)]
	if !ok {
		return nil, errors.New("object not found")
	}
	return append([]byte(nil), data...), nil
}

func (s *MemoryStore) Delete(bucket, key string) error {
	if s == nil {
		return errors.New("object store is required")
	}
	if err := validateObjectPath(bucket, key); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.objects, objectPath(bucket, key))
	return nil
}
