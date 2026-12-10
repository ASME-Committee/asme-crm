# Enquiry replies — Microsoft 365 setup

The Enquiries page can reply to website enquiries. Replies are sent by the
`enquiry-reply` Supabase edge function through Microsoft Graph, from one of
ASME's own Microsoft 365 mailboxes. The enquirer's reply comes back to that
mailbox, and a copy of every sent reply sits in its Sent Items.

Until the steps below are done, the **Send reply** button shows: *"Sending
isn't set up yet: Microsoft 365 needs connecting…"*. Nothing else in the CRM
is affected.

| Part | Who | Time |
|---|---|---|
| 1. Pick the sending mailbox | Committee | — |
| 2. Register the CRM in Microsoft Entra | Microsoft 365 admin | ~10 min |
| 3. Lock it to that one mailbox (recommended) | Microsoft 365 admin | ~10 min |
| 4. Add four Supabase secrets | Anyone with Supabase secrets access | ~2 min |
| 5. Create the reply-log table | Anyone with Supabase SQL access | ~1 min |

## 1. Pick the sending mailbox

Choose the address replies should come from, e.g. `hello@asme.org.au`. It must
be an existing mailbox in ASME's Microsoft 365. A **shared mailbox** is ideal:
it needs no licence, and several people can watch it for responses.

## 2. Register the CRM in Microsoft Entra

In the [Microsoft Entra admin center](https://entra.microsoft.com), signed in as
a Microsoft 365 admin:

1. Open **App registrations** (search for it in the top bar) → **New registration**.
   - Name: `ASME CRM mailer`
   - Supported account types: **Single tenant** (this organisation only)
   - Redirect URI: leave blank
   - **Register**
2. On the app's **Overview** page, copy:
   - **Application (client) ID** → this is `MS_CLIENT_ID`
   - **Directory (tenant) ID** → this is `MS_TENANT_ID`
3. **Certificates & secrets** → **Client secrets** → **New client secret**.
   Give it a description and the longest expiry offered (usually 24 months).
   Copy the secret's **Value** straight away (it is only shown once) → this is
   `MS_CLIENT_SECRET`. Note the expiry date: when it lapses, sending stops with
   a "Microsoft sign-in failed" error and a new secret is needed.
4. **API permissions** → **Add a permission** → **Microsoft Graph** →
   **Application permissions** → tick **Mail.Send** → **Add permissions**, then
   **Grant admin consent for ASME**.

   ⚠️ On its own, this permission lets the app send as **any** mailbox in ASME's
   tenant. The function only ever sends as `MAIL_FROM`, but the client secret
   could be misused if it leaked. Step 3 removes that risk.

## 3. Lock it to the one mailbox (strongly recommended)

Exchange Online can limit an app to specific mailboxes using **RBAC for
Applications**. Follow Microsoft's guide:
<https://learn.microsoft.com/exchange/permissions-exo/application-rbac>.

In outline (check the commands against that guide before running them, in
Exchange Online PowerShell):

```powershell
# The app's Enterprise application (service principal) — use the Object ID
# from Entra → Enterprise applications → ASME CRM mailer, not the App registration.
New-ServicePrincipal -AppId <MS_CLIENT_ID> -ObjectId <enterprise-app-object-id> -DisplayName "ASME CRM mailer"

New-ManagementScope -Name "ASME CRM mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'hello@asme.org.au'"

New-ManagementRoleAssignment -App <MS_CLIENT_ID> -Role "Application Mail.Send" -CustomResourceScope "ASME CRM mailbox"
```

If you use this, **remove the Mail.Send permission added in step 2.4**. An
Entra API permission applies to every mailbox regardless of any Exchange
scope, so leaving it in place undoes the restriction.

## 4. Add the Supabase secrets

Supabase dashboard → project `oesftsgwwhorlfrctdqf` → **Edge Functions** →
**Secrets** → add:

| Name | Value |
|---|---|
| `MS_TENANT_ID` | Directory (tenant) ID from step 2.2 |
| `MS_CLIENT_ID` | Application (client) ID from step 2.2 |
| `MS_CLIENT_SECRET` | Secret value from step 2.3 |
| `MAIL_FROM` | The mailbox from step 1, e.g. `hello@asme.org.au` |

Secrets apply to new function instances. If the first send still says "isn't
set up yet", wait a minute or redeploy:
`supabase functions deploy enquiry-reply --project-ref oesftsgwwhorlfrctdqf`.

## 5. Create the reply-log table

Supabase dashboard → **SQL Editor** → paste and run
[`supabase/enquiry-replies.sql`](../supabase/enquiry-replies.sql). Safe to re-run.

Without it, replies still send, but the CRM can't show who replied or when, and
the Enquiries page says so.

## Who can send

Active CRM **admins** and **editors**. **Viewers** can read the reply history
but not send. This is enforced in the edge function, not just the page.
