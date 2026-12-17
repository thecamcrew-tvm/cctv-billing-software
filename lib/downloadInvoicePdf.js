// Embed local artwork at source resolution. If a format is unsupported by
// pdf-lib, leave the decoded image in the ordinary page capture instead.
async function embedBranding(pdf, page, bounds, width, height) {
  const artwork = [];
  for (const img of page.querySelectorAll(".invoice-brand-strip img, .invoice-company-seal")) {
    const url = new URL(img.src);
    if (url.origin !== location.origin || !url.pathname.startsWith("/invoice-assets/")) continue;
    try {
      const response = await fetch(url, { cache: "force-cache" });
      if (!response.ok) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      // Some supplied .png files are JPEGs. Select the decoder by file signature.
      const image = bytes[0] === 0xff && bytes[1] === 0xd8
        ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
      const rect = img.getBoundingClientRect();
      if (image.width !== img.naturalWidth || image.height !== img.naturalHeight) continue;
      artwork.push({ src: img.src, image, box: {
        x: (rect.left - bounds.left) * width / bounds.width,
        y: (bounds.bottom - rect.bottom) * height / bounds.height,
        width: rect.width * width / bounds.width,
        height: rect.height * height / bounds.height,
      } });
    } catch {
      // Keep the browser-rendered fallback if the original bytes are unavailable.
    }
  }
  return artwork;
}

export async function downloadInvoicePdf(element, invoiceNumber, draft = false) {
  if (!element) throw new Error("Invoice document not found.");
  const [{ default: html2canvas }, { PDFDocument, PageSizes, rgb }] = await Promise.all([
    import("html2canvas"), import("pdf-lib"),
  ]);
  await document.fonts.ready;
  const pdf = await PDFDocument.create();
  const [width, height] = PageSizes.A4;
  const pages = Array.from(element.querySelectorAll(".inv-page"));
  if (!pages.length) throw new Error("Invoice pages are still loading.");
  await Promise.all(Array.from(element.querySelectorAll("img"), image => image.decode()));
  for (const page of pages) {
    const bounds = page.getBoundingClientRect();
    const artwork = await embedBranding(pdf, page, bounds, width, height);
    const qr = page.querySelector("svg");
    const path = qr?.querySelector("path:last-child")?.getAttribute("d");
    const canvas = await html2canvas(page, {
      scale: 3, backgroundColor: "#ffffff", logging: false, windowWidth: 1200,
      onclone: (doc, sheet) => {
        // Isolate the measured page from preview zoom, scrolling and admin UI.
        doc.body.replaceChildren(sheet);
        sheet.style.margin = "0";
        for (const img of sheet.querySelectorAll("img")) {
          if (artwork.some(item => item.src === img.src)) img.style.visibility = "hidden";
        }
        if (path) sheet.querySelector("svg").style.visibility = "hidden";
      },
    });
    const image = await pdf.embedPng(canvas.toDataURL("image/png"));
    const target = pdf.addPage(PageSizes.A4);
    target.drawImage(image, { x: 0, y: 0, width, height });
    for (const { image, box } of artwork) target.drawImage(image, box);
    // Preserve the original QR modules as vector paths at any printer resolution.
    if (path) {
      const box = qr.getBoundingClientRect();
      target.drawSvgPath(path, {
        color: rgb(0, 0, 0), borderWidth: 0,
        x: (box.left - bounds.left) * width / bounds.width,
        y: height - (box.top - bounds.top) * height / bounds.height,
        scale: box.width * width / bounds.width / qr.viewBox.baseVal.width,
      });
    }
    canvas.width = canvas.height = 0;
  }

  const safeNumber = String(
    invoiceNumber || "Invoice"
  ).replace(/[^a-zA-Z0-9._-]/g, "-");

  const filename =
    `${draft ? "DRAFT-" : ""}${safeNumber}.pdf`;

  pdf.setTitle(filename.replace(/\.pdf$/, ""));
  pdf.setCreator("The Cam Crew_TVM");

  const bytes = await pdf.save();

  const blob = new Blob([bytes], {
    type: "application/pdf",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
