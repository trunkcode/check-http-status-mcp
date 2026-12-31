import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { SERVER, connect } from './fixtures/client.js';
import { startSite } from './fixtures/site.js';

let site;
let mcp;
before(async () => {
  site = await startSite();
  mcp = await connect();
});
after(async () => {
  await mcp.close();
  await site.close();
});

const at = (path) => site.origin + path;

test('a time limit returns what was checked', async () => {
  const started = Date.now();
  const { data, text } = await mcp.call('check_page', { timeoutSeconds: 6, url: at('/slow-page') });
  // /slow takes 20 seconds; the other links need time on a busy machine.
  assert.ok(Date.now() - started < 15000);
  assert.equal(data.complete, false);
  assert.equal(data.incompleteReason, 'time_limit');
  assert.equal(data.counts.notChecked, 1);
  assert.equal(data.counts.broken, 1);
  assert.match(data.notes[0], /^Partial result: time ran out\. Raise timeoutSeconds/);
  assert.equal(text.split('Partial result').length, 2);
});

test('a recheck that runs out of time keeps the earlier result', async () => {
  const first = await mcp.call('check_urls', { urls: [at('/missing')] });
  const { reportId } = first.data;
  const partial = await mcp.call('recheck', { reportId, timeoutSeconds: 1, urls: [at('/slow')] });
  assert.equal(partial.data.incompleteReason, 'time_limit');
  const { data } = await mcp.call('recheck', { reportId });
  assert.deepEqual(data.broken.map((link) => link.url), [at('/missing')]);
});

test('a page limit is reported', async () => {
  const { data } = await mcp.call('crawl_site', { maxPages: 1, url: at('/') });
  assert.equal(data.incompleteReason, 'page_limit');
  assert.match(data.notes[0], /^Partial result: the page limit was reached\. Raise maxPages/);
  assert.ok(data.counts.notChecked > 0);
});

test('a 100-page crawl gives a short partial result within the time limit', async () => {
  const { data, text } = await mcp.call('crawl_site', { url: at('/big/0') });
  // Links that turn out to be broken also count towards maxPages.
  assert.equal(data.counts.checked, 100);
  assert.equal(data.incompleteReason, 'page_limit');
  assert.ok(text.length < 15000, `${text.length} characters`);
});

test('lists at most 50 links', async () => {
  const { data, text } = await mcp.call('check_page', { url: at('/many-broken') });
  assert.equal(data.counts.broken, 60);
  assert.equal(data.broken.length, 50);
  assert.equal(data.moreLinks, 10);
  assert.match(text, /and 10 more\./);
  assert.ok(text.length < 15000, `${text.length} characters`);
});

test('lists at most 3 pages per link', async () => {
  const { data } = await mcp.call('crawl_site', { url: at('/popular') });
  assert.equal(data.broken[0].foundOn.length, 3);
  assert.equal(data.broken[0].foundOnTotal, 5);
});

test('link text is shortened and stripped of control characters', async () => {
  const { data } = await mcp.call('check_page', { url: at('/hostile') });
  const { linkText } = data.broken[0].foundOn[0];
  assert.ok(linkText.length <= 80);
  assert.doesNotMatch(linkText, /\p{C}/u);
  assert.match(data.notes.join(), /untrusted website content/);

  const { data: noLinkText } = await mcp.call('check_urls', { urls: [at('/guide')] });
  assert.deepEqual(noLinkText.notes, []);
});

test('sends progress', async () => {
  const updates = [];
  await mcp.call('check_page', { timeoutSeconds: 2, url: at('/slow-page') }, { onprogress: (update) => updates.push(update) });
  assert.ok(updates.length > 0);
  assert.ok(updates[0].progress > 0);
});

test('cancelling stops the requests and leaves the server usable', async () => {
  const controller = new AbortController();
  const call = mcp.call('check_urls', { urls: [at('/slow')] }, { signal: controller.signal });
  setTimeout(() => controller.abort(), 500);
  await assert.rejects(call);
  const { data } = await mcp.call('check_urls', { urls: [at('/guide')] });
  assert.equal(data.counts.ok, 1);
});

test('stdout carries only MCP messages and the server exits when stdin closes', async () => {
  const child = spawn(process.execPath, [SERVER], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  const answered = new Promise((resolve) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('"id":2')) {
        resolve();
      }
    });
  });
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  send({ id: 1, method: 'initialize', params: { capabilities: {}, clientInfo: { name: 'raw', version: '1' }, protocolVersion: '2025-06-18' } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { arguments: { url: at('/') }, name: 'crawl_site' } });
  await answered;

  const exited = new Promise((resolve) => child.on('exit', resolve));
  child.stdin.end();
  assert.equal(await exited, 0);
  for (const line of stdout.trim().split('\n')) {
    assert.equal(JSON.parse(line).jsonrpc, '2.0');
  }
});
