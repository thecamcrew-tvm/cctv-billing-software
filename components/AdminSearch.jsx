"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";

const labels = { customers: "Customer", products: "Product", invoices: "Invoice", service: "Service request" };

export default function AdminSearch({ onSelect }) {
  const [term, setTerm] = useState("");
  const [response, setResponse] = useState(null);
  const [open, setOpen] = useState(false);
  const query = term.trim();
  const current = response?.query === query ? response : null;

  useEffect(() => {
    if (!open || query.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        if (!controller.signal.aborted) setResponse({ query, results: data.results });
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ query, error: error.message });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  return (
    <div className="relative min-w-0 max-w-lg flex-1"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
      onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <Search size={17} aria-hidden="true" className="absolute left-3 top-3 text-slate-500" />
      <input type="search" className="field !h-10 !pl-9" maxLength={80} aria-label="Search authorized records"
        placeholder="Search workspace" value={term} onFocus={() => setOpen(true)}
        onChange={(event) => { setTerm(event.target.value); setResponse(null); setOpen(true); }} />
      {open && query.length >= 2 && <div className="absolute left-0 top-full mt-2 w-[min(22rem,75vw)] rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
        <p className="px-2 py-1 text-xs text-slate-500">Case-sensitive prefix search. Up to eight matches per module.</p>
        <p role="status" className="px-2 text-sm text-slate-600">
          {current?.error || (!current ? "Searching…" : !current.results?.length ? "No matches." : "")}
        </p>
        {current?.results?.length > 0 && <ul className="max-h-72 overflow-y-auto">
          {current.results.map((result) => <li key={`${result.module}:${result.id}`}>
            <button type="button" className="block w-full rounded-lg p-2 text-left hover:bg-slate-100 focus-visible:bg-blue-50"
              onClick={() => { setOpen(false); setTerm(""); setResponse(null); onSelect(result); }}>
              <span className="block break-words text-sm font-semibold">{result.label}</span>
              <span className="block break-words text-xs text-slate-500">{labels[result.module]} · {result.reference}</span>
            </button>
          </li>)}
        </ul>}
      </div>}
    </div>
  );
}
