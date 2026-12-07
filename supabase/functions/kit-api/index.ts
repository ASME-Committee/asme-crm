// kit-api — server-side wrapper for the Kit (ConvertKit) v4 API.
//
// Holds the secret KIT_API_KEY (never in the browser). The CRM Newsletter tab
// calls this with the signed-in user's JWT. Everything targets a single
// "newsletter" tag as the audience.
//
// Deploy:
//   supabase functions deploy kit-api --project-ref <ref>
//   supabase secrets set KIT_API_KEY=<v4 key> --project-ref <ref>

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const KIT_API_KEY = (Deno.env.get("KIT_API_KEY") ?? "").trim();
const KIT_TAG_NAME = Deno.env.get("KIT_NEWSLETTER_TAG_NAME") ?? "newsletter";

const KIT_BASE = "https://api.kit.com/v4";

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

async function kit(path: string, init: RequestInit = {}) {
  const res = await fetch(`${KIT_BASE}${path}`, {
    ...init,
    headers: {
      "X-Kit-Api-Key": KIT_API_KEY,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  // Check status before parsing: Kit's 429 body is plain text ("Retry later"),
  // which JSON.parse would turn into a misleading syntax error.
  if (!res.ok) {
    throw Object.assign(new Error(`Kit ${path} → ${res.status}: ${text.slice(0, 300)}`), {
      status: res.status,
    });
  }
  return text ? JSON.parse(text) : {};
}

type KitStats = {
  recipients: number;
  open_rate: number;
  emails_opened: number;
  click_rate: number;
  unsubscribe_rate: number;
  unsubscribes: number;
  total_clicks: number;
  open_tracking_disabled?: boolean;
  click_tracking_disabled?: boolean;
};
type SentBroadcast = { id: number; subject: string; send_at: string | null; stats: KitStats };

// Kit's docs don't say whether rates are percentages (56.3) or fractions
// (0.563). Infer it from the data: open_rate should match emails_opened /
// recipients on one of the two scales, and the two differ by 100x.
function rateScale(list: SentBroadcast[]): number {
  let votes = 0;
  for (const b of list) {
    const s = b.stats;
    if (!s?.recipients || !s.emails_opened || !s.open_rate) continue;
    const frac = s.emails_opened / s.recipients;
    votes += Math.abs(s.open_rate - frac) < Math.abs(s.open_rate - frac * 100) ? 1 : -1;
  }
  return votes > 0 ? 100 : 1;
}

// Every completed broadcast with stats, newest first, rates as percentages.
// The bulk stats endpoint can be refused (403) on some Kit plans; fall back to
// listing broadcasts and fetching stats one by one, capped to stay well under
// Kit's 120 requests/minute limit.
async function sentBroadcasts(): Promise<{ broadcasts: SentBroadcast[]; partial: boolean }> {
  let list: SentBroadcast[] = [];
  let partial = false;
  try {
    let after = "";
    for (let page = 0; page < 5; page++) {
      const d = await kit(`/broadcasts/stats?status=completed&per_page=500${after && `&after=${after}`}`);
      list.push(...(d.broadcasts ?? []));
      if (!d.pagination?.has_next_page) break;
      after = encodeURIComponent(d.pagination.end_cursor);
    }
  } catch (e) {
    if ((e as { status?: number }).status !== 403) throw e;
    const d = await kit("/broadcasts?status=completed&slim=true&per_page=500");
    const all = ((d.broadcasts ?? []) as { id: number; subject: string; send_at: string | null; published_at: string | null; created_at: string }[])
      .map((b) => ({ ...b, send_at: b.send_at ?? b.published_at ?? b.created_at }))
      .sort((a, b) => (b.send_at ?? "").localeCompare(a.send_at ?? ""));
    partial = all.length > 20;
    list = await Promise.all(
      all.slice(0, 20).map(async (b) => {
        const s = await kit(`/broadcasts/${b.id}/stats`);
        return { id: b.id, subject: b.subject, send_at: b.send_at, stats: s.broadcast?.stats ?? s.stats };
      }),
    );
  }
  const scale = rateScale(list);
  const broadcasts = list
    .map((b) => ({
      ...b,
      stats: {
        ...b.stats,
        open_rate: b.stats.open_rate * scale,
        click_rate: b.stats.click_rate * scale,
        unsubscribe_rate: b.stats.unsubscribe_rate * scale,
        // People who clicked at least once. Kit gives only the rate and
        // total_clicks (which counts repeat clicks); this matches the
        // "Clicked" figure in Kit's own engagement funnel.
        clicked: Math.round(((b.stats.click_rate * scale) / 100) * b.stats.recipients),
      },
    }))
    .sort((a, b) => (b.send_at ?? "").localeCompare(a.send_at ?? ""));
  return { broadcasts, partial };
}

// Find-or-create the newsletter tag, return its id.
let cachedTagId: number | null = null;
async function newsletterTagId(): Promise<number> {
  if (cachedTagId) return cachedTagId;
  const tags = await kit("/tags");
  const found = (tags.tags ?? []).find(
    (t: { name: string }) => t.name.toLowerCase() === KIT_TAG_NAME.toLowerCase(),
  );
  if (found) return (cachedTagId = found.id);
  const created = await kit("/tags", { method: "POST", body: JSON.stringify({ name: KIT_TAG_NAME }) });
  return (cachedTagId = created.tag.id);
}

async function subscribe(email: string, firstName?: string) {
  await kit("/subscribers", {
    method: "POST",
    body: JSON.stringify({ email_address: email, first_name: firstName ?? null }),
  });
  const tagId = await newsletterTagId();
  await kit(`/tags/${tagId}/subscribers`, {
    method: "POST",
    body: JSON.stringify({ email_address: email }),
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (!KIT_API_KEY) return json({ error: "Kit not configured (set KIT_API_KEY)." }, 400);

    // Require a signed-in CRM user.
    const authHeader = req.headers.get("Authorization") ?? "";
    const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await supabase.auth.getUser();
    if (!userData?.user) return json({ error: "Not authenticated" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = body.action as string;

    switch (action) {
      case "count": {
        const total = await kit("/subscribers?include_total_count=true&per_page=1");
        const tagId = await newsletterTagId();
        const tagged = await kit(`/tags/${tagId}/subscribers?include_total_count=true&per_page=1`);
        // Kit's broadcast stats have no bounce figure, so report bounced
        // subscribers account-wide. Isolated so a failure here can't blank
        // the whole Newsletter page.
        let bounced: number | null = null;
        let bounced_error: string | null = null;
        try {
          const b = await kit("/subscribers?status=bounced&include_total_count=true&per_page=1");
          bounced = b.pagination?.total_count ?? 0;
        } catch (e) {
          bounced_error = String(e instanceof Error ? e.message : e);
        }
        return json({
          total: total.pagination?.total_count ?? 0,
          tagged: tagged.pagination?.total_count ?? 0,
          bounced,
          bounced_error,
        });
      }

      case "subscribe": {
        await subscribe(body.email, body.first_name);
        return json({ ok: true });
      }

      case "subscribe_many": {
        // Small batches only (edge function time budget); the client pages this.
        const list = (body.subscribers ?? []) as { email: string; first_name?: string }[];
        let ok = 0;
        for (const s of list) {
          try {
            await subscribe(s.email, s.first_name);
            ok++;
          } catch {
            /* skip individual failures (dupes, invalid) */
          }
        }
        return json({ ok, of: list.length });
      }

      case "send": {
        // mode: "draft" (create in Kit, don't schedule) | "send" (schedule now+5m)
        const mode = body.mode as "draft" | "send";
        const tagId = await newsletterTagId();
        const payload: Record<string, unknown> = {
          subject: body.subject,
          preview_text: body.preview_text ?? "",
          content: body.html,
          description: body.subject,
          public: false,
          subscriber_filter: [{ all: [{ type: "tag", ids: [tagId] }] }],
          send_at: mode === "send" ? new Date(Date.now() + 5 * 60 * 1000).toISOString() : null,
        };
        const created = await kit("/broadcasts", { method: "POST", body: JSON.stringify(payload) });
        const id = created.broadcast.id;
        return json({
          kit_broadcast_id: id,
          kit_url: `https://app.kit.com/campaigns/${id}/draft`,
          mode,
        });
      }

      case "stats": {
        const stats = await kit(`/broadcasts/${body.kit_broadcast_id}/stats`);
        return json({ stats: stats.broadcast?.stats ?? stats.stats ?? {} });
      }

      case "broadcasts": {
        return json(await sentBroadcasts());
      }

      case "clicks": {
        const bid = Number(body.kit_broadcast_id);
        if (!Number.isInteger(bid)) return json({ error: "kit_broadcast_id must be a number" }, 400);
        const clicks: { url: string; unique_clicks: number }[] = [];
        let after = "";
        for (let page = 0; page < 5; page++) {
          const d = await kit(`/broadcasts/${bid}/clicks${after && `?after=${after}`}`);
          clicks.push(
            ...(d.broadcast?.clicks ?? [])
              // In-email jump links (#section) are tracked too but never "clicked out".
              .filter((c: { url: string }) => !c.url.startsWith("#"))
              .map((c: { url: string; unique_clicks: number }) => ({ url: c.url, unique_clicks: c.unique_clicks })),
          );
          if (!d.pagination?.has_next_page) break;
          after = encodeURIComponent(d.pagination.end_cursor);
        }
        clicks.sort((a, b) => b.unique_clicks - a.unique_clicks);
        return json({ clicks });
      }

      default:
        return json({ error: `Unknown action: ${action}` }, 400);
    }
  } catch (e) {
    return json({ error: String(e instanceof Error ? e.message : e) }, 500);
  }
});
