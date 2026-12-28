import {validateParameters} from './settings.js';

async function* events(body) {
  let pending = '', event = '';
  let data = [];
  let afterCR = false;
  for await (const chunk of body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
    // A CR ends a line immediately, even if its LF arrives in the next chunk.
    const lines = (afterCR ? chunk.replace(/^\n/, '') : chunk).split(/\r\n?|\n/);
    afterCR = chunk.endsWith('\r');
    lines[0] = pending + lines[0];
    pending = lines.pop();
    for (const line of lines) {
      if (!line) {
        if (data.length) yield { event, data: data.join('\n') };
        event = '';
        data = [];
      } else if (line.startsWith('data:')) {
        data.push(line.slice(5).replace(/^ /, ''));
      } else if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      }
    }
  }
}

class ApiError extends Error {}

const failures = new Set(['error', 'response.error', 'response.failed', 'response.incomplete',
  'response.cancelled', 'failed', 'incomplete', 'cancelled', 'canceled']);

function check(item) {
  const reason = item.choices?.[0]?.finish_reason;
  if (item.error || item.response?.error || item.incomplete_details || item.response?.incomplete_details ||
      [item.type, item.status, item.response?.status].some(value => failures.has(value)) ||
      (reason != null && reason !== 'stop')) {
    throw new ApiError('The API failed or returned an incomplete answer.');
  }
}

function outputText(result) {
  if (result.output_text != null) return result.output_text;
  let text = '';
  for (const item of result.output ?? []) {
    if (item.type && item.type !== 'message') continue;
    check(item);
    if (item.role && item.role !== 'assistant') continue;
    for (const part of item.content) {
      if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
    }
  }
  return text;
}

async function readAnswer(response, chat, signal, onText) {
  let answer = '';
  function emit(text) {
    if (typeof text !== 'string') throw new ApiError('Invalid API response.');
    if (!text) return;
    signal?.throwIfAborted();
    answer += text;
    onText?.(text);
    signal?.throwIfAborted();
  }

  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
    const bytes = await response.arrayBuffer();
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    check(result);
    if (result.status && result.status !== 'completed') throw new ApiError('Incomplete API response.');
    emit(chat ? result.choices[0].message.content : outputText(result));
    return answer;
  }

  for await (const { event, data } of events(response.body)) {
    if (failures.has(event)) throw new ApiError('The API stream failed.');
    if (chat && data.trim() === '[DONE]') return answer;
    const item = JSON.parse(data);
    check(item);
    const type = item.type || event;
    if (chat) {
      emit(item.choices[0]?.delta?.content ?? '');
    } else if (type === 'response.output_text.delta') {
      emit(item.delta);
    } else if (type === 'response.completed') {
      const result = item.response ?? item;
      if (result.status && result.status !== 'completed') throw new ApiError('Incomplete API response.');
      const snapshot = outputText(result);
      if (!answer) emit(snapshot);
      if (snapshot && snapshot !== answer) throw new ApiError('Inconsistent API stream.');
      return answer;
    }
  }
  throw new ApiError('The stream ended before completion.');
}

function httpError(status) {
  const hint = {
    400: 'Check the model and optional request parameters.', 401: 'Check the API key.',
    403: 'Access denied.', 404: 'Check the endpoint and model.',
    413: 'The input is too large.', 429: 'Rate limit or quota exceeded.',
  }[status];
  return new ApiError(`HTTP ${status}: ${hint || 'The API request failed.'}`);
}

function requestParameters(chat, params = {}) {
  const fields = {temperature:params.temperature, top_p:params.top_p};
  const {providerSort, preferred_min_throughput, preferred_max_latency} = params;
  if (providerSort || preferred_min_throughput !== undefined || preferred_max_latency !== undefined) {
    fields.provider = {sort:providerSort, preferred_min_throughput, preferred_max_latency};
  }
  if (params.maxTokens !== undefined) {
    const limit = chat ? (params.legacy ? 'max_tokens' : 'max_completion_tokens') : 'max_output_tokens';
    fields[limit] = params.maxTokens;
  }
  if (params.effort) {
    if (chat) fields.reasoning_effort = params.effort;
    else fields.reasoning = {effort:params.effort};
  }
  if (chat) {
    for (const key of ['frequency_penalty','presence_penalty','seed','stop']) fields[key] = params[key];
  }
  return fields;
}

// Only the worker's validated X media URLs reach here. Prefer inline images
// for local models; keep an API-native URL part if the CDN blocks a download.
async function inlinePhoto(url, signal) {
  const max = 3 * 1024 * 1024;
  try {
    const response = await fetch(url, {
      credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
      signal:AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !/^image\/(jpeg|png|gif|webp)$/.test(type)) {
      await response.body?.cancel();
      return url;
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > max) return url;
      chunks.push(chunk);
    }
    if (!size) return url;
    return await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob(chunks,{type}));
    });
  } catch {
    signal.throwIfAborted();
    return url;
  }
}

export async function photoContent(text, images, api, signal) {
  const urls = await Promise.all(images.map(url => inlinePhoto(url,signal)));
  signal.throwIfAborted();
  return api === 'chat'
    ? [{type:'text',text}, ...urls.map(url => ({type:'image_url', image_url:{url}}))]
    : [{type:'input_text',text}, ...urls.map(url => ({type:'input_image', image_url:url}))];
}

export async function generate({ url, api, model, key, parameters }, messages, { signal, onText } = {}) {
  validateParameters(parameters);
  const headers = { 'Content-Type': 'application/json' };
  if (key) headers.Authorization = `Bearer ${key}`;
  const chat = api === 'chat';
  const input = chat ? { messages } : { input: messages, store: false };
  let response;
  try {
    signal?.throwIfAborted();
    response = await fetch(url, {
      method: 'POST', headers, signal, credentials: 'omit', redirect: 'error',
      body: JSON.stringify({ model, stream: true, ...input, ...requestParameters(chat, parameters) }),
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw httpError(response.status);
    }
    const answer = await readAnswer(response, chat, signal, onText);
    signal?.throwIfAborted();
    if (!answer.trim()) throw new ApiError('The API returned no answer text.');
    return answer;
  } catch (error) {
    if (signal?.aborted || error?.name === 'AbortError') {
      throw new DOMException('Request aborted.', 'AbortError');
    }
    if (error instanceof ApiError) throw error;
    throw new ApiError(response ? 'Invalid or interrupted API response.' : 'Network error. Check the endpoint and connection.');
  }
}
