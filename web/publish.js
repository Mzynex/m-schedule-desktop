(function () {
  const $ = (id) => document.getElementById(id);
  const fileInput = $("pubFile");
  if (!fileInput) return;
  const names = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
  let chosenFile = null;
  let busy = false;

  function setFile(file) {
    chosenFile = file || null;
    $("pubFileName").textContent = file ? file.name : "Click to choose a video";
    $("pubFileHint").textContent = file
      ? `${(file.size / 1048576).toFixed(1)} MB - click to change`
      : "MP4, MOV, M4V or WEBM";
  }

  fileInput.addEventListener("change", () => setFile(fileInput.files[0]));
  const drop = $("pubDrop");
  ["dragenter", "dragover"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.add("drag");
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    drop.addEventListener(ev, (e) => {
      e.preventDefault();
      drop.classList.remove("drag");
    })
  );
  drop.addEventListener("drop", (e) => {
    if (e.dataTransfer.files[0]) setFile(e.dataTransfer.files[0]);
  });

  async function loadConnections() {
    try {
      const res = await fetch("/api/publish/connections");
      const data = await res.json();
      document.querySelectorAll("[data-conn]").forEach((el) => {
        const ok = Boolean(data[el.dataset.conn]);
        el.textContent = ok ? "Connected" : "Not connected (see Accounts)";
        el.className = ok ? "ok" : "";
      });
    } catch {
      /* ignore */
    }
  }
  loadConnections();
  document.addEventListener("mschedule:viewchange", (e) => {
    if (e.detail && e.detail.viewName === "publish") loadConnections();
  });

  function render(platforms) {
    const labels = { waiting: "Waiting...", uploading: "Uploading...", done: "Posted", failed: "Failed" };
    $("pubProgress").innerHTML = Object.entries(platforms)
      .map(
        ([p, v]) =>
          `<div class="pub-row ${v.status}"><b>${names[p]}</b>` +
          (v.error ? `<small>${String(v.error).split("\n")[0].replace(/</g, "&lt;")}</small>` : "") +
          `<span class="pub-state">${labels[v.status]}</span></div>`
      )
      .join("");
  }

  function setBusy(on) {
    busy = on;
    const btn = $("pubGo");
    btn.disabled = on;
    btn.style.opacity = on ? "0.6" : "";
  }

  $("pubGo").addEventListener("click", async () => {
    if (busy) return;
    const platforms = [...document.querySelectorAll(".pub-platform input:checked")].map((i) => i.value);
    if (!chosenFile) return alert("Choose a video first.");
    if (!platforms.length) return alert("Tick at least one platform.");
    setBusy(true);
    $("pubProgress").innerHTML = '<div class="pub-row uploading"><b>Sending video...</b></div>';
    try {
      const up = await fetch("/api/publish/upload", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(chosenFile.name) },
        body: chosenFile,
      });
      const upData = await up.json();
      if (!upData.ok) throw new Error(upData.error || "Upload failed");

      const start = await fetch("/api/publish/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileId: upData.fileId,
          title: $("pubTitle").value,
          description: $("pubDescription").value,
          platforms,
        }),
      });
      const startData = await start.json();
      if (!startData.ok) throw new Error(startData.error || "Could not start");

      const poll = async () => {
        const res = await fetch(`/api/publish/status/${startData.jobId}`);
        const job = await res.json();
        render(job.platforms);
        if (job.done) {
          setBusy(false);
          return;
        }
        setTimeout(poll, 2000);
      };
      poll();
    } catch (error) {
      setBusy(false);
      $("pubProgress").innerHTML = "";
      alert(error.message);
    }
  });
})();
