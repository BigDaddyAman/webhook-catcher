![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.14-blue?style=flat)
![Framework](https://img.shields.io/badge/FastAPI-async-green)
![Database](https://img.shields.io/badge/SQLite-aiosqlite-lightgrey)
![UI](https://img.shields.io/badge/HTMX-realtime-orange)
![Deploy](https://img.shields.io/badge/deploy-Railway-purple)

# Webhook Catcher

Working on a webhook handler and wondering what the sender actually sent? Point it at `/webhook` and open the dashboard. You'll see the request body as soon as it arrives. Once you've fixed your handler, you can replay the same request body without triggering another event at the source.

**Before you put it online**, set `FRONTEND_PASSWORD`. Otherwise anyone with the URL can read and download your webhook history. Use sample data while you're trying it out. [Security policy](SECURITY.md)

## Try it locally

The Docker image uses Python 3.14. To run it locally, activate a virtual environment and run these commands from the project folder.

```sh
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open the [dashboard](http://127.0.0.1:8000/) and click **Send test webhook**. Leave the payload blank and the app will send a sample for you. Look for it under **Activity**.

Prefer curl? Open another terminal and try this. In Windows PowerShell, use `curl.exe`.

```sh
curl -i -H "Content-Type: text/plain" --data "hello-webhook" http://127.0.0.1:8000/webhook
```

## Deploy on Railway

[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/webhook-catcher?referralCode=nIQTyp&utm_medium=integration&utm_source=template&utm_campaign=generic)

1. In **Variables**, set `FRONTEND_PASSWORD`. If you want to replay events or clear the log, set a separate `ADMIN_TOKEN` too.
2. Check that your service has a volume mounted at `/app/data`. Add one if it's missing. That's where SQLite keeps `webhooks.db`, so you can lose your history on redeploy without it.
3. Set the health check path to `/healthz`. Uvicorn listens on Railway's `PORT` and defaults to `8080` locally in Docker.
4. Open your HTTPS domain and sign in. Copy the **Webhook endpoint** URL into your sender's settings. On staging, send a test event and check that you can still find it by ID after a redeploy.

See the [testing guide](SIMPLE_TESTING.md) for Windows, macOS, and Linux checks.

## ✨ Architecture overview

Webhook Catcher saves each request before forwarding it. If your receiver is down, you can still inspect the payload and replay it once the receiver is back online.

```mermaid
flowchart TB
    sender["GitHub, Stripe, or your app"] -->|POST /webhook| capture
    subgraph service["Webhook Catcher · FastAPI"]
        capture["Capture request<br/>Mask sensitive headers"] -->|Save| db[("SQLite · WAL mode<br/>webhooks.db")]
        db -->|Read events| logs["Search and export"]
        db -->|Read one event| replay["Replay<br/>Admin token required"]
    end

    capture -.->|SSE change notification| ui["HTMX dashboard"]
    logs -->|Filtered results and downloads| ui
    ui -->|Replay by ID| replay
    replay -->|Manual delivery| target["Allowlisted HTTPS receiver"]
    capture -.->|Optional automatic forwarding| forward["Your bot or service"]

    classDef primary fill:#2950BD,stroke:#224299,color:#FFFFFF
    classDef storage fill:#202D50,stroke:#8598C9,color:#FFFFFF
    classDef receiver fill:#E2F4EC,stroke:#166247,color:#124C38
    class capture,ui primary
    class db storage
    class target,forward receiver
```

## Finding a request

Use **Overview** to copy your endpoint, check forwarding, or send a test. For more room to read a large payload, open **Event log** at `/logs/view`.

Search looks through bodies, redacted headers, and timestamps. For example, `signup invoice` finds events containing either word. **Load more** keeps your search in place.

If you're sharing one event, click **Export JSON** beside it. You'll get a file like `webhook-27.json`. **Export all JSON** and **Export CSV** include your entire history, even when the search box has a filter.

### How live updates work

Both pages listen for changes at `/sse/webhooks` using Server-Sent Events (SSE). When a notification arrives, HTMX fetches the latest results from `/logs` with your search filter applied.

The list stays put while you edit a replay URL or look through extra pages. If the connection drops, the dashboard fetches the latest events when it reconnects. After five failed attempts, it checks every 10 seconds.

## Screenshots

![Webhook Catcher overview](assets/main.png)
![Recent webhook activity](assets/logs.png)
![Event log page](assets/event-logs.png)

## Configuration

Use [env.example](env.example) as a reference. Set the values in your shell or hosting dashboard, then restart the app to pick them up.

| Variable | Default | Behavior |
| --- | --- | --- |
| `FRONTEND_PASSWORD` | Unset | Enables HTTP Basic authentication on the dashboard, logs, live updates, previews, and exports. Any username works. |
| `ADMIN_TOKEN` | Unset | Enables replay and clearing logs. Both operations require the `X-Admin-Token` header. |
| `REPLAY_URLS` | Empty | Comma-separated list of exact HTTPS destinations, including paths and any query strings. |
| `FORWARD_WEBHOOK_URL` | Unset | Automatically sends each captured event, including test events, to this receiver. |
| `FORWARD_WEBHOOK_TOKEN` | Unset | Sends a bearer token to the configured forwarding receiver. |
| `MAX_BODY_BYTES` | `1048576` | Maximum request body size in bytes. |
| `REQUESTS_PER_MINUTE` | `120` | Each worker counts capture, test, and authenticated replay requests together per client IP in fixed one-minute windows. |
| `LOG_RETENTION_DAYS` | `0` | Set to `0` to keep everything. Set to `30` to delete events older than 30 days at startup and during scheduled cleanup. |
| `LOG_CLEANUP_INTERVAL_SECONDS` | `3600` | Seconds between cleanup runs when retention is enabled. |

Use positive integers for the request limits and cleanup interval. Retention takes a nonnegative integer. Configure trusted proxies so the application sees the intended client IP.

### Replay and forwarding

To replay one event, add your receiver's HTTPS URL to `REPLAY_URLS`, set `ADMIN_TOKEN`, and restart the app. Paste the same URL beside the event, click **Replay**, and enter the token. Even a trailing slash matters.

Replay sends the original body and copies only `Content-Type` and `Content-Language` from the saved headers. It won't follow redirects. Check the receiver or the API's `response_status` to see how delivery went.

Want every event sent on automatically? Set `FORWARD_WEBHOOK_URL` to a receiver you trust. Pointing it back at this same catcher can create a loop. Webhook Catcher saves the event first, so you'll still have a copy if the receiver returns an error. Look in the `forwarding` field for the result.

### Storage

FastAPI serves the HTMX dashboard. SQLite stores your events in `app/data/webhooks.db` locally, and `aiosqlite` handles writes and bulk exports. The app enables WAL mode and creates a timestamp index on startup. Keep the database and its sidecar files on the same writable volume.

If you see `base64:` in a payload, the body contained a zero byte or couldn't be decoded as UTF-8. The dashboard and exports show the encoded version. Replay sends the original bytes.

Back up anything you need before turning on retention or clearing the log.

## HTTP endpoints

| Access | Method and path | Purpose |
| --- | --- | --- |
| Public | `POST /webhook` | Capture a request body and headers |
| Public | `POST /test` | Capture JSON or send a sample event |
| Public | `GET /healthz`, `GET /config` | Check database availability, configuration flags, and counts |
| Dashboard | `GET /`, `GET /logs/view` | Open the overview or event log |
| Dashboard | `GET /logs` | Search and paginate with `search`, `offset`, and `limit`. Request `Accept: application/json` for JSON. |
| Dashboard | `GET /webhooks`, `GET /sse/webhooks` | List previews and IDs, or subscribe to change notifications |
| Dashboard | `GET /export`, `GET /export?format=csv`, `GET /export/{id}` | Download all events or one JSON record |
| Admin | `POST /replay/{id}` | Replay an event with a JSON body such as `{"target_url":"https://receiver.example/events"}` |
| Admin | `POST /clear` | Delete every stored event |

## License

[MIT License](MIT%20License.md)
