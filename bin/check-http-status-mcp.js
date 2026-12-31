#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { guardNetwork } from '../lib/network.js';
import { createServer } from '../lib/server.js';

// stdout carries MCP messages only; send stray logs from dependencies to stderr.
console.log = console.error;
console.info = console.error;
console.debug = console.error;

guardNetwork();
serveStdio(createServer, {
  onerror: (error) => console.error(`check-http-status-mcp: ${error.message}`)
});
