const params = new URLSearchParams(location.search);
const token = params.get("token") || "";

const dom = {
  visitMeta: document.getElementById("visitMeta"),
  progressStrip: document.getElementById("progressStrip"),
  stepHeading: document.getElementById("stepHeading"),
  progressPill: document.getElementById("progressPill"),
  progressFill: document.getElementById("progressFill"),
  slotCard: document.getElementById("slotCard"),
  slotEyebrow: document.getElementById("slotEyebrow"),
  slotTitle: document.getElementById("slotTitle"),
  slotDesc: document.getElementById("slotDesc"),
  dockWrap: document.getElementById("dockWrap"),
  cameraCta: document.getElementById("cameraCta"),
  cameraCtaText: document.getElementById("cameraCtaText"),
  cameraInput: document.getElementById("cameraInput"),
  galleryCta: document.getElementById("galleryCta"),
  galleryInput: document.getElementById("galleryInput"),
  skipBtn: document.getElementById("skipBtn"),
  reloadBtn: document.getElementById("reloadBtn"),
  previewWrap: document.getElementById("previewWrap"),
  previewImg: document.getElementById("previewImg"),
  statusMsg: document.getElementById("statusMsg"),
  resultBox: document.getElementById("resultBox"),
  resultHeading: document.getElementById("resultHeading"),
  resultReason: document.getElementById("resultReason"),
};

let previewUrl = null;
let mode = "slot";
let pendingSlots = [];
let currentIndex = 0;
let initialTotal = 0;
let completedCount = 0;

function currentSlot() {
  if (pendingSlots.length === 0) return null;
  if (currentIndex >= pendingSlots.length) currentIndex = 0;
  return pendingSlots[currentIndex];
}

function renderCurrentStep() {
  const slot = currentSlot();
  const total = Math.max(initialTotal, completedCount + pendingSlots.length);
  const pct = total > 0 ? Math.min(100, Math.round((completedCount / total) * 100)) : 100;

  if (!slot) {
    dom.progressStrip.classList.add("complete");
    dom.stepHeading.textContent = "All photos complete";
    dom.progressPill.textContent = "100%";
    dom.progressFill.style.width = "100%";

    dom.slotCard.classList.add("complete");
    dom.slotEyebrow.textContent = "Done";
    dom.slotTitle.textContent = "Thank you! Everything is verified.";
    dom.slotDesc.textContent =
      "Every required photo has been checked and sent to your consultant. You can safely close this page.";
    dom.dockWrap.classList.add("hidden");
    return;
  }

  dom.progressStrip.classList.remove("complete");
  dom.slotCard.classList.remove("complete");
  dom.dockWrap.classList.remove("hidden");

  const stepNum = Math.min(total, completedCount + 1);
  dom.stepHeading.textContent =
    total > 1 ? `Photo ${stepNum} of ${total}` : "1 required photo";
  dom.progressPill.textContent = `${pct}%`;
  dom.progressFill.style.width = `${Math.max(8, pct)}%`;

  const label = slot.partTitle ? `${slot.itemTitle}: ${slot.partTitle}` : slot.itemTitle;
  dom.slotEyebrow.textContent = total > 1 ? `Remaining: ${pendingSlots.length}` : "Required photo";
  dom.slotTitle.textContent = label || "Take required photo";
  dom.slotDesc.textContent =
    slot.description || "Make sure the full subject is clearly visible, well lit, and in focus.";
  dom.cameraCtaText.textContent = "Take Photo";
  dom.skipBtn.classList.toggle("hidden", pendingSlots.length <= 1);
}

function showResult(accepted, reason, acceptedLabel) {
  dom.statusMsg.classList.add("hidden");
  dom.resultBox.classList.remove("hidden", "accepted", "refused");
  dom.resultBox.classList.add(accepted ? "accepted" : "refused");
  dom.resultHeading.textContent = accepted
    ? acceptedLabel
      ? `Accepted: ${acceptedLabel}`
      : "Photo accepted"
    : "Please retake";
  dom.resultReason.textContent =
    reason ||
    (accepted
      ? "Photo verified and added to the visit."
      : "Photo did not meet requirements. Please retake it clearly.");
  dom.cameraCtaText.textContent = accepted ? "Take Next Photo" : "Retake Photo";
}

function downscaleToJpeg(file, maxDim = 1600) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Could not encode JPEG"));
        },
        "image/jpeg",
        0.85
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not load image"));
    };
    img.src = url;
  });
}

