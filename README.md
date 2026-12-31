![check-http-status-mcp](https://raw.githubusercontent.com/trunkcode/check-http-status-mcp/main/.github/assets/banner.png)

MCP server that lets AI tools find broken links, redirect chains and blocked pages, then recheck the ones they fixed.

[![npm version][npm-image]][npm-url]
[![CI][ci-image]][ci-url]
[![License][license-image]][license-url]
[![Downloads][downloads-image]][npm-url]

For Claude Code, Cursor, Codex and other tools that support [MCP](https://modelcontextprotocol.io/). Powered by [check-http-status](https://github.com/trunkcode/check-http-status).

- **Where was it found?** Every broken link comes with the pages and link text it was found on.
- **Redirect chains:** every hop, with loops reported as broken.
- **No false alarms from bot protection:** sites behind Cloudflare, DataDome and similar services are reported as **Blocked**, not broken.
- **Recheck** only the links that were just fixed.
- **Partial results** when time runs out, clearly marked.

It runs on your own machine, so it can check local dev servers and staging sites too.

## Setup

Requires Node.js 20 or newer. Tested with Claude Code, the Cursor CLI and the Codex CLI.

### Claude Code

```bash
claude mcp add check-http-status -- npx -y check-http-status-mcp
```

### Cursor

Add to `.cursor/mcp.json` in your project, or `~/.cursor/mcp.json` for every project:

```json
{
  "mcpServers": {
    "check-http-status": {
      "command": "npx",
      "args": ["-y", "check-http-status-mcp"]
    }
  }
}
```

Cursor asks you to approve the server first. In the Cursor CLI, run `agent mcp enable check-http-status`.

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.check-http-status]
command = "npx"
args = ["-y", "check-http-status-mcp"]
```

Then ask, for example: *"Check the links on http://localhost:3000/docs and fix the broken ones."* To check every page, ask for the whole site.

## Tools

| Tool | What it does | Input |
| --- | --- | --- |
| `check_urls` | Checks up to 100 URLs | `urls` |
| `check_page` | Checks every link on one page | `url` |
| `crawl_site` | Crawls a site and checks every link found | `url`, `maxPages` (default 100, at most 1000), `include`, `exclude`, `sitemap` |
| `recheck` | Checks links from an earlier report again | `reportId`, `urls` (default: every broken link) |

Every tool also takes:

- `timeoutSeconds` (default 45): when it is reached, you get the links checked so far. Your AI tool may have its own limit for tool calls, so raise that too for long crawls.
- `includeRedirects` (default `false`): lists working redirects with their chains instead of only counting them.

`include` and `exclude` rules are text, a `*` wildcard or a `/regex/`. Excluded pages are still checked, just not crawled. Broken internal links count towards `maxPages`.

Results list at most 50 links, with up to 3 pages each. The last 5 reports are kept in memory for `recheck`.

Not supported yet: local files and `#anchor` checks.

## Password-protected sites

Set these environment variables for the server. The password can't be passed to a tool, so the AI never sees it.

| Variable | Value |
| --- | --- |
| `CHS_AUTH` | `user:password` for HTTP Basic auth |
| `CHS_AUTH_HOSTS` | Host names that may receive it, separated by commas, e.g. `staging.example.com`. Without it, the password is never sent. |

## Safety

- All tools are read-only: they only send `HEAD` and `GET` requests and never write files.
- Cloud metadata and link-local addresses (such as `169.254.169.254`) are never requested, even through a redirect or DNS. Other private addresses are allowed, so you can check local sites.
- Link text is shortened and marked as untrusted website content.

## License

[MIT](LICENSE)

[npm-image]: https://img.shields.io/npm/v/check-http-status-mcp
[npm-url]: https://www.npmjs.com/package/check-http-status-mcp
[downloads-image]: https://img.shields.io/npm/dm/check-http-status-mcp
[license-image]: https://img.shields.io/npm/l/check-http-status-mcp
[license-url]: https://github.com/trunkcode/check-http-status-mcp/blob/main/LICENSE
[ci-image]: https://github.com/trunkcode/check-http-status-mcp/actions/workflows/ci.yml/badge.svg
[ci-url]: https://github.com/trunkcode/check-http-status-mcp/actions/workflows/ci.yml
