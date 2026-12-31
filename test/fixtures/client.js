import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export const SERVER = fileURLToPath(new URL('../../bin/check-http-status-mcp.js', import.meta.url));

/** Real MCP client connected to the server over stdio. */
export async function connect(env = {}) {
  const transport = new StdioClientTransport({ args: [SERVER], command: process.execPath, env });
  const client = new Client({ name: 'test', version: '1.0.0' });
  const errors = [];
  client.onerror = (error) => errors.push(error);
  await client.connect(transport);

  return {
    call: async (name, args, options) => {
      const result = await client.callTool({ arguments: args, name }, options);
      return { data: result.structuredContent, isError: !!result.isError, text: result.content[0].text };
    },
    client,
    close: () => client.close(),
    errors
  };
}
