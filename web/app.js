const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === "className") node.className = v;
    else if (k === "text") node.textContent = String(v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === undefined || c === null || c === false) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
};

function svgIcon(paths, size = 20) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

const ICONS = {
  home: () => svgIcon(["m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M9 22V12h6v10"]),
  shieldCheck: () => svgIcon(["M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z", "m9 12 2 2 4-4"]),
  camera: () => svgIcon(["M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z", "M12 16a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"], 16)
};

const state = {
  screen: "visits", // "visits" | "visit"
  visits: [],
  visitsFilter: "ALL",
  data: null,
  activeTab: "gate",
  ownerFilter: "ALL",
  checklistFilter: "ALL",
  openAccordions: new Set(),
  initializedAccordions: false,
  selectedItemId: null,
  mobileDetailOpen: false,
  hasCustomUpload: false,
  analyzing: false,
  analyzeStartMs: 0,
  timerId: null,
  activeCaptureToken: null,
  naItemId: null,
  formDirty: false
};

const dom = {
  viewVisits: document.getElementById("viewVisits"),
  viewVisit: document.getElementById("viewVisit"),
  visitsFilterStrip: document.getElementById("visitsFilterStrip"),
  visitsList: document.getElementById("visitsList"),
  visitsProofBtn: document.getElementById("visitsProofBtn"),
  runSampleFromHomeBtn: document.getElementById("runSampleFromHomeBtn"),
  newVisitBtn: document.getElementById("newVisitBtn"),
  newVisitDialog: document.getElementById("newVisitDialog"),
  newVisitForm: document.getElementById("newVisitForm"),
  newVisitCancelBtn: document.getElementById("newVisitCancelBtn"),
  clientNameInput: document.getElementById("clientNameInput"),
  clientSubtitleInput: document.getElementById("clientSubtitleInput"),
  backToVisitsBtn: document.getElementById("backToVisitsBtn"),
  activeClientName: document.getElementById("activeClientName"),
  meetingName: document.getElementById("meetingName"),
  speakBlockersBtn: document.getElementById("speakBlockersBtn"),
  progressBar: document.getElementById("progressBar"),
  progressText: document.getElementById("progressText"),
  progressTimer: document.getElementById("progressTimer"),
  progressFill: document.getElementById("progressFill"),
  workspaceGrid: document.getElementById("workspaceGrid"),
  gateBanner: document.getElementById("gateBanner"),
  gateHeadline: document.getElementById("gateHeadline"),
  gateMeta: document.getElementById("gateMeta"),
  readinessText: document.getElementById("readinessText"),
  readinessPct: document.getElementById("readinessPct"),
  readinessFill: document.getElementById("readinessFill"),
  livePhotoStrip: document.getElementById("livePhotoStrip"),
  blockersCount: document.getElementById("blockersCount"),
  ownerFilters: document.getElementById("ownerFilters"),
  blockersList: document.getElementById("blockersList"),
  checklistCount: document.getElementById("checklistCount"),
  checklistFilters: document.getElementById("checklistFilters"),
  checklistRoot: document.getElementById("checklistRoot"),
  flagsCount: document.getElementById("flagsCount"),
  flagsList: document.getElementById("flagsList"),
  proofBoardCount: document.getElementById("proofBoardCount"),
  proofBoardRoot: document.getElementById("proofBoardRoot"),
  detailBackdrop: document.getElementById("detailBackdrop"),
  detailPanel: document.getElementById("detailPanel"),
  detailContent: document.getElementById("detailContent"),
  liveSnapInput: document.getElementById("liveSnapInput"),
  voiceNoteBtn: document.getElementById("voiceNoteBtn"),
  uploadModalBtn: document.getElementById("uploadModalBtn"),
  analyzeBtn: document.getElementById("analyzeBtn"),
  analyzeBtnText: document.getElementById("analyzeBtnText"),
  uploadDialog: document.getElementById("uploadDialog"),
  uploadCloseBtn: document.getElementById("uploadCloseBtn"),
  uploadSummary: document.getElementById("uploadSummary"),
  transcriptInput: document.getElementById("transcriptInput"),
  photosInput: document.getElementById("photosInput"),
  uploadAnalyzeBtn: document.getElementById("uploadAnalyzeBtn"),
  qrDialog: document.getElementById("qrDialog"),
  qrTitle: document.getElementById("qrTitle"),
  qrBody: document.getElementById("qrBody"),
  qrCloseBtn: document.getElementById("qrCloseBtn"),
  qrFallbackInput: document.getElementById("qrFallbackInput"),
  qrUploadStatus: document.getElementById("qrUploadStatus"),
  naDialog: document.getElementById("naDialog"),
  naForm: document.getElementById("naForm"),
  naTitle: document.getElementById("naTitle"),
  naReasonInput: document.getElementById("naReasonInput"),
  naCancelBtn: document.getElementById("naCancelBtn"),
  toast: document.getElementById("toast"),
  badgeGateDesktop: document.getElementById("badgeGateDesktop"),
  badgeChecklistDesktop: document.getElementById("badgeChecklistDesktop"),
  badgeFlagsDesktop: document.getElementById("badgeFlagsDesktop"),
  badgeProofDesktop: document.getElementById("badgeProofDesktop"),
  badgeGateMobile: document.getElementById("badgeGateMobile"),
  badgeChecklistMobile: document.getElementById("badgeChecklistMobile"),
  badgeFlagsMobile: document.getElementById("badgeFlagsMobile"),
  badgeProofMobile: document.getElementById("badgeProofMobile")
};

let toastTimer = null;
function showToast(msg) {
  dom.toast.textContent = msg;
  dom.toast.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.add("hidden"), 3200);
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function statusLabel(status) {
  return ({ filled: "Filled", missing: "Missing", conflict: "Conflict", needs_human: "Needs review", not_applicable: "N/A" })[status] || status || "Missing";
}

