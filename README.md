# check-http-status-mcp

Lets AI tools such as Claude Code, Cursor and Codex check links while they write or edit content. An [MCP](https://modelcontextprotocol.io/) server for [check-http-status](https://github.com/trunkcode/check-http-status).

- **Where was it found?** Every broken link comes with the pages and link text it was found on.
- **Redirect chains:** every hop, with loops reported as broken.
- **No false alarms from bot protection:** sites behind Cloudflare, DataDome and similar services are reported as **Blocked**, not broken.
- **Recheck** only the links that were just fixed.
- **Partial results** when time runs out, clearly marked.

It runs on your own machine, so it can check local dev servers and staging sites too.

## Setup

Requires Node.js 20 or newer. The Cursor and Codex setups below haven't been tested yet.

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

### Codex

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.check-http-status]
command = "npx"
args = ["-y", "check-http-status-mcp"]
```

Then ask, for example: *"Check the links on http://localhost:3000/docs and fix the broken ones."*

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
