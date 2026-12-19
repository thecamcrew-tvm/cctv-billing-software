"use client";

import { canOpenDashboardPage } from "@/lib/adminPermissions";
import { useCallback, useEffect, useRef, useState } from "react";
import { StoreProvider } from "@/lib/store";
import Shell from "@/components/Shell";
import dynamic from "next/dynamic";
import {
  Dashboard,
  Invoices,
  InvoiceDetails,
  NewInvoice,
  Customers,
  Products,
  Payments,
  Reports,
  Settings,
} from "@/components/Pages";
import { validServiceInvoiceId } from "@/lib/serviceInvoice";

function ScreenUnavailable() {
  return <div role="alert">
    <p>Unable to load this screen. Check your connection and reload to try again.</p>
    <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
  </div>;
}

const loading = () => <p role="status">Loading your workspace...</p>;
const ServiceRequests = dynamic(() => import("@/components/ServiceRequests").catch(() => ScreenUnavailable), { loading });
const Workshop = dynamic(() => import("@/components/Workshop").catch(() => ScreenUnavailable), { loading });
const SubAdminManagement = dynamic(() => import("@/components/SubAdminManagement").catch(() => ScreenUnavailable), { loading });

function BillingDashboard({ admin }) {
  const [page, setPage] = useState("dashboard");
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [serviceInvoiceId, setServiceInvoiceId] = useState(null);
  const [printSelectedInvoice, setPrintSelectedInvoice] = useState(false);
  const [searchSelection, setSearchSelection] = useState(null);
  const beforeLeave = useRef(null);
  const registerLeave = useCallback((guard) => { beforeLeave.current = guard; }, []);

  const canPage = (id) => canOpenDashboardPage(admin, id);

  useEffect(() => {
    if (!admin) return;
    const allowed = (candidate) => {
      if (admin.role === "superadmin") return true;
      if (candidate === "admin-management") return false;
      if (candidate === "invoice-detail") return admin.permissions?.invoices?.view === true;
      if (candidate === "new-invoice") return (admin.permissions?.newInvoice?.view === true && admin.permissions?.newInvoice?.create === true) || admin.permissions?.invoices?.create === true;
      if (candidate === "workshop" && admin.permissions?.service?.view !== true) return false;
      return admin.permissions?.[candidate]?.view === true;
    };
    if (allowed(page)) return;
    const firstAllowed = ["dashboard", "service", "new-invoice", "invoices", "customers", "products", "payments", "reports", "settings"]
      .find(allowed);
    if (firstAllowed) setPage(firstAllowed);
  }, [admin, page]);

  const go = (nextPage, { discard = false } = {}) => {
    if (!canPage(nextPage)) return false;
    if (!discard && page !== nextPage && beforeLeave.current?.() === false) return false;
    setSearchSelection(null);
    if (nextPage !== "new-invoice") {
      setServiceInvoiceId(null);
      const url = new URL(window.location.href);
      if (url.searchParams.has("serviceInvoice")) {
        url.searchParams.delete("serviceInvoice");
        window.history.replaceState(window.history.state, "", url);
      }
    }
    setPage(nextPage);
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  };

  const view = (invoiceId, print = false) => {
    if (page === "invoice-detail" && invoiceId !== selectedInvoice && beforeLeave.current?.() === false) return;
    if (go("invoice-detail")) {
      setSelectedInvoice(invoiceId);
      setPrintSelectedInvoice(print === true);
    }
  };

  useEffect(() => {
    if (!admin) return;
    const id = new URLSearchParams(window.location.search).get("serviceInvoice");
    if (validServiceInvoiceId(id) && canPage("new-invoice") && canPage("service")) {
      setServiceInvoiceId(id);
      setPage("new-invoice");
    }
  }, [admin]);

  function openServiceInvoice(id) {
    if (!validServiceInvoiceId(id) || !canPage("service") || !go("new-invoice")) return;
    const url = new URL(window.location.href);
    url.searchParams.set("serviceInvoice", id);
    window.history.replaceState(window.history.state, "", url);
    setServiceInvoiceId(id);
  }

  const pages = {
    dashboard: <Dashboard go={go} view={view} admin={admin} />,
    service: <ServiceRequests key={searchSelection?.id} admin={admin} initialRequest={searchSelection}
      onCreateInvoice={canPage("new-invoice") ? openServiceInvoice : undefined}
      onViewInvoice={canPage("invoice-detail") ? view : undefined} />,
    workshop: <Workshop onOpenService={(item) => {
      if (go("service")) setSearchSelection({ id: item.serviceId, name: item.name, reference: item.reference });
    }} />,
    invoices: <Invoices go={go} view={view} admin={admin} />,
    "invoice-detail": <InvoiceDetails key={selectedInvoice} id={selectedInvoice} go={go} admin={admin} registerLeave={registerLeave} autoPrint={printSelectedInvoice} />,
    "new-invoice": <NewInvoice key={serviceInvoiceId || "sales"} serviceRequestId={serviceInvoiceId} go={go} admin={admin} registerLeave={registerLeave}
      onViewService={(id) => {
        if (go("service")) setSearchSelection({ id });
      }} />,
    customers: <Customers key={searchSelection?.id} admin={admin} initialSearch={searchSelection?.label} />,
    products: <Products key={searchSelection?.id} admin={admin} initialSearch={searchSelection?.label} />,
    payments: <Payments view={view} admin={admin} />,
    reports: <Reports admin={admin} />,
    settings: <Settings admin={admin} />,
    "admin-management": <SubAdminManagement admin={admin} />,
  };

  // Keep summary projections out of editors. Entering the workspace mounts a full store.
  const overview = page === "dashboard" && canPage("dashboard");
  if (!admin) return <div role="status" className="p-8">Loading account permissions...</div>;
  return (
    <StoreProvider key={overview ? "overview" : "workspace"} overview={overview}
      allowLegacyImport={overview && admin.role === "superadmin"}>
    <Shell page={page} setPage={go} admin={admin} onSearchSelect={(result) => {
      if (!canPage(result.module)) return;
      if (result.module === "invoices") {
        view(result.id);
      } else {
        if (go(result.module)) setSearchSelection({ ...result, name: result.label });
      }
    }}>
      {!admin ? (
        <div className="rounded-2xl border border-[#dfe7f2] bg-white p-8 text-center text-sm text-[#71839c]">Loading account permissions...</div>
      ) : canPage(page) ? (pages[page] || <div className="rounded-2xl border border-[#dfe7f2] bg-white p-8 text-center text-sm text-[#71839c]">This page is unavailable.</div>) : (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center text-sm text-amber-800">This account has no access to the available dashboard modules. Contact the Super Admin.</div>
      )}
    </Shell>
    </StoreProvider>
  );
}

export default function AdminDashboardPage() {
  const [admin, setAdmin] = useState(null);
  const [sessionFailed, setSessionFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let active = true;
    fetch("/api/admin/session", { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!active) return;
        if (response.status === 401) return window.location.replace("/admin/login");
        const data = response.ok ? await response.json() : null;
        if (!data?.admin?.id) throw new Error("Session unavailable");
        if (active) setAdmin(data.admin);
      })
      .catch(() => { if (active) setSessionFailed(true); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);

    if (url.searchParams.get("fromLogin") === "1") {
      url.searchParams.delete("fromLogin");

      window.history.replaceState(
        window.history.state,
        "",
        url.pathname + url.search + url.hash
      );
    }
  }, []);

  if (sessionFailed) return <main className="panel mx-auto mt-12 max-w-md space-y-4 p-6">
    <p role="alert">Unable to verify your session. Check your connection and try again.</p>
    <button className="btn btn-primary" onClick={() => window.location.reload()}>Retry</button>
  </main>;
  return <BillingDashboard admin={admin} />;
}
