"use client";

import { useEffect, useState } from "react";
import { formatBusinessDate } from "@/lib/serviceWorkCatalog";
import { EquipmentBadge } from "./ServiceWorkspace";

export default function Workshop({ onOpenService }) {
  const [cursor, setCursor] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const query = cursor ? "?" + new URLSearchParams({ cursor }) : "";
    fetch("/api/admin/workshop" + query, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error);
        if (!controller.signal.aborted) setData(body);
      })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [cursor, refresh]);

  const move = (nextCursor) => {
    setData(null);
    setError("");
    setCursor(nextCursor);
    setRefresh((value) => value + 1);
  };

  return <section className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-bold text-[#0C1C33]">Workshop</h1>
        <p className="text-sm text-slate-600">Open a service request to review custody history, change a return date or record a return.</p></div>
      <button type="button" className="btn btn-outline" onClick={() => move(cursor)}>Refresh</button>
    </header>
    {error ? <p role="alert" className="panel p-4 text-red-700">{error}</p>
      : !data ? <p role="status" className="panel p-4">Loading workshop records…</p>
      : <div className="panel overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50"><tr>
            {["Equipment", "Service request", "Customer", "Collected", "Expected return", "Custody"].map((label) =>
              <th key={label} scope="col" className="p-3">{label}</th>)}
          </tr></thead>
          <tbody>
            {data.equipment.map((item) => <tr key={item.serviceId + "/" + item.id} className="border-t border-slate-100">
              <td className="max-w-sm break-words p-3">{item.productDetails}</td>
              <td className="p-3"><button type="button" className="font-semibold text-blue-700 underline" onClick={() => onOpenService(item)}>{item.reference}</button></td>
              <td className="p-3">{item.name}</td>
              <td className="whitespace-nowrap p-3">{formatBusinessDate(item.collectedOn) || "—"}</td>
              <td className="whitespace-nowrap p-3">{formatBusinessDate(item.expectedReturnDate) || "—"}</td>
              <td className="p-3"><EquipmentBadge date={item.expectedReturnDate} returned={item.state === "returned"} /></td>
            </tr>)}
            {data.equipment.length === 0 && <tr><td colSpan={6} className="p-4">No visible equipment on this page.</td></tr>}
          </tbody>
        </table>
      </div>}
    <div className="flex gap-2">
      {cursor && <button type="button" className="btn btn-outline" onClick={() => move("")}>First page</button>}
      {data?.nextCursor && <button type="button" className="btn btn-outline" onClick={() => move(data.nextCursor)}>Next page</button>}
    </div>
  </section>;
}