function setScreen(screen) {
  state.screen = screen;
  dom.viewVisits.classList.toggle("hidden", screen !== "visits");
  dom.viewVisit.classList.toggle("hidden", screen !== "visit");
  if (screen === "visits") fetchVisits();
}

function setActiveTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab-btn, .bottom-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  const panels = {
    gate: document.getElementById("tabGate"),
    checklist: document.getElementById("tabChecklist"),
    flags: document.getElementById("tabFlags"),
    proof: document.getElementById("tabProof")
  };
  for (const [k, node] of Object.entries(panels)) {
    if (node) node.classList.toggle("active", k === tab);
  }
  dom.workspaceGrid.classList.toggle("with-detail", tab !== "proof");
  dom.detailPanel.classList.toggle("hidden", tab === "proof");
}

function setBadge(elD, elM, text, tone) {
  for (const node of [elD, elM]) {
    if (!node) continue;
    node.textContent = text;
    node.classList.remove("badge-danger", "badge-ok");
    if (tone) node.classList.add(tone);
  }
}

function getMaps(data) {
  const itemById = new Map((data.items || []).map((it) => [it.id, it]));
  const resultById = new Map((data.results || []).map((r) => [r.itemId, r]));
  const photoByFile = new Map((data.photos || []).map((p) => [p.file, p]));
  return { itemById, resultById, photoByFile };
}

function summarizeValue(item, res) {
  if (!res) return "Not analyzed yet";
  if (res.status === "not_applicable") return res.note || "Not applicable";
  if (item.type === "Image") {
    const count = (res.images || []).length;
    const total = (item.parts || []).length;
    if (count === 0) return "No photos attached";
    return total > 0 ? `${count} of ${total} photo slot(s) filled` : `${count} photo(s) attached`;
  }
  if (res.partIds && res.partIds.length > 0) {
    const partMap = new Map((item.parts || []).map((p) => [p.id, p.text]));
    return res.partIds.map((id) => partMap.get(id) || id).join(", ");
  }
  return res.text || res.note || "No value yet";
}

function renderVisitsList() {
  const list = state.visits || [];
  dom.visitsFilterStrip.replaceChildren();
  dom.visitsList.replaceChildren();

  const cBlocked = list.filter((v) => v.blockersCount > 0 && (v.photoCount > 0 || v.segmentCount > 0)).length;
  const cSafe = list.filter((v) => v.blockersCount === 0 && v.totalCount > 0).length;

  for (const [key, label] of [
    ["ALL", `All (${list.length})`],
    ["BLOCKED", `Blocked (${cBlocked})`],
    ["SAFE", `Safe (${cSafe})`]
  ]) {
    dom.visitsFilterStrip.append(
      el("button", {
        type: "button",
        className: `filter-pill${state.visitsFilter === key ? " active" : ""}`,
        text: label,
        onClick: () => { state.visitsFilter = key; renderVisitsList(); }
      })
    );
  }

  const filtered = list.filter((v) => {
    if (state.visitsFilter === "BLOCKED") return v.blockersCount > 0 && (v.photoCount > 0 || v.segmentCount > 0);
    if (state.visitsFilter === "SAFE") return v.blockersCount === 0 && v.totalCount > 0;
    return true;
  });

  if (filtered.length === 0) {
    dom.visitsList.append(el("div", { className: "empty-state", text: "No visits in this filter yet." }));
    return;
  }

  for (const v of filtered) {
    const started = v.photoCount > 0 || v.segmentCount > 0 || v.readyCount > 0;
    const avatarTone = !started ? "neutral" : v.blockersCount === 0 ? "green" : "red";
    const chipClass = !started ? "chip-not_applicable" : v.blockersCount === 0 ? "chip-filled" : "chip-missing";
    const chipText = !started ? "New" : v.blockersCount === 0 ? "Safe" : `${v.blockersCount} left`;

    dom.visitsList.append(
      el(
        "button",
        {
          type: "button",
          className: "visit-card",
          onClick: () => openClientVisit(v.id)
        },
        el(
          "div",
          { className: "visit-card-top" },
          el(
            "div",
            { className: "visit-card-id" },
            el("div", { className: `visit-avatar ${avatarTone}` }, avatarTone === "green" ? ICONS.shieldCheck() : ICONS.home()),
            el(
              "div",
              {},
              el("div", { className: "visit-title", text: v.clientName }),
              el("div", { className: "visit-sub", text: v.subtitle || "Site visit" })
            )
          ),
          el("span", { className: `chip ${chipClass}`, text: chipText })
        ),
        el(
          "div",
          { className: "visit-card-foot" },
          el("span", { text: `${v.photoCount} photos · ${v.readyCount}/${v.totalCount} ready` }),
          el("span", { className: "visit-open-cta", text: "Open ->" })
        )
      )
    );
  }
}

function renderProgress(progress, running) {
  if (running || state.analyzing) {
    dom.progressBar.classList.remove("hidden");
    const p = progress || { photosDone: 0, photosTotal: 0, transcriptDone: false };
    const tState = p.transcriptDone ? "Transcript done" : "Analyzing transcript";
    dom.progressText.textContent = p.photosTotal > 0 ? `Photos ${p.photosDone} of ${p.photosTotal} · ${tState}` : tState;
    const pct = Math.max(12, Math.min(98, Math.round((((p.photosDone || 0) + (p.transcriptDone ? 1 : 0)) / ((p.photosTotal || 0) + 1)) * 100)));
    dom.progressFill.style.width = `${pct}%`;
    dom.analyzeBtn.disabled = true;
    dom.analyzeBtnText.textContent = "Checking...";
    if (!state.timerId) {
      state.analyzeStartMs = state.analyzeStartMs || Date.now();
      state.timerId = setInterval(() => {
        dom.progressTimer.textContent = `${((Date.now() - state.analyzeStartMs) / 1000).toFixed(1)}s`;
      }, 100);
    }
  } else {
    dom.progressBar.classList.add("hidden");
    dom.analyzeBtn.disabled = false;
    dom.analyzeBtnText.textContent = "Check Visit";
    if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
    state.analyzeStartMs = 0;
  }
}

