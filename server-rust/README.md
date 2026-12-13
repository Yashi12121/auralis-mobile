# Auralis Auth Server (Rust)

Self-owned authentication backend written in Rust (`axum` + `pbkdf2` + `hmac-sha256` + `reqwest`) supporting:
- Email & Password registration/login
- **Google OAuth 2.0** (using your own Google Cloud OAuth App — shows **Auralis**, never Liner)
- **Discord OAuth 2.0** (using your own Discord Developer App — shows **Auralis**, never Liner)
- Liner-compatible polling flow (`start` -> browser OAuth -> `auralis://auth-complete` -> `claim`)

## Run locally or deploy (Railway / Render / Fly.io / VPS)

```bash
cp .env.example .env
# Fill in PUBLIC_URL, GOOGLE_CLIENT_ID/SECRET, DISCORD_CLIENT_ID/SECRET
cargo run --release
```

Then set `VITE_AUTH_SERVER_URL=https://your-auth-server.com` in `auralis-mobile/.env` (or configure it inside the Auralis app).
