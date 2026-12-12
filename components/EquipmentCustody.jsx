import { useEffect, useRef, useState } from "react";
import { businessDate, formatBusinessDate } from "@/lib/serviceWorkCatalog";
import { EquipmentBadge, formatDate } from "./ServiceWorkspace";
import styles from "./ServiceWorkspace.module.css";

export default function EquipmentCustody({ id, equipment, cursor, count, canUpdate, busy, write }) {
  const [extra, setExtra] = useState([]);
  const [next, setNext] = useState(cursor);
  const [editing, setEditing] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pageRequest = useRef(null);

  useEffect(() => {
    pageRequest.current?.abort();
    pageRequest.current = null;
    setExtra([]);
    setNext(cursor);
    setEditing(null);
    setError("");
    setLoading(false);
    return () => pageRequest.current?.abort();
  }, [equipment, cursor]);

  async function loadMore() {
    if (!next || pageRequest.current) return;
    const controller = new AbortController();
    pageRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ id, equipmentAfter: next });
      const response = await fetch("/api/admin/client-requests?" + query, {
        cache: "no-store", credentials: "same-origin", signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.request) throw new Error(result.error || "Could not load more equipment.");
      if (controller.signal.aborted) return;
      setExtra((items) => [...items, ...(result.request.equipment || [])]);
      setNext(result.request.nextEquipmentCursor);
    } catch (error) {
      if (!controller.signal.aborted) setError(error.message);
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null;
        setLoading(false);
      }
    }
  }

  const rows = [...new Map([...equipment, ...extra].map((item) => [item.id, item])).values()];
  const active = rows.filter((item) => item.state !== "returned");
  const returned = rows.filter((item) => item.state === "returned");

  return <>
    {count > 0 && <section className={styles.detailSection} aria-label="Collected equipment">
      <h3>Collected equipment ({count})</h3>
      <ul className="space-y-2">
        {active.map((item) => {
          const selection = editing?.id === item.id ? editing : null;
          return <li key={item.id} className="rounded-lg border border-slate-200 bg-white p-2.5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-semibold">{item.productDetails}</p>
              <EquipmentBadge date={item.expectedReturnDate} />
            </div>
            <p className="mt-1 text-xs text-slate-600">Collected {formatBusinessDate(item.collectedOn) || formatDate(item.collectedAt)}</p>
            <p className="text-xs text-slate-600">Expected return {formatBusinessDate(item.expectedReturnDate)}</p>
            {canUpdate && !selection && <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setEditing({ id: item.id, action: "revise_equipment_return", date: item.expectedReturnDate })}>Change Return Date</button>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setEditing({ id: item.id, action: "return_equipment" })}>Mark as Returned</button>
            </div>}
            {canUpdate && selection && (
              <form className="mt-2 grid gap-2 border-t border-slate-200 pt-2" onSubmit={async (event) => {
                event.preventDefault();
                if (busy) return;
                const action = selection.action;
                if (await write({ action, equipmentId: item.id,
                  ...(action === "revise_equipment_return" ? { expectedReturnDate: selection.date } : {}) })) {
                  setEditing(null);
                }
              }}>
                {selection.action === "return_equipment" ?
                  <p className="text-sm text-slate-700">Confirm this equipment was physically returned to the customer.</p> :
                  <label className={styles.filterLabel}>Revised expected return date
                    <input className={styles.input} type="date" lang="en-GB" required min={item.collectedOn || businessDate()}
                      disabled={busy} value={selection.date} onChange={(event) => setEditing({ ...selection, date: event.target.value })} />
                  </label>}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={styles.secondary} onClick={() => setEditing(null)}>Go Back</button>
                  <button type="submit" className={styles.primary} disabled={busy || (selection.action === "revise_equipment_return" && (!selection.date || selection.date === item.expectedReturnDate))}>
                    {busy ? "Saving..." : selection.action === "return_equipment" ? "Confirm Return" : "Save Return Date"}
                  </button>
                </div>
              </form>
            )}
          </li>;
        })}
      </ul>
      {error && <p className={styles.error} role="alert">{error}</p>}
      {next && <button className={styles.secondary + " mt-2"} type="button" disabled={loading} onClick={() => void loadMore()}>
        {loading ? "Loading..." : "Load More Equipment"}
      </button>}
    </section>}
    {returned.length > 0 && <details className={styles.detailSection}>
      <summary className="cursor-pointer text-sm font-semibold">Recently returned equipment</summary>
      <ul className="mt-2 space-y-2">
        {returned.map((item) => <li key={item.id} className="text-sm">
          <span className="break-words">{item.productDetails}</span>{" "}<EquipmentBadge returned />
          <p className="text-xs text-slate-600">Expected return {formatBusinessDate(item.expectedReturnDate) || "—"}</p>
          {item.returnedAt && <p className="text-xs text-slate-600">Returned {formatDate(item.returnedAt)}{item.returnedBy?.name && " · " + item.returnedBy.name}</p>}
        </li>)}
      </ul>
    </details>}
  </>;
}

