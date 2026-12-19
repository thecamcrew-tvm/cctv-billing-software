"use client";

import { invoicePayment } from "./invoicePayment.js";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

// Used only for explicit Super Admin migration of older browser records.
const LOCAL_KEY = "cam-crew-billing-v1";
const StoreContext = createContext(null);

const DEFAULT_SETTINGS = {
  company: "The Cam Crew_TVM",
  subtitle: "Automation & Security Surveillance",
  address: "Pothencode & Vizhinjam, Trivandrum, Kerala",
  phone: "",
  email: "",
  invoicePrefix: "INV",
  notes: "",
  bankAccountName: "",
  bankName: "",
  bankAccountNumber: "",
  bankIfsc: "",
  bankBranch: "",
  bankUpiId: "",
};

const INITIAL = { invoices: [], customers: [], products: [], settings: DEFAULT_SETTINGS };
const SECTIONS = new Set(["invoices", "customers", "products", "settings"]);
const isObject = (value) => value && typeof value === "object" && !Array.isArray(value);

function normalize(value) {
  return {
    customerCount: value?.customerCount,
    productCount: value?.productCount,
    inventorySummary: value?.inventorySummary ?? null,
    invoices: Array.isArray(value?.invoices) ? value.invoices : [],
    customers: Array.isArray(value?.customers) ? value.customers : [],
    products: Array.isArray(value?.products) ? value.products : [],
    settings: (() => {
      const { gstin: _legacyGstin, ...savedSettings } = isObject(value?.settings) ? value.settings : {};
      return { ...DEFAULT_SETTINGS, ...savedSettings };
    })(),
  };
}

function readOldData() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(LOCAL_KEY) || "null");
    return isObject(saved) ? normalize(saved) : null;
  } catch {
    return null;
  }
}

function hasAnyData(state) {
  return Boolean(state.customerCount || state.productCount || state.invoices.length || state.customers.length || state.products.length ||
    Object.entries(state.settings || {}).some(([key, value]) =>
      key.startsWith("bank") && String(value ?? "").trim()
    ));
}

async function requestJson(path, init) {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(result.error || `Server error: ${response.status}`), { status: response.status, rateChange: result.rateChange });
  }
  return result;
}

function diffRecords(previous, next, section) {
  if (!Array.isArray(next)) throw new Error("Expected an array of records.");
  const oldMap = new Map(previous.map((item) => [String(item.id), item]));
  const nextMap = new Map(next.map((item) => [String(item.id), item]));
  if (nextMap.size !== next.length) throw new Error("Duplicate record ID. Refresh and try again.");
  const operations = [];
  for (const [id, record] of nextMap) {
    if (!record || !record.id) throw new Error("Every record must have an ID.");
    const before = oldMap.get(id);
    if (!before) operations.push({ type: "create", id, value: record });
    else if (JSON.stringify(before) !== JSON.stringify(record)) {
      operations.push({ type: "set", id, value: record,
        ...(section === "invoices" ? { expectedPaidAmount: invoicePayment(before).paidAmount } : {}),
        expectedStock: before.stock ?? null, expectedRevision: record.customerRevision ?? null });
    }
  }
  for (const id of oldMap.keys()) {
    if (!nextMap.has(id)) operations.push({ type: "delete", id, expectedRevision: oldMap.get(id).customerRevision ?? null });
  }
  return operations;
}

