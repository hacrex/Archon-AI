# Knowledge and RAG pipelines

E081 adds `internal/rag` with deterministic word-based document chunking and an in-memory lexical index. Chunk IDs are stable (`document#position`), overlap is explicit, and retrieval returns bounded top-k hits with deterministic score/ID ordering.

This is a local pipeline contract and fallback, not an embedding model or durable vector database. Production ingestion can replace the chunker or index with embedding and Qdrant-backed implementations while preserving document, chunk, and hit boundaries.
