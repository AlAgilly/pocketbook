// Pocketbook
const $ = (sel, el = document) => el.querySelector(sel);

const views = {
  overview: { title: "Overview" },
  transactions: { title: "Transactions" },
  accounts: { title: "Accounts" },
  projection: { title: "Projection" },
};

function current() {
  const v = location.hash.slice(1);
  return views[v] ? v : "overview";
}

function render() {
  const v = current();
  document.querySelectorAll(".nav a").forEach(a => a.classList.toggle("active", a.dataset.view === v));
  document.title = `${views[v].title} · Pocketbook`;
  $("#main").innerHTML = `<h1>${views[v].title}</h1><div class="empty">Nothing here yet.</div>`;
}

window.addEventListener("hashchange", () => { render(); $("#main").focus({ preventScroll: true }); window.scrollTo(0, 0); });
render();

if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
