# openGym MCP on a Windows desktop

This page connects an AI assistant on a Windows PC to your openGym. There are two ways:

- **The local bridge (stdio).** Claude Desktop or Claude Code starts a small Node program on your
  PC. It talks to your openGym server with a token. Nothing has to be public.
- **The remote connector (HTTPS).** ChatGPT, or Claude on the web, calls `https://<your host>/mcp`
  from its own servers. Your openGym has to be reachable from the internet over HTTPS.

The last section says which steps were tested on a Windows 11 PC and which were not.

## What you need

- An openGym server you can reach from this PC, and a profile on it.
- For the local bridge: Node.js 22 or newer (`node --version` in PowerShell), and a copy of the
  openGym repository. The bridge loads code from `frontend/` and `api/` next to `mcp/`, so copy
  the whole repository, not only the `mcp` folder. Then install its packages once:

  ```powershell
  cd C:\openGym\mcp
  npm ci
  ```

  The bridge is not published to npm, so `npx` cannot start it. Start it with `node` and the full
  path to `mcp\src\index.js`, as below.
- For ChatGPT or a Claude remote connector: the optional `mcp` container and a public HTTPS
  address ([MCP_REMOTE.md](MCP_REMOTE.md)).

## Make a token

1. In openGym: **Settings > Integrations > API tokens > New token**.
2. Give it a name you will recognise, for example "Claude Desktop".
3. Pick what it may do, category by category: **Off**, **See**, or **Change directly**. Full
   access means every category at its most, Settings included
   ([API_TOKENS.md](API_TOKENS.md#full-access)). Give less if you can. If your openGym shows no
   Settings row on this screen, that version cannot yet make a token that reads or changes settings.
4. Pick when it ends, then **Make token**. Copy it now: it starts with `ogt_` and is shown once.

Treat the token like a password. Anyone who has it can do what you ticked, until it ends.

The same page lists your tokens. Open one to see when it was last used, or to revoke it.

## Claude Desktop (local bridge)

1. In Claude Desktop open **Settings > Developer > Edit Config**. That opens
   `claude_desktop_config.json`. With the usual installer it is
   `%APPDATA%\Claude\claude_desktop_config.json`.
2. Add an `opengym` entry under `mcpServers`. Keep any servers that are already there.

   ```json
   {
     "mcpServers": {
       "opengym": {
         "command": "node",
         "args": ["C:\\openGym\\mcp\\src\\index.js"],
         "env": {
           "OPENGYM_URL": "https://gym.example.com",
           "OPENGYM_TOKEN": "ogt_paste_your_token_here"
         }
       }
     }
   }
   ```

   - In JSON every backslash in a path is written twice: `C:\\openGym\\mcp\\src\\index.js`.
     Forward slashes also work: `C:/openGym/mcp/src/index.js`.
   - `OPENGYM_URL` is the address you open openGym at. It must start with `https://`. Plain
     `http://` is only accepted for `localhost` or `127.0.0.1`.
   - The variable is `OPENGYM_URL`, not `OPENGYM_API_URL`. `OPENGYM_API_URL` belongs to the
     HTTPS container. With it the bridge does not call your server at all; it looks for a local
     data folder instead and every tool answers that `OPENGYM_DATA dir does not exist`.
   - Do not set `OPENGYM_DATA` here. Without it, every tool reads and writes through your server
     with the token, so the token decides what the assistant sees.
3. Quit Claude Desktop completely. Closing the window is not enough: right-click its icon in the
   system tray (near the clock) and choose **Quit**. Then start it again.
4. Check it: open the tools menu in the message box. **opengym** should be listed with its tools
   (for example `get_settings`, `list_routines`). Then ask: "What are my openGym settings?"
   Claude asks before it runs a tool the first time.

If Claude Desktop says the server failed, see [Troubleshooting](#troubleshooting).

## Claude Code (local bridge)

In PowerShell, from any folder:

```powershell
claude mcp add opengym -e OPENGYM_URL=https://gym.example.com -e OPENGYM_TOKEN=ogt_paste_your_token_here -- node C:\openGym\mcp\src\index.js
```

Everything after `--` is the command Claude Code starts. Add `--scope user` before `opengym` to
have it in every project, not only the current folder. Check it with `claude mcp list`, or with
`/mcp` inside Claude Code. The tools show up as `mcp__opengym__get_settings` and so on.

If your openGym has the HTTPS container, Claude Code can use that instead of the local bridge:

```powershell
claude mcp add --transport http opengym https://gym.example.com/mcp --header "Authorization: Bearer ogt_paste_your_token_here"
```

## ChatGPT (remote connector only)

ChatGPT runs in OpenAI's cloud. It cannot start a program on your PC and it cannot reach
`localhost` or an address on your home network. It needs the remote connector:

1. On the server, turn on the `mcp` container and set `MCP=on`
   ([MCP_REMOTE.md](MCP_REMOTE.md#turn-it-on)).
2. Publish openGym on a public HTTPS address (a reverse proxy or a tunnel). The connector address
   is then `https://<your host>/mcp`. Settings > Integrations > API tokens shows it under
   **MCP address** once `MCP=on`.
3. In ChatGPT, add a custom MCP server or connector with that address and OAuth as the sign-in.
   The menu has moved over time: Plugins > + > Add custom MCP server, or Settings > Connectors in
   other versions. It needs a paid plan, and a workspace admin can turn it off.
4. ChatGPT sends you to openGym. Sign in, then the consent screen shows what ChatGPT asked for.
   Set each category, pick when it ends, and choose **Allow**.
5. The connection is an ordinary token, named after the assistant with "(connector)" at the end,
   in Settings > Integrations > API tokens. Revoke it there.

## Claude on the web or in Desktop (remote connector)

The same HTTPS address also works as a Claude connector, instead of the local bridge. It needs the
same public HTTPS setup as ChatGPT. In Claude: **Customize > Connectors > Add custom connector**,
name it openGym, paste `https://<your host>/mcp`, leave the OAuth fields empty, then **Connect**
and answer the openGym consent screen. A connector added this way follows your Claude account to
the web, Desktop and phone. Details: [MCP_REMOTE.md](MCP_REMOTE.md).

## Check that the connection is live

- Ask the assistant to run **get_access**. It answers with the token's name, what it may see and
  change, and when it ends.
- Every change a token makes is written to that profile's token activity log: when, which token,
  which tool (for example `update_settings`), and which settings or records. Revoking a token
  leaves its lines. Only you, signed in to openGym, can read the log
  ([API_TOKENS.md](API_TOKENS.md#activity)).

## Revoke

Settings > Integrations > API tokens, open the token, **Revoke**. It stops at the next request.
**Sign out everywhere** ends every token too. The assistant then gets an error on its next tool
call; to connect again, make a new token and put it in the config.

## Troubleshooting

| What you see | What it means | What to do |
|---|---|---|
| `EAUTH: the openGym server did not accept this token` (bridge), or HTTP `401` (connector) | The token was revoked, expired, or the profile signed out everywhere | Make a new token and update the config |
| `this token may not make that change`, or HTTP `403` | The token does not have Change directly for that category | Make a new token with that category at Change directly |
| `Tool update_settings not found`, or a tool is missing from the list | The token does not have that category at all; tools a token cannot use are not listed | Make a new token that includes it |
| `too many requests`, HTTP `429` | The per-token limit (120 reads a minute, 60 writes an hour) | Wait a minute |
| `OPENGYM_URL must be https://` | The address is plain `http://` and not `localhost` | Use the `https://` address of your openGym |
| `OPENGYM_DATA dir does not exist` | `OPENGYM_URL` or `OPENGYM_TOKEN` is missing or misnamed (for example `OPENGYM_API_URL`) | Set both, spelled exactly like that |
| `could not reach the openGym server` | The PC cannot reach the address | Open the same address in a browser on this PC. Check VPN, DNS and firewall |
| Claude Desktop: server failed to start, `spawn node ENOENT`, or `'node' is not recognized` | Claude Desktop cannot find Node | Install Node 22+, then quit and restart Claude Desktop. Or put the full path in `command`: `"C:\\Program Files\\nodejs\\node.exe"` |
| `Cannot find module` | The path in `args` is wrong, or `npm ci` was not run in `mcp` | Check the path, run `npm ci` in `C:\openGym\mcp` |
| ChatGPT or Claude connector cannot connect | The address is not public HTTPS, or the `mcp` container is off | Check `https://<your host>/mcp/health` from another network; it answers `{"ok":true}` |
| Windows Firewall asks about Node | Only if you run the openGym server itself on this PC | The bridge only makes outgoing calls and needs no firewall rule |

Claude Desktop writes each server's own log to `%APPDATA%\Claude\logs\mcp-server-opengym.log`
with the usual installer. The bridge's first line there says which profile it serves.

## What was tested on Windows

Tested on Windows 11 with Node 24, the repository's own api and MCP server on loopback ports, a
throwaway profile in a temporary data folder, and full-access tokens made with `POST /api/tokens`.
The script is `mcp/scripts/e2e-smoke.mjs`: `node mcp/scripts/e2e-smoke.mjs` runs it again.

| Step | Tested here |
|---|---|
| Local bridge: start with `node <path>\mcp\src\index.js`, `OPENGYM_URL` and `OPENGYM_TOKEN`; handshake, tool and resource lists, `get_access`, `get_settings`, `list_routines`, `get_week_plan` | Yes, with the official MCP SDK client |
| Local bridge: `update_settings` changes the rest timer, read back with `get_settings`, on the server, and in the token activity log as `update_settings` | Yes |
| Local bridge: after revoke the next call fails with `EAUTH` | Yes |
| HTTPS server over plain HTTP on loopback with `Authorization: Bearer`: the same reads, write, activity line and revoke (`401`) | Yes, with the SDK client. Not over a public HTTPS address |
| A token without Settings: `get_settings` and `update_settings` are not listed, a call is refused | Yes, both ways |
| `OPENGYM_API_URL` instead of `OPENGYM_URL` on the bridge fails as described above | Yes |
| Claude Code CLI (`claude -p` with `--mcp-config` and `--strict-mcp-config`, `command: "node"`) reads and changes the rest timer through the bridge; after revoke it reports the `EAUTH` error | Yes, without changing any Claude config |
| PowerShell passes `--` and `-e KEY=value` through to `claude` unchanged | Yes (argument passing only; `claude mcp add` itself was not run, to leave the config alone) |
| Claude Desktop config, restart and tools menu | No |
| ChatGPT connector, Claude remote connector, OAuth sign-in and consent screen | No (they need a public HTTPS address and an account) |
| Making a token, seeing its activity, and revoking it in the app's Settings screens | No. Tokens were made and revoked through the api routes the app uses |
