import { useEffect, useMemo, useState } from "react";
import { fetchAll } from "@/lib/db";
import type { ContactMessage } from "@/lib/types";
import { fieldText, displayValue } from "@/lib/fields";
import { submissionsToCsv, downloadCsv } from "@/lib/csv";
import { DetailDrawer } from "@/components/DetailDrawer";
import { EnquiryReplyPanel } from "@/components/EnquiryReplyPanel";
import { fetchReplies, type EnquiryReply } from "@/lib/enquiries";
import { canEdit } from "@/lib/access";
import { useCurrentAccess } from "@/lib/access-context";
import { Page, PageHeader, Button, SearchInput, ErrorBanner, EmptyRow, Card } from "@/components/ui";

export function EnquiriesPage() {
  const [rows, setRows] = useState<ContactMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ContactMessage | null>(null);
  const [replies, setReplies] = useState<EnquiryReply[]>([]);
  const [repliesMissing, setRepliesMissing] = useState(false);
  const [repliesError, setRepliesError] = useState<string | null>(null);
  const access = useCurrentAccess();

  async function load() {
    setLoading(true);
    const [{ data, error }, r] = await Promise.all([
      fetchAll<ContactMessage>("contact_messages", "id, created_at, data"),
      fetchReplies(),
    ]);
    if (error) setError(error.message);
    else setRows(data ?? []);
    setReplies(r.replies);
    setRepliesMissing(r.missingTable);
    setRepliesError(r.error);
    setLoading(false);
  }

  const repliesByEnquiry = useMemo(() => {
    const map = new Map<string, EnquiryReply[]>();
    for (const r of replies) map.set(r.enquiry_id, [...(map.get(r.enquiry_id) ?? []), r]);
    return map;
  }, [replies]);

  useEffect(() => {
    load();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((m) =>
      [
        fieldText(m.data, "name"),
        fieldText(m.data, "email"),
        fieldText(m.data, "organisation"),
        fieldText(m.data, "reasons"),
        fieldText(m.data, "message"),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [rows, query]);

  return (
    <Page>
      <PageHeader
        title="Enquiries"
        subtitle={`${rows.length} contact message${rows.length === 1 ? "" : "s"}`}
        actions={
          <Button
            onClick={() =>
              downloadCsv(
                `asme-enquiries-${new Date().toISOString().slice(0, 10)}.csv`,
                submissionsToCsv(filtered.map((m) => ({ id: m.id, created_at: m.created_at, data: m.data }))),
              )
            }
          >
            Export CSV
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search name, email, organisation, message…"
        />
      </div>

      {error && <ErrorBanner message={error} />}
      {repliesError && <ErrorBanner message={`Couldn't load reply history: ${repliesError}`} />}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">From</th>
                <th className="hidden px-4 py-3 font-medium md:table-cell">About</th>
                <th className="px-4 py-3 font-medium">Message</th>
                <th className="hidden px-4 py-3 font-medium sm:table-cell">Received</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <EmptyRow colSpan={4} text="Loading…" />
              ) : filtered.length === 0 ? (
                <EmptyRow colSpan={4} text="No enquiries match." />
              ) : (
                filtered.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => setSelected(m)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{fieldText(m.data, "name")}</div>
                      <div className="text-xs text-slate-400">{fieldText(m.data, "email")}</div>
                      {repliesByEnquiry.has(m.id) && (
                        <span className="mt-1 inline-block rounded-full bg-brand-wash px-2 py-0.5 text-[11px] font-medium text-brand-deep">
                          Replied{" "}
                          {new Date(repliesByEnquiry.get(m.id)![0].sent_at).toLocaleDateString("en-AU", {
                            day: "numeric",
                            month: "short",
                          })}
                        </span>
                      )}
                    </td>
                    <td className="hidden max-w-[14rem] px-4 py-3 text-slate-600 md:table-cell">
                      {displayValue(m.data.reasons)}
                    </td>
                    <td className="max-w-[22rem] truncate px-4 py-3 text-slate-600">
                      {fieldText(m.data, "message")}
                    </td>
                    <td className="hidden px-4 py-3 text-slate-500 sm:table-cell">
                      {new Date(m.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {selected && (
        <DetailDrawer
          title={fieldText(selected.data, "name")}
          subtitle={displayValue(selected.data.reasons)}
          createdAt={selected.created_at}
          data={selected.data}
          onClose={() => setSelected(null)}
        >
          <EnquiryReplyPanel
            key={selected.id}
            enquiry={selected}
            replies={repliesByEnquiry.get(selected.id) ?? []}
            canSend={canEdit(access.role)}
            missingTable={repliesMissing}
            onSent={(r) => r && setReplies((rs) => [r, ...rs])}
          />
        </DetailDrawer>
      )}
    </Page>
  );
}
