"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { LockKeyhole, Mail, Menu, Phone, ScanEye, Search, X } from "lucide-react";
import styles from "./PublicHeader.module.css";

const sections = ["Home", "Services", "Request", "About", "Contact"];

function showTracking() {
  document.getElementById("request-tracking").showModal();
}

export function TrackRequestButton({ className }) {
  return (
    <button className={className} type="button" aria-haspopup="dialog" onClick={showTracking}>
      <Search size={18} aria-hidden="true"/> Track Request
    </button>
  );
}

function Contacts() {
  return <>
    <a href="tel:+918891177768"><Phone size={15}/>+91 88911 77768</a>
    <a href="mailto:tvmeservices@gmail.com"><Mail size={15}/>tvmeservices@gmail.com</a>
  </>;
}

export default function PublicHeader() {
  const path = usePathname();
  const [hash, setHash] = useState("");
  const [open, setOpen] = useState(false);
  const [raised, setRaised] = useState(false);
  const header = useRef(null);
  const toggle = useRef(null);


  useEffect(() => {
    function sync() {
      setHash(location.hash);
      setOpen(false);
    }
    function scroll() { setRaised(window.scrollY > 4); }
    sync();
    scroll();
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("popstate", sync);
    };
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const desktop = matchMedia("(min-width: 72em)");
    function close() { setOpen(false); }
    function outside(event) {
      if (!header.current.contains(event.target)) close();
    }
    function escape(event) {
      if (event.key === "Escape") {
        close();
        toggle.current.focus();
      }
    }
    desktop.addEventListener("change", close);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      desktop.removeEventListener("change", close);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function select(anchor = "") {
    setOpen(false);
    setHash(anchor);
    if (open) toggle.current.focus();
  }

  return (
    <header ref={header} className={styles.theme + " " + styles.header} data-raised={raised} data-open={open}>
      <div className={styles.inner}>
        <Link href="/" className={styles.brand} aria-label="The Cam Crew TVM home" onNavigate={() => select()}>
          <ScanEye strokeWidth={2.1}/>
          <span>THE CAM CREW_TVM<small>Automation &amp; Security Surveillance</small></span>
        </Link>
        <button type="button" className={styles.toggle} ref={toggle} aria-controls="public-nav"
          aria-expanded={open} aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}>
          {open ? <X/> : <Menu/>}
        </button>
        <nav id="public-nav" aria-label="Main" className={styles.nav}>
          {sections.map(label => {
            const anchor = "#" + label.toLowerCase();
            return (
              <a key={label} href={"/" + anchor} onClick={() => select(anchor)}
                aria-current={path === "/" && (hash || "#home") === anchor ? "location" : undefined}>
                {label}
              </a>
            );
          })}
          <div className={styles.actions}>
            <Link href="/admin/login" onNavigate={() => select()} className={styles.login}>
              <LockKeyhole size={16}/> Login
            </Link>
          </div>
        </nav>
      </div>
      <dialog id="request-tracking" className={styles.dialog} aria-labelledby="track-title">
        <button type="button" aria-label="Close tracking" onClick={() => document.getElementById("request-tracking").close()}><X/></button>
        <h2 id="track-title">Track Request</h2>
        <p>Call or email our team with your request reference for a status update.</p>
        <Contacts/>
      </dialog>
    </header>
  );
}
