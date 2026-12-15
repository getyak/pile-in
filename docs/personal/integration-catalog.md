# Maintaining the integrations directory

[TOOL_PRESETS](../../apps/personal/server/integrations.mjs) is the reviewed catalog shipped with the Mac utility. Official picks come from vendor documentation. A community item also pins its [MCP Registry](https://github.com/modelcontextprotocol/registry) publisher, version and HTTPS address. Both use the same MCP transport and approval checks. Custom addresses and Nango sessions belong to the local workspace.

## Reviewing a candidate

1. Run `node dev/mcp-registry.mjs --search com.atlassian/` to read candidate metadata. Search prints the first page of active latest versions with an HTTPS Streamable HTTP remote. It never contacts the returned addresses, installs a package or evaluates an upstream command.
2. Check the publisher, domain ownership, vendor documentation, authentication requirements and requested permissions. Add the exact reviewed URL, publisher and version to the catalog. Maintain the category, translated description, setup instructions and search aliases. The app never imports a changed endpoint during a refresh.
3. Run `node dev/mcp-registry.mjs` from the repository root. A missing pin or incompatible transport fails verification. Anonymous endpoints must return tools. Browser authorization must pass the same metadata, client registration endpoint and PKCE checks as the app. No registration is created during this check. Revocation endpoint availability only describes the advertised metadata.
4. Exercise a read-only request in an isolated chat. Check the expected receipt and content, disconnect, and verify removal from the scope editor. With a designated provider test account, also verify sign-in, consent, denied scopes, expiry and remote revocation where supported. Keep tokens, callback URLs and tool results out of fixtures. An account-dependent service should stay labeled as requiring verification until that account has completed a real call.

## Evidence and limitations

The December 2026 snapshot contains 22 picks and 16 community services. Seven anonymous services returned content in a real approved call from an isolated local workspace. The checks used DeepWiki wiki structure, Exa search, OpenAI Docs search, Microsoft Learn search, Context7 library lookup, Hugging Face repository details and Cloudflare documentation search. Public rate limits and service availability can change. AWS Knowledge was excluded after its tool calls failed.

The 23 browser sign-ins were checked through discovery. Real consent and provider-side withdrawal depend on the account and provider. Eight services accept user tokens. Google Workspace self mode requires an eligible OAuth client and matching scopes. Its tools list can be public and results may be partial. Slack requires an eligible user token. Saving or deleting a manually provided token does not verify or revoke it at its issuer.

Run `node --test apps/personal/server/{integrations,mcp-integration,mcp-oauth-integration,nango}.test.mjs` for synthetic regression coverage. After building the personal client, run `AGENTROOM_EVIDENCE_DIR="$(mktemp -d)" node dev/discovery-browser-eval.mjs` to check discovery, scope changes, credential isolation and draft preservation.
