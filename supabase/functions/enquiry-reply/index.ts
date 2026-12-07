// enquiry-reply — send a reply to a website enquiry from ASME's Microsoft 365
// mailbox (Microsoft Graph sendMail), then log it in enquiry_replies.
//
// The CRM's Enquiries page composes the email (reply, sign-off, quoted
// enquiry) and calls this with the signed-in user's JWT. Only active CRM
// admins/editors may send. The recipient always comes from the enquiry row in
// the database, never from the request, so this can't be used to email
// arbitrary addresses.
//
// Setup: docs/enquiry-replies-setup.md. Then:
//   supabase functions deploy enquiry-reply --project-ref <ref>
//   supabase secrets set MS_TENANT_ID=… MS_CLIENT_ID=… MS_CLIENT_SECRET=… MAIL_FROM=… --project-ref <ref>

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MS_TENANT_ID = (Deno.env.get("MS_TENANT_ID") ?? "").trim();
const MS_CLIENT_ID = (Deno.env.get("MS_CLIENT_ID") ?? "").trim();
const MS_CLIENT_SECRET = (Deno.env.get("MS_CLIENT_SECRET") ?? "").trim();
const MAIL_FROM = (Deno.env.get("MAIL_FROM") ?? "").trim();

const MAX_BODY = 20_000;
const MAX_SUBJECT = 200;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info, x-supabase-api-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// App-only Graph token (client credentials), cached until shortly before expiry.
let cachedToken: { value: string; expiresAt: number } | null = null;
async function graphToken(): Promise<string> {
  if (cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  const res = await fetch(`https://login.microsoftonline.com/${MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: MS_CLIENT_ID,
      client_secret: MS_CLIENT_SECRET,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`Microsoft sign-in failed (${res.status}): ${data.error_description ?? data.error ?? "no token"}`);
  }
  cachedToken = { value: data.access_token, expiresAt: Date.now() + (data.expires_in - 120) * 1000 };
  return cachedToken.value;
}

async function sendMail(to: string, toName: string, subject: string, body: string) {
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(MAIL_FROM)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await graphToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject,
        body: { contentType: "Text", content: body },
        toRecipients: [{ emailAddress: { address: to, name: toName || undefined } }],
      },
      saveToSentItems: true,
    }),
  });
  // Graph answers 202 Accepted with an empty body on success.
  if (res.status !== 202) {
    const text = await res.text();
    let detail = text.slice(0, 300);
    try {
      detail = JSON.parse(text).error?.message ?? detail;
    } catch {
      /* not JSON */
    }
    throw new Error(`Microsoft 365 refused the email (${res.status}): ${detail}`);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (!MS_TENANT_ID || !MS_CLIENT_ID || !MS_CLIENT_SECRET || !MAIL_FROM) {
      return json(
        {
          error:
            "Sending isn't set up yet: Microsoft 365 needs connecting (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET and MAIL_FROM). See docs/enquiry-replies-setup.md.",
        },
        400,
      );
    }

    // The caller must be an active CRM admin or editor.
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await supabase.auth.getUser();
    const user = userData?.user;
    if (!user?.email) return json({ error: "Not authenticated" }, 401);
    const { data: canEdit, error: roleErr } = await supabase.rpc("crm_can_edit");
    if (roleErr) return json({ error: `Couldn't check your CRM role: ${roleErr.message}` }, 500);
    if (!canEdit) return json({ error: "Only CRM admins and editors can send replies." }, 403);

    const body = await req.json().catch(() => ({}));
    const enquiryId = String(body.enquiry_id ?? "");
    const text = String(body.body ?? "").trim();
    const subject = String(body.subject ?? "").trim().slice(0, MAX_SUBJECT) || "Re: Your enquiry to ASME";
    if (!text) return json({ error: "The reply is empty." }, 400);
    if (text.length > MAX_BODY) return json({ error: `The reply is too long (max ${MAX_BODY} characters).` }, 400);

    // Read the enquiry as the caller, so row-level security applies.
    const { data: enquiry, error: enqErr } = await supabase
      .from("contact_messages")
      .select("id, data")
      .eq("id", enquiryId)
      .maybeSingle();
    if (enqErr) return json({ error: `Couldn't load the enquiry: ${enqErr.message}` }, 500);
    if (!enquiry) return json({ error: "Enquiry not found." }, 404);
    const to = String(enquiry.data?.email ?? "").trim();
    const toName = String(enquiry.data?.name ?? "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      return json({ error: "This enquiry has no valid email address to reply to." }, 400);
    }

    await sendMail(to, toName, subject, text);

    // The email has gone. If logging fails, say so but report success: a
    // failure here must not prompt someone to send the email a second time.
    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: row, error: logErr } = await admin
      .from("enquiry_replies")
      .insert({ enquiry_id: enquiry.id, to_email: to, from_email: MAIL_FROM, subject, body: text, sent_by: user.email })
      .select("id, enquiry_id, to_email, from_email, subject, body, sent_by, sent_at")
      .single();
    return json({ ok: true, reply: row ?? null, log_error: logErr?.message ?? null });
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
