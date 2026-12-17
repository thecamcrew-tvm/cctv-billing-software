import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { unitLabel } from "@/lib/billingItems";
import { invoiceBranding, brandingVisibility } from "@/lib/invoiceBranding";
import { paginateInvoice } from "@/lib/invoicePagination";

async function loadAsset(path) {
  const image = new Image();
  image.src = path;
  try {
    await image.decode();
    return path;
  } catch {
    return null;
  }
}

function useBrandImages({ anniversary, brands, seal }) {
  const [images, setImages] = useState(null);
  useEffect(() => {
    let active = true;
    const visible = { anniversary, brands };
    const paths = invoiceBranding.strip.filter(item => visible[item.group]).map(item => item.path);
    if (seal) paths.push(invoiceBranding.seal);
    Promise.all(paths.map(loadAsset)).then(results => {
      if (active) setImages(new Set(results.filter(Boolean)));
    });
    return () => { active = false; };
  }, [anniversary, brands, seal]);
  return images;
}

function itemDescription({ description, productNumber }) {
  const name = String(description ?? "").trim();
  let code = String(productNumber ?? "").trim();
  while (code.startsWith("(") && code.endsWith(")")) {
    code = code.slice(1, -1).trim();
  }
  if (!code) return name || "—";
  const suffix = `(${code})`;
  if (name.toUpperCase().endsWith(suffix.toUpperCase())) return name;
  return name ? `${name} ${suffix}` : suffix;
}

function consigneeValue(value) {
  const text = String(value ?? "").trim();
  return !text || /^(?:[-\u2013\u2014]+|n\/?a|none|null|undefined|unavailable|not available)$/i.test(text) ? "—" : text;
}

