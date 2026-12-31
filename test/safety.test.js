import assert from 'node:assert/strict';
import dns from 'node:dns';
import { after, before, test } from 'node:test';
import { guardNetwork, isBlockedAddress } from '../lib/network.js';
import { connect } from './fixtures/client.js';
import { startSite } from './fixtures/site.js';

let site;
before(async () => {
  site = await startSite();
});
after(() => site.close());

const AUTH = `Basic ${Buffer.from('user:pa:ss').toString('base64')}`;

test('recognises metadata addresses', () => {
  for (const address of ['169.254.169.254', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', 'fd00:ec2::254', 'fe80::1', '64:ff9b::a9fe:a9fe', '100.100.100.200']) {
    assert.equal(isBlockedAddress(address), true, address);
  }
  for (const address of ['127.0.0.1', '::1', '192.168.1.10', '93.184.216.34', 'example.com']) {
    assert.equal(isBlockedAddress(address), false, address);
  }
});

test('metadata addresses are never requested, directly or through a redirect', async () => {
  const mcp = await connect();
  try {
    const { data } = await mcp.call('check_page', { url: `${site.origin}/metadata-page` });
    assert.equal(data.counts.broken, 2);
    data.broken.forEach((link) => assert.match(link.reason, /BLOCKED_ADDRESS/));

    const { data: forms } = await mcp.call('check_urls', { urls: ['http://2852039166/', 'http://0xa9.0xfe.0xa9.0xfe/', 'http://[::ffff:169.254.169.254]/'] });
    assert.ok(forms.broken.length > 0);
    forms.broken.forEach((link) => assert.match(link.reason, /BLOCKED_ADDRESS/));
  } finally {
    await mcp.close();
  }
});

test('the password only goes to CHS_AUTH_HOSTS', async () => {
  const urls = [`http://127.0.0.1:${site.port}/guide`, `http://localhost:${site.port}/guide`];
  const sentTo = () => [...new Set(site.state.requests.filter((request) => request.authorization).map((request) => request.host.split(':')[0]))];

  site.state.requests.length = 0;
  let mcp = await connect({ CHS_AUTH: 'user:pa:ss', CHS_AUTH_HOSTS: '127.0.0.1' });
  const { text } = await mcp.call('check_urls', { urls });
  await mcp.close();
  assert.deepEqual(sentTo(), ['127.0.0.1']);
  assert.equal(site.state.requests.find((request) => request.authorization).authorization, AUTH);
  assert.doesNotMatch(text, /pa:ss|CHS_AUTH/);

  site.state.requests.length = 0;
  mcp = await connect({ CHS_AUTH: 'user:pa:ss' });
  const { data } = await mcp.call('check_urls', { urls });
  await mcp.close();
  assert.deepEqual(sentTo(), []);
  assert.match(data.notes.join(), /CHS_AUTH_HOSTS/);
});

// Last: it changes this process's fetch and DNS.
test('a host name that resolves to a metadata address is blocked', async () => {
  const lookup = dns.lookup;
  const originalFetch = globalThis.fetch;
  dns.lookup = (hostname, options, callback) => callback(null, options.all ? [{ address: '169.254.169.254', family: 4 }] : '169.254.169.254', 4);
  try {
    guardNetwork({});
    await assert.rejects(fetch('http://metadata.test/'), (error) => error.cause.code === 'BLOCKED_ADDRESS');
  } finally {
    dns.lookup = lookup;
    globalThis.fetch = originalFetch;
  }
});
