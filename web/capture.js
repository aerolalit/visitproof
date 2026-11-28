const params = new URLSearchParams(location.search);
const token = params.get("token") || "";

const dom = {
  slotTitle: document.getElementById("slotTitle"),
  slotDesc: document.getElementById("slotDesc"),
  cameraCta: document.getElementById("cameraCta"),
  cameraCtaText: document.getElementById("cameraCtaText"),
  cameraInput: document.getElementById("cameraInput"),
  previewImg: document.getElementById("previewImg"),
  statusMsg: document.getElementById("statusMsg"),
  resultBox: document.getElementById("resultBox"),
  resultHeading: document.getElementById("resultHeading"),
  resultReason: document.getElementById("resultReason"),
  retryBtn: document.getElementById("retryBtn")
};

let previewUrl = null;

function showResult(accepted, reason) {
  dom.statusMsg.classList.add("hidden");
  dom.resultBox.classList.remove("hidden", "accepted", "refused");
  dom.resultBox.classList.add(accepted ? "accepted" : "refused");
  dom.resultHeading.textContent = accepted ? "ACCEPTED" : "REFUSED";
  dom.resultReason.textContent = reason || (accepted ? "Photo verified and added to the visit." : "Photo did not meet requirements.");
  dom.retryBtn.textContent = accepted ? "Take another photo" : "Retry photo";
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
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not encode JPEG"));
      }, "image/jpeg", 0.85);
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
    dom.slotTitle.textContent = "Invalid capture link";
    dom.slotDesc.textContent = "Missing token. Please scan the QR code again.";
    dom.cameraCta.classList.add("hidden");
    return;
  }
  try {
    const res = await fetch(`/api/capture-info?token=${encodeURIComponent(token)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      dom.slotTitle.textContent = "Link unavailable";
      dom.slotDesc.textContent = data.error || "This capture link has expired or is invalid.";
      dom.cameraCta.classList.add("hidden");
      return;
    }
    dom.slotTitle.textContent = data.title || data.partTitle || data.itemTitle || "Take required photo";
    dom.slotDesc.textContent = data.description || data.instructions || "Make sure the subject is clearly visible and in focus.";
  } catch {
    dom.slotTitle.textContent = "Connection error";
    dom.slotDesc.textContent = "Could not load photo instructions. Check your connection.";
  }
}

dom.cameraInput.addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file || !token) return;

  dom.resultBox.classList.add("hidden");
  dom.statusMsg.classList.remove("hidden");
  dom.statusMsg.textContent = "Preparing and checking photo...";
  dom.cameraInput.disabled = true;

  try {
    const jpegBlob = await downscaleToJpeg(file, 1600);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(jpegBlob);
    dom.previewImg.src = previewUrl;
    dom.previewImg.classList.remove("hidden");

    const res = await fetch(`/api/capture?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "image/jpeg" },
      body: jpegBlob
    });
    const data = await res.json().catch(() => ({}));
    const accepted = res.ok && data.accepted !== false && data.ok !== false && !data.error;
    const reason = data.reason || data.error || data.message || "";
    showResult(accepted, reason);
  } catch (err) {
    showResult(false, err && err.message ? err.message : "Upload failed. Please try again.");
  } finally {
    dom.cameraInput.disabled = false;
    e.target.value = "";
  }
});

dom.retryBtn.addEventListener("click", () => {
  dom.resultBox.classList.add("hidden");
  dom.cameraInput.click();
});

loadSlotInfo();
