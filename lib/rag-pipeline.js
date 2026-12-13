import crypto from 'node:crypto';
import { embedText, searchVectorDatabase, syncRecordToRemoteVector } from './vector-adapter.js';

export function chunkDocument(text, { docKey = 'document', chunkSizeWords = 120, overlapWords = 24 } = {}) {
  const cleanSize = Math.min(1000, Math.max(15, Number(chunkSizeWords) || 120));
  const cleanOverlap = Math.min(Math.floor(cleanSize / 2), Math.max(0, Number(overlapWords) || 0));
  const words = String(text || '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return [];

  const chunks = [];
  const step = Math.max(1, cleanSize - cleanOverlap);
  let position = 0;

  for (let start = 0; start < words.length; start += step) {
    const slice = words.slice(start, start + cleanSize);
    if (slice.length === 0) break;
    chunks.push({
      id: `${docKey}#chunk_${position}`,
      docKey,
      position,
      wordCount: slice.length,
      text: slice.join(' '),
    });
    position += 1;
    if (start + cleanSize >= words.length) break;
  }

  return chunks;
}

function isTextExtractable(contentType, key) {
  const ct = String(contentType || '').toLowerCase();
  if (ct.startsWith('text/') || ct.includes('json') || ct.includes('markdown') || ct.includes('xml') || ct.includes('yaml')) {
    return true;
  }
  return /\.(md|markdown|txt|json|yaml|yml|csv|log|py|js|ts|sql)$/i.test(String(key || ''));
}

export async function runIngestionPipeline({
  projectName,
  pipeline,
  store,
  objectStore,
  db,
  secrets = {},
  adHocDocument = null,
}) {
  const startedAt = Date.now();
  const bucketName = pipeline.spec?.sourceBucket || '';
  const sourcePrefix = String(pipeline.spec?.sourcePrefix || '').trim();
  const databaseName = pipeline.spec?.targetDatabase || '';
  const chunkSizeWords = Number(pipeline.spec?.chunkSizeWords) || 120;
  const overlapWords = Number(pipeline.spec?.overlapWords) || 24;

  const documents = [];
  if (adHocDocument && String(adHocDocument.text || '').trim()) {
    documents.push({
      key: String(adHocDocument.docKey || `inline-${Date.now()}`).trim(),
      contentType: 'text/plain',
      text: String(adHocDocument.text),
    });
  } else if (bucketName) {
    const objects = store.listBucketObjects(projectName, bucketName);
    for (const obj of objects) {
      if (sourcePrefix && !obj.key.startsWith(sourcePrefix)) continue;
      if (!isTextExtractable(obj.contentType, obj.key)) continue;
      const buf = objectStore.getObjectBuffer(projectName, bucketName, obj.key, obj.contentBase64);
      if (!buf || buf.byteLength === 0) continue;
      documents.push({
        key: obj.key,
        contentType: obj.contentType,
        text: buf.toString('utf8'),
      });
    }
  }

  let chunksIndexed = 0;
  let remoteSynced = 0;
  const sampleChunkIds = [];
  const now = new Date().toISOString();

  for (const doc of documents) {
    const chunks = chunkDocument(doc.text, {
      docKey: doc.key,
      chunkSizeWords,
      overlapWords,
    });
    for (const chunk of chunks) {
      const record = {
        id: chunk.id,
        text: chunk.text,
        metadata: {
          pipeline: pipeline.metadata.name,
          sourceBucket: bucketName || 'inline',
          docKey: doc.key,
          chunkPosition: chunk.position,
          wordCount: chunk.wordCount,
        },
        vectorPreview: embedText(chunk.text),
        dimensions: 32,
        createdAt: now,
      };
      store.upsertDbRecord(projectName, databaseName, record);
      const syncRes = await syncRecordToRemoteVector(projectName, db, record, secrets);
      if (syncRes.synced) remoteSynced += 1;
      chunksIndexed += 1;
      if (sampleChunkIds.length < 10) sampleChunkIds.push(chunk.id);
    }
  }

  const durationMs = Date.now() - startedAt;
  const job = {
    id: `job_${crypto.randomBytes(6).toString('hex')}`,
    project: projectName,
    pipelineName: pipeline.metadata.name,
    status: 'Ready',
    sourceBucket: bucketName || 'inline',
    targetDatabase: databaseName,
    documentsProcessed: documents.length,
    chunksIndexed,
    remoteSynced,
    durationMs,
    sampleChunkIds,
    createdAt: now,
  };

  store.insertIngestionJob(job);

  return job;
}

export async function retrieveKnowledge({
  projectName,
  pipeline,
  query,
  topK = 5,
  store,
  secrets = {},
}) {
  const startedAt = Date.now();
  const dbName = pipeline.spec?.targetDatabase;
  const db = store.getDatabase(projectName, dbName);
  if (!db) {
    throw new Error(`Target vector database "${dbName}" not found`);
  }
  const allRecords = store.listDbRecords(projectName, dbName);
  const pipelineRecords = allRecords.filter((r) => r.metadata?.pipeline === pipeline.metadata.name);
  const recordsToSearch = pipelineRecords.length > 0 ? pipelineRecords : allRecords;
  const result = await searchVectorDatabase(projectName, db, recordsToSearch, { query, topK }, secrets);

  return {
    pipeline: pipeline.metadata.name,
    database: dbName,
    adapter: result.adapter,
    durationMs: Date.now() - startedAt,
    hits: result.items,
  };
}