export function StoreProvider({ children, allowLegacyImport = false, overview = false }) {
  const [state, setState] = useState(INITIAL);
  const stateRef = useRef(INITIAL);
  const queue = useRef(Promise.resolve());
  const refreshPending = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [migration, setMigration] = useState(null);
  const [migrating, setMigrating] = useState(false);
  const [ready, setReady] = useState(false);

  const publish = useCallback((value) => {
    const normalized = normalize(value);
    stateRef.current = normalized;
    setState(normalized);
  }, []);

  const load = useCallback(async ({ initial = false } = {}) => {
    if (initial) setLoading(true);
    try {
      const old = initial && allowLegacyImport ? readOldData() : null;
      const { state: fetched } = await requestJson(overview ? "/api/billing/state?view=overview" : "/api/billing/state");
      const fresh = normalize(fetched);

      if (initial && !hasAnyData(fresh) && old && hasAnyData(old)) {
        // Do not automatically overwrite Firestore with a stale browser.
        // Explicit user action is needed before any legacy data is uploaded.
        setMigration(old);
        stateRef.current = fresh;
        setState(fresh);
      } else {
        publish(fresh);
      }
      setError("");
      setReady(true);
      return true;
    } catch (cause) {
      console.error("Firebase billing load failed:", cause);
      setError(cause.message || "Unable to read Firebase data.");
      return false;
    } finally {
      if (initial) setLoading(false);
    }
  }, [publish, allowLegacyImport, overview]);

  useEffect(() => {
    load({ initial: true });
  }, [load]);

  const refresh = useCallback(({ force = false } = {}) => {
    if (!ready || migration) return Promise.resolve(false);
    // Don't overwrite a recently saved record while its write is pending.
    if (refreshPending.current && !force) return refreshPending.current;
    const task = queue.current.then(() => load());
    queue.current = task.then(() => undefined, () => undefined);
    const pending = task.finally(() => { if (refreshPending.current === pending) refreshPending.current = null; });
    refreshPending.current = pending;
    return refreshPending.current;
  }, [load, ready, migration]);

  useEffect(() => {
    if (!ready || migration) return undefined;
    const onFocus = () => { refresh(); };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, 60000);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [ready, migration, refresh]);

  const update = useCallback((section, updater, { returnSaved = false, throwOnError = false, draftRevision, serviceRequestId, productStatus } = {}) => {
    if (overview || !SECTIONS.has(section)) return Promise.resolve(false);
    if (!ready || migration) {
      setError("Complete Firebase setup/import before modifying data.");
      return Promise.resolve(false);
    }

    const job = queue.current.then(async () => {
      const previous = stateRef.current;
      const nextValue = typeof updater === "function" ? updater(previous[section]) : updater;
      const nextState = { ...previous, [section]: nextValue };
      let payload;

      if (section === "settings") {
        payload = { section, value: nextValue };
      } else {
        const operations = diffRecords(previous[section], nextValue, section);
        if (section === "products" && operations.some(op => op.type === "delete")) {
          throw new Error("Product list changed. Refresh and use Archive to retire an item.");
        }
        if (section === "products" && productStatus) {
          operations.push({ type: productStatus.active ? "restore" : "archive", id: String(productStatus.id) });
        }
        if (!operations.length) return !returnSaved;
        payload = { section, operations, ...(draftRevision === undefined ? {} : { draftRevision }),
          ...(serviceRequestId ? { serviceRequestId } : {}) };
      }

      const result = await requestJson("/api/billing/state", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (result.success !== true) throw new Error("The server did not confirm the save.");
      if (result.saved?.length) {
        const saved = new Map(result.saved.map((record) => [String(record.id), record]));
        if (section === "invoices") {
          const written = payload.operations.filter(op => op.type !== "delete");
          written.forEach((op, index) => {
            if (op.type === "create") saved.set(op.id, result.saved[index]);
          });
        }
        nextState[section] = nextState[section].map((record) => saved.get(String(record.id)) || record);
      }
      if (result.adjustedStock?.length) {
        const adjusted = new Map(result.adjustedStock.map((record) => [String(record.id), record]));
        nextState.products = nextState.products.map((record) => ({ ...record, ...adjusted.get(String(record.id)) }));
      }
      publish(nextState);
      setError("");
      return returnSaved ? result.saved?.[0] ?? false : true;
    }).catch((cause) => {
      if (throwOnError && section === "products") throw cause;
      setError(cause.message || "Unable to save to Firebase.");
      if (throwOnError || (section === "invoices" && returnSaved)) throw cause;
      return false;
    });
    queue.current = job.then(() => undefined, () => undefined);
    return job;
  }, [publish, ready, migration, overview]);

  const importLegacy = useCallback(async () => {
    if (!migration) return;
    setMigrating(true);
    try {
      await requestJson("/api/billing/import", {
        method: "POST",
        body: JSON.stringify({ state: migration }),
      });
      setMigration(null);
      setReady(true);
      await load();
    } catch (cause) {
      setError(cause.message);
      window.alert(cause.message);
    } finally {
      setMigrating(false);
    }
  }, [migration, load]);

  const skipLegacy = () => {
    setMigration(null);
    publish(stateRef.current);
  };

  const reset = () => {
    setError("Cloud reset is intentionally disabled to protect billing records. Delete individual records from their pages.");
    return Promise.resolve(false);
  };


if (loading) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-[#f7f9f6]">
      <div className="flex flex-col items-center gap-5">

        {/* Animated Loading Spinner */}
        <div className="relative flex items-center justify-center">
          <div className="w-16 h-16 rounded-full border-4 border-emerald-100 border-t-emerald-700 animate-spin" />

          <div className="absolute w-7 h-7 rounded-full bg-emerald-50 flex items-center justify-center">
            <div className="w-3 h-3 rounded-full bg-emerald-700 animate-pulse" />
          </div>
        </div>

        {/* Loading Text */}
        <div className="text-center">
          <h2 className="text-lg font-bold text-emerald-950">
            The Cam Crew_TVM
          </h2>

          <p className="text-sm text-gray-500 mt-2">
            Loading your workspace...
          </p>
        </div>

        {/* Animated Dots */}
        <div className="flex gap-2">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="w-2 h-2 rounded-full bg-emerald-600 animate-bounce"
              style={{
                animationDelay: `${dot * 150}ms`,
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

  if (!ready) {
    return (
      <div style={{ padding: 48, maxWidth: 520, margin: "auto", textAlign: "center" }}>
        <h2 style={{ fontWeight: 700 }}>Firebase connection unavailable</h2>
        <p>{error || "Unable to load the billing database."}</p>
        <button className="btn btn-primary" type="button" onClick={() => load({ initial: true })}>Retry connection</button>
      </div>
    );
  }

  return (
    <StoreContext.Provider value={{ ...state, update, reset, refresh, loading, error }}>
      {migration && (
        <div style={{ position: "fixed", inset: 0, background: "#051d11bb", zIndex: 9999, display: "grid", placeItems: "center", padding: 18 }}>
          <div style={{ background: "white", color: "#163e2a", borderRadius: 18, padding: 26, maxWidth: 560, width: "100%" }}>
            <h2 style={{ fontWeight: 800, fontSize: 20 }}>Existing browser billing data found</h2>
            <p style={{ marginTop: 10 }}>Firebase has no billing records yet. This browser contains {migration.invoices.length} invoices, {migration.customers.length} customers, and {migration.products.length} products.</p>
            <p style={{ marginTop: 10 }}>Import this browser's data once, or start with an empty Firestore database. Avoid importing sample/demo data by accident.</p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 22 }}>
              <button className="btn btn-primary" type="button" disabled={migrating} onClick={importLegacy}>
                {migrating ? "Importing..." : "Import existing data"}
              </button>
              <button className="btn btn-outline" type="button" disabled={migrating} onClick={skipLegacy}>Start empty</button>
            </div>
          </div>
        </div>
      )}
      {!!error && <div role="alert" style={{ position: "fixed", top: 12, right: 12, zIndex: 10000, maxWidth: 410, padding: 12, borderRadius: 8, background: "#fff3f1", color: "#b42318", boxShadow: "0 2px 16px #0002" }}>Firebase: {error}</div>}
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) throw new Error("useStore must be used inside StoreProvider.");
  return context;
}