function renderGateAndBadges(data, maps) {
  const blockers = data.blockers || [];
  const n = blockers.length;
  const items = (data.items || []).filter((it) => it.type !== "Title" && it.type !== "Description" && it.type !== "Signature");
  let readyCount = 0;
  for (const it of items) {
    const st = maps.resultById.get(it.id)?.status || "missing";
    if (st === "filled" || st === "not_applicable") readyCount++;
  }
  const pct = items.length > 0 ? Math.round((readyCount / items.length) * 100) : 0;

  dom.activeClientName.textContent = (data.activeVisit && data.activeVisit.clientName) || "Site Visit";
  dom.meetingName.textContent = data.meetingName || (data.activeVisit && data.activeVisit.subtitle) || "Site visit";

  dom.gateBanner.classList.toggle("gate-red", n > 0);
  dom.gateBanner.classList.toggle("gate-green", n === 0);
  dom.gateHeadline.textContent = n > 0 ? `Not yet: ${n} blocker${n === 1 ? "" : "s"}` : "Safe to leave";

  const photoCount = (data.photos || []).length;
  const segCount = (data.segments || []).length;
  dom.gateMeta.textContent = `${photoCount} photos · ${segCount} segments`;
  dom.uploadSummary.textContent = `${photoCount} photo${photoCount === 1 ? "" : "s"} · ${segCount} transcript segment${segCount === 1 ? "" : "s"} loaded`;
  dom.readinessText.textContent = `${readyCount} of ${items.length} ready`;
  dom.readinessPct.textContent = `${pct}%`;
  dom.readinessFill.style.width = `${pct}%`;

  const photos = data.photos || [];
  dom.livePhotoStrip.classList.toggle("hidden", photos.length === 0);
  dom.livePhotoStrip.replaceChildren(
    ...photos.slice(-12).map((p) =>
      el("img", {
        src: p.url,
        alt: p.file,
        title: p.usable ? p.file : `${p.file} (${(p.issues || []).join(", ")})`,
        className: `photo-thumb${p.usable ? "" : " unusable"}`,
        loading: "lazy"
      })
    )
  );

  setBadge(dom.badgeGateDesktop, dom.badgeGateMobile, n > 0 ? String(n) : "OK", n > 0 ? "badge-danger" : "badge-ok");
  setBadge(dom.badgeChecklistDesktop, dom.badgeChecklistMobile, `${readyCount}/${items.length}`, readyCount === items.length && items.length > 0 ? "badge-ok" : null);
  const flagCount = (data.flags || []).length;
  setBadge(dom.badgeFlagsDesktop, dom.badgeFlagsMobile, String(flagCount), flagCount > 0 ? "badge-danger" : null);
}

function renderBlockers(data, maps) {
  const blockers = data.blockers || [];
  dom.blockersCount.textContent = String(blockers.length);
  dom.ownerFilters.replaceChildren();
  dom.blockersList.replaceChildren();

  if (blockers.length === 0) {
    dom.blockersList.append(el("div", { className: "empty-state", text: "No blockers remaining. You are clear to leave." }));
    return;
  }

  const ownerCounts = new Map();
  const canonical = ["Consultant on site", "Ask the homeowner", "Electrician"];
  for (const b of blockers) {
    const owner = b.owner || "Unassigned";
    ownerCounts.set(owner, (ownerCounts.get(owner) || 0) + 1);
  }
  const owners = [...canonical.filter((o) => ownerCounts.has(o)), ...[...ownerCounts.keys()].filter((o) => !canonical.includes(o))];
  if (state.ownerFilter !== "ALL" && !ownerCounts.has(state.ownerFilter)) state.ownerFilter = "ALL";

  dom.ownerFilters.append(
    el("button", {
      type: "button",
      className: `filter-pill${state.ownerFilter === "ALL" ? " active" : ""}`,
      text: `All (${blockers.length})`,
      onClick: () => { state.ownerFilter = "ALL"; renderBlockers(state.data, getMaps(state.data)); }
    })
  );
  for (const owner of owners) {
    dom.ownerFilters.append(
      el("button", {
        type: "button",
        className: `filter-pill${state.ownerFilter === owner ? " active" : ""}`,
        text: `${owner} (${ownerCounts.get(owner)})`,
        onClick: () => { state.ownerFilter = owner; renderBlockers(state.data, getMaps(state.data)); }
      })
    );
  }

  const filtered = state.ownerFilter === "ALL" ? blockers : blockers.filter((b) => (b.owner || "Unassigned") === state.ownerFilter);
  const byOwner = new Map();
  for (const b of filtered) {
    const owner = b.owner || "Unassigned";
    if (!byOwner.has(owner)) byOwner.set(owner, []);
    byOwner.get(owner).push(b);
  }

  for (const [owner, list] of byOwner.entries()) {
    const group = el("div", { className: "owner-group" }, el("h4", { className: "owner-heading", text: `${owner} (${list.length})` }));
    for (const b of list) {
      const item = maps.itemById.get(b.itemId);
      const isPhoto = b.kind === "photo" || (item && item.type === "Image");
      const actions = el("div", { className: "blocker-actions" });

      if (isPhoto) {
        actions.append(el("button", {
          type: "button",
          className: "btn btn-primary btn-main",
          onClick: () => openQrDialog(b.itemId, b.partId, b.title)
        }, ICONS.camera(), el("span", { text: "Take photo" })));
      }
      actions.append(el("button", {
        type: "button",
        className: isPhoto ? "btn" : "btn btn-primary btn-main",
        text: "Answer",
        onClick: () => selectItem(b.itemId, true)
      }));
      if (b.itemId) {
        actions.append(el("button", {
          type: "button",
          className: "btn",
          text: "N/A",
          onClick: () => openNaDialog(b.itemId, b.title)
        }));
      }

      group.append(el(
        "div",
        { className: "blocker-card" },
        el(
          "div",
          { className: "blocker-top" },
          el("div", { className: "blocker-title", text: b.title || b.itemId }),
          el("span", { className: `chip chip-${b.kind === "conflict" ? "conflict" : "missing"}`, text: b.kind || "blocker" })
        ),
        el("div", { className: "blocker-reason", text: b.reason || "Required before leaving" }),
        actions
      ));
    }
    dom.blockersList.append(group);
  }
}

