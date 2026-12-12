ALTER TABLE "document_versions" ADD COLUMN "embedding_model" text;--> statement-breakpoint
-- Versions embedded before the model was recorded. gemini-embedding-001 is the only embedding
-- model this app has used (docs/decisions.md). A deployment that used another model sees these
-- versions excluded from vector search, and a warning at startup, until they are re-uploaded.
UPDATE "document_versions" v SET "embedding_model" = 'gemini-embedding-001'
WHERE EXISTS (SELECT 1 FROM "chunks" c WHERE c."version_id" = v."id");
