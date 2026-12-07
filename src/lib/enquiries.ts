import { supabase } from "./supabase";

export type EnquiryReply = {
  id: string;
  enquiry_id: string;
  to_email: string;
  from_email: string;
  subject: string;
  body: string;
  sent_by: string;
  sent_at: string;
};

export const REPLY_SUBJECT = "Re: Your enquiry to ASME";

const ASME_FOOTER = "Australian Society for Medical Entrepreneurship and Innovation (ASME)\nwww.asme.org.au";

/** "Hi Nicole," from "Nicole Matthews"; "Hi there," when there's no name. */
export function greeting(name: string): string {
  const first = name.trim().split(/\s+/)[0];
  return first && first !== "—" ? `Hi ${first},` : "Hi there,";
}

/**
 * The full reply email, exactly as it will be sent: the reply, the sender's
 * sign-off, ASME's footer, then the original enquiry quoted underneath.
 */
export function composeReply({
  reply,
  signOff,
  enquiryMessage,
  receivedAt,
}: {
  reply: string;
  signOff: string;
  enquiryMessage: string;
  receivedAt: string;
}): string {
  const received = new Date(receivedAt).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return [
    reply.trim(),
    "",
    [signOff.trim(), ASME_FOOTER].filter(Boolean).join("\n"),
    "",
    "---",
    `Your enquiry, received ${received} via the ASME website:`,
    "",
    `"${enquiryMessage.trim()}"`,
  ].join("\n");
}

/** Every logged reply, for all enquiries. `missingTable` is true until
 *  supabase/enquiry-replies.sql has been run. */
export async function fetchReplies(): Promise<{
  replies: EnquiryReply[];
  missingTable: boolean;
  error: string | null;
}> {
  const { data, error } = await supabase
    .from("enquiry_replies")
    .select("id, enquiry_id, to_email, from_email, subject, body, sent_by, sent_at")
    .order("sent_at", { ascending: false });
  // PostgREST says PGRST205 ("Could not find the table"); Postgres says 42P01.
  if (
    error?.code === "PGRST205" ||
    error?.code === "42P01" ||
    /enquiry_replies.*(does not exist|schema cache)/i.test(error?.message ?? "")
  ) {
    return { replies: [], missingTable: true, error: null };
  }
  return { replies: (data ?? []) as EnquiryReply[], missingTable: false, error: error?.message ?? null };
}

/** Send through the enquiry-reply edge function. Throws with the function's
 *  own error message on failure. */
export async function sendReply(enquiryId: string, subject: string, body: string) {
  const { data, error } = await supabase.functions.invoke("enquiry-reply", {
    body: { enquiry_id: enquiryId, subject, body },
  });
  if (error) {
    const res = (error as { context?: unknown }).context;
    const detail = res instanceof Response ? await res.json().catch(() => null) : null;
    throw new Error(detail?.error ?? `Couldn't reach the enquiry-reply function: ${error.message}`);
  }
  if (data?.error) throw new Error(data.error);
  return data as { ok: true; reply: EnquiryReply | null; log_error: string | null };
}
