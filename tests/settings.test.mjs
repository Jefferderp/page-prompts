import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults, endpoint, access, validate, conversation, load} from '../extension/settings.js';

test('new and upgraded profiles run the first preset in a popup unless configured otherwise', async t => {
  let settings;
  globalThis.chrome = {storage:{local:{get:async () => ({settings:structuredClone(settings)})}}};
  t.after(() => {delete globalThis.chrome;});
  assert.equal((await load()).mode, 'popup');
  assert.equal((await load()).activation, 'run');
  settings = {model:'local',presets:[{name:'Custom',prompt:'Translate.'}]};
  assert.deepEqual(await load(), {...settings, mode:'popup', activation:'run'});
  settings = {...defaults, ...settings, mode:'sidebar', activation:'preview'};
  assert.deepEqual(await load(), settings);
  assert.doesNotThrow(() => validate(settings));
  assert.throws(() => validate({...settings,mode:'bogus'}));
  assert.throws(() => validate({...settings,activation:'bogus'}));
});

test('Summarize asks for a summary before any formatting or source guidance', () => {
  const {prompt} = defaults.presets[0];
  assert.match(prompt, /^Summarize the /);
  assert.match(conversation(prompt, {kind:'Article', title:'Example', text:'Text'})[0].content, /^Summarize the /);
});

test('only the exact original Summarize preset upgrades in place', async t => {
  const original = {name:'Summarize', prompt:'Lead with the main point in one sentence. Then give up to five concise bullets covering the most important facts, numbers and caveats. Include any explicit decisions, next steps, owners and deadlines. Skip filler and repetition. Use only the source, keep its language, and flag missing context rather than guessing.'};
  const renamed = {...original, name:'Short version'};
  const edited = {...original, prompt:original.prompt + ' Write in French.'};
  const saved = {...defaults, model:'any', presets:[renamed, original]};
  globalThis.chrome = {storage:{local:{get:async () => ({settings:structuredClone(saved)})}}};
  t.after(() => {delete globalThis.chrome;});
  assert.deepEqual(await load(), {...saved, presets:[renamed, defaults.presets[0]]});
  saved.presets = [edited];
  assert.deepEqual(await load(), saved);
  saved.presets = [renamed];
  assert.deepEqual(await load(), saved);
});

test('single endpoint: supports base, path prefix, explicit route, params and switching', () => {
  assert.equal(endpoint('https://example.org/proxy/v1///', 'chat'), 'https://example.org/proxy/v1/chat/completions');
  assert.equal(endpoint('http://localhost:8080/api/chat/completions?api-version=4','responses'), 'http://localhost:8080/api/responses?api-version=4');
  assert.equal(endpoint('https://api.example/responses/', 'responses'), 'https://api.example/responses');
  for (const input of ['invalid','ftp://example.org','https://a:b@test.test','https://x/#bad']) assert.throws(() => endpoint(input, 'chat'));
});

test('endpoint and permission require a concrete hostname', () => {
  for (const base of ['https://*/v1', 'http://*.example.org', 'https://%2A.example.org']) {
    assert.throws(() => endpoint(base, 'chat'));
    assert.throws(() => access(base));
  }
  assert.deepEqual(access('https://example.org/v1?filter=*'), {origins: ['https://example.org/*']});
});

test('arbitrary model, optional raw key, unambiguous presets', () => {
  const config = {...defaults, model:'vendor/any:free'};
  assert.equal(config.presets[0].name, 'Summarize');
  assert.doesNotThrow(() => validate(config));
  for (const invalid of [{model:' '}, {presets:[]}, {api:'x'}, {key:'Bearer x'}, {presets:[...config.presets,...config.presets]}]) {
    assert.throws(() => validate({...config,...invalid}));
  }
});

test('request parameters reject invalid numbers, enums and stop lists', () => {
  const config = {...defaults, model:'any'};
  for (const parameters of [
    {temperature:-0.1}, {temperature:2.01}, {top_p:1.1}, {top_p:NaN}, {temperature:'0'},
    {maxTokens:0}, {maxTokens:1.1}, {maxTokens:Infinity}, {seed:0.5}, {seed:2**54},
    {frequency_penalty:-3}, {presence_penalty:3}, {effort:'bogus'}, {legacy:'true'},
    {stop:'abc'}, {stop:['']}, {stop:['a','b','c','d','e']}, {stop:[null]}
  ]) assert.throws(() => validate({...config,parameters}), Error, JSON.stringify(parameters));
  assert.doesNotThrow(() => validate({...config, parameters:{
    temperature:0, top_p:1, maxTokens:128, seed:0, effort:'none', legacy:true,
    frequency_penalty:2, presence_penalty:-2, stop:['a','b','c','d']
  }}));
});

test('keeps untrusted source out of instructions', () => {
  const input = conversation('Find names', {title:'Bad title', kind:'Article', text:'Bad text'});
  assert.equal(input[0].role,'system');
  assert.match(input[0].content,/Find names/);
  assert.doesNotMatch(input[0].content,/Bad/);
  assert.match(input[1].content,/Bad text/);
});