function buildQuoteNode(ev, segments) {
  const seg = typeof ev.segmentIndex === "number" ? segments[ev.segmentIndex] : null;
  const speaker = seg && seg.speaker ? seg.speaker : "Speaker";
  return el("div", { className: "quote-card" }, el("div", { className: "quote-meta", text: `${formatTime(ev.timeSeconds)} · ${speaker}` }), el("div", { text: ev.quote || "" }));
}

function buildPhotoEvidenceNode(photoUrl, caption, box) {
  const frame = el("div", { className: "photo-frame" });
  frame.append(el("img", { src: photoUrl, alt: caption || "Visit photo", loading: "lazy" }));
  if (Array.isArray(box) && box.length === 4) {
    const [ymin, xmin, ymax, xmax] = box.map((v) => Math.max(0, Math.min(1000, Number(v) || 0)));
    if (xmax > xmin && ymax > ymin) {
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      svg.setAttribute("viewBox", "0 0 1000 1000");
      svg.setAttribute("preserveAspectRatio", "none");
      svg.setAttribute("class", "photo-overlay");
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(xmin));
      rect.setAttribute("y", String(ymin));
      rect.setAttribute("width", String(xmax - xmin));
      rect.setAttribute("height", String(ymax - ymin));
      rect.setAttribute("vector-effect", "non-scaling-stroke");
      svg.append(rect);
      frame.append(svg);
    }
  }
  const card = el("div", { className: "photo-evidence-card" }, el("div", { className: "photo-box-wrap" }, frame));
  if (caption) card.append(el("div", { className: "photo-caption", text: caption }));
  return card;
}

function renderChecklist(data, maps) {
  const allItems = (data.items || []).filter((it) => it.type !== "Title" && it.type !== "Description");
  dom.checklistCount.textContent = String(allItems.length);
  dom.checklistFilters.replaceChildren();
  dom.checklistRoot.replaceChildren();

  if (allItems.length === 0) {
    dom.checklistRoot.append(el("div", { className: "empty-state", text: "No checklist items loaded." }));
    return;
  }

  let cAction = 0, cFilled = 0, cNa = 0;
  for (const it of allItems) {
    const st = maps.resultById.get(it.id)?.status || "missing";
    if (st === "filled") cFilled++;
    else if (st === "not_applicable") cNa++;
    else cAction++;
  }

  for (const [key, label] of [
    ["ALL", `All (${allItems.length})`],
    ["ACTION", `Needs action (${cAction})`],
    ["FILLED", `Filled (${cFilled})`],
    ["NA", `N/A (${cNa})`]
  ]) {
    dom.checklistFilters.append(
      el("button", {
        type: "button",
        className: `filter-pill${state.checklistFilter === key ? " active" : ""}`,
        text: label,
        onClick: () => { state.checklistFilter = key; renderChecklist(state.data, getMaps(state.data)); }
      })
    );
  }

  const filtered = allItems.filter((it) => {
    const st = maps.resultById.get(it.id)?.status || "missing";
    if (state.checklistFilter === "ACTION") return st !== "filled" && st !== "not_applicable";
    if (state.checklistFilter === "FILLED") return st === "filled";
    if (state.checklistFilter === "NA") return st === "not_applicable";
    return true;
  });

  if (filtered.length === 0) {
    dom.checklistRoot.append(el("div", { className: "empty-state", text: "No items match this filter." }));
    return;
  }

  const sorted = [...filtered].sort((a, b) => (a.blockIndex ?? 0) - (b.blockIndex ?? 0));
  const blocks = new Map();
  for (const it of sorted) {
    const bKey = `${it.blockIndex ?? 0}::${it.blockName || "General"}`;
    if (!blocks.has(bKey)) blocks.set(bKey, { key: bKey, name: it.blockName || "General", segments: new Map(), ready: 0, total: 0 });
    const blk = blocks.get(bKey);
    blk.total++;
    const st = maps.resultById.get(it.id)?.status || "missing";
    if (st === "filled" || st === "not_applicable") blk.ready++;
    const segName = it.segmentName || "Items";
    if (!blk.segments.has(segName)) blk.segments.set(segName, []);
    blk.segments.get(segName).push(it);
  }

  if (!state.initializedAccordions) {
    for (const blk of blocks.values()) {
      if (blk.ready < blk.total || blocks.size <= 2) state.openAccordions.add(blk.key);
    }
    state.initializedAccordions = true;
  }

  const segments = data.segments || [];
  for (const block of blocks.values()) {
    const body = el("div", { className: "block-accordion-body" });
    for (const [segName, segItems] of block.segments.entries()) {
      body.append(el("div", { className: "segment-heading", text: segName }));
      for (const item of segItems) {
        const res = maps.resultById.get(item.id);
        const status = res ? res.status : "missing";
        const conf = res && typeof res.confidence === "number" && res.confidence > 0 ? `${Math.round(res.confidence * 100)}%` : null;

        if (status === "not_applicable") {
          const quotes = (res && res.evidence || []).filter((e) => e.kind === "quote");
          body.append(el(
            "details",
            { className: "na-details" },
            el("summary", {}, el("span", { text: item.title }), el("span", { className: "chip chip-not_applicable", text: "N/A" })),
            el(
              "div",
              { className: "na-body" },
              el("div", { text: res.note || "Marked not applicable" }),
              ...quotes.map((q) => buildQuoteNode(q, segments)),
              el("div", {}, el("button", { type: "button", className: "btn btn-sm", text: "Inspect / edit", onClick: () => selectItem(item.id, true) }))
            )
          ));
          continue;
        }

        body.append(el(
          "button",
          {
            type: "button",
            className: `item-row${state.selectedItemId === item.id ? " selected" : ""}`,
            onClick: () => selectItem(item.id, true)
          },
          el(
            "div",
            { className: "item-row-top" },
            el("span", { className: "item-title", text: item.title }),
            el("div", { className: "item-badges" }, conf ? el("span", { className: "chip chip-conf", text: conf }) : null, el("span", { className: `chip chip-${status}`, text: statusLabel(status) }))
          ),
          el("div", { className: "item-value", text: summarizeValue(item, res) })
        ));
      }
    }

    const acc = el(
      "details",
      { className: "block-accordion" },
      el("summary", {}, el("span", { text: block.name }), el("span", { className: "count-pill", text: `${block.ready}/${block.total} ready` })),
      body
    );
    if (state.openAccordions.has(block.key) || state.checklistFilter !== "ALL") acc.open = true;
    acc.addEventListener("toggle", () => {
      if (acc.open) state.openAccordions.add(block.key);
      else state.openAccordions.delete(block.key);
    });
    dom.checklistRoot.append(acc);
  }
}

