import assert from 'node:assert/strict';
import test from 'node:test';
import { generate, photoContent } from '../extension/api.js';

test('X blocked, invalid or oversized photos retain their ordered image parts; stop interrupts preparation', async t => {
  const images = ['blocked','html','large'].map(name=>`https://pbs.twimg.com/media/${name}?format=jpg&name=large`);
  const controller = new AbortController();
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    if (url === images[0]) throw new TypeError('Blocked');
    if (url === images[1]) return new Response('<html>');
    return new Response(new Uint8Array(3*1024*1024+1), {headers:{'Content-Type':'image/png'}});
  });
  assert.deepEqual(await photoContent('body',images,'responses',controller.signal),[
    {type:'input_text',text:'body'}, ...images.map(image_url=>({type:'input_image',image_url}))
  ]);
  assert.equal(fetch.mock.callCount(),images.length);
  for (const call of fetch.mock.calls) {
    const [,options] = call.arguments;
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers,undefined);
  }
  const preparing = photoContent('body',images,'chat',controller.signal);
  controller.abort();
  await assert.rejects(preparing,{name:'AbortError'});
});

const chat = { url: 'https://example.test/custom/chat/completions', api: 'chat', model: 'local/model', key: 'secret' };
const messages = [
  { role: 'system', content: 'Translate.' }, { role: 'user', content: '你好' },
  { role: 'assistant', content: 'Hello' }, { role: 'user', content: 'Again!' },
];
const sse = body => new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
const data = object => `data: ${JSON.stringify(object)}\n\n`;
const chunk = content => data({ choices: [{ delta: { content } }] });
const done = 'data: [DONE]\n\n';

// Keep EOF blocked until the consumer has actually seen the first delta.
async function paced(t, config, first, rest, expectedBody) {
  let controller;
  const body = new ReadableStream({ start(c) { controller = c; } });
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(body));
  const { signal } = new AbortController();
  const deltas = [];
  controller.enqueue(Buffer.from(first));
  const answer = await generate(config, messages, { signal, onText(text) {
    deltas.push(text);
    if (deltas.length === 1) {
      controller.enqueue(Buffer.from(rest));
      controller.close();
    }
  } });
  assert.deepEqual(deltas, ['Hi', ' there']);
  assert.equal(answer, 'Hi there');
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, config.url);
  assert.equal(init.method, 'POST');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.redirect, 'error');
  assert.equal(init.signal, signal);
  const headers = new Headers(init.headers);
  assert.equal(headers.get('authorization'), config.key ? `Bearer ${config.key}` : null);
  assert.equal(headers.get('content-type'), 'application/json');
  assert.deepEqual(JSON.parse(init.body), { model: config.model, stream: true, ...expectedBody });
}

test('Chat streams before EOF and posts full history to the supplied route', { timeout: 2000 }, t =>
  paced(t, chat, chunk('Hi'), chunk(' there') + done, { messages }));

const responses = { url: 'http://localhost:8000/v1/responses', api: 'responses', model: 'custom', key: '' };
const delta = text => data({ type: 'response.output_text.delta', delta: text });
const completed = data({ type: 'response.completed', response: { status: 'completed', output_text: 'Hi there' } });

test('Responses streams only output text, without storing or replaying it', { timeout: 2000 }, t =>
  paced(t, responses,
    data({ type: 'response.reasoning_summary_text.delta', delta: 'ignore' }) + delta('Hi'),
    'event: response.output_text.delta\ndata: {"delta":" there"}\n\n' + completed,
    { input: messages, store: false }));


const parameters = {
  temperature:0, top_p:0.95, maxTokens:256, effort:'low', frequency_penalty:-0.5,
  presence_penalty:0, seed:0, stop:[' END','###'], stream:false, store:true, model:'ignored'
};

test('Chat maps optional controls, preserving zero and ignoring unrelated keys', t =>
  paced(t, {...chat, parameters}, chunk('Hi'), chunk(' there') + done, {
    messages, temperature:0, top_p:0.95, max_completion_tokens:256, reasoning_effort:'low',
    frequency_penalty:-0.5, presence_penalty:0, seed:0, stop:[' END','###']
  }));

