# Encryption Keys

tududi encrypts the secrets it keeps in the database: webhook addresses and signing secrets, calendar feed addresses, Apprise settings, AI API keys, Telegram bot tokens, CalDAV passwords, two-factor secrets, SSO client secrets and the Web Push private key. Tasks, notes and other content are not encrypted by the app; protect those with disk encryption and encrypted backups (see [backups.md](backups.md)).

All of it goes through `backend/shared/crypto/secretCipher.js` (AES-256-GCM, values stored as `enc:v1:...`).

## Which key is used

| Variable | Role |
|---|---|
| `TUDUDI_ENCRYPTION_KEY` | Preferred. Generate with `openssl rand -hex 32`. |
| `TUDUDI_OIDC_SECRET_ENCRYPTION_KEY` | Older name, still honoured. Same value as `TUDUDI_ENCRYPTION_KEY` means the same key. |
| `TUDUDI_SESSION_SECRET` | Used only when neither of the above is set. |

New values are encrypted with the first key in the table that is set. Reading tries every key that is set, so a value written under an older key keeps working as long as that variable stays set. Without any of the three, secrets are stored as they are (Telegram tokens, CalDAV passwords) or cannot be saved (webhooks, feeds, two-factor and the rest refuse with a message).

## The startup check

On first start with a key, tududi saves a known value encrypted with it (`settings.secret_cipher_canary`). Every later start decrypts it. If none of the configured keys opens it, the key has changed or gone and the stored secrets are unreadable too, so the server stops with a message instead of failing feature by feature:

```
Encryption key check failed: the stored check value does not decrypt.
```

Fix it by starting with the previous key again (it can sit next to a new one). If the old key is lost for good, the secrets are lost too: clear the check with `DELETE FROM settings WHERE key = 'secret_cipher_canary';`, start, and re-enter the webhooks, feeds, keys and two-factor setups.

On every start tududi also encrypts any secret still stored plain or in the older CalDAV format, using the current key. It never moves values between keys on its own.

## Rotating the key, or moving off the session secret

1. Set the new `TUDUDI_ENCRYPTION_KEY` and keep the old variable (for example `TUDUDI_SESSION_SECRET`) unchanged. Restart. New secrets use the new key; old ones still read.
2. Check what would change: `npm run secrets:rotate -- --dry-run` (in Docker: `docker exec tududi node scripts/secrets-rotate.js --dry-run`).
3. Run it: `npm run secrets:rotate`. It re-encrypts every secret with the new key and, when nothing is left under the old one, moves the startup check to the new key too. It is safe to run while tududi is up and to run again.
4. Only after it reports `older keys can be removed`, take the old key away (or change the session secret).

If the run reports unreadable values, those were written under a key that is not configured now. Keep the old key set, or re-enter those secrets; the startup check stays on the old key until they are gone.

## Backups and other instances

Database dumps hold the secrets encrypted, so a restore needs the same key. Per-user JSON exports keep calendar feed addresses and webhook secrets encrypted as well; an instance without a matching key skips them on import (see [30-moving-to-postgres.md](30-moving-to-postgres.md)). Keep a copy of the key with the backups' own password, not next to the backups.
