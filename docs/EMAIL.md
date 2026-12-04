# Email (SMTP)

Bloomstone sends email over **SMTP**, so any provider that offers SMTP works: Gmail, Google
Workspace, Outlook / Microsoft 365, Zoho Mail or your own server. No paid email service and
no new monthly cost are added: you use an account you already have.

## Two senders

| Sender              | Configured in                         | Sends                                                     | Falls back to      |
| ------------------- | ------------------------------------- | --------------------------------------------------------- | ------------------ |
| **System email**    | Server env (`EMAIL_TRANSPORT=smtp`)   | Account emails: password reset                            | nothing (not sent) |
| **Workspace email** | **Settings → Email** (owners, admins) | Workspace emails: team invitations (guest messages later) | the system email   |

If neither is set up, invitations still work: the inviter copies the link and shares it.

## Switching on Gmail (workspace)

1. In your Google Account, turn on **2-Step Verification** (Security).
2. Open Google Account → Security → **App passwords**, create one (name it "Bloomstone"),
   and copy the 16 letters. Your normal Gmail password will **not** work.
3. In Bloomstone open **Settings → Email**, choose **Gmail**, enter your Gmail address as
   "Send from", paste the App Password, keep "Send workspace emails through this account"
   ticked, and **Save**.
4. Press **Send test email**. It goes to your own sign-in address. The result (passed or
   the reason it failed) is shown and kept on the page.

Other providers: choose Outlook / Zoho (server filled in for you) or **Custom** and enter
the server, port and encryption your provider documents. To switch provider later, change
the fields and save; to stop, untick the box or press **Remove**.

### Gmail limits

Gmail allows about **500 emails a day** from a personal account (Google Workspace: about
2,000). That is plenty for invitations and a pilot; bulk guest messaging would need a
transactional provider (with a monthly cost, to be proposed and approved first).

## System email (server)

Set in the API environment (see `.env.example`):

```
EMAIL_TRANSPORT=smtp
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURITY=tls          # tls (465) | starttls (587); none is refused in production
SMTP_USER=you@gmail.com
SMTP_PASSWORD=<app password, from the secret store>
EMAIL_FROM="Bloomstone <you@gmail.com>"
```

## Security

- Workspace SMTP passwords are **encrypted** in the database (AES-256-GCM, key derived from
  `SECRETS_ENCRYPTION_KEY`, bound to the workspace id) and never returned by the API or
  shown again. They are not written to logs or the audit log.
- `SECRETS_ENCRYPTION_KEY` is required in production. Changing it makes saved passwords
  unreadable; workspaces then re-enter them.
- Connections require TLS 1.2+ with certificate checks. Unencrypted SMTP is refused in
  production. In production only ports 25, 465, 587 and 2525 are allowed, and servers on
  private or internal addresses are refused (so the setting cannot be used to probe our
  network).
- Test emails go only to the signed-in user's own address, at most 5 per 10 minutes per
  workspace. Saving, testing and removing settings are recorded in the audit log.
- `tenant_email_settings` is protected by row-level security like every tenant table.
- A failing mail server never blocks sign-in flows: password reset answers the same either
  way, and invitations still return the copyable link with the reason the email failed.

## What is tested

| Check                                                                        | Status                                                     |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Delivery, login, STARTTLS/TLS, certificate check, errors (local SMTP server) | Pass (automated, `apps/api/test/email`)                    |
| Workspace settings, encryption, permissions, invitations, password reset     | Pass (automated)                                           |
| **Real Gmail / Outlook / Zoho delivery**                                     | **Not tested**: no real account credentials were available |

Use **Send test email** to confirm your own provider.
