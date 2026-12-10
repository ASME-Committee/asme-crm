import { useMemo, useState } from "react";
import type { ContactMessage } from "@/lib/types";
import { fieldText } from "@/lib/fields";
import { composeReply, greeting, sendReply, REPLY_SUBJECT, type EnquiryReply } from "@/lib/enquiries";
import { Button } from "@/components/ui";

const SIGN_OFF_KEY = "crm.enquiryReply.signOff";

// The sign-off is a per-person convenience, so it lives in this browser only.
// Storage can be unavailable (private windows, blocked site data): fall back.
function loadSignOff(): string {
  try {
    return localStorage.getItem(SIGN_OFF_KEY) ?? "Kind regards,\n";
  } catch {
    return "Kind regards,\n";
  }
}
function saveSignOff(value: string) {
  try {
    localStorage.setItem(SIGN_OFF_KEY, value);
  } catch {
    /* not remembered; harmless */
  }
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

const inputClass =
  "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30";

/**
 * Reply history for one enquiry, plus (for admins and editors) a composer that
 * sends the reply from ASME's Microsoft 365 mailbox via the enquiry-reply edge
 * function. Key it by enquiry id so the draft resets between enquiries.
 */
export function EnquiryReplyPanel({
  enquiry,
  replies,
  canSend,
  missingTable,
  onSent,
}: {
  enquiry: ContactMessage;
  replies: EnquiryReply[];
  canSend: boolean;
  missingTable: boolean;
  onSent: (reply: EnquiryReply | null) => void;
}) {
  const name = fieldText(enquiry.data, "name");
  const email = String(enquiry.data.email ?? "").trim();
  const hasEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  const opening = `${greeting(name)}\n\n`;

  const [subject, setSubject] = useState(REPLY_SUBJECT);
  const [reply, setReply] = useState(opening);
  const [signOff, setSignOff] = useState(loadSignOff);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fullEmail = useMemo(
    () =>
      composeReply({
        reply,
        signOff,
        enquiryMessage: fieldText(enquiry.data, "message"),
        receivedAt: enquiry.created_at,
      }),
    [reply, signOff, enquiry],
  );
  const written = reply.trim() !== opening.trim();

  async function send() {
    if (!confirm(`Send this reply to ${email} from ASME's Microsoft 365 mailbox?`)) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await sendReply(enquiry.id, subject, fullEmail);
      saveSignOff(signOff);
      setReply(opening);
      setNotice(
        res.log_error
          ? `Sent to ${email}, but it couldn't be saved to the reply history: ${res.log_error}`
          : `Sent to ${email}.`,
      );
      onSent(res.reply);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-6 border-t border-slate-100 pt-5">
      <h3 className="text-xs font-medium uppercase tracking-wide text-slate-400">Replies</h3>

      {missingTable && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Reply history needs a one-time database step: run{" "}
          <code className="rounded bg-amber-100 px-1">supabase/enquiry-replies.sql</code> in the Supabase SQL
          Editor. Until then, replies still send but aren't recorded here.
        </p>
      )}

      {replies.length === 0 ? (
        <p className="mt-2 text-sm text-slate-400">No replies sent yet.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {replies.map((r) => (
            <li key={r.id} className="rounded-lg border border-slate-200">
              <details>
                <summary className="cursor-pointer px-3 py-2 text-xs text-slate-600">
                  <span className="font-medium text-slate-800">{r.sent_by}</span> · {fmt(r.sent_at)}
                  <span className="block text-slate-400">from {r.from_email}</span>
                </summary>
                <pre className="whitespace-pre-wrap break-words border-t border-slate-100 px-3 py-2 font-sans text-xs text-slate-700">
                  {r.body}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}

      {!hasEmail ? (
        <p className="mt-4 text-sm text-slate-400">This enquiry has no email address to reply to.</p>
      ) : !canSend ? (
        <p className="mt-4 text-sm text-slate-400">Only admins and editors can send replies.</p>
      ) : (
        <div className="mt-4 space-y-3">
          <div className="text-xs text-slate-500">
            To <span className="font-medium text-slate-700">{name && name !== "—" ? `${name} <${email}>` : email}</span>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Subject</label>
            <input value={subject} onChange={(e) => setSubject(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Reply</label>
            <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={7} className={inputClass} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">Sign-off</label>
            <textarea value={signOff} onChange={(e) => setSignOff(e.target.value)} rows={3} className={inputClass} />
            <p className="mt-1 text-xs text-slate-400">
              Your name and title. Remembered on this device. ASME's name and website are added below it.
            </p>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium text-slate-600">Email preview</div>
            <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-sans text-xs text-slate-700">
              {fullEmail}
            </pre>
          </div>
          {error && <p className="text-sm text-rose-600">{error}</p>}
          {notice && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}
          <Button variant="primary" onClick={send} disabled={busy || !written || !subject.trim()}>
            {busy ? "Sending…" : "Send reply"}
          </Button>
        </div>
      )}
    </section>
  );
}
