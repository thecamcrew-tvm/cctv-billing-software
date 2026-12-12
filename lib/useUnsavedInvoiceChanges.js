"use client";

import { useEffect } from "react";

export function useUnsavedInvoiceChanges(dirty, saving, registerLeave) {
  useEffect(() => {
    const allowLeave = () => !saving && (!dirty || window.confirm("Leave this invoice and discard unsaved changes?"));
    registerLeave?.(allowLeave);
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (dirty || saving) window.addEventListener("beforeunload", warn);
    return () => {
      registerLeave?.(null);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, saving, registerLeave]);
}
