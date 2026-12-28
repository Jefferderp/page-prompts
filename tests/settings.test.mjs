import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaults, endpoint, access, validate, conversation} from '../extension/settings.js';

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

test('keeps untrusted source out of instructions', () => {
  const input = conversation('Find names', {title:'Bad title', kind:'Article', text:'Bad text'});
  assert.equal(input[0].role,'system');
  assert.match(input[0].content,/Find names/);
  assert.doesNotMatch(input[0].content,/Bad/);
  assert.match(input[1].content,/Bad text/);
});
