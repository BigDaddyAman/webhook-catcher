![License](https://img.shields.io/badge/license-MIT-blue.svg)
![Python](https://img.shields.io/badge/python-3.13-blue?style=flat)
![Framework](https://img.shields.io/badge/FastAPI-async-green)
![Database](https://img.shields.io/badge/SQLite-persistent-lightgrey)
![UI](https://img.shields.io/badge/HTMX-realtime-orange)
![Deploy](https://img.shields.io/badge/deploy-Railway-purple)

# Webhook Catcher

> The easiest way to capture and debug webhooks in production and development.

A developer-friendly webhook debugging tool — ideal for testing GitHub/Stripe events, bot integrations, or any webhook-based workflow.  
Replay, filter, and forward webhooks in real time with zero config.

---

## Features

- Live updates over Server-Sent Events with automatic polling fallback
- Search, filter, and export webhook logs
- Replay webhooks to any target URL
- Multi-service ready: forward webhooks to your own bot/service
- **Production-ready admin protection** for sensitive operations
- Deploy instantly on Railway or any platform

---

## 🚀 Deploy on Railway (Recommended)

⚡ **Why Railway?**

Webhook Catcher is optimized for Railway:

- 🧠 Zero config — deploy in seconds
- 🪄 Auto-generated domain (instantly test your webhook)
- 💾 Automatic persistent storage (no data loss on redeploy)
- 🔐 Built-in secret management & protection

---

## 💾 Persistent Storage (Railway)

Webhook Catcher uses SQLite for storage.

When deploying via the **Railway template**, a persistent volume is
**automatically created and mounted** — no manual setup required.

✔ Data persists across redeploys  
✔ No configuration needed  
✔ Works out of the box

---

## ✨ Sophisticated Architecture Overview

```mermaid
graph TB
    A[External Webhooks<br/>GitHub, Stripe, IoT] --> B[Load Balancer]
    B --> C[Webhook Catcher Service<br/>FastAPI + HTMX]
    C --> D[SQLite Database<br/>Persistent Volume]
    C --> E[Your Bot Service<br/>Python/Node/etc]
    E --> F[Discord/Slack/etc<br/>Notifications]
    C --> G[Real-time Web UI<br/>Live Updates]
    
    style C fill:#0ea5e9
    style E fill:#10b981
    style D fill:#f59e0b
```

---

## 🧩 Use Cases

- Debug Stripe or GitHub webhooks in production
- Build and test bots for Discord, Telegram, or Slack
- Capture IoT webhook payloads for later processing
- Replay webhooks to local dev or staging environments

---

## Quick Start

1. **Deploy on Railway:**  
   [![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/deploy/webhook-catcher?referralCode=nIQTyp&utm_medium=integration&utm_source=template&utm_campaign=generic)

2. **Send a webhook:**  
   Use your deployed `/webhook` endpoint with any service or tool (e.g., GitHub, Stripe, curl).

   ```bash
   curl -X POST https://your-app.railway.app/webhook \
     -H "Content-Type: application/json" \
     -d '{"event": "test", "message": "Hello"}'
   ```

3. **View and replay webhooks:**  
   Open the web UI to see logs, search, export, or replay to a configured HTTPS destination.

---

## Screenshots

![Main UI](assets/main.png)
![Webhook Logs](assets/logs.png)

---

## 🔧 Configuration

### Environment Variables

| Variable | Description | Required | Default |
|----------|-------------|----------|---------|
| `FORWARD_WEBHOOK_URL` | Forward incoming webhooks to another service | No | - |
| `FORWARD_WEBHOOK_TOKEN` | Authentication token for secure forwarding | No | - |
| `ADMIN_TOKEN` | Required to clear logs or replay events | No | Disabled |
| `REPLAY_URLS` | Comma-separated list of exact HTTPS destinations | No | Disabled |
| `MAX_BODY_BYTES` | Maximum request body in bytes | No | 1048576 |
| `REQUESTS_PER_MINUTE` | Requests per client IP per worker | No | 120 |
| `LOG_RETENTION_DAYS` | Delete events older than this many days at startup and periodically. Set to 0 to keep all events. | No | 0 |
| `LOG_CLEANUP_INTERVAL_SECONDS` | Seconds between cleanup runs when retention is enabled | No | 3600 |
| `FRONTEND_PASSWORD` | **Password to protect the web UI from public access** | No | - |

### 🔒 Admin Protection (Production Feature)

Set a strong random `ADMIN_TOKEN` to enable `POST /clear` and `POST /replay/{id}`. Send it in the `X-Admin-Token` header. With no token configured, both operations return HTTP 403. With a token configured, missing or incorrect credentials return HTTP 401.

Replay also requires `REPLAY_URLS`. For example, set `REPLAY_URLS=https://httpbin.org/post` to run the replay examples in this guide and SIMPLE_TESTING.md with synthetic events. Use destinations you trust with the full event body. The requested HTTPS URL must match an entry exactly, including the path and query. Redirects are disabled. Replay copies only Content-Type and Content-Language from stored headers.

The receiver, test sender and authenticated replay share a fixed one-minute request budget per client IP in each worker. Exceeding the budget returns HTTP 429. Oversized bodies return HTTP 413. Both limits must be positive integers. Configure trusted proxy handling so the server sees the correct client IP.

The app masks known credential headers before storage and when displaying or exporting older events. Existing database rows retain their original values. Event bodies remain visible in logs and exports. Set `FRONTEND_PASSWORD` to restrict access.

#### Usage Examples:

**Clear logs with admin token:**
```bash
# Via header (recommended)
curl -X POST "https://your-app.railway.app/clear" \
  -H "X-Admin-Token: your-secret-admin-token-123"
```

**Replay webhook with admin token:**
```bash
curl -X POST "https://your-app.railway.app/replay/1" \
  -H "Content-Type: application/json" \
  -d '{"target_url":"https://httpbin.org/post"}' \
  -H "X-Admin-Token: your-secret-admin-token-123"
```

**Health check shows protection status:**
```bash
curl https://your-app.railway.app/healthz
# Returns: {"status": "ok", "admin_protected": true}
```

#### Security Best Practices:
- Use a strong, random token (minimum 20 characters)
- Keep the token secret and rotate it regularly
- Enable admin protection for production deployments

### 🔐 Frontend Password Protection

The `FRONTEND_PASSWORD` environment variable protects the **web UI** from public access using HTTP Basic Authentication.

#### Protected Routes:
- **Home page** (`GET /`)
- **Logs view** (`GET /logs`, `GET /logs/view`)
- **Export logs** (`GET /export`)
- **List webhooks** (`GET /webhooks`)

#### Unprotected Routes (remain open):
- **Webhook receiver** (`POST /webhook`) - external services must be able to send webhooks
- **Health check** (`GET /healthz`)
- **Config status** (`GET /config`)

#### Usage:

**1. No Protection (Development)**
```bash
# Leave FRONTEND_PASSWORD empty or unset
FRONTEND_PASSWORD=""
```
- Web UI is publicly accessible
- Perfect for development and testing

**2. Password Protection (Production)**
```bash
# Set a password to protect the web UI
FRONTEND_PASSWORD="your-secret-password"
```
- Accessing the web UI prompts for HTTP Basic Auth
- Username can be anything (only password is checked)
- Browser remembers credentials for the session

#### How it works:
When `FRONTEND_PASSWORD` is set, accessing protected routes will prompt your browser's built-in HTTP Basic Auth dialog. Enter any username and the configured password to access the UI.

---

## Advanced Features

### Live updates

Both log pages listen on `/sse/webhooks` using the dashboard's access controls. A change notification refreshes the current filtered view. Loading extra pages or editing a replay URL pauses refreshes. Reconnecting fetches the latest records. After five failed connections the page polls every 10 seconds.

The stream sends a heartbeat every 30 seconds when idle. Changes from another worker sharing the SQLite file can take until a heartbeat to appear.

### Multi-Service Architecture
- **Internal networking**: Link your own service using `FORWARD_WEBHOOK_URL`
- **Secure forwarding**: Use `FORWARD_WEBHOOK_TOKEN` for authenticated service-to-service communication
- **Real-time processing**: Forward webhooks immediately while storing for replay

### Data Persistence
- **SQLite database** with volume mounting
- **Export capabilities**: JSON and CSV formats
- **Search functionality**: Full-text search across webhook payloads
- **Replay system**: Resend any webhook to any URL

### Modern UI/UX
- **Real-time updates** with HTMX and Server-Sent Events
- **Dark/light mode** with system preference detection
- **Responsive design** optimized for mobile and desktop
- **Syntax highlighting** for JSON payloads with Prism.js

---

## Platform Features

This template is optimized for modern cloud platforms:

- ✅ **One-click deployment** with railway.json template
- ✅ **Environment variable management** for configuration
- ✅ **Automatic persistent storage** via Railway volumes
- ✅ **Health checks** for service monitoring
- ✅ **Internal networking** for multi-service communication
- ✅ **Production security** with admin token protection
- ✅ **Modern web stack** (FastAPI + HTMX + TailwindCSS)
- ✅ **Cross-platform compatibility** (Unix/Windows/PowerShell)

---

## License

MIT License - Use freely for personal and commercial projects.
