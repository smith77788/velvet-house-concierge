"""
Knowledge DB — initial schema with pgvector + Apache AGE.
Run: python infra/migrations/knowledge/001_extensions.py
"""
from __future__ import annotations

import asyncio
import os

import asyncpg

DDL = """
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS age;

LOAD 'age';
SET search_path = ag_catalog, "$user", public;

-- Embeddings table for semantic memory
CREATE TABLE IF NOT EXISTS embeddings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content     TEXT NOT NULL,
    embedding   vector(1536) NOT NULL,
    source_type TEXT NOT NULL,  -- 'task', 'conversation', 'web', 'document'
    source_id   TEXT,
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- HNSW index for fast ANN search (pgvector 0.5+)
CREATE INDEX IF NOT EXISTS idx_embeddings_hnsw
    ON embeddings USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS idx_embeddings_source ON embeddings(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_embeddings_created ON embeddings(created_at DESC);

-- AGE knowledge graphs (4 graphs per spec)
SELECT * FROM ag_catalog.create_graph('mem')  WHERE NOT EXISTS (
    SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'mem'
);
SELECT * FROM ag_catalog.create_graph('wrld') WHERE NOT EXISTS (
    SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'wrld'
);
SELECT * FROM ag_catalog.create_graph('soc')  WHERE NOT EXISTS (
    SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'soc'
);
SELECT * FROM ag_catalog.create_graph('ast')  WHERE NOT EXISTS (
    SELECT 1 FROM ag_catalog.ag_graph WHERE name = 'ast'
);
"""

# Simpler DDL without conditional graph creation (AGE doesn't support WHERE in CREATE GRAPH)
DDL_SAFE = """
CREATE EXTENSION IF NOT EXISTS vector;

-- Embeddings table for semantic memory
CREATE TABLE IF NOT EXISTS embeddings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content     TEXT NOT NULL,
    embedding   vector(1536) NOT NULL,
    source_type TEXT NOT NULL,
    source_id   TEXT,
    metadata    JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_embeddings_hnsw
    ON embeddings USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

CREATE INDEX IF NOT EXISTS idx_embeddings_source ON embeddings(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_embeddings_created ON embeddings(created_at DESC);
"""


async def main() -> None:
    dsn = (
        f"postgresql://{os.environ.get('KNOWLEDGE_DB_USER', 'agent')}:"
        f"{os.environ.get('KNOWLEDGE_DB_PASSWORD', '')}@"
        f"{os.environ.get('KNOWLEDGE_DB_HOST', 'localhost')}:"
        f"{os.environ.get('KNOWLEDGE_DB_PORT', '5433')}/"
        f"{os.environ.get('KNOWLEDGE_DB_NAME', 'agent_knowledge')}"
    )
    conn = await asyncpg.connect(dsn)
    try:
        await conn.execute(DDL_SAFE)
        # Try AGE separately — non-fatal if not installed
        try:
            await conn.execute("CREATE EXTENSION IF NOT EXISTS age;")
            await conn.execute("LOAD 'age';")
            await conn.execute("SET search_path = ag_catalog, \"$user\", public;")
            for graph in ("mem", "wrld", "soc", "ast"):
                try:
                    await conn.execute(
                        f"SELECT * FROM ag_catalog.create_graph('{graph}');"
                    )
                except Exception:
                    pass  # Graph already exists
            print("AGE graphs created: mem, wrld, soc, ast")
        except Exception as e:
            print(f"AGE not available (install manually if needed): {e}")
        print("Knowledge DB migration 001 applied successfully.")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(main())