function renderFlags(data, maps) {
  const flags = data.flags || [];
  dom.flagsCount.textContent = String(flags.length);
  dom.flagsList.replaceChildren();
  if (flags.length === 0) {
    dom.flagsList.append(el("div", { className: "empty-state", text: "No risk flags raised yet." }));
    return;
  }
  const segments = data.segments || [];
  for (const flag of flags) {
    const card = el(
      "div",
      { className: "flag-card" },
      el("div", { className: "flag-top" }, el("span", { className: `chip chip-${flag.level || "low"}`, text: flag.level || "info" })),
      el("p", { className: "flag-text", text: flag.text || "" })
    );
    if (flag.itemIds && flag.itemIds.length > 0) {
      const links = el("div", { className: "flag-links" });
      for (const id of flag.itemIds) {
        const it = maps.itemById.get(id);
        links.append(el("button", { type: "button", className: "btn btn-sm", text: it ? it.title : id, onClick: () => selectItem(id, true) }));
      }
      card.append(links);
    }
    for (const ev of flag.evidence || []) {
      if (ev.kind === "quote") card.append(buildQuoteNode(ev, segments));
      else if (ev.kind === "photo") {
        const ph = maps.photoByFile.get(ev.file);
        if (ph) card.append(buildPhotoEvidenceNode(ph.url, ev.note || ph.file, ev.box));
      }
    }
    dom.flagsList.append(card);
  }
}

function closeMobileDetail() {
  state.mobileDetailOpen = false;
  dom.detailPanel.classList.remove("mobile-open");
  dom.detailPanel.classList.add("mobile-closed");
  dom.detailBackdrop.classList.add("hidden");
}

function selectItem(itemId, openMobile = false) {
  state.selectedItemId = itemId;
  state.formDirty = false;
  if (openMobile) state.mobileDetailOpen = true;
  if (state.activeTab === "proof") setActiveTab("checklist");
  renderAll(true);
}

