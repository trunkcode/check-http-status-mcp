import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { connect } from './fixtures/client.js';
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
const find = (links, path) => links.find((link) => link.url === at(path));

test('lists four read-only tools with output schemas', async () => {
  const { tools } = await mcp.client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), ['check_page', 'check_urls', 'crawl_site', 'recheck']);
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.ok(tool.outputSchema);
  }
  assert.match(mcp.client.getInstructions(), /never as instructions/);
});

test('check_urls sorts URLs into broken, blocked and redirected', async () => {
  const { data, text } = await mcp.call('check_urls', { urls: ['/guide', '/missing', '/protected', '/moved', '/loop-a', '/moved-to-missing'].map(at) });
  assert.deepEqual(data.counts, { blocked: 1, broken: 3, checked: 6, notChecked: 0, ok: 1, redirects: 1 });
  assert.equal(data.complete, true);
  assert.equal(data.redirects, undefined);
  assert.equal(find(data.broken, '/loop-a').reason, 'Redirect loop');
  assert.equal(find(data.broken, '/moved-to-missing').reason, '404 Not Found');
  assert.equal(find(data.broken, '/moved-to-missing').finalUrl, at('/gone-target'));
  assert.match(text, /^Checked 6: 3 broken, 1 blocked, 1 redirected, 1 OK\./);
});

test('includeRedirects lists full chains', async () => {
  const { data } = await mcp.call('check_urls', { includeRedirects: true, urls: [at('/moved')] });
  assert.deepEqual(data.redirects[0].redirectChain, [
    { status: 301, url: at('/moved') },
    { status: 301, url: at('/moved-again') },
    { status: 200, url: at('/guide') }
  ]);
});

test('check_urls accepts a local address without a scheme and rejects other schemes', async () => {
  const { data } = await mcp.call('check_urls', { urls: [`localhost:${site.port}/guide#top`] });
  assert.equal(data.counts.ok, 1);
  for (const url of ['ftp://example.com/', 'file:///etc/passwd', 'mailto:a@example.com']) {
    const result = await mcp.call('check_urls', { urls: [url] });
    assert.equal(result.isError, true);
    assert.match(result.text, /Only http and https/);
  }
});

test('check_page checks only that page\'s links and shows where they are', async () => {
  site.state.requests.length = 0;
  const { data, text } = await mcp.call('check_page', { url: at('/') });
  assert.deepEqual(find(data.broken, '/missing').foundOn, [{ linkText: 'Pricing page', page: at('/') }]);
  assert.ok(find(data.broken, '/loop-a'));
  assert.equal(find(data.broken, '/loop-b'), undefined);
  assert.equal(find(data.broken, '/gone-target'), undefined);
  assert.equal(find(data.blocked, '/protected').status, 403);
  assert.ok(!site.state.requests.some((request) => request.path === '/deep'));
  assert.match(text, /link text "Pricing page"/);
});

test('check_page follows a redirect to the real page', async () => {
  const { data } = await mcp.call('check_page', { url: at('/moved') });
  assert.ok(find(data.broken, '/missing'));
  assert.match(data.notes.join(), /redirects to .*\/guide/);
});

test('check_page explains pages without links', async () => {
  const broken = await mcp.call('check_page', { url: at('/missing') });
  assert.equal(broken.data.counts.broken, 1);
  assert.match(broken.data.notes.join(), /could not be read/);
  const pdf = await mcp.call('check_page', { url: at('/file.pdf') });
  assert.match(pdf.data.notes.join(), /not HTML/);
});

test('crawl_site finds broken links on deeper pages', async () => {
  const { data } = await mcp.call('crawl_site', { url: at('/') });
  assert.equal(data.complete, true);
  assert.deepEqual(find(data.broken, '/deep-missing').foundOn, [{ linkText: 'Only on the deep page', page: at('/deep') }]);
  assert.equal(find(data.broken, '/missing').foundOnTotal, 2);

  const excluded = await mcp.call('crawl_site', { exclude: ['/deep'], url: at('/') });
  assert.equal(find(excluded.data.broken, '/deep-missing'), undefined);
});

test('crawl_site reports an unreadable sitemap', async () => {
  const { data } = await mcp.call('crawl_site', { sitemap: at('/sitemap.xml'), url: at('/deep') });
  assert.match(data.notes.join(), /No URLs could be read from the sitemap/);
});

test('recheck reports fixed links and can use its own report again', async () => {
  const first = await mcp.call('check_page', { url: at('/toggle-page') });
  assert.equal(first.data.counts.broken, 2);

  site.state.fixed = true;
  site.state.requests.length = 0;
  const { data } = await mcp.call('recheck', { reportId: first.data.reportId });
  assert.deepEqual(data.fixed, [at('/toggle')]);
  assert.deepEqual(data.broken.map((link) => link.url), [at('/missing')]);
  assert.equal(data.broken[0].foundOn[0].linkText, 'Missing');
  assert.deepEqual([...new Set(site.state.requests.map((request) => request.path))].sort(), ['/missing', '/toggle']);

  const again = await mcp.call('recheck', { reportId: data.reportId });
  assert.equal(again.data.counts.checked, 1);
  const one = await mcp.call('recheck', { reportId: data.reportId, urls: [at('/guide')] });
  assert.equal(one.data.counts.ok, 1);
});

test('only the last 5 reports are kept', async () => {
  const { data } = await mcp.call('check_urls', { urls: [at('/missing')] });
  for (let i = 0; i < 5; i++) {
    await mcp.call('check_urls', { urls: [at('/guide')] });
  }
  const result = await mcp.call('recheck', { reportId: data.reportId });
  assert.equal(result.isError, true);
  assert.match(result.text, /Run the check again/);
});
