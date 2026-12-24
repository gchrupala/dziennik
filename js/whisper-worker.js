// Web Worker: rozpoznawanie mowy Whisper na urządzeniu (transformers.js + ONNX Runtime: WASM albo WebGPU).
// Model i pliki WASM trafiają do Cache Storage, biblioteka do cache service workera — potem działa offline.
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';

env.allowLocalModels = false;

let asr = null;
let loaded = null;
let onGpu = false;
let gpuBroken = false; // błąd GPU w tej sesji — dalej tylko procesor

async function hasGpu() {
  try { return Boolean(await navigator.gpu?.requestAdapter()); } catch { return false; }
}

async function load({ model, dtype, gpu }, onProgress) {
  if (asr && loaded === model) return asr;
  if (asr) await Promise.resolve(asr.dispose?.()).catch(() => {});
  asr = null;
  const create = (device) => pipeline('automatic-speech-recognition', model, { dtype, device, progress_callback: onProgress });
  // Duży model liczy się na GPU (WebGPU), jeśli się da — na samym procesorze jest ok. 5 razy wolniejszy od small.
  onGpu = false;
  if (gpu && !gpuBroken && await hasGpu()) {
    try {
      asr = await create('webgpu');
      onGpu = true;
    } catch (err) {
      console.warn('WebGPU nie działa, liczę na procesorze:', err);
    }
  }
  asr ??= await create('wasm');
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
      // Fragmenty ≤ 30 s (dzieli je aplikacja); limit tokenów chroni przed zapętleniem modelu.
      const run = async () => (await load(data))(data.audio, { language: data.language, task: 'transcribe', max_new_tokens: 224 });
      let out;
      try {
        out = await run();
      } catch (err) {
        if (!onGpu) throw err;
        // GPU zawiodło w trakcie (np. brak pamięci) — jeszcze raz na procesorze.
        console.warn('Błąd WebGPU, liczę na procesorze:', err);
        gpuBroken = true;
        loaded = null;
        out = await run();
      }
      self.postMessage({ id, type: 'done', text: (out.text || '').trim() });
    }
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err?.message || String(err) });
  }
};
