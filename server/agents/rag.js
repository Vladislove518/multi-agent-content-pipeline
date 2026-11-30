// RAG - векторная память задач через Supabase + pgvector + Jina AI
const { createClient } = require('@supabase/supabase-js');
const https = require('https');
require('dotenv').config();

let ws;
try { ws = require('ws'); } catch (_) {}

const getSupabase = () => createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  ws ? { realtime: { transport: ws } } : {}
);

// Эмбеддинг через Jina AI (1024 размерность, поддерживает русский)
async function embed(text) {
  if (!process.env.JINA_API_KEY) return null;
  return new Promise((resolve) => {
    const body = JSON.stringify({ model: 'jina-embeddings-v3', input: [text.slice(0, 8000)] });
    const req = https.request({
      hostname: 'api.jina.ai', port: 443,
      path: '/v1/embeddings', method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.JINA_API_KEY}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const r = JSON.parse(d);
          if (r.data && r.data[0].embedding) resolve(r.data[0].embedding);
          else { console.warn('[RAG] Jina ошибка:', d.slice(0, 200)); resolve(null); }
        } catch { resolve(null); }
      });
    });
    req.on('error', (e) => { console.error('[RAG] Jina сеть:', e.message); resolve(null); });
    req.write(body);
    req.end();
  });
}

// Сохраняем выполненную задачу в память
async function remember({ taskType, query, result, metadata = {} }) {
  if (!process.env.SUPABASE_URL || !process.env.JINA_API_KEY) return;
  const embedding = await embed(query);
  if (!embedding) return;
  const { error } = await getSupabase()
    .from('task_memories')
    .insert({ task_type: taskType, query, result, metadata, embedding });
  if (error) console.error('[RAG] Ошибка сохранения:', error.message);
  else console.log(`[RAG] Запомнил: ${taskType} - ${query.slice(0, 60)}`);
}

// Ищем похожие прошлые задачи
async function recall(query, taskType = null, limit = 3) {
  if (!process.env.SUPABASE_URL || !process.env.JINA_API_KEY) return [];
  const embedding = await embed(query);
  if (!embedding) return [];

  const { data, error } = await getSupabase().rpc('match_task_memories', {
    query_embedding: embedding,
    match_threshold: 0.5,
    match_count: limit,
  });

  if (error) { console.error('[RAG] Ошибка поиска:', error.message); return []; }
  const results = taskType ? data.filter(r => r.task_type === taskType) : data;
  console.log(`[RAG] Найдено похожих: ${results.length}`);
  return results;
}

module.exports = { embed, remember, recall };