test('Legacy Chat servers can use max_tokens without both limits', t =>
  paced(t, {...chat, parameters:{maxTokens:128, legacy:true}}, chunk('Hi'), chunk(' there') + done,
    {messages, max_tokens:128}));

test('Responses maps reasoning and token limit but omits Chat-only controls', t =>
  paced(t, {...responses, parameters:{...parameters, legacy:true}}, delta('Hi'), delta(' there') + completed,
    {input:messages, store:false, temperature:0, top_p:0.95, max_output_tokens:256, reasoning:{effort:'low'}}));

test('OpenRouter latency sorting is a provider field, not a model suffix', t =>
  paced(t, {...chat, url:'https://openrouter.ai/api/v1/chat/completions', parameters:{providerSort:'latency'}},
    chunk('Hi'), chunk(' there') + done, {messages, provider:{sort:'latency'}}));

test('OpenRouter Responses combines numeric speed preferences with sorting and reasoning', t =>
  paced(t, {...responses, parameters:{effort:'low', providerSort:'latency', preferred_min_throughput:60,
    preferred_max_latency:0.5, provider:{allow_fallbacks:false}}}, delta('Hi'), delta(' there') + completed,
    {input:messages, store:false, reasoning:{effort:'low'},
      provider:{sort:'latency', preferred_min_throughput:60, preferred_max_latency:0.5}}));

for (const [prefs, provider] of [
  [{providerSort:'price'}, {sort:'price'}],
  [{providerSort:'throughput'}, {sort:'throughput'}],
  [{preferred_min_throughput:12.5}, {preferred_min_throughput:12.5}],
  [{preferred_max_latency:0.25}, {preferred_max_latency:0.25}],
]) {
  test(`OpenRouter accepts independent preferences: ${JSON.stringify(provider)}`, t =>
    paced(t, {...chat, parameters:prefs}, chunk('Hi'), chunk(' there') + done, {messages, provider}));
}

test('OpenRouter rejects invalid routing before fetch', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => sse(chunk('Hello')+done));
  for (const parameters of [{providerSort:'nitro'}, {providerSort:['price']}, {preferred_min_throughput:-1},
    {preferred_max_latency:Infinity}, {preferred_min_throughput:'60'}, {preferred_max_latency:0}]) {
    await assert.rejects(generate({...chat, parameters}, messages), /OpenRouter/);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('malformed stored tuning cannot reach the provider', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => sse(chunk('Hello')+done));
  await assert.rejects(generate({...chat, parameters:{temperature:10}}, messages), /temperature/);
  assert.equal(fetch.mock.callCount(),0);
});

const output = [
  { type: 'reasoning', content: [{ type: 'reasoning_text', text: 'ignore' }] },
  { type: 'message', role: 'assistant', content: [
    { type: 'output_text', text: 'Hi' }, { type: 'output_text', text: ' there' },
  ] },
];
for (const [config, json] of [
  [chat, { choices: [{ message: { role: 'assistant', content: 'Hi there' }, finish_reason: 'stop' }] }],
  [responses, { status: 'completed', output }],
  [responses, { output_text: 'Hi there' }],
]) {
  test(`JSON fallback: ${config.api} ${Object.keys(json).join(', ')}`, async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json(json));
    const seen = [];
    const answer = await generate(config, messages, { onText: text => seen.push(text) });
    assert.equal(answer, 'Hi there');
    assert.deepEqual(seen, [answer]);
  });
}

test('SSE handles byte splits, BOM, CRLF, CR, comments and multiple data lines', async t => {
  const wire = '\uFEFF: ping\r\nid: 4\r\ndata:{"choices":[\r\n' +
    'data:{"delta":{"content":"🎨你"}}]}\r\n\r\n' + chunk('!').replaceAll('\n', '\r') + done;
  const body = new ReadableStream({ start(c) {
    for (const byte of Buffer.from(wire)) c.enqueue(Uint8Array.of(byte));
    c.close();
  } });
  t.mock.method(globalThis, 'fetch', async () => sse(body));
  assert.equal(await generate(chat, messages), '🎨你!');
});

