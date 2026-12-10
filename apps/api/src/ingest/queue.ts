/** Hands a freshly uploaded version to the ingestion pipeline (parse → chunk → embed → activate). */
export interface IngestQueue {
  enqueue(versionId: string): Promise<void>;
}
