// Web Worker: rozpoznawanie mowy (Cohere Transcribe Nano, Whisper) na urządzeniu (transformers.js + ONNX Runtime/WASM).
// Model i pliki WASM trafiają do Cache Storage, biblioteka do cache service workera — potem działa offline.
// Wersja 4.4 (na razie `next`) jest potrzebna dla modelu Cohere (cohere_asr_v2).
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.4.0-next.2/dist/transformers.min.js';

env.allowLocalModels = false;

let asr = null;
let loaded = null;

async function load({ model, dtype }, onProgress) {
  if (asr && loaded === model) return asr;
  if (asr) await asr.dispose?.();
  asr = null;
  asr = await pipeline('automatic-speech-recognition', model, {
    dtype,
    device: 'wasm',
    progress_callback: onProgress,
  });
  loaded = model;
  return asr;
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'load') {
      await load(data, (p) => self.postMessage({ id, type: 'progress', progress: p }));
      self.postMessage({ id, type: 'done' });
    } else if (type === 'transcribe') {
      const pipe = await load(data);
      // Fragmenty ≤ 30 s (dzieli je aplikacja); limit tokenów chroni przed zapętleniem modelu.
      const out = await pipe(data.audio, {
        language: data.language,
        max_new_tokens: 224,
        ...(data.model.includes('whisper') ? { task: 'transcribe' } : {}),
      });
      self.postMessage({ id, type: 'done', text: (out.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) });
  }
};
