// Measure at physical A4 size outside any zoomed or hidden preview container.
// Only copies are moved. React retains ownership of the source nodes.
export function paginateInvoice(source) {
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-20000px;top:0;visibility:hidden";
  document.body.append(stage);
  try {
    const template = source.cloneNode(true);
    const continuation = template.querySelector(".inv-continuation");
    const section = template.querySelector(".gst-product-section");
    const table = section.querySelector("table");
    const rows = Array.from(table.tBodies[0].rows);
    table.tBodies[0].replaceChildren();
    const pages = [];
    let body, currentTable;
    function newPage() {
      const page = document.createElement("article");
      page.className = "inv-page";
      body = document.createElement("div");
      body.className = "gst-invoice-sheet inv-body";
      body.append((pages.length ? continuation : template.querySelector(".inv-first")).cloneNode(true));
      page.append(body);
      stage.append(page);
      pages.push(page);
      currentTable = null;
    }
    const overflow = () => body.getBoundingClientRect().bottom > body.parentNode.getBoundingClientRect().bottom - 24;
    function startTable() {
      const wrapper = section.cloneNode(true);
      body.append(wrapper);
      currentTable = wrapper.querySelector("table");
    }
    newPage();
    for (const row of rows) {
      if (!currentTable) startTable();
      currentTable.tBodies[0].append(row);
      if (!overflow()) continue;
      row.remove();
      if (!currentTable.tBodies[0].rows.length) currentTable.closest(".gst-product-section").remove();
      newPage();
      startTable();
      currentTable.tBodies[0].append(row);
      // Only a description taller than an entire continuation page can split.
      while (overflow()) {
        const description = row.cells[1];
        const text = Array.from(description.textContent);
        let low = 0, high = text.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          description.textContent = text.slice(0, mid).join("");
          if (overflow()) high = mid - 1;
          else low = mid;
        }
        if (!low || low === text.length) break;
        const fragment = row.cloneNode(true);
        fragment.cells[1].textContent = text.slice(0, low).join("");
        for (const cell of Array.from(fragment.cells).slice(2)) cell.textContent = "";
        row.replaceWith(fragment);
        description.textContent = text.slice(low).join("");
        row.cells[0].textContent = "";
        newPage();
        startTable();
        currentTable.tBodies[0].append(row);
      }
    }
    for (const block of template.querySelectorAll("[data-invoice-block]")) {
      body.append(block);
      if (!overflow()) continue;
      block.remove();
      newPage();
      body.append(block);
      if (overflow() && block.classList.contains("inv-settlement")) {
        const signature = block.lastElementChild;
        signature.remove();
        newPage();
        body.append(signature);
      }
    }
    pages.forEach((page, index) => {
      if (pages.length > 1) {
        const number = document.createElement("div");
        number.className = "inv-page-number";
        number.textContent = "Page " + (index + 1) + " of " + pages.length;
        page.append(number);
      }
    });
    return pages;
  } finally {
    stage.remove();
  }
}