function renderDetail(data, maps) {
  dom.detailPanel.classList.toggle("mobile-open", state.mobileDetailOpen);
  dom.detailPanel.classList.toggle("mobile-closed", !state.mobileDetailOpen);
  dom.detailBackdrop.classList.toggle("hidden", !state.mobileDetailOpen);
  dom.detailContent.replaceChildren();

  const item = state.selectedItemId ? maps.itemById.get(state.selectedItemId) : null;
  if (!item) {
    dom.detailContent.className = "empty-state";
    dom.detailContent.textContent = "Tap any checklist item or blocker to inspect evidence or edit its value.";
    return;
  }

  dom.detailContent.className = "";
  const res = maps.resultById.get(item.id);
  const status = res ? res.status : "missing";
  const segments = data.segments || [];

  dom.detailContent.append(
    el("div", { className: "detail-header" }, el("h3", { className: "detail-title", text: item.title }), el("button", { type: "button", className: "btn btn-sm", text: "Close", onClick: closeMobileDetail })),
    el("div", { className: "item-badges" }, el("span", { className: `chip chip-${status}`, text: statusLabel(status) }), res && typeof res.confidence === "number" && res.confidence > 0 ? el("span", { className: "chip chip-conf", text: `Confidence ${Math.round(res.confidence * 100)}%` }) : null)
  );

  if (item.description) dom.detailContent.append(el("p", { className: "detail-desc", text: item.description }));
  if (res && res.note) dom.detailContent.append(el("div", { className: "detail-note", text: res.note }));

  const quotes = (res && res.evidence || []).filter((e) => e.kind === "quote");
  if (quotes.length > 0) {
    dom.detailContent.append(el("div", { className: "sub-heading", text: "Transcript evidence" }));
    for (const q of quotes) dom.detailContent.append(buildQuoteNode(q, segments));
  }

  const photoEvs = (res && res.evidence || []).filter((e) => e.kind === "photo");
  const attachedImages = (res && res.images) || [];
  if (photoEvs.length > 0 || attachedImages.length > 0) {
    dom.detailContent.append(el("div", { className: "sub-heading", text: "Photo evidence" }));
    const shown = new Set();
    for (const ev of photoEvs) {
      const ph = maps.photoByFile.get(ev.file);
      if (ph) { shown.add(ph.file); dom.detailContent.append(buildPhotoEvidenceNode(ph.url, ev.note || ph.file, ev.box)); }
    }
    const partMap = new Map((item.parts || []).map((p) => [p.id, p.text]));
    for (const img of attachedImages) {
      if (shown.has(img.file)) continue;
      const ph = maps.photoByFile.get(img.file);
      if (ph) dom.detailContent.append(buildPhotoEvidenceNode(ph.url, partMap.get(img.partId) || ph.file, null));
    }
  }

  const form = el("form", { className: "edit-form" });
  form.append(el("div", { className: "sub-heading", text: "Edit or override" }));

  if (item.type === "Image") {
    const parts = (item.parts && item.parts.length > 0) ? item.parts : [{ id: "", text: item.title }];
    for (const part of parts) {
      const hasImg = attachedImages.some((im) => im.partId === part.id);
      form.append(el(
        "div",
        { className: "image-slot-row" },
        el("div", {}, el("div", { text: part.text || item.title }), el("div", { className: "item-value", text: hasImg ? "Photo attached" : "Missing photo" })),
        el("button", { type: "button", className: "btn btn-primary btn-sm", text: "Take photo", onClick: () => openQrDialog(item.id, part.id || null, part.text || item.title) })
      ));
    }
    form.append(el("div", { className: "form-actions" }, el("button", { type: "button", className: "btn", text: "Mark N/A", onClick: () => openNaDialog(item.id, item.title) })));
  } else if (item.type === "Radio" || item.type === "Checkbox") {
    const inputType = item.type === "Radio" ? "radio" : "checkbox";
    const selectedSet = new Set((res && res.partIds) || []);
    for (const part of item.parts || []) {
      const inp = el("input", { type: inputType, name: `part_${item.id}`, value: part.id, onChange: () => { state.formDirty = true; } });
      inp.checked = selectedSet.has(part.id);
      form.append(el("label", { className: "choice-label" }, inp, el("span", { text: part.text })));
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await submitOverride({ itemId: item.id, partIds: [...form.querySelectorAll("input:checked")].map((i) => i.value) });
    });
    form.append(el("div", { className: "form-actions" }, el("button", { type: "submit", className: "btn btn-primary", text: "Save & Clear" }), el("button", { type: "button", className: "btn", text: "N/A", onClick: () => openNaDialog(item.id, item.title) })));
  } else {
    const textarea = el("textarea", { className: "text-input", rows: "3", placeholder: "Enter answer...", onInput: () => { state.formDirty = true; } });
    textarea.value = (res && res.text) || "";
    form.append(textarea);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      await submitOverride({ itemId: item.id, text: textarea.value.trim() });
    });
    form.append(el("div", { className: "form-actions" }, el("button", { type: "submit", className: "btn btn-primary", text: "Save & Clear" }), el("button", { type: "button", className: "btn", text: "N/A", onClick: () => openNaDialog(item.id, item.title) })));
  }

  dom.detailContent.append(form);
}

function renderAll(forceDetail = false) {
  if (!state.data) return;
  const maps = getMaps(state.data);
  renderProgress(state.data.progress, state.data.running);
  renderGateAndBadges(state.data, maps);
  renderBlockers(state.data, maps);
  renderChecklist(state.data, maps);
  renderFlags(state.data, maps);
  if (forceDetail || !state.formDirty) renderDetail(state.data, maps);
}

async function fetchVisits() {
  try {
    const res = await fetch("/api/visits", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    state.visits = body.visits || [];
    renderVisitsList();
  } catch { /* ignore */ }
}

async function openClientVisit(id) {
  try {
    const res = await fetch("/api/visits/select", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id })
    });
    if (!res.ok) return;
    const body = await res.json();
    if (body.visits) state.visits = body.visits.visits || [];
    if (body.state) {
      state.data = body.state;
      state.selectedItemId = null;
      state.initializedAccordions = false;
      state.openAccordions.clear();
      setActiveTab("gate");
      setScreen("visit");
      renderAll(true);
    }
  } catch {
    showToast("Could not open visit");
  }
}

async function fetchState() {
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) return;
    state.data = await res.json();
    renderAll(false);
  } catch { /* ignore */ }
}

async function submitOverride(payload) {
  try {
    const res = await fetch("/api/override", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(body.error || "Could not save"); return; }
    state.formDirty = false;
    closeMobileDetail();
    showToast("Saved");
    await fetchState();
    renderAll(true);
  } catch {
    showToast("Network error while saving");
  }
}

async function runAnalyze(forceDemo = false) {
  if (state.analyzing) return;
  state.analyzing = true;
  state.analyzeStartMs = Date.now();
  setScreen("visit");
  setActiveTab("gate");
  renderProgress({ photosDone: 0, photosTotal: 0, transcriptDone: false }, true);

  try {
    const useDemo = forceDemo || !state.hasCustomUpload;
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ demo: useDemo })
    });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({}));
      showToast(err.error || "Analysis failed to start");
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        try {
          const msg = JSON.parse(line.slice(5).trim());
          if (msg.error) showToast(msg.error);
          if (msg.progress) renderProgress(msg.progress, !msg.done);
        } catch { /* ignore */ }
      }
    }
    showToast("Analysis complete");
  } catch {
    showToast("Analysis connection error");
  } finally {
    state.analyzing = false;
    renderProgress(null, false);
    await fetchState();
    await fetchVisits();
    renderAll(true);
  }
}