test('Responses can supply text in the completed snapshot alone', async t => {
  t.mock.method(globalThis, 'fetch', async () => sse(completed));
  assert.equal(await generate(responses, messages), 'Hi there');
});

test('a dropped connection after a delta rejects with a safe error', async t => {
  let source;
  const body = new ReadableStream({ start(c) { source = c; c.enqueue(Buffer.from(chunk('Hi'))); } });
  t.mock.method(globalThis, 'fetch', async () => sse(body));
  await assert.rejects(generate(chat, messages, { onText() { source.error(Error('secret')); } }), /interrupted/i);
});

for (const status of [307, 401, 429, 503]) {
  test(`HTTP ${status}: safe status, no retries or body displayed`, async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
      new Response('secret', { status, statusText: 'secret' }));
    await assert.rejects(generate(chat, messages), error => {
      assert.match(error.message, new RegExp(`HTTP ${status}`));
      assert.doesNotMatch(error.message, /secret/);
      return true;
    });
    assert.equal(fetch.mock.callCount(), 1);
  });
}

test('network errors do not expose diagnostics or retry', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw Error('secret'); });
  await assert.rejects(generate(chat, messages), /network|connect/i);
  assert.equal(fetch.mock.callCount(), 1);
});

test('abort before fetch or after one delta never returns buffered text', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(chunk('one') + chunk('two') + done));
  const aborted = { name: 'AbortError' };
  await assert.rejects(generate(chat, messages, { signal: AbortSignal.abort('secret') }), aborted);
  assert.equal(fetch.mock.callCount(), 0);
  const controller = new AbortController();
  const seen = [];
  await assert.rejects(generate(chat, messages, {
    signal: controller.signal,
    onText(text) { seen.push(text); controller.abort('secret'); },
  }), aborted);
  assert.deepEqual(seen, ['one']);
});

const error = { message: 'secret' };
const corrupt = text => Buffer.from(text.replace('?', '\xff'), 'latin1');
for (const [name, config, reply] of [
  ['invalid SSE UTF-8', chat, sse(corrupt(chunk('?') + done))],
  ['invalid JSON UTF-8', responses, new Response(corrupt('{"output_text":"?"}'))],
  ['Chat EOF', chat, sse(chunk('partial'))],
  ['empty stream', chat, sse(done)],
  ['malformed frame', chat, sse(chunk('partial') + 'data: secret\n\n' + done)],
  ['mixed error and delta', chat, sse(data({ error, choices: [{ delta: { content: 'secret' } }] }) + done)],
  ['length limit', chat, sse(chunk('partial') + data({ choices: [{ finish_reason: 'length' }] }) + done)],
  ['Responses EOF', responses, sse(delta('partial'))],
  ['Responses without completion', responses, sse(delta('partial') + done)],
  ['missing delta', responses, sse(delta('partial') + completed)],
  ['named failure', responses, sse(delta('partial') + 'event: response.failed\ndata: {}\n\n' + completed)],
  ['incomplete', responses, sse(delta('partial') + data({ type: 'response.incomplete' }) + completed)],
  ['error event', responses, sse(delta('partial') + data({ type: 'error', message: 'secret' }) + completed)],
  ['failed status', responses, sse(delta('partial') + data({ type: 'response.completed', response: { status: 'failed' } }))],
  ['JSON error', chat, Response.json({ error, choices: [{ message: { content: 'secret' } }] })],
  ['incomplete JSON', responses, Response.json({ status: 'incomplete', output })],
  ['non-text JSON', responses, Response.json({ output_text: { text: 'secret' } })],
]) {
  test(`rejects ${name} without leaking the payload`, async t => {
    t.mock.method(globalThis, 'fetch', async () => reply);
    const seen = [];
    await assert.rejects(generate(config, messages, { onText: text => seen.push(text) }), err => {
      assert.doesNotMatch(err.message, /secret/);
      return true;
    });
    assert.ok(seen.every(text => text === 'partial'));
  });
}