async function loadSlotInfo() {
  if (!token) {
    dom.stepHeading.textContent = "Link unavailable";
    dom.slotTitle.textContent = "Invalid capture link";
    dom.slotDesc.textContent = "Missing token. Please open the link from your consultant again.";
    dom.dockWrap.classList.add("hidden");
    return;
  }
  try {
    const res = await fetch(`/api/capture-info?token=${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      dom.stepHeading.textContent = "Link unavailable";
      dom.slotTitle.textContent = "Link expired or invalid";
      dom.slotDesc.textContent = data.error || "Please ask your consultant for a fresh link.";
      dom.dockWrap.classList.add("hidden");
      return;
    }
    if (data.visitName) {
      dom.visitMeta.textContent = `${data.visitName} · Guided Photos`;
    }
    mode = data.mode || "slot";
    pendingSlots = Array.isArray(data.pendingSlots) ? data.pendingSlots : [];
    initialTotal = pendingSlots.length;
    currentIndex = 0;
    completedCount = 0;
    dom.reloadBtn.classList.add("hidden");
    renderCurrentStep();
  } catch {
    dom.stepHeading.textContent = "Connection error";
    dom.slotTitle.textContent = "Could not load photo guide";
    dom.slotDesc.textContent = "Check your internet connection and tap Retry.";
    dom.dockWrap.classList.add("hidden");
    dom.reloadBtn.classList.remove("hidden");
  }
}

dom.reloadBtn.addEventListener("click", () => {
  dom.reloadBtn.classList.add("hidden");
  dom.slotTitle.textContent = "Loading photo checklist...";
  dom.slotDesc.textContent = "";
  loadSlotInfo();
});

dom.skipBtn.addEventListener("click", () => {
  if (pendingSlots.length <= 1) return;
  currentIndex = (currentIndex + 1) % pendingSlots.length;
  dom.resultBox.classList.add("hidden");
  dom.previewWrap.classList.add("hidden");
  renderCurrentStep();
});

async function handleSelectedFile(file, inputEl) {
  const slot = currentSlot();
  if (!file || !token || !slot) return;

  dom.resultBox.classList.add("hidden");
  dom.statusMsg.classList.remove("hidden");
  dom.statusMsg.textContent = "Checking photo quality...";
  dom.cameraInput.disabled = true;
  dom.galleryInput.disabled = true;
  dom.skipBtn.disabled = true;
  dom.cameraCta.classList.add("disabled");
  dom.galleryCta.classList.add("disabled");

  try {
    const jpegBlob = await downscaleToJpeg(file, 1600);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(jpegBlob);
    dom.previewImg.src = previewUrl;
    dom.previewWrap.classList.remove("hidden");

    const qs = new URLSearchParams({ token });
    if (mode === "visit") {
      qs.set("itemId", slot.itemId);
      if (slot.partId) qs.set("partId", slot.partId);
    }

    const res = await fetch(`/api/capture?${qs.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: jpegBlob,
    });
    const data = await res.json().catch(() => ({}));
    const accepted = res.ok && data.accepted !== false && data.ok !== false && !data.error;
    const reason = data.reason || data.error || data.message || "";

    if (accepted) {
      const acceptedLabel = slot.partTitle || slot.itemTitle || "";
      completedCount++;
      if (Array.isArray(data.pendingSlots)) {
        pendingSlots = data.pendingSlots;
      } else {
        pendingSlots = pendingSlots.filter((s) => !(s.itemId === slot.itemId && s.partId === slot.partId));
      }
      currentIndex = 0;
      if (pendingSlots.length > 0) {
        dom.previewWrap.classList.add("hidden");
      }
      renderCurrentStep();
      showResult(true, reason, acceptedLabel);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      showResult(false, reason);
    }
  } catch (err) {
    showResult(false, err && err.message ? err.message : "Upload failed. Please try again.");
  } finally {
    dom.cameraInput.disabled = false;
    dom.galleryInput.disabled = false;
    dom.skipBtn.disabled = false;
    dom.cameraCta.classList.remove("disabled");
    dom.galleryCta.classList.remove("disabled");
    if (inputEl) inputEl.value = "";
  }
}

dom.cameraInput.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  void handleSelectedFile(file, e.target);
});

dom.galleryInput.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  void handleSelectedFile(file, e.target);
});

loadSlotInfo();