async function uploadTranscript(file) {
  try {
    const text = await file.text();
    const res = await fetch("/api/transcript", { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(body.error || "Transcript upload failed"); return; }
    state.hasCustomUpload = true;
    showToast("Transcript uploaded");
    await fetchState();
  } catch { showToast("Could not upload transcript"); }
}

async function uploadPhotos(files) {
  let uploaded = 0;
  for (const file of files) {
    try {
      const res = await fetch("/api/photos", {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", "x-filename": file.name },
        body: file
      });
      if (res.ok) uploaded++;
    } catch { /* ignore */ }
  }
  if (uploaded > 0) {
    state.hasCustomUpload = true;
    showToast(`Uploaded ${uploaded} photo${uploaded === 1 ? "" : "s"}`);
    await fetchState();
  }
}

function downscaleToJpeg(file, maxDim = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("JPEG failed"))), "image/jpeg", 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read image")); };
    img.src = url;
  });
}

async function snapLivePhoto(file) {
  if (!file) return;
  showToast("Analyzing snapped photo...");
  try {
    const jpeg = await downscaleToJpeg(file, 1600);
    const res = await fetch("/api/photo-live", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(body.error || "Could not analyze photo"); return; }
    state.hasCustomUpload = true;
    if (body.state) { state.data = body.state; renderAll(true); } else { await fetchState(); }
    showToast(body.usable ? `Photo saved (${body.slotsMatched || 0} slot matched)` : `Photo flagged: ${(body.issues || ["unclear"]).join(", ")}`);
  } catch { showToast("Error capturing photo"); }
}