function DetailRow({ label, children }) {
  return (
    <div className="gst-detail-row">
      <span className="gst-detail-label">{label}</span>
      <span className="gst-detail-separator">:</span>
      <div className="gst-detail-content">{children}</div>
    </div>
  );
}
export default function InvoiceDocument({ details, legacyTaxInvoice, invoice, settings, payment, paymentInfo,
  totals, total, words, adjustment, tax, money, date, conditions, qr, onReady, printOnly }) {
  const source = useRef(null);
  const completed = useRef(false);
  const output = useRef(null);
  const show = brandingVisibility(settings);
  const images = useBrandImages(show);
  const strip = invoiceBranding.strip.filter(item => show[item.group] && images?.has(item.path));
  const seal = show.seal && images?.has(invoiceBranding.seal);
  const cancelled = /^cancell?ed$/i.test(paymentInfo.status.trim());
  const mark = cancelled ? "CANCELLED" : "";
  const field = key => <span className="gst-value">{details[key] || "—"}</span>;
  const savedTerms = invoice?.billMetadata?.termsAndConditions ?? invoice?.termsAndConditions;
  const historical = typeof savedTerms === "string" ? savedTerms.split(/\r?\n/).filter(Boolean) : savedTerms;
  const terms = Array.isArray(historical) && historical.length && historical.every(t => typeof t === "string")
    ? historical.map(term => term.replace(/^\d+[.)]\s+/, "")) : conditions;

  useEffect(() => {
    if (!images || (printOnly && completed.current)) return;
    let active = true;
    async function render() {
      await document.fonts.ready;
      await Promise.all(Array.from(source.current?.querySelectorAll("img") || [], img => img.decode().catch(() => {})));
      if (!active) return;
      const pages = paginateInvoice(source.current);
      output.current.replaceChildren(...pages);
      await Promise.all(pages.flatMap(page => Array.from(page.querySelectorAll("img"), img => img.decode().catch(() => {}))));
      if (active) {
        completed.current = true;
        onReady?.();
      }
    }
    render();
    return () => { active = false; };
  });

  return <>
    <div ref={source} hidden aria-hidden="true" data-html2canvas-ignore="true">
        <div className="inv-first">
        {mark && <div className="gst-invoice-cancelled-mark">{mark}</div>}
        <header className="gst-company-head">
          <div className="gst-company-brand">
            <div className="gst-small-kicker">INVOICE</div>
            <h1>{details.sellerName}</h1>
            <p className="gst-company-subtitle">{field("sellerSubtitle")}</p>
            <p>{field("sellerAddress")}</p>
            <p>Phone: {field("sellerPhone")}</p>
            <p>Email: {field("sellerEmail")}</p>
          </div>
          <div className="gst-invoice-head-meta">
            <div className="gst-invoice-title">INVOICE</div>
            <div className="gst-invoice-meta-grid">
              <div><b>Invoice No.</b>{field("invoiceNumber")}</div>
              <div><b>Invoice Date</b><span>{date}</span></div>
              <div><b>Customer ID</b>{field("customerId")}</div>
              <div><b>Terms</b><span>{payment.terms}</span></div>
            </div>
          </div>
        </header>
        {strip.length > 0 && (
          <div className="invoice-brand-strip">
            {strip.map(({ path, name }) => <img key={path} src={path} alt={name} />)}
          </div>
        )}

        <section className="gst-ledger-section">
          <div className="gst-ledger-customer">
            <div className="gst-ledger-heading">CONSIGNEE / BILL TO</div>
            <div className="gst-ledger-body">
              <div className="gst-ledger-grid">
                {[
                  ["Customer Name", "customerName"],
                  ["Company", "customerCompany"],
                  ["Address", "customerAddress"],
                  ["City", "customerCity"],
                  ["PIN Code", "customerPin"],
                  ["State", "customerState"],
                  ["Phone", "customerPhone"],
                ].map(([label, key]) => (
                  <div className="gst-ledger-field" key={key}>
                    <span className="gst-ledger-label">{label}</span>
                    <span className="gst-ledger-colon">:</span>
                    <div className="gst-ledger-value">{consigneeValue(details[key])}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <aside className="gst-ledger-qr">
            <div className="gst-ledger-heading gst-ledger-qr-heading">INVOICE DETAILS QR</div>
            <div className="gst-ledger-qr-content">
              {details.invoiceNumber?.trim() ? (
                <>
                  <QRCodeSVG
                    value={qr}
                    size={240}
                    bgColor="#ffffff"
                    fgColor="#000000"
                    marginSize={4}
                    level="L"
                    style={{ maxWidth: "100%", height: "auto" }}
                    aria-label={`Invoice products and payment details QR: ${details.invoiceNumber}`}
                  />
                  <span className="gst-ledger-qr-number">{details.invoiceNumber}</span>
                  <span className="gst-ledger-qr-caption">Scan: Products &amp; Payment</span>
                </>
              ) : (
                <div className="gst-ledger-placeholder">Enter Invoice Number</div>
              )}
            </div>
          </aside>
        </section>
        </div>
        <div className="inv-continuation"><b>{details.sellerName}</b><b>{mark} {details.invoiceNumber}</b></div>
        <section className="gst-product-section">
          <div className="gst-products-scroll">
            <table className="gst-products-table">
              <colgroup>
                {[6, 36, 13, 9, 10, 12, 14].map((width, index) => <col key={index} style={{ width: width + "%" }} />)}
              </colgroup>
              <thead><tr><th>Sl.No</th><th>Item Description</th><th>HSN/SAC</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Amount</th></tr></thead>
              <tbody>
                {totals.entries.map((row, index) => (
                  <tr key={row.id}>
                    <td className="gst-number">{index + 1}</td>
                    <td className="gst-description"><strong>{itemDescription(row)}</strong></td>
                    <td>{row.hsnSac || "—"}</td>
                    <td className="gst-num">{row.quantity}</td>
                    <td>{unitLabel(row)}</td>
                    <td className="gst-num">{money(row.rate)}</td>
                    <td className="gst-num gst-row-amount">{money(row.total)}</td>
                  </tr>
                ))}
                {totals.entries.length < 6 &&
                  Array.from({ length: 6 - totals.entries.length }, (_, index) => (
                    <tr className="gst-blank-row" key={`empty-${index}`}>
                      {Array.from({ length: 7 }, (_, cell) => <td key={cell}>&nbsp;</td>)}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
        <div data-invoice-block="" className="inv-settlement">
        <section className="gst-totals-area">
          <div className="gst-total-left">
            <div className="gst-total-label">AMOUNT IN WORDS</div>
            <strong>{words}</strong>
          </div>
          <div className="gst-total-right">
            <div><span>Subtotal</span><strong>{money(totals.gross)}</strong></div>
            <div><span>Discount</span><strong>− {money(totals.discount)}</strong></div>
            {legacyTaxInvoice ? (
              <><div><span>Historical GST</span><strong>{money(tax)}</strong></div><div className="gst-grand-total"><span>ORIGINAL INVOICE TOTAL</span><strong>₹ {money(total)}</strong></div></>
            ) : (
              <>
                {adjustment !== 0 && <div><span>Adjustment</span><strong>{money(adjustment)}</strong></div>}
                <div className="gst-grand-total"><span>INVOICE TOTAL</span><strong>₹ {money(total)}</strong></div>
              </>
            )}
          </div>
        </section>
        <section className="gst-bottom-area">
          <div className="gst-bottom-left">
            {show.bank && <>
            <div className="gst-section-label">BANK DETAILS</div>
            <div className="gst-bank-grid">
              <DetailRow label="ACCOUNT NAME">{field("bankAccountName")}</DetailRow>
              <DetailRow label="BANK">{field("bankName")}</DetailRow>
              <DetailRow label="A/C NO.">{field("bankAccountNumber")}</DetailRow>
              <DetailRow label="BRANCH">{field("bankBranch")}</DetailRow>
              <DetailRow label="IFSC">{field("bankIfsc")}</DetailRow>
              {Boolean(details.bankUpiId) && (
                <DetailRow label="UPI ID">{field("bankUpiId")}</DetailRow>
              )}
            </div>
            </>}
            <div className="gst-declaration">
              <b>DECLARATION</b>
              {field("declaration")}
            </div>
          </div>
          <div className="gst-signatory">
            <strong>FOR {details.sellerName || "THE CAM CREW_TVM"}</strong>
            <div className="gst-signature-space">{seal && <img className="invoice-company-seal" src={invoiceBranding.seal} alt="Company seal" />}</div>
            <span>Authorised Signatory</span>
          </div>
        </section>
        </div>
        <div data-invoice-block="">
        <section className="gst-conditions">
          <strong>TERMS AND CONDITIONS</strong>
          <ol>{terms.map((term) => <li key={term}>{term}</li>)}</ol>
        </section>
        <footer className="gst-footer">Invoice QR contains a text snapshot of the product list and recorded payment information. It does not confirm receipt of funds or initiate a payment. Verify details before issuing.</footer>
        </div>
    </div>
    <div className="invoice-pages" id={printOnly ? undefined : "invoice"} ref={output} />
  </>;
}
