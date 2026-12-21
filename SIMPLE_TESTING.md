# Testing Webhook Catcher

If you just want to see whether Webhook Catcher works, open the dashboard and click **Send test webhook**. Leave the payload blank. A sample event should show up under **Activity**.

For the rest of these checks, use a local or staging instance with test data. Leave `FORWARD_WEBHOOK_URL` empty and set `LOG_RETENTION_DAYS=0` so the app keeps your events while you work. [Setup instructions](README.md)

## 1. Check health and send an event

Pick your shell below. If you're testing on Railway, replace `http://127.0.0.1:8000` with your HTTPS address and leave off the trailing slash. Keep the terminal open so you can reuse the URL later.

Each example sends the same event with a dummy API key. You'll check what happened to that key in the next step.

### Windows Command Prompt

```cmd
set "BASE_URL=http://127.0.0.1:8000"
curl.exe -i "%BASE_URL%/healthz"
curl.exe -i "%BASE_URL%/webhook" -H "Content-Type: application/json" -H "X-API-Key: dummy-key" --data "{\"event\":\"catcher-smoke\",\"delivery\":{\"id\":42}}"
```

### PowerShell

```powershell
$baseUrl = 'http://127.0.0.1:8000'
Invoke-RestMethod -Uri "$baseUrl/healthz"
$payload = @{ event = 'catcher-smoke'; delivery = @{ id = 42 } } | ConvertTo-Json -Depth 3
Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post -ContentType 'application/json' -Headers @{ 'X-API-Key' = 'dummy-key' } -Body $payload
```

### Bash or Zsh

```sh
BASE_URL=http://127.0.0.1:8000
curl -i "$BASE_URL/healthz"
curl -i "$BASE_URL/webhook" -H 'Content-Type: application/json' -H 'X-API-Key: dummy-key' --data '{"event":"catcher-smoke","delivery":{"id":42}}'
```

Both requests should return HTTP 200. Look for `"status":"ok"` in the health response. If you set `ADMIN_TOKEN`, you'll also see `"admin_protected":true`.

The second response should show `"status":"success"` and `"is_json":true`. With forwarding off, `"forwarding":null` is expected.

## 2. Verify access and exports

1. If you set `FRONTEND_PASSWORD`, open `/logs/view` in a private window. Sign in with any username and your dashboard password. Requests to `/export` and `/sse/webhooks` without credentials should return 401.
2. Search for `catcher-smoke`. The payload should show `delivery.id` as `42`. Webhook Catcher assigns its own ID above the payload. Use that ID for exports and replay.
3. Click **Export JSON** beside the event. If the event is #7, the file should be `webhook-7.json`. Check the ID, timestamp, headers, and body. The `x-api-key` value should read `***REDACTED***`.
4. Leave the search in place and click **Export all JSON** and **Export CSV**. Both files should include the sample event from the dashboard as well as `catcher-smoke`. Look for the masked key in both files and an indented array in the JSON file.

## 3. Check live updates and pagination

Open **Overview** and **Event log** in separate tabs. Once both say **Live**, send another event from your terminal. It should appear in both tabs without a reload. If you've left a search active, you'll only see matching events.

The first page holds 20 events. Send 22 so you have a reason to click **Load more**.

**Command Prompt** (interactive)

```cmd
for /L %i in (1,1,22) do curl.exe -fsS -o NUL -H "Content-Type: text/plain" --data "page-check-%i" "%BASE_URL%/webhook"
```

**PowerShell**

```powershell
1..22 | ForEach-Object {
    Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post -ContentType 'text/plain' -Body "page-check-$_"
}
```

**Bash or Zsh**

```sh
for i in {1..22}; do
    curl -fsS -o /dev/null -H 'Content-Type: text/plain' --data "page-check-$i" "$BASE_URL/webhook"
done
```

Search for `page-check-`. On the first run, you'll see 20 of 22 matches. Click **Load more**. Each of the 22 IDs should appear once. Send another event and check that the expanded list stays put. Clear the search to resume updates, then try typing a few spaces. You should get the same results as an empty search.

For a reconnect check, take one tab offline in your browser's developer tools. Send a webhook from your terminal and bring the tab back online. The missed event should appear.

To try the fallback, block only `/sse/webhooks` in developer tools and reload. After five failed connections, the status should say **Polling every 10s**. Remove the block and reload to get back to **Live**.

## 4. Check payload handling

These PowerShell examples reuse `$baseUrl` from step 1. You can also send the same bytes with another HTTP client.

```powershell
Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post
Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post -ContentType 'application/json' -Body 'null'
Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post -ContentType 'text/plain' -Body ([Text.Encoding]::UTF8.GetBytes('café'))
Invoke-RestMethod -Uri "$baseUrl/webhook" -Method Post -ContentType 'application/octet-stream' -Body ([byte[]](255,0,254,128))
```

| Input | Expected result |
| --- | --- |
| Empty body | `received_body` is an empty string |
| JSON `null` | `is_json` is true |
| UTF-8 `café` | `GET /webhooks` reports `size_bytes` of 5 |
| Four binary bytes | `size_bytes` is 4 and the export body is `base64:/wD+gA==` |

## 5. Verify replay and forwarding

Use a receiver you control. Pick the test events from steps 1 and 4 so you know exactly what you're sending.

1. Set `ADMIN_TOKEN`, add the receiver's exact HTTPS URL to `REPLAY_URLS`, and restart the app. Leave forwarding off for now.
2. Paste that URL beside the binary event and click **Replay**. Try a wrong token first. Once the app rejects it, enter the correct one. The receiver should get the same four bytes with `Content-Type: application/octet-stream`.
3. Replay `catcher-smoke`. The receiver should get the JSON body without the original API key header. If you try a URL outside the list, the app should return 403.

For automatic forwarding, set `FORWARD_WEBHOOK_URL` to a separate test service you control and restart the app. Send a plain-text event. Check that the receiver got `text/plain` and that its HTTP status matches `forwarding.response_status`. If the receiver returns 400 or 500, look for `"status":"error"` inside `forwarding`.

## 6. Check persistence and cleanup

On staging, note an event's ID and body. Redeploy with the same volume mounted at `/app/data`, then look up the event again. Both values should match.

Try sending an event while a bulk export is downloading. The first file should open normally. If the event arrived after the export started, you'll see it in the next download.

Only test deletion on a database you can throw away. Set `LOG_RETENTION_DAYS=1` and `LOG_CLEANUP_INTERVAL_SECONDS=60`. The app deletes events older than a day at startup, then checks every minute. A fresh event still needs to age a full day before cleanup can remove it.

Save **Clear logs** for last. **It deletes every event, even those hidden by a search.** Clear your filters and return both tabs to the first page. After you confirm with the admin token, both lists should be empty.

## Troubleshooting

| HTTP status | Check |
| --- | --- |
| 401 | Use the dashboard password for reads and the `X-Admin-Token` header for replay or clear. |
| 403 | Check that `ADMIN_TOKEN` is set. For replay, check the exact allowlisted URL, including the path and trailing slash. |
| 404 on replay or export | Confirm the event ID still exists in `/webhooks`. |
| 413 or 429 | Check the body size or wait for the next one-minute request window. |
| 503 on health check | Verify that the database and its volume are accessible. |