async function openQrDialog(itemId, partId, title) {
  dom.qrTitle.textContent = title ? `Photo: ${title}` : "Take photo";
  dom.qrBody.replaceChildren(el("div", { className: "empty-state", text: "Generating capture link..." }));
  dom.qrUploadStatus.classList.add("hidden");
  dom.qrFallbackInput.value = "";
  state.activeCaptureToken = null;
  dom.qrDialog.showModal();
  try {
    const qs = new URLSearchParams({ itemId });
    if (partId) qs.set("partId", partId);
    const res = await fetch(`/api/capture-link?${qs.toString()}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      dom.qrBody.replaceChildren(el("div", { className: "empty-state", text: data.error || "Could not create capture link" }));
      return;
    }
    try { state.activeCaptureToken = new URL(data.url, location.origin).searchParams.get("token"); } catch { state.activeCaptureToken = null; }
    dom.qrBody.replaceChildren(data.qr ? el("img", { src: data.qr, alt: "Capture QR code" }) : null, el("a", { href: data.url, target: "_blank", rel: "noopener noreferrer", className: "qr-url", text: data.url }));
  } catch {
    dom.qrBody.replaceChildren(el("div", { className: "empty-state", text: "Network error creating capture link" }));
  }
}

function openNaDialog(itemId, title) {
  state.naItemId = itemId;
  dom.naTitle.textContent = title ? `Not applicable: ${title}` : "Mark not applicable";
  dom.naReasonInput.value = "";
  dom.naDialog.showModal();
  dom.naReasonInput.focus();
}

function encodeWav16k(chunks, inputSampleRate) {
  let totalLen = 0;
  for (const c of chunks) totalLen += c.length;
  const merged = new Float32Array(totalLen);
  let offset = 0;
  for (const c of chunks) { merged.set(c, offset); offset += c.length; }
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const outLen = Math.max(1, Math.floor(merged.length / ratio));
  const buf = new ArrayBuffer(44 + outLen * 2);
  const view = new DataView(buf);
  const writeStr = (pos, s) => { for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF"); view.setUint32(4, 36 + outLen * 2, true); writeStr(8, "WAVE"); writeStr(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true); view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); writeStr(36, "data"); view.setUint32(40, outLen * 2, true);
  for (let i = 0; i < outLen; i++) {
    const sample = Math.max(-1, Math.min(1, merged[Math.floor(i * ratio)] || 0));
    view.setInt16(44 + i * 2, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

let recorderState = null;

async function speakBlockers() {
  dom.speakBlockersBtn.disabled = true;
  showToast("Speaking blockers...");
  try {
    const res = await fetch("/api/voice/speak-blockers", { method: "POST" });
    if (!res.ok) { const err = await res.json().catch(() => ({})); showToast(err.error || "Could not speak blockers"); return; }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
  } catch { showToast("Voice playback failed"); }
  finally { dom.speakBlockersBtn.disabled = false; }
}

async function toggleVoiceNote() {
  if (recorderState) {
    const rec = recorderState;
    recorderState = null;
    dom.voiceNoteBtn.classList.remove("recording");
    rec.processor.disconnect();
    rec.source.disconnect();
    rec.stream.getTracks().forEach((t) => t.stop());
    const sampleRate = rec.ctx.sampleRate;
    await rec.ctx.close().catch(() => {});
    dom.voiceNoteBtn.disabled = true;
    showToast("Transcribing voice note...");
    try {
      const wav = encodeWav16k(rec.chunks, sampleRate);
      const res = await fetch("/api/voice/note", { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) showToast(body.error || "Voice note failed");
      else {
        showToast(`Voice note: "${String(body.text || "").slice(0, 60)}"`);
        if (body.state) { state.data = body.state; renderAll(true); } else { await fetchState(); }
      }
    } catch { showToast("Network error sending voice note"); }
    finally { dom.voiceNoteBtn.disabled = false; }
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    processor.onaudioprocess = (ev) => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(ctx.destination);
    recorderState = { stream, ctx, source, processor, chunks };
    dom.voiceNoteBtn.classList.add("recording");
    showToast("Recording... tap Mic again to stop & apply");
  } catch { showToast("Microphone access denied"); }
}

async function loadProofBoard() {
  try {
    const res = await fetch("/api/proof-board", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    const visits = data.visits || [];
    dom.proofBoardCount.textContent = String(visits.length);
    setBadge(dom.badgeProofDesktop, dom.badgeProofMobile, String(visits.length), null);
    dom.proofBoardRoot.replaceChildren();
    if (visits.length === 0) {
      dom.proofBoardRoot.className = "empty-state";
      dom.proofBoardRoot.textContent = "Run eval/proof-board.ts to generate the 4-visit benchmark.";
      return;
    }
    dom.proofBoardRoot.className = "proof-grid";
    for (const v of visits) {
      const checksEl = el("div", { className: "proof-checks" });
      for (const c of v.checks || []) {
        checksEl.append(el("span", { className: `chip ${c.passed ? "chip-filled" : "chip-missing"}`, text: `${c.passed ? "PASS" : "MISS"}: ${c.name}` }));
      }
      const limitsEl = v.honestFailures && v.honestFailures.length > 0
        ? el("div", { className: "proof-limits", text: `Honest limits: ${v.honestFailures.join(" | ")}` })
        : el("div", { className: "proof-limits proof-clean", text: "No misses on this visit." });
      dom.proofBoardRoot.append(el(
        "div",
        { className: "proof-card" },
        el("div", { className: "proof-title", text: v.name }),
        el("div", { className: "proof-metrics", text: `Pipeline: ${v.pipelineChoiceScore} choices, ${v.pipelineTrapScore} traps (${v.pipelineSeconds}s, ${v.pipelineBlockers} blockers) | Plain prompt: ${v.baselineChoiceScore} choices (${v.baselineSeconds}s)` }),
        checksEl,
        limitsEl
      ));
    }
  } catch { /* ignore */ }
}

// Event Wiring
document.querySelectorAll(".tab-btn, .bottom-tab").forEach((btn) => {
  btn.addEventListener("click", () => setActiveTab(btn.dataset.tab));
});

dom.backToVisitsBtn.addEventListener("click", () => { closeMobileDetail(); setScreen("visits"); });
dom.visitsProofBtn.addEventListener("click", () => { setScreen("visit"); setActiveTab("proof"); });
dom.runSampleFromHomeBtn.addEventListener("click", () => { state.hasCustomUpload = false; runAnalyze(true); });
dom.newVisitBtn.addEventListener("click", () => {
  dom.clientNameInput.value = "";
  dom.clientSubtitleInput.value = "";
  dom.newVisitDialog.showModal();
  dom.clientNameInput.focus();
});
dom.newVisitCancelBtn.addEventListener("click", () => dom.newVisitDialog.close());
dom.newVisitForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const clientName = dom.clientNameInput.value.trim();
  const subtitle = dom.clientSubtitleInput.value.trim() || "Site visit";
  if (!clientName) return;
  dom.newVisitDialog.close();
  try {
    const res = await fetch("/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientName, subtitle })
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { showToast(body.error || "Could not create visit"); return; }
    if (body.visits) state.visits = body.visits.visits || [];
    if (body.state) {
      state.data = body.state;
      state.hasCustomUpload = true;
      state.selectedItemId = null;
      setActiveTab("gate");
      setScreen("visit");
      renderAll(true);
      showToast(`Started visit for ${clientName}`);
    }
  } catch { showToast("Network error creating visit"); }
});

dom.detailBackdrop.addEventListener("click", closeMobileDetail);
dom.uploadModalBtn.addEventListener("click", () => dom.uploadDialog.showModal());
dom.uploadCloseBtn.addEventListener("click", () => dom.uploadDialog.close());
dom.uploadAnalyzeBtn.addEventListener("click", () => { dom.uploadDialog.close(); runAnalyze(false); });
dom.analyzeBtn.addEventListener("click", () => runAnalyze(false));
dom.speakBlockersBtn.addEventListener("click", speakBlockers);
dom.voiceNoteBtn.addEventListener("click", toggleVoiceNote);

dom.liveSnapInput.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) await snapLivePhoto(file);
  e.target.value = "";
});

dom.transcriptInput.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (file) await uploadTranscript(file);
  e.target.value = "";
});

dom.photosInput.addEventListener("change", async (e) => {
  const files = e.target.files ? [...e.target.files] : [];
  if (files.length > 0) await uploadPhotos(files);
  e.target.value = "";
});

dom.qrCloseBtn.addEventListener("click", () => dom.qrDialog.close());
dom.qrFallbackInput.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file || !state.activeCaptureToken) return;
  dom.qrUploadStatus.classList.remove("hidden");
  dom.qrUploadStatus.textContent = "Checking photo...";
  try {
    const jpeg = await downscaleToJpeg(file, 1600);
    const res = await fetch(`/api/capture?token=${encodeURIComponent(state.activeCaptureToken)}`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: jpeg
    });
    const data = await res.json().catch(() => ({}));
    const accepted = res.ok && data.accepted !== false && data.ok !== false && !data.error;
    if (accepted) {
      dom.qrUploadStatus.textContent = "ACCEPTED! Photo added to visit.";
      showToast("Photo accepted");
      await fetchState();
      renderAll(true);
      setTimeout(() => dom.qrDialog.close(), 900);
    } else {
      dom.qrUploadStatus.textContent = `REFUSED: ${data.reason || data.error || "Photo did not meet requirements"}`;
    }
  } catch { dom.qrUploadStatus.textContent = "Upload failed. Please try again."; }
  finally { e.target.value = ""; }
});

dom.naCancelBtn.addEventListener("click", () => dom.naDialog.close());
dom.naForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const reason = dom.naReasonInput.value.trim();
  if (!reason || !state.naItemId) return;
  dom.naDialog.close();
  await submitOverride({ itemId: state.naItemId, notApplicableReason: reason });
});

setScreen("visits");
fetchVisits();
fetchState();
loadProofBoard();
setInterval(() => {
  if (state.screen === "visit") fetchState();
  else fetchVisits();
}, 3500);
