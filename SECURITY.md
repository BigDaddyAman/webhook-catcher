# Security policy

## Found a security issue?

Please report it privately. Go to the [Security tab](https://github.com/BigDaddyAman/webhook-catcher/security) and click **Report a vulnerability** if you see it.

If that button is missing, [open an issue](https://github.com/BigDaddyAman/webhook-catcher/issues/new) titled “Where can I send a private security report?” Save the details for the private conversation.

These details make it easier to reproduce the problem.

- Which commit or branch were you running? How did you deploy it, and which settings mattered?
- Which endpoint did you use? What steps triggered the problem on your own instance with sample data?
- What did you expect, what happened, and who could be affected?
- If you already have a fix or a test case, please include it.

Before sharing logs, settings, or screenshots, remove credentials, private URLs, personal details, and real payloads. Please agree on a disclosure date with the maintainer so people running the app have time to update.

## Who can access your instance?

Anyone who can reach your instance can read logs, subscribe to updates, and download exports unless you set `FRONTEND_PASSWORD`. Choose a strong, unique password and use HTTPS for remote access. The browser asks for a username and password. Any username works because the app checks one shared password.

To replay events or clear logs, set a separate random `ADMIN_TOKEN`. API clients should send it only in the `X-Admin-Token` header. Leave it unset to disable both actions.

Even with both credentials set, anyone can post to `/webhook` and `/test`. Both routes can save events and trigger forwarding. Webhook Catcher doesn't verify provider signatures, so verify the sender before acting on an event. The public `/healthz` and `/config` routes also show service status, configuration flags, and event counts.

## Before you share a log

Check the body and headers yourself. The app masks headers such as `Authorization`, `Cookie`, and `X-API-Key`, but other headers and the body can still contain IP addresses, tokens, or personal data. Anyone can decode a Base64 payload.

If a secret made it into a log, rotate it at the source. Older SQLite rows can still contain the original value even when the dashboard shows `***REDACTED***`. Limit who can read the database volume, backups, access logs, and exports.

- Keep secrets out of URLs and search terms. Servers and proxies often log query strings. Put replay destinations in the JSON request body.
- When opening a CSV in a spreadsheet, import columns as text. A spreadsheet can treat a sender's input as a formula.
- By default the app keeps events indefinitely. Set `LOG_RETENTION_DAYS` to expire old records. Backups and downloaded copies survive cleanup and **Clear logs**.

## Where events go

Replay only accepts exact HTTPS URLs in `REPLAY_URLS` and skips redirects. The app checks the URL, but it doesn't check which IP address the hostname resolves to when it connects. Use receivers you control and restrict outbound network access to those receivers where possible.

Automatic forwarding uses its own destination, `FORWARD_WEBHOOK_URL`. The replay allowlist doesn't apply here. Anyone who can submit an event can trigger a request carrying its body, selected metadata, and your configured bearer token. Choose a trusted HTTPS receiver and give `FORWARD_WEBHOOK_TOKEN` only the permissions it needs.

Review the [configuration defaults](README.md#configuration) and [access checks](SIMPLE_TESTING.md#2-verify-access-and-exports) before accepting real events.
