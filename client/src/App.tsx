import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  AudioLines,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Flag,
  Home,
  Images,
  Link2,
  Mic,
  Paperclip,
  Phone,
  PhoneOff,
  Play,
  Plus,
  RotateCcw,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { downscaleToJpeg, encodeWav16k } from "./lib/media.ts";
import { downsampleToPcm24k, PcmStreamPlayer, voiceWsUrl } from "./lib/voice-stream.ts";

type Evidence =
  | { kind: "quote"; segmentIndex: number; timeSeconds: number; quote: string }
  | { kind: "photo"; file: string; note: string; box?: [number, number, number, number] };

type Part = { id: string; text: string; description?: string };
type FlatItem = {
  id: string;
  type: string;
  title: string;
  description: string;
  required: boolean;
  parts: Part[];
  blockIndex: number;
  blockName: string;
  segmentName: string;
};
type ItemResult = {
  itemId: string;
  status: "filled" | "missing" | "conflict" | "needs_human" | "not_applicable";
  partIds: string[];
  text: string;
  images: { partId: string; file: string }[];
  confidence: number;
  note: string;
  evidence: Evidence[];
};
type Blocker = {
  itemId: string;
  partId: string | null;
  owner: string;
  title: string;
  reason: string;
  kind: "photo" | "answer" | "conflict";
};
type FlagItem = { level: "high" | "medium" | "low"; text: string; itemIds: string[]; evidence: Evidence[] };
type PublicPhoto = { id: string; file: string; url: string; usable: boolean; issues: string[] };
type Segment = { timeSeconds: number; speaker: string; text: string };
type VisitMeta = { id: string; clientName: string; subtitle: string; createdAt: string };
type VisitListItem = VisitMeta & {
  blockersCount: number;
  readyCount: number;
  totalCount: number;
  photoCount: number;
  segmentCount: number;
  active: boolean;
};
type PublicState = {
  meetingName: string;
  activeVisit?: VisitMeta;
  items: FlatItem[];
  results: ItemResult[];
  flags: FlagItem[];
  blockers: Blocker[];
  photos: PublicPhoto[];
  segments: Segment[];
  running: boolean;
  progress: { photosDone: number; photosTotal: number; transcriptDone: boolean };
};
type ProofVisit = {
  id: string;
  name: string;
  pipelineSeconds: number;
  baselineSeconds: number;
  pipelineChoiceScore: string;
  baselineChoiceScore: string;
  pipelineTrapScore: string;
  baselineTrapScore: string;
  pipelineBlockers: number;
  checks: { name: string; passed: boolean; detail: string }[];
  honestFailures: string[];
};
type AnalyticsData = {
  configured: boolean;
  summary: {
    totalEvents: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    totalTokens: number;
    gateAccepted: number;
    gateRefused: number;
    voiceTurns: number;
  };
  byType: { eventType: string; count: number; avgMs: number }[];
  recent: {
    createdAt: string;
    clientName: string;
    eventType: string;
    status: string;
    latencyMs: number;
    detail: string;
  }[];
};

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function statusMeta(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    filled: { label: "Filled", cls: "bg-[#E9F9F0] text-[#118C53] border-[#B6EBD0]" },
    missing: { label: "Missing", cls: "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]" },
    conflict: { label: "Conflict", cls: "bg-[#FFF6E5] text-[#B86E00] border-[#FAD99E]" },
    needs_human: { label: "Review", cls: "bg-[#FFF6E5] text-[#B86E00] border-[#FAD99E]" },
    not_applicable: { label: "N/A", cls: "bg-[#F4F2EE] text-[#6B6760] border-[#E6E2DC]" },
  };
  return map[status] ?? map.missing;
}

function isVisitStarted(v: VisitListItem): boolean {
  return v.photoCount > 0 || v.segmentCount > 0 || v.readyCount > 0;
}

function summarizeValue(item: FlatItem, res?: ItemResult): string {
  if (!res) return "Not checked yet";
  if (res.status === "not_applicable") return res.note || "Not applicable";
  if (item.type === "Image") {
    const count = res.images.length;
    const total = item.parts.length;
    if (count === 0) return "No photos attached";
    return total > 0 ? `${count} of ${total} photo slot(s) filled` : `${count} photo(s) attached`;
  }
  if (res.partIds.length > 0) {
    const partMap = new Map(item.parts.map((p) => [p.id, p.text]));
    return res.partIds.map((id) => partMap.get(id) ?? id).join(", ");
  }
  return res.text || res.note || "No value yet";
}

function PhotoEvidenceCard({ url, caption, box }: { url: string; caption?: string; box?: [number, number, number, number] }) {
  const validBox = box && box.length === 4 && box[3] > box[1] && box[2] > box[0];
  return (
    <div className="rounded-2xl overflow-hidden border border-[#E4E4DF] bg-[#F6F6F4] mb-2.5">
      <div className="bg-[#1C1C1A] flex items-center justify-center w-full">
        <div className="relative inline-block max-w-full leading-none">
          <img src={url} alt={caption || "Visit photo"} loading="lazy" className="block max-w-full max-h-80 w-auto h-auto" />
          {validBox && (
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 w-full h-full pointer-events-none">
              <rect
                x={box[1]}
                y={box[0]}
                width={box[3] - box[1]}
                height={box[2] - box[0]}
                vectorEffect="non-scaling-stroke"
                fill="rgba(200, 55, 45, 0.16)"
                stroke="#C8372D"
                strokeWidth={3}
              />
            </svg>
          )}
        </div>
      </div>
      {caption && <div className="px-3 py-2 text-xs text-[#5C5C57]">{caption}</div>}
    </div>
  );
}

export default function App() {
  const [screen, setScreen] = useState<"visits" | "visit">("visits");
  const [activeTab, setActiveTab] = useState<"gate" | "checklist" | "flags" | "proof">("gate");
  const [visits, setVisits] = useState<VisitListItem[]>([]);
  const [visitsFilter, setVisitsFilter] = useState<"ALL" | "BLOCKED" | "SAFE">("ALL");
  const [data, setData] = useState<PublicState | null>(null);
  const [proofVisits, setProofVisits] = useState<ProofVisit[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);

  const [ownerFilter, setOwnerFilter] = useState("ALL");
  const [checklistFilter, setChecklistFilter] = useState<"ALL" | "ACTION" | "FILLED" | "NA">("ALL");
  const [openBlocks, setOpenBlocks] = useState<Record<string, boolean>>({});
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState("0.0");
  const [progress, setProgress] = useState({ photosDone: 0, photosTotal: 0, transcriptDone: false });
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);
  const [installPrompt, setInstallPrompt] = useState<{ prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> } | null>(null);
  const [iosHintDismissed, setIosHintDismissed] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [cameraFlash, setCameraFlash] = useState(false);

  // Modals
  const [newVisitOpen, setNewVisitOpen] = useState(false);
  const [newClientName, setNewClientName] = useState("");
  const [newClientSub, setNewClientSub] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [naModal, setNaModal] = useState<{ itemId: string; title: string } | null>(null);
  const [naReason, setNaReason] = useState("");
  const [qrModal, setQrModal] = useState<{
    title: string;
    subtitle?: string;
    mode: "slot" | "visit";
    itemId?: string;
    partId?: string | null;
    url?: string;
    qr?: string;
    token?: string;
    status?: string;
    loading?: boolean;
    copied?: boolean;
  } | null>(null);
  const [smsPhone, setSmsPhone] = useState("");
  const [smsSending, setSmsSending] = useState(false);
  const [twoFaOpen, setTwoFaOpen] = useState(false);
  const [twoFaPhone, setTwoFaPhone] = useState("");
  const [twoFaReqId, setTwoFaReqId] = useState<string | null>(null);
  const [twoFaSentTo, setTwoFaSentTo] = useState<string | null>(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  const [twoFaVerified, setTwoFaVerified] = useState(false);
  const [twoFaResult, setTwoFaResult] = useState<{ ok: boolean; msg: string } | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState<"photos" | "transcript" | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<PublicPhoto | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askRecording, setAskRecording] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [askPendingQuestion, setAskPendingQuestion] = useState<string | null>(null);
  const [askInput, setAskInput] = useState("");
  const [askHistory, setAskHistory] = useState<{ id: string; question: string; answer: string; updatedCount?: number; audioBase64?: string | null }[]>([]);
  const [callMode, setCallMode] = useState(false);
  const [callState, setCallState] = useState<"connecting" | "listening" | "thinking" | "speaking">("connecting");
  const [callLiveText, setCallLiveText] = useState("");
  const [recentVoiceTurns, setRecentVoiceTurns] = useState<{
    turns: { speaker: string; text: string }[];
    deltaReady: number;
  } | null>(null);
  const prevBlockersCountRef = useRef<number | null>(null);
  const askScrollRef = useRef<HTMLDivElement | null>(null);
  const pcmPlayerRef = useRef<PcmStreamPlayer | null>(null);
  const callSessionRef = useRef<{
    ws: WebSocket;
    stream: MediaStream;
    ctx: AudioContext;
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    gain: GainNode;
  } | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [burstShots, setBurstShots] = useState<{ id: string; preview: string; status: "uploading" | "ok" | "flagged"; note?: string }[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const cameraOpenRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  // Detail form state
  const [editPartIds, setEditPartIds] = useState<string[]>([]);
  const [editText, setEditText] = useState("");

  const lastStateJson = useRef("");
  const lastVisitsJson = useRef("");
  const toastTimer = useRef<number | null>(null);
  const recorderRef = useRef<{
    ws: WebSocket | null;
    stream: MediaStream;
    ctx: AudioContext;
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    gain: GainNode;
    chunks: Float32Array[];
  } | null>(null);
  const askRecorderRef = useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    source: MediaStreamAudioSourceNode;
    processor: ScriptProcessorNode;
    gain: GainNode;
    chunks: Float32Array[];
  } | null>(null);

  const showToast = useCallback((msg: string, tone?: "ok" | "warn") => {
    const inferred: "ok" | "warn" =
      tone ??
      (/fail|error|denied|could not|add photos|cancelled|not supported|expired/i.test(msg) ? "warn" : "ok");
    setToast({ msg, tone: inferred });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const isIosInstallHint = useMemo(() => {
    if (typeof navigator === "undefined" || typeof window === "undefined") return false;
    const ua = navigator.userAgent || "";
    const isIos = /iPad|iPhone|iPod/.test(ua);
    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone);
    return isIos && !isStandalone;
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as unknown as { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> });
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      showToast("VisitProof installed", "ok");
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [showToast]);

  const triggerInstallPwa = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice?.outcome === "accepted") {
        setInstallPrompt(null);
      }
    } catch { /* ignore */ }
  };

  const fetchVisits = useCallback(async () => {
    try {
      const res = await fetch("/api/visits", { cache: "no-store" });
      if (!res.ok) return;
      const text = await res.text();
      if (text !== lastVisitsJson.current) {
        lastVisitsJson.current = text;
        const body = JSON.parse(text);
        setVisits(body.visits || []);
      }
    } catch { /* ignore */ }
  }, []);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      if (!res.ok) return;
      const text = await res.text();
      if (text !== lastStateJson.current) {
        lastStateJson.current = text;
        setData(JSON.parse(text));
      }
    } catch { /* ignore */ }
  }, []);

  const fetchAnalytics = useCallback(async () => {
    try {
      const res = await fetch("/api/analytics", { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as AnalyticsData;
      setAnalytics(body);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (screen === "visit" && activeTab === "proof") {
      void fetchAnalytics();
    }
  }, [screen, activeTab, fetchAnalytics]);

  useEffect(() => {
    fetchVisits();
    fetchState();
    fetch("/api/proof-board", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => b && setProofVisits(b.visits || []))
      .catch(() => {});

    const id = window.setInterval(() => {
      if (screen === "visit") fetchState();
      else fetchVisits();
    }, 3500);
    return () => window.clearInterval(id);
  }, [screen, fetchState, fetchVisits]);

  useEffect(() => {
    if (!analyzing) return;
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(((Date.now() - start) / 1000).toFixed(1));
    }, 100);
    return () => window.clearInterval(id);
  }, [analyzing]);

  useEffect(() => {
    if (!recording) {
      setRecordSeconds(0);
      return;
    }
    const start = Date.now();
    const id = window.setInterval(() => {
      setRecordSeconds(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [recording]);

  const maps = useMemo(() => {
    const itemById = new Map((data?.items ?? []).map((it) => [it.id, it]));
    const resultById = new Map((data?.results ?? []).map((r) => [r.itemId, r]));
    const photoByFile = new Map((data?.photos ?? []).map((p) => [p.file, p]));
    return { itemById, resultById, photoByFile };
  }, [data]);

  const metrics = useMemo(() => {
    const items = (data?.items ?? []).filter((it) => it.type !== "Title" && it.type !== "Description" && it.type !== "Signature");
    let ready = 0;
    for (const it of items) {
      const st = maps.resultById.get(it.id)?.status ?? "missing";
      if (st === "filled" || st === "not_applicable") ready++;
    }
    const pct = items.length > 0 ? Math.round((ready / items.length) * 100) : 0;
    return { ready, total: items.length, pct };
  }, [data, maps]);

  const selectedItem = selectedItemId ? maps.itemById.get(selectedItemId) ?? null : null;
  const selectedResult = selectedItemId ? maps.resultById.get(selectedItemId) : undefined;

  const openDetail = useCallback(
    (itemId: string) => {
      setSelectedItemId(itemId);
      const res = maps.resultById.get(itemId);
      setEditPartIds(res?.partIds ?? []);
      setEditText(res?.text ?? "");
      setSheetOpen(true);
      if (activeTab === "proof") setActiveTab("checklist");
    },
    [maps, activeTab]
  );

  const resetVisitViewState = useCallback(() => {
    setOwnerFilter("ALL");
    setChecklistFilter("ALL");
    setOpenBlocks({});
    setSourcesOpen(null);
    setLightboxPhoto(null);
    setAskOpen(false);
    setAskHistory([]);
    setRecentVoiceTurns(null);
    setTwoFaOpen(false);
    setTwoFaReqId(null);
    setTwoFaCode("");
    setTwoFaVerified(false);
    setTwoFaResult(null);
    prevBlockersCountRef.current = null;
    setSelectedItemId(null);
    setSheetOpen(false);
    setActiveTab("gate");
  }, []);

  const openClientVisit = async (id: string) => {
    try {
      const res = await fetch("/api/visits/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) return;
      const body = await res.json();
      if (body.visits) setVisits(body.visits.visits || []);
      if (body.state) {
        lastStateJson.current = JSON.stringify(body.state);
        setData(body.state);
      }
      resetVisitViewState();
      setScreen("visit");
    } catch {
      showToast("Could not open visit");
    }
  };

  const createVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientName.trim()) return;
    setNewVisitOpen(false);
    try {
      const res = await fetch("/api/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientName: newClientName.trim(), subtitle: newClientSub.trim() || "Site visit" }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body.error || "Could not create visit");
        return;
      }
      if (body.visits) setVisits(body.visits.visits || []);
      if (body.state) {
        lastStateJson.current = JSON.stringify(body.state);
        setData(body.state);
      }
      setNewClientName("");
      setNewClientSub("");
      resetVisitViewState();
      setScreen("visit");
      showToast(`Started visit for ${body.visit?.clientName || "client"}`);
    } catch {
      showToast("Network error creating visit");
    }
  };

  const clearAnalysis = async () => {
    if (analyzing) return;
    try {
      const res = await fetch("/api/analysis/clear", { method: "POST" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || "Could not clear analysis");
        return;
      }
      const out = (await res.json()) as { visits?: { visits: VisitListItem[] }; state: PublicState };
      setData(out.state);
      if (out.visits?.visits) setVisits(out.visits.visits);
      setSelectedItemId(null);
      showToast("Analysis cleared. Tap Check Visit to run Gemini live.");
    } catch {
      showToast("Could not clear analysis");
    }
  };

  const runAnalyze = async (forceDemo = false) => {
    if (analyzing) return;
    if (!forceDemo && (data?.photos.length ?? 0) === 0 && (data?.segments.length ?? 0) === 0) {
      showToast("Add photos or a voice note first");
      return;
    }
    setAnalyzing(true);
    setElapsedSec("0.0");
    setProgress({ photosDone: 0, photosTotal: 0, transcriptDone: false });
    setScreen("visit");
    setActiveTab("gate");

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ demo: forceDemo }),
      });
      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || "Analysis failed");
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
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith("data:")) continue;
          try {
            const msg = JSON.parse(t.slice(5).trim());
            if (msg.error) showToast(msg.error);
            if (msg.progress) setProgress(msg.progress);
          } catch { /* ignore */ }
        }
      }
      showToast("Analysis complete");
    } catch {
      showToast("Connection error during analysis");
    } finally {
      setAnalyzing(false);
      await fetchState();
      await fetchVisits();
    }
  };

  const submitOverride = async (payload: { itemId: string; partIds?: string[]; text?: string; notApplicableReason?: string }) => {
    try {
      const res = await fetch("/api/override", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body.error || "Could not save");
        return;
      }
      lastStateJson.current = JSON.stringify(body);
      setData(body);
      setSheetOpen(false);
      showToast("Saved");
      fetchVisits();
    } catch {
      showToast("Network error while saving");
    }
  };

  const stopCamera = useCallback(() => {
    cameraOpenRef.current = false;
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    setBurstShots((prev) => {
      for (const s of prev) {
        if (s.preview.startsWith("blob:")) URL.revokeObjectURL(s.preview);
      }
      return [];
    });
    setCameraOpen(false);
    setCameraError(null);
  }, []);

  const openMultiCamera = async () => {
    setBurstShots([]);
    setCameraError(null);
    cameraOpenRef.current = true;
    setCameraOpen(true);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Live camera preview is not supported in this browser. Use the camera or gallery buttons below.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false,
      });
      if (!cameraOpenRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      camStreamRef.current = stream;
      window.setTimeout(() => {
        if (videoRef.current && cameraOpenRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setCameraError("Camera preview unavailable here. Use the camera or gallery buttons below.");
    }
  };

  const uploadSingleLiveBlob = async (blob: Blob, previewUrl: string) => {
    const shotId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setBurstShots((prev) => [{ id: shotId, preview: previewUrl, status: "uploading" }, ...prev]);
    try {
      const res = await fetch("/api/photo-live", {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: blob,
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setBurstShots((prev) => prev.map((s) => (s.id === shotId ? { ...s, status: "flagged", note: body.error || "Failed" } : s)));
        return;
      }
      if (body.state) {
        lastStateJson.current = JSON.stringify(body.state);
        setData(body.state);
      }
      setBurstShots((prev) =>
        prev.map((s) =>
          s.id === shotId
            ? { ...s, status: body.usable ? "ok" : "flagged", note: body.usable ? `${body.slotsMatched || 0} slot` : (body.issues || ["Flagged"])[0] }
            : s
        )
      );
      fetchVisits();
    } catch {
      setBurstShots((prev) => prev.map((s) => (s.id === shotId ? { ...s, status: "flagged", note: "Error" } : s)));
    }
  };

  const captureVideoFrame = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    setCameraFlash(true);
    window.setTimeout(() => setCameraFlash(false), 120);
    try {
      navigator.vibrate?.(15);
    } catch { /* ignore */ }
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const previewUrl = canvas.toDataURL("image/jpeg", 0.5);
    canvas.toBlob((blob) => {
      if (blob) void uploadSingleLiveBlob(blob, previewUrl);
    }, "image/jpeg", 0.85);
  };

  const snapMultipleFiles = async (files: File[]) => {
    const queue = [...files];
    const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
      while (queue.length > 0) {
        const file = queue.shift();
        if (!file) break;
        try {
          const jpeg = await downscaleToJpeg(file, 1600);
          const preview = URL.createObjectURL(jpeg);
          await uploadSingleLiveBlob(jpeg, preview);
        } catch {
          showToast(`Could not read ${file.name}`);
        }
      }
    });
    await Promise.all(workers);
  };

  const stopSpeaking = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setSpeaking(false);
  }, []);

  const playBase64Wav = useCallback(
    async (base64: string) => {
      stopSpeaking();
      try {
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: "audio/wav" });
        const url = URL.createObjectURL(blob);
        audioUrlRef.current = url;
        const audio = audioRef.current ?? new Audio();
        audioRef.current = audio;
        audio.src = url;
        setSpeaking(true);
        audio.onended = () => stopSpeaking();
        audio.onerror = () => stopSpeaking();
        await audio.play();
      } catch {
        stopSpeaking();
      }
    },
    [stopSpeaking]
  );

  const sendAskPayload = async (init: RequestInit, optimisticQuestion?: string) => {
    setAskBusy(true);
    setAskPendingQuestion(optimisticQuestion ?? "Voice question...");
    try {
      const res = await fetch("/api/voice/ask", init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body.error || "Could not answer question", "warn");
        return;
      }
      const turn = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        question: String(body.question || optimisticQuestion || ""),
        answer: String(body.answer || ""),
        updatedCount: typeof body.updatedCount === "number" ? body.updatedCount : 0,
        audioBase64: typeof body.audioBase64 === "string" ? body.audioBase64 : null,
      };
      if (body.state) {
        lastStateJson.current = JSON.stringify(body.state);
        setData(body.state);
        fetchVisits();
      }
      if (turn.updatedCount > 0) {
        showToast(`Updated ${turn.updatedCount} checklist item${turn.updatedCount === 1 ? "" : "s"}`, "ok");
      }
      setAskHistory((prev) => [...prev, turn]);
      if (turn.audioBase64) {
        void playBase64Wav(turn.audioBase64);
      }
    } catch {
      showToast("Network error contacting copilot", "warn");
    } finally {
      setAskPendingQuestion(null);
      setAskBusy(false);
    }
  };

  const askTextQuestion = async (q: string) => {
    const clean = q.trim();
    if (!clean || askBusy) return;
    setAskInput("");
    await sendAskPayload(
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: clean }),
      },
      clean
    );
  };

  const stopAskRecorder = async () => {
    const rec = askRecorderRef.current;
    if (!rec) return null;
    askRecorderRef.current = null;
    setAskRecording(false);
    rec.processor.disconnect();
    rec.source.disconnect();
    rec.gain.disconnect();
    rec.stream.getTracks().forEach((t) => t.stop());
    const sampleRate = rec.ctx.sampleRate;
    await rec.ctx.close().catch(() => {});
    return { chunks: rec.chunks, sampleRate };
  };

  const toggleAskVoice = async () => {
    if (askBusy) return;
    stopSpeaking();
    if (askRecorderRef.current) {
      const recorded = await stopAskRecorder();
      if (!recorded || recorded.chunks.length === 0) return;
      const wav = encodeWav16k(recorded.chunks, recorded.sampleRate);
      await sendAskPayload({
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav,
      });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("Microphone is not supported in this browser");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (ev) => chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0)));
      source.connect(processor);
      processor.connect(gain);
      gain.connect(ctx.destination);
      askRecorderRef.current = { stream, ctx, source, processor, gain, chunks };
      setAskRecording(true);
    } catch {
      showToast("Microphone access denied");
    }
  };

  const stopCallMode = useCallback(() => {
    const sess = callSessionRef.current;
    callSessionRef.current = null;
    if (sess) {
      pcmPlayerRef.current?.stop();
      pcmPlayerRef.current?.playTone("disconnect");
      try {
        sess.processor.disconnect();
        sess.source.disconnect();
        sess.gain.disconnect();
        sess.stream.getTracks().forEach((t) => t.stop());
        void sess.ctx.close().catch(() => {});
        if (sess.ws.readyState === WebSocket.OPEN || sess.ws.readyState === WebSocket.CONNECTING) {
          sess.ws.close();
        }
      } catch { /* ignore */ }
    } else {
      pcmPlayerRef.current?.stop();
    }
    setCallMode(false);
    setCallLiveText("");
    setCallState("connecting");
  }, []);

  const startCallMode = async () => {
    if (callSessionRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("Microphone is not supported in this browser", "warn");
      return;
    }
    stopSpeaking();
    void stopAskRecorder();

    if (!pcmPlayerRef.current) pcmPlayerRef.current = new PcmStreamPlayer();
    pcmPlayerRef.current.prime();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const gain = ctx.createGain();
      gain.gain.value = 0;

      const ws = new WebSocket(voiceWsUrl("call"));
      ws.binaryType = "arraybuffer";

      setCallMode(true);
      setCallState("connecting");
      setCallLiveText("");
      let connectTonePlayed = false;

      ws.onmessage = (ev) => {
        let msg: {
          type?: string;
          text?: string;
          question?: string;
          answer?: string;
          updatedCount?: number;
          state?: PublicState;
          audio?: string;
          sampleRate?: number;
          message?: string;
        };
        try {
          msg = JSON.parse(String(ev.data)) as typeof msg;
        } catch {
          return;
        }
        if (msg.type === "ready" || msg.type === "interrupted") {
          if (msg.type === "ready" && !connectTonePlayed) {
            connectTonePlayed = true;
            pcmPlayerRef.current?.playTone("connect");
          }
          setCallState("listening");
          setCallLiveText("");
        } else if (msg.type === "transcript" && typeof msg.text === "string") {
          setCallState("listening");
          setCallLiveText(msg.text);
        } else if (msg.type === "thinking") {
          setCallState("thinking");
          if (msg.question) setCallLiveText(msg.question);
        } else if (msg.type === "answer" && msg.answer) {
          setCallState("speaking");
          setCallLiveText(msg.answer);
          const updatedCount = typeof msg.updatedCount === "number" ? msg.updatedCount : 0;
          if (msg.state) {
            lastStateJson.current = JSON.stringify(msg.state);
            setData(msg.state);
            fetchVisits();
          }
          if (updatedCount > 0) {
            showToast(`Updated ${updatedCount} checklist item${updatedCount === 1 ? "" : "s"}`, "ok");
          }
          setAskHistory((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              question: msg.question || "Voice question",
              answer: msg.answer!,
              updatedCount,
              audioBase64: null,
            },
          ]);
        } else if (msg.type === "audio" && msg.audio) {
          setCallState("speaking");
          pcmPlayerRef.current?.enqueueBase64Pcm(msg.audio, msg.sampleRate || 24000);
        } else if (msg.type === "audio_end") {
          setCallState("listening");
        } else if (msg.type === "error") {
          showToast(msg.message || "Live voice error", "warn");
        }
      };

      ws.onerror = () => {
        showToast("Live call connection error", "warn");
        stopCallMode();
      };
      ws.onclose = () => {
        if (callSessionRef.current?.ws === ws) {
          stopCallMode();
        }
      };

      processor.onaudioprocess = (ev) => {
        if (ws.readyState !== WebSocket.OPEN) return;
        const pcm = downsampleToPcm24k(ev.inputBuffer.getChannelData(0), ctx.sampleRate);
        ws.send(pcm.buffer);
      };

      source.connect(processor);
      processor.connect(gain);
      gain.connect(ctx.destination);
      callSessionRef.current = { ws, stream, ctx, source, processor, gain };
    } catch {
      showToast("Microphone access denied", "warn");
      stopCallMode();
    }
  };

  const interruptCall = () => {
    pcmPlayerRef.current?.stop();
    const ws = callSessionRef.current?.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "interrupt" }));
    }
    setCallState("listening");
    setCallLiveText("");
  };

  const closeAskSheet = useCallback(() => {
    stopCallMode();
    void stopAskRecorder();
    stopSpeaking();
    setAskOpen(false);
  }, [stopCallMode, stopSpeaking]);

  useEffect(() => {
    if (askOpen && askScrollRef.current) {
      askScrollRef.current.scrollTop = askScrollRef.current.scrollHeight;
    }
  }, [askOpen, askHistory.length, askBusy, askPendingQuestion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (cameraOpen) stopCamera();
      else if (lightboxPhoto) setLightboxPhoto(null);
      else if (askOpen) closeAskSheet();
      else if (qrModal) setQrModal(null);
      else if (naModal) setNaModal(null);
      else if (uploadOpen) setUploadOpen(false);
      else if (newVisitOpen) setNewVisitOpen(false);
      else if (sourcesOpen) setSourcesOpen(null);
      else if (sheetOpen) {
        setSheetOpen(false);
        setSelectedItemId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cameraOpen, stopCamera, lightboxPhoto, askOpen, closeAskSheet, qrModal, naModal, uploadOpen, newVisitOpen, sourcesOpen, sheetOpen]);

  const shareQrUrl = async () => {
    if (!qrModal?.url) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: qrModal.title,
          text: qrModal.subtitle || "Please upload the required site visit photos using this link.",
          url: qrModal.url,
        });
        return;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      }
    }
    await copyQrUrl();
  };

  const speakBlockers = async () => {
    if (speaking) {
      stopSpeaking();
      return;
    }
    setSpeaking(true);
    showToast("Preparing voice briefing...");
    const audio = audioRef.current ?? new Audio();
    audioRef.current = audio;
    try {
      const res = await fetch("/api/voice/speak-blockers", { method: "POST" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || "Could not speak blockers");
        setSpeaking(false);
        return;
      }
      const blob = await res.blob();
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      audio.src = url;
      audio.onended = () => stopSpeaking();
      audio.onerror = () => {
        stopSpeaking();
        showToast("Voice playback failed");
      };
      await audio.play();
    } catch {
      stopSpeaking();
      showToast("Voice playback failed");
    }
  };

  const cleanupRecorder = async (closeSocket = true) => {
    const rec = recorderRef.current;
    if (!rec) return null;
    recorderRef.current = null;
    setRecording(false);
    rec.processor.disconnect();
    rec.source.disconnect();
    rec.gain.disconnect();
    rec.stream.getTracks().forEach((t) => t.stop());
    const sampleRate = rec.ctx.sampleRate;
    await rec.ctx.close().catch(() => {});
    if (closeSocket && rec.ws) {
      try {
        rec.ws.close();
      } catch { /* ignore */ }
    }
    return { chunks: rec.chunks, sampleRate, ws: rec.ws };
  };

  const cancelVoiceNote = async () => {
    await cleanupRecorder(true);
    setLiveTranscript("");
    showToast("Recording cancelled", "warn");
  };

  const toggleVoiceNote = async () => {
    if (transcribing) return;
    if (recorderRef.current) {
      const hintSnapshot = liveTranscript.trim().slice(0, 1500);
      const recorded = await cleanupRecorder(true);
      if (!recorded || (recorded.chunks.length === 0 && !hintSnapshot)) {
        setLiveTranscript("");
        return;
      }
      setTranscribing(true);
      try {
        const wav = encodeWav16k(recorded.chunks, recorded.sampleRate);
        const headers: Record<string, string> = { "Content-Type": "audio/wav" };
        if (hintSnapshot) headers["x-live-transcript"] = encodeURIComponent(hintSnapshot);
        const res = await fetch("/api/voice/note", {
          method: "POST",
          headers,
          body: wav,
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) showToast(body.error || "Voice note failed", "warn");
        else {
          const turns = Array.isArray(body.turns)
            ? (body.turns as { speaker: string; text: string }[])
            : [];
          const prevReady = metrics.ready;
          let nextReady = prevReady;
          if (body.state) {
            lastStateJson.current = JSON.stringify(body.state);
            setData(body.state);
            const fillable = (body.state.items || []).filter(
              (it: FlatItem) => it.type !== "Title" && it.type !== "Description" && it.type !== "Signature"
            );
            const rMap = new Map((body.state.results || []).map((r: ItemResult) => [r.itemId, r]));
            nextReady = fillable.filter((it: FlatItem) => {
              const st = (rMap.get(it.id) as ItemResult | undefined)?.status ?? "missing";
              return st === "filled" || st === "not_applicable";
            }).length;
          }
          if (turns.length > 0) {
            setRecentVoiceTurns({ turns, deltaReady: Math.max(0, nextReady - prevReady) });
          }
          const turnCount = turns.length || 1;
          showToast(`Saved ${turnCount} tagged turn${turnCount === 1 ? "" : "s"} to transcript`, "ok");
          fetchVisits();
        }
      } catch {
        showToast("Network error sending voice note", "warn");
      } finally {
        setTranscribing(false);
        setLiveTranscript("");
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("Microphone is not supported in this browser", "warn");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const chunks: Float32Array[] = [];

      let ws: WebSocket | null = null;
      try {
        ws = new WebSocket(voiceWsUrl("note"));
        ws.binaryType = "arraybuffer";
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as { type?: string; text?: string };
            if (msg.type === "transcript" && typeof msg.text === "string") {
              setLiveTranscript(msg.text);
            }
          } catch { /* ignore */ }
        };
      } catch {
        ws = null;
      }

      processor.onaudioprocess = (ev) => {
        const channel = new Float32Array(ev.inputBuffer.getChannelData(0));
        chunks.push(channel);
        if (ws && ws.readyState === WebSocket.OPEN) {
          const pcm = downsampleToPcm24k(channel, ctx.sampleRate);
          ws.send(pcm.buffer);
        }
      };

      source.connect(processor);
      processor.connect(gain);
      gain.connect(ctx.destination);
      setLiveTranscript("");
      recorderRef.current = { ws, stream, ctx, source, processor, gain, chunks };
      setRecording(true);
    } catch {
      showToast("Microphone access denied", "warn");
    }
  };

  const openQrCapture = async (itemId: string, partId: string | null, title: string) => {
    setQrModal({ title: `Photo: ${title}`, mode: "slot", itemId, partId, loading: true });
    try {
      const qs = new URLSearchParams({ itemId });
      if (partId) qs.set("partId", partId);
      const res = await fetch(`/api/capture-link?${qs.toString()}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.url) {
        setQrModal({ title: `Photo: ${title}`, mode: "slot", itemId, partId, status: body.error || "Could not create capture link" });
        return;
      }
      const token = new URL(body.url, location.origin).searchParams.get("token") ?? undefined;
      setQrModal({ title: `Photo: ${title}`, mode: "slot", itemId, partId, url: body.url, qr: body.qr, token });
    } catch {
      setQrModal({ title: `Photo: ${title}`, mode: "slot", itemId, partId, status: "Network error creating capture link" });
    }
  };

  const startTwoFa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFaPhone.trim() || twoFaBusy) return;
    setTwoFaBusy(true);
    setTwoFaResult(null);
    try {
      const res = await fetch("/api/2fa/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: twoFaPhone.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.requestId) {
        setTwoFaResult({ ok: false, msg: body.error || "Could not send 2FA code" });
        return;
      }
      setTwoFaReqId(body.requestId);
      setTwoFaSentTo(body.to || twoFaPhone.trim());
      setTwoFaCode("");
      showToast(`2FA code sent to ${body.to || twoFaPhone.trim()}`, "ok");
    } catch {
      setTwoFaResult({ ok: false, msg: "Network error sending 2FA code" });
    } finally {
      setTwoFaBusy(false);
    }
  };

  const verifyTwoFa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!twoFaReqId || !twoFaCode.trim() || twoFaBusy) return;
    setTwoFaBusy(true);
    setTwoFaResult(null);
    try {
      const res = await fetch("/api/2fa/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: twoFaReqId, code: twoFaCode.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.verified) {
        setTwoFaVerified(true);
        setTwoFaResult({ ok: true, msg: body.reason || "Identity verified via Vonage 2FA." });
        showToast("2FA Verified! Sign-off unlocked.", "ok");
      } else {
        setTwoFaResult({ ok: false, msg: body.reason || body.error || "Access denied: invalid code." });
      }
    } catch {
      setTwoFaResult({ ok: false, msg: "Network error checking code" });
    } finally {
      setTwoFaBusy(false);
    }
  };

  const sendHomeownerSms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qrModal || !smsPhone.trim() || smsSending) return;
    setSmsSending(true);
    try {
      const res = await fetch("/api/capture-sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: smsPhone.trim(),
          ...(qrModal.mode === "slot" && qrModal.itemId
            ? { itemId: qrModal.itemId, partId: qrModal.partId || undefined }
            : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(body.error || "Could not send SMS", "warn");
        return;
      }
      setQrModal((m) => (m ? { ...m, status: `ACCEPTED: SMS sent via Vonage to ${body.to}` } : m));
      showToast(`SMS sent to ${body.to}`, "ok");
    } catch {
      showToast("Network error sending SMS", "warn");
    } finally {
      setSmsSending(false);
    }
  };

  const openHomeownerLink = async () => {
    setQrModal({
      title: "Homeowner Photo Guide",
      subtitle: "One link walks the homeowner step-by-step through every missing photo.",
      mode: "visit",
      loading: true,
    });
    try {
      const res = await fetch("/api/capture-link");
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.url) {
        setQrModal({
          title: "Homeowner Photo Guide",
          mode: "visit",
          status: body.error || "Could not create homeowner link",
        });
        return;
      }
      const count = Number(body.pendingCount || 0);
      setQrModal({
        title: "Homeowner Photo Guide",
        subtitle:
          count > 0
            ? `One link covers all ${count} missing photo${count === 1 ? "" : "s"}. Each shot is checked live before moving to the next.`
            : "All required photos are currently filled.",
        mode: "visit",
        url: body.url,
        qr: body.qr,
      });
    } catch {
      setQrModal({ title: "Homeowner Photo Guide", mode: "visit", status: "Network error creating link" });
    }
  };

  const copyQrUrl = async () => {
    if (!qrModal?.url) return;
    try {
      await navigator.clipboard.writeText(qrModal.url);
      setQrModal((m) => (m ? { ...m, copied: true } : m));
      showToast("Link copied to clipboard");
      window.setTimeout(() => setQrModal((m) => (m ? { ...m, copied: false } : m)), 1800);
    } catch {
      showToast("Tap and hold the link to copy");
    }
  };

  const handleQrFile = async (file: File) => {
    if (!qrModal?.token) return;
    setQrModal((m) => (m ? { ...m, status: "Checking photo..." } : m));
    try {
      const jpeg = await downscaleToJpeg(file, 1600);
      const res = await fetch(`/api/capture?token=${encodeURIComponent(qrModal.token)}`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: jpeg,
      });
      const body = await res.json().catch(() => ({}));
      const ok = res.ok && body.accepted !== false && !body.error;
      if (ok) {
        setQrModal((m) => (m ? { ...m, status: "ACCEPTED! Photo added to visit." } : m));
        showToast("Photo accepted");
        await fetchState();
        window.setTimeout(() => setQrModal(null), 900);
      } else {
        setQrModal((m) => (m ? { ...m, status: `REFUSED: ${body.reason || body.error || "Does not meet requirements"}` } : m));
      }
    } catch {
      setQrModal((m) => (m ? { ...m, status: "Upload failed. Please retry." } : m));
    }
  };

  const uploadTranscript = async (file: File) => {
    setUploadingFiles(true);
    try {
      const text = await file.text();
      const res = await fetch("/api/transcript", { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast((body && body.error) || "Transcript upload failed", "warn");
        return;
      }
      if (body && body.items) {
        lastStateJson.current = JSON.stringify(body);
        setData(body);
      } else {
        await fetchState();
      }
      fetchVisits();
      showToast("Transcript uploaded", "ok");
    } catch {
      showToast("Could not upload transcript", "warn");
    } finally {
      setUploadingFiles(false);
    }
  };

  const uploadPhotos = async (files: File[]) => {
    setUploadingFiles(true);
    let n = 0;
    try {
      for (const file of files) {
        try {
          const bytes = await file.arrayBuffer();
          const res = await fetch("/api/photos", {
            method: "POST",
            headers: { "Content-Type": file.type || "application/octet-stream", "x-filename": file.name },
            body: bytes,
          });
          if (res.ok) n++;
        } catch { /* ignore individual file error */ }
      }
      if (n > 0) {
        showToast(`Uploaded ${n} photo${n === 1 ? "" : "s"}`, "ok");
        await fetchState();
        fetchVisits();
      } else {
        showToast("Could not upload photo (use JPEG or PNG)", "warn");
      }
    } finally {
      setUploadingFiles(false);
    }
  };

  // Filtered Visits (Screen 1A)
  const visitCounts = useMemo(() => {
    let blocked = 0;
    let safe = 0;
    for (const v of visits) {
      if (!isVisitStarted(v)) continue;
      if (v.blockersCount > 0) blocked++;
      else safe++;
    }
    return { blocked, safe };
  }, [visits]);

  const filteredVisits = useMemo(() => {
    return visits.filter((v) => {
      const started = isVisitStarted(v);
      if (visitsFilter === "BLOCKED") return started && v.blockersCount > 0;
      if (visitsFilter === "SAFE") return started && v.blockersCount === 0;
      return true;
    });
  }, [visits, visitsFilter]);

  // Blockers grouped by owner
  const blockers = data?.blockers ?? [];
  const photoBlockerCount = useMemo(() => blockers.filter((b) => b.kind === "photo").length, [blockers]);

  // Celebrate when the final blocker clears (red -> green)
  useEffect(() => {
    if (screen !== "visit" || !data) return;
    const prev = prevBlockersCountRef.current;
    prevBlockersCountRef.current = blockers.length;
    if (prev !== null && prev > 0 && blockers.length === 0 && metrics.ready > 0) {
      showToast("All blockers cleared! Safe to leave.", "ok");
    }
  }, [screen, data, blockers.length, metrics.ready, showToast]);

  // On desktop, pre-select the top blocker so the right inspector is immediately useful
  useEffect(() => {
    if (screen !== "visit" || activeTab === "proof") return;
    if (typeof window === "undefined" || window.innerWidth < 1024) return;
    if (!selectedItemId && blockers.length > 0 && blockers[0].itemId) {
      const id = blockers[0].itemId;
      const res = maps.resultById.get(id);
      setSelectedItemId(id);
      setEditPartIds(res?.partIds ?? []);
      setEditText(res?.text ?? "");
    }
  }, [screen, activeTab, selectedItemId, blockers, maps]);

  const copyHandoffSummary = async () => {
    if (!data) return;
    const lines: string[] = [
      `VisitProof Handoff: ${data.activeVisit?.clientName || "Site Visit"}`,
      `Status: ${blockers.length === 0 ? "SAFE TO LEAVE" : `${blockers.length} blocker(s) left`} (${metrics.ready}/${metrics.total} ready, ${metrics.pct}%)`,
      `Evidence: ${data.photos.length} photo(s), ${data.segments.length} transcript turn(s), ${data.flags.length} flag(s)`,
      "",
      "Checklist Answers:",
    ];
    for (const it of data.items) {
      if (it.type === "Title" || it.type === "Description" || it.type === "Signature") continue;
      const r = maps.resultById.get(it.id);
      lines.push(`- ${it.title}: ${summarizeValue(it, r)}`);
    }
    if (data.flags.length > 0) {
      lines.push("", "Risk Flags:");
      for (const f of data.flags) lines.push(`- [${f.level.toUpperCase()}] ${f.text}`);
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      showToast("Handoff summary copied", "ok");
    } catch {
      showToast("Could not copy summary", "warn");
    }
  };

  const exportVisitJson = () => {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      signedOffWithVonage2FA: twoFaVerified,
      client: data.activeVisit,
      readiness: { ready: metrics.ready, total: metrics.total, pct: metrics.pct, safeToLeave: blockers.length === 0 },
      results: data.results,
      flags: data.flags,
      blockers: data.blockers,
      photos: data.photos,
      transcript: data.segments,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const slug = (data.activeVisit?.clientName || "site-visit").toLowerCase().replace(/[^a-z0-9]+/g, "-");
    a.href = url;
    a.download = `visitproof-${slug}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("Exported visit JSON", "ok");
  };
  const ownerGroups = useMemo(() => {
    const counts = new Map<string, number>();
    const order = ["Consultant on site", "Ask the homeowner", "Electrician"];
    for (const b of blockers) counts.set(b.owner || "Unassigned", (counts.get(b.owner || "Unassigned") || 0) + 1);
    const owners = [...order.filter((o) => counts.has(o)), ...[...counts.keys()].filter((o) => !order.includes(o))];
    const activeOwner = ownerFilter !== "ALL" && counts.has(ownerFilter) ? ownerFilter : "ALL";
    const list = activeOwner === "ALL" ? blockers : blockers.filter((b) => (b.owner || "Unassigned") === activeOwner);
    const grouped = new Map<string, Blocker[]>();
    for (const b of list) {
      const k = b.owner || "Unassigned";
      grouped.set(k, [...(grouped.get(k) ?? []), b]);
    }
    return { counts, owners, activeOwner, grouped };
  }, [blockers, ownerFilter]);

  // Checklist grouped by block -> segment
  const checklistBlocks = useMemo(() => {
    const all = (data?.items ?? []).filter((it) => it.type !== "Title" && it.type !== "Description");
    let cAction = 0, cFilled = 0, cNa = 0;
    for (const it of all) {
      const st = maps.resultById.get(it.id)?.status ?? "missing";
      if (st === "filled") cFilled++;
      else if (st === "not_applicable") cNa++;
      else cAction++;
    }
    const filtered = all.filter((it) => {
      const st = maps.resultById.get(it.id)?.status ?? "missing";
      if (checklistFilter === "ACTION") return st !== "filled" && st !== "not_applicable";
      if (checklistFilter === "FILLED") return st === "filled";
      if (checklistFilter === "NA") return st === "not_applicable";
      return true;
    });
    const byBlock = new Map<string, { key: string; name: string; ready: number; total: number; segments: Map<string, FlatItem[]> }>();
    for (const it of [...filtered].sort((a, b) => a.blockIndex - b.blockIndex)) {
      const key = `${it.blockIndex}::${it.blockName}`;
      if (!byBlock.has(key)) byBlock.set(key, { key, name: it.blockName || "General", ready: 0, total: 0, segments: new Map() });
      const blk = byBlock.get(key)!;
      blk.total++;
      const st = maps.resultById.get(it.id)?.status ?? "missing";
      if (st === "filled" || st === "not_applicable") blk.ready++;
      const seg = it.segmentName || "Items";
      blk.segments.set(seg, [...(blk.segments.get(seg) ?? []), it]);
    }
    return { total: all.length, cAction, cFilled, cNa, blocks: [...byBlock.values()] };
  }, [data, maps, checklistFilter]);

  const progressPct = Math.max(12, Math.min(98, Math.round(((progress.photosDone + (progress.transcriptDone ? 1 : 0)) / (progress.photosTotal + 1)) * 100)));

  return (
    <div className="min-h-screen bg-[#F6F6F4] text-[#141413]">
      {/* SCREEN 1: VISITS LIST (1A) */}
      {screen === "visits" && (
        <div className="min-h-screen flex flex-col">
          <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-[#E4E4DF] px-4 lg:px-6 py-3 pt-safe">
            <div className="max-w-6xl mx-auto w-full flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#787770]">VisitProof Copilot</div>
              <h1 className="text-xl font-extrabold tracking-tight leading-tight">Site Visits</h1>
            </div>
            <div className="flex items-center gap-1.5 lg:gap-2">
              {installPrompt && (
                <button
                  type="button"
                  onClick={triggerInstallPwa}
                  className="h-10 px-3 rounded-xl bg-[#141413] text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
                >
                  <Download className="w-4 h-4" />
                  <span>Install</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => { setScreen("visit"); setActiveTab("proof"); }}
                className="h-10 px-3.5 rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[#141413] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
              >
                <BarChart3 className="w-4 h-4" />
                <span>Proof Board</span>
              </button>
              <button
                type="button"
                onClick={() => setNewVisitOpen(true)}
                className="hidden lg:inline-flex h-10 px-4 rounded-xl bg-[#141413] hover:bg-[#262624] text-white text-xs font-extrabold items-center gap-1.5 active:scale-95 transition"
              >
                <Plus className="w-4 h-4" />
                <span>New Site Visit</span>
              </button>
            </div>
            </div>
          </header>

          <main className="flex-1 max-w-6xl w-full mx-auto px-4 lg:px-6 pt-4 lg:pt-8 pb-28 lg:pb-12 space-y-3 lg:space-y-5">
            {isIosInstallHint && !iosHintDismissed && (
              <div className="px-3.5 py-2.5 rounded-2xl bg-white border border-[#E4E4DF] flex items-center justify-between gap-2 text-xs text-[#5C5C57]">
                <span>Install VisitProof on iPhone: tap <strong>Share</strong>, then <strong>Add to Home Screen</strong>.</span>
                <button type="button" onClick={() => setIosHintDismissed(true)} aria-label="Dismiss install hint" className="w-7 h-7 rounded-full bg-[#F6F6F4] flex items-center justify-center shrink-0">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            {visits.length > 1 && (
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {(["ALL", "BLOCKED", "SAFE"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setVisitsFilter(key)}
                    className={`h-10 px-4 rounded-full text-xs font-bold whitespace-nowrap border transition ${
                      visitsFilter === key ? "bg-[#141413] text-white border-[#141413]" : "bg-white text-[#5C5C57] border-[#E4E4DF]"
                    }`}
                  >
                    {key === "ALL"
                      ? `All (${visits.length})`
                      : key === "BLOCKED"
                        ? `Blocked (${visitCounts.blocked})`
                        : `Safe (${visitCounts.safe})`}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 lg:gap-4">
              {filteredVisits.length === 0 ? (
                <div className="col-span-full p-6 rounded-2xl bg-white border border-[#E4E4DF] text-center space-y-2">
                  <div className="text-sm font-bold text-[#141413]">No visits match this filter</div>
                  <button
                    type="button"
                    onClick={() => setVisitsFilter("ALL")}
                    className="h-9 px-4 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs font-bold text-[#141413]"
                  >
                    Show all visits
                  </button>
                </div>
              ) : (
                filteredVisits.map((v) => {
                const started = isVisitStarted(v);
                const isGreen = started && v.blockersCount === 0;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => openClientVisit(v.id)}
                    className="w-full text-left p-4 rounded-2xl bg-white border border-[#E4E4DF] shadow-xs hover:border-[#C9C8C0] active:scale-[0.99] transition space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                          isGreen ? "bg-[#EEF7F2] text-[#1E7F4E]" : "bg-[#F6F6F4] text-[#141413]"
                        }`}>
                          {isGreen ? <ShieldCheck className="w-5 h-5" /> : <Home className="w-5 h-5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="text-[15px] font-extrabold truncate">{v.clientName}</div>
                          <div className="text-xs text-[#6E6D66] truncate">{v.subtitle || "Site visit"}</div>
                        </div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 ${
                        !started
                          ? "bg-[#F6F6F4] text-[#6E6D66] border-[#E4E4DF]"
                          : v.readyCount === 0
                            ? "bg-[#FEF6E7] text-[#9A6400] border-[#F6DFB0]"
                            : isGreen
                              ? "bg-[#EEF7F2] text-[#1E7F4E] border-[#BCE0CC]"
                              : "bg-[#FDF2F1] text-[#C8372D] border-[#F5C6C2]"
                      }`}>
                        {!started ? "New" : v.readyCount === 0 ? "Ready to check" : isGreen ? "Safe" : `${v.blockersCount} left`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs text-[#6E6D66] pt-2.5 border-t border-[#EFEFEA] tabular-nums">
                      <span>{v.photoCount} photos · {v.readyCount}/{v.totalCount} ready</span>
                      <span className="text-[#141413] font-extrabold flex items-center gap-0.5">Open <ChevronRight className="w-3.5 h-3.5" /></span>
                    </div>
                  </button>
                );
              }))}
            </div>

            <div className="p-4 rounded-2xl bg-white border border-dashed border-[#D5D4CC] flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold">Want to watch the live AI pipeline?</div>
                <div className="text-xs text-[#6E6D66]">Open Weber Residence to run Gemini live in 1 tap, inspect Mueller or Schmidt immediately, or start a new visit below.</div>
              </div>
              <button
                type="button"
                aria-label="Analyze sample visit"
                onClick={() => runAnalyze(true)}
                className="h-10 px-3.5 rounded-xl bg-[#141413] text-white text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Analyze sample</span>
              </button>
            </div>
          </main>

          <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-[#E4E4DF] p-3 pb-safe">
            <div className="max-w-2xl mx-auto">
              <button
                type="button"
                onClick={() => setNewVisitOpen(true)}
                className="w-full h-14 rounded-2xl bg-[#141413] hover:bg-[#262624] text-white font-extrabold text-[15px] flex items-center justify-center gap-2 shadow-lg shadow-black/15 active:scale-[0.98] transition"
              >
                <Plus className="w-5 h-5" />
                <span>Start New Site Visit</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 2: ACTIVE CLIENT VISIT (Compact 2A + Big Touch Chrome) */}
      {screen === "visit" && (
        <div className="min-h-screen flex flex-col">
          <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-[#E4E4DF] px-3 lg:px-6 py-2.5 pt-safe">
            <div className="max-w-7xl mx-auto w-full flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                aria-label="Back to visits"
                onClick={() => {
                  stopCallMode();
                  void cleanupRecorder(true);
                  void stopAskRecorder();
                  stopSpeaking();
                  setSheetOpen(false);
                  setScreen("visits");
                }}
                className="w-11 h-11 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] flex items-center justify-center shrink-0 active:scale-95 transition"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-[15px] font-extrabold leading-tight truncate">
                  {activeTab === "proof" ? "Proof Board" : data?.activeVisit?.clientName || "Site Visit"}
                </h1>
                <div className="text-xs text-[#6E6D66] truncate">
                  {activeTab === "proof" ? "4-Visit Eval" : data?.meetingName || data?.activeVisit?.subtitle || "Site visit"}
                </div>
              </div>
            </div>
            {activeTab !== "proof" && (
              <div className="flex items-center gap-1.5 lg:gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSourcesOpen("photos")}
                  aria-label="View visit sources"
                  title="Visit sources"
                  className="relative w-11 lg:w-auto lg:px-3.5 h-11 rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] text-[#141413] border border-[#E4E4DF] flex items-center justify-center gap-1.5 shrink-0 active:scale-95 transition text-xs font-bold"
                >
                  <Images className="w-4 h-4 lg:w-4 lg:h-4" />
                  <span className="hidden lg:inline">Sources</span>
                  {((data?.photos.length ?? 0) + (data?.segments.length ?? 0)) > 0 && (
                    <span className="absolute -top-1 -right-1 lg:static min-w-[18px] h-[18px] px-1 rounded-full bg-[#141413] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                      {(data?.photos.length ?? 0) + (data?.segments.length ?? 0)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setAskOpen(true)}
                  aria-label="Ask VisitProof voice copilot"
                  className="h-11 px-3.5 lg:px-4 rounded-xl bg-[#141413] hover:bg-[#262624] text-white text-xs font-extrabold flex items-center gap-1.5 active:scale-95 transition"
                >
                  <AudioLines className="w-4 h-4" />
                  <span className="lg:hidden">Ask</span>
                  <span className="hidden lg:inline">Ask VisitProof</span>
                </button>
              </div>
            )}
            </div>
          </header>

          {(analyzing || data?.running) && (
            <div className="sticky top-[64px] z-20 bg-[#EFEFEA] border-b border-[#E4E4DF] px-4 py-2 text-xs font-bold text-[#141413]">
              <div className="max-w-7xl mx-auto">
              <div className="flex justify-between mb-1.5 tabular-nums">
                <span>{progress.photosTotal > 0 ? `Photos ${progress.photosDone}/${progress.photosTotal} · ` : ""}{progress.transcriptDone ? "Transcript done" : "Analyzing visit..."}</span>
                <span>{elapsedSec}s</span>
              </div>
              <div className="h-1.5 rounded-full bg-[#D5D4CC] overflow-hidden">
                <div className="h-full bg-[#141413] rounded-full transition-all duration-300" style={{ width: `${progressPct}%` }} />
              </div>
              </div>
            </div>
          )}

          <main className="flex-1 max-w-7xl w-full mx-auto px-3.5 lg:px-6 pt-3.5 lg:pt-5 pb-40 lg:pb-28">
            {/* Desktop Tabs */}
            <nav className="hidden lg:inline-flex bg-[#EFEFEA] p-1 rounded-2xl gap-1 mb-4 border border-[#E4E4DF]">
              {([
                ["gate", "Gate", blockers.length > 0 ? String(blockers.length) : "OK", blockers.length > 0 ? "bg-[#C8372D] text-white" : "bg-[#1E7F4E] text-white"],
                ["checklist", "Checklist", `${metrics.ready}/${metrics.total}`, "bg-[#E4E4DF] text-[#141413]"],
                ["flags", "Flags", String(data?.flags.length ?? 0), (data?.flags.length ?? 0) > 0 ? "bg-[#C8372D] text-white" : "bg-[#E4E4DF] text-[#141413]"],
                ["proof", "Proof Board", String(proofVisits.length), "bg-[#E4E4DF] text-[#141413]"],
              ] as const).map(([id, label, badge, badgeCls]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`px-4 py-2 rounded-xl text-sm font-bold flex items-center gap-2 transition ${
                    activeTab === id ? "bg-white text-[#141413] shadow-xs" : "text-[#6E6D66] hover:text-[#141413]"
                  }`}
                >
                  <span>{label}</span>
                  <span className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${badgeCls}`}>{badge}</span>
                </button>
              ))}
            </nav>

            <div className={`grid grid-cols-1 gap-4 items-start ${activeTab !== "proof" ? "lg:grid-cols-[minmax(0,1.3fr)_minmax(360px,0.85fr)]" : ""}`}>
              <div className="space-y-3 min-w-0">
                {/* TAB: GATE */}
                {activeTab === "gate" && (
                  <>
                    {/* Compact Gate Strip: Reonic Sunset Coral (Blocked) -> Mint Emerald (Safe) */}
                    <section className={`rounded-2xl px-4 py-3 text-white shadow-sm transition-all duration-300 ${
                      blockers.length > 0
                        ? "bg-gradient-to-br from-[#F27127] via-[#ED543C] to-[#E6496E]"
                        : "bg-gradient-to-br from-[#16B368] to-[#118C53]"
                    }`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-extrabold uppercase tracking-widest opacity-85">Can I leave?</div>
                          <h2 className="text-lg font-extrabold leading-tight truncate">
                            {blockers.length > 0 ? `Not yet: ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}` : "Safe to leave"}
                          </h2>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {(metrics.ready > 0 || (data?.flags.length ?? 0) > 0) && (
                            <button
                              type="button"
                              disabled={analyzing}
                              onClick={clearAnalysis}
                              aria-label="Clear analysis"
                              title="Clear analysis to re-run Gemini fresh"
                              className="h-8 px-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[11px] font-extrabold flex items-center gap-1 active:scale-95 transition disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span className="hidden sm:inline">Reset</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={speakBlockers}
                            aria-label={speaking ? "Stop voice briefing" : "Read blockers aloud"}
                            className="h-8 px-2.5 rounded-full bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold flex items-center gap-1 active:scale-95 transition"
                          >
                            {speaking ? <Square className="w-3 h-3" /> : <Volume2 className="w-3.5 h-3.5" />}
                            <span>{speaking ? "Stop" : "Read aloud"}</span>
                          </button>
                          <span className="px-2.5 py-1 rounded-full bg-white/20 text-xs font-extrabold tabular-nums">{metrics.pct}%</span>
                        </div>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/25 mt-2 overflow-hidden">
                        <div className="h-full bg-white rounded-full transition-all duration-300" style={{ width: `${metrics.pct}%` }} />
                      </div>
                      <div className="flex justify-between items-center text-[11px] font-semibold opacity-95 mt-1.5 tabular-nums">
                        <span>{metrics.ready} of {metrics.total} ready</span>
                        <span>
                          {blockers.length > 0
                            ? `${photoBlockerCount} photo · ${Math.max(0, blockers.length - photoBlockerCount)} answer`
                            : "All checks passed"}
                        </span>
                      </div>
                    </section>

                    {/* Just Recorded Diarized Turns Banner */}
                    {recentVoiceTurns && recentVoiceTurns.turns.length > 0 && (
                      <section className="rounded-2xl bg-white border border-[#B6EBD0] p-3.5 shadow-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-extrabold text-[#118C53]">Just Recorded</span>
                            {recentVoiceTurns.deltaReady > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#E9F9F0] text-[#118C53] text-[10px] font-extrabold">
                                +{recentVoiceTurns.deltaReady} checklist item{recentVoiceTurns.deltaReady === 1 ? "" : "s"} filled
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSourcesOpen("transcript")}
                              className="text-[11px] font-bold text-[#141413] underline"
                            >
                              View all
                            </button>
                            <button
                              type="button"
                              onClick={() => setRecentVoiceTurns(null)}
                              aria-label="Dismiss recorded turns"
                              className="w-6 h-6 rounded-full bg-[#F6F6F4] flex items-center justify-center"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          {recentVoiceTurns.turns.slice(0, 3).map((t, idx) => {
                            const isHomeowner = /homeowner|customer|client/i.test(t.speaker);
                            return (
                              <div key={idx} className="text-xs text-[#141413] flex items-start gap-2">
                                <span className={`px-1.5 py-0.5 rounded-full text-[9px] font-extrabold uppercase shrink-0 border ${
                                  isHomeowner
                                    ? "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                                    : "bg-[#141413] text-white border-[#141413]"
                                }`}>
                                  {t.speaker}
                                </span>
                                <span className="leading-snug">{t.text}</span>
                              </div>
                            );
                          })}
                        </div>
                      </section>
                    )}

                    {/* Blockers (Hero Section — Always Above the Fold on 390px) */}
                    <section className="rounded-2xl bg-white border border-[#E4E4DF] p-4 shadow-xs space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-[15px] font-extrabold">Blockers</h3>
                          <span className="px-2.5 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-xs font-extrabold">{blockers.length}</span>
                        </div>
                        {photoBlockerCount > 0 && (
                          <button
                            type="button"
                            onClick={openHomeownerLink}
                            className="h-9 px-3 rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[#141413] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition shrink-0"
                          >
                            <Link2 className="w-3.5 h-3.5" />
                            <span>Homeowner Link ({photoBlockerCount})</span>
                          </button>
                        )}
                      </div>

                      {blockers.length === 0 ? (
                        <div className="py-5 text-center space-y-3">
                          <div className="flex flex-col items-center gap-1.5">
                            <CheckCircle2 className="w-9 h-9 text-[#16B368]" />
                            <div className="text-sm font-extrabold text-[#141413]">
                              {metrics.ready > 0 ? "Ready for Reonic Handoff" : "No blockers remaining"}
                            </div>
                            <div className="text-xs text-[#6E6D66]">
                              Every required checklist item and photo is verified. You are clear to leave.
                            </div>
                          </div>
                          {metrics.ready > 0 && (
                            <div className="flex flex-wrap gap-2 justify-center pt-1">
                              <button
                                type="button"
                                onClick={copyHandoffSummary}
                                className="h-10 px-4 rounded-xl bg-[#141413] text-white text-xs font-extrabold flex items-center gap-1.5 active:scale-95 transition"
                              >
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copy Handoff Summary</span>
                              </button>
                              <button
                                type="button"
                                onClick={exportVisitJson}
                                className="h-10 px-4 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Export JSON</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setTwoFaOpen(true)}
                                className="h-10 px-3.5 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] text-xs font-bold flex items-center gap-1.5 active:scale-95 transition"
                              >
                                <ShieldCheck className={`w-3.5 h-3.5 ${twoFaVerified ? "text-[#16B368]" : ""}`} />
                                <span>{twoFaVerified ? "2FA Verified" : "Sign Off (2FA)"}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                            <button
                              type="button"
                              onClick={() => setOwnerFilter("ALL")}
                              className={`h-10 px-4 rounded-full text-xs font-bold whitespace-nowrap border transition ${
                                ownerGroups.activeOwner === "ALL" ? "bg-[#141413] text-white border-[#141413]" : "bg-[#F6F6F4] text-[#5C5C57] border-[#E4E4DF]"
                              }`}
                            >
                              All ({blockers.length})
                            </button>
                            {ownerGroups.owners.map((owner) => (
                              <button
                                key={owner}
                                type="button"
                                onClick={() => setOwnerFilter(owner)}
                                className={`h-10 px-4 rounded-full text-xs font-bold whitespace-nowrap border transition ${
                                  ownerGroups.activeOwner === owner ? "bg-[#141413] text-white border-[#141413]" : "bg-[#F6F6F4] text-[#5C5C57] border-[#E4E4DF]"
                                }`}
                              >
                                {owner} ({ownerGroups.counts.get(owner)})
                              </button>
                            ))}
                          </div>

                          {[...ownerGroups.grouped.entries()].map(([owner, list]) => (
                            <div key={owner} className="space-y-2.5">
                              <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#787770]">{owner} ({list.length})</div>
                              {list.map((b, idx) => {
                                const item = maps.itemById.get(b.itemId);
                                const isPhoto = b.kind === "photo" || item?.type === "Image";
                                return (
                                  <div key={`${b.itemId}-${b.partId ?? idx}`} className="p-3.5 rounded-2xl bg-white border border-[#EBE8E3] border-l-4 border-l-[#ED543C] shadow-xs space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                      <div className="text-sm font-extrabold leading-snug">{b.title}</div>
                                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border shrink-0 ${
                                        b.kind === "conflict" ? "bg-[#FFF6E5] text-[#B86E00] border-[#FAD99E]" : "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                                      }`}>
                                        {b.kind}
                                      </span>
                                    </div>
                                    <div className="text-xs text-[#6E6D66]">{b.reason}</div>
                                    <div className="flex gap-2">
                                      {isPhoto && (
                                        <button
                                          type="button"
                                          onClick={() => openQrCapture(b.itemId, b.partId, b.title)}
                                          className="flex-1 h-11 rounded-xl bg-[#141413] text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 transition"
                                        >
                                          <Camera className="w-4 h-4" />
                                          <span>Take photo</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => openDetail(b.itemId)}
                                        className={`h-11 px-4 rounded-xl text-xs font-bold active:scale-95 transition ${
                                          isPhoto ? "bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413]" : "flex-1 bg-[#141413] text-white"
                                        }`}
                                      >
                                        {isPhoto ? "Details" : "Answer"}
                                      </button>
                                      {b.itemId && (
                                        <button
                                          type="button"
                                          onClick={() => { setNaModal({ itemId: b.itemId, title: b.title }); setNaReason(""); }}
                                          className="h-11 px-3.5 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#5C5C57] text-xs font-bold active:scale-95 transition"
                                        >
                                          N/A
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </>
                      )}
                    </section>

                    {/* Added Sources Card (Compact, Below Blockers so Blockers stay above the fold) */}
                    <section className="rounded-2xl bg-white border border-[#E4E4DF] p-3.5 shadow-xs space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-extrabold">Visit Sources</h3>
                          <span className="px-2 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-[11px] font-bold tabular-nums">
                            {data?.photos.length ?? 0} photos · {data?.segments.length ?? 0} notes
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSourcesOpen("photos")}
                            className="h-8 px-2.5 rounded-lg bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[11px] font-bold text-[#141413]"
                          >
                            Photos
                          </button>
                          <button
                            type="button"
                            onClick={() => setSourcesOpen("transcript")}
                            className="h-8 px-2.5 rounded-lg bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[11px] font-bold text-[#141413]"
                          >
                            Transcript
                          </button>
                        </div>
                      </div>

                      {(data?.photos.length ?? 0) === 0 && (data?.segments.length ?? 0) === 0 ? (
                        <div className="text-xs text-[#6E6D66]">
                          No photos or notes added yet. Tap the Camera, Mic, or Attach icon below to add evidence.
                        </div>
                      ) : (
                        <>
                          {(data?.photos.length ?? 0) > 0 && (
                            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
                              {(data?.photos ?? []).slice(-12).map((p) => (
                                <button
                                  key={p.id}
                                  type="button"
                                  onClick={() => setLightboxPhoto(p)}
                                  className="relative shrink-0 p-0 border-0 bg-transparent active:scale-95 transition"
                                >
                                  <img
                                    src={p.url}
                                    alt={p.file}
                                    className={`w-14 h-14 rounded-xl object-cover border-2 bg-[#1C1C1A] ${p.usable ? "border-[#E4E4DF]" : "border-[#ED543C] opacity-80"}`}
                                  />
                                  {!p.usable && (
                                    <span className="absolute -bottom-1 inset-x-1 rounded bg-[#ED543C] text-white text-[9px] font-extrabold text-center">
                                      FLAG
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          )}

                          {(data?.segments.length ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => setSourcesOpen("transcript")}
                              className="w-full text-left p-2.5 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] space-y-1 hover:border-[#C9C8C0] transition"
                            >
                              <div className="flex items-center justify-between text-[11px] font-extrabold text-[#141413]">
                                <span>Latest transcript / voice note</span>
                                <span className="text-[#6E6D66] font-bold">View all ({data!.segments.length})</span>
                              </div>
                              <div className="text-xs text-[#5C5C57] line-clamp-2">
                                <span className="font-bold text-[#141413]">
                                  {data!.segments[data!.segments.length - 1].speaker}:
                                </span>{" "}
                                {data!.segments[data!.segments.length - 1].text}
                              </div>
                            </button>
                          )}
                        </>
                      )}
                    </section>
                  </>
                )}

                {/* TAB: CHECKLIST */}
                {activeTab === "checklist" && (
                  <section className="rounded-2xl bg-white border border-[#E4E4DF] p-4 shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[15px] font-extrabold">Checklist &amp; Evidence</h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-xs font-extrabold">{checklistBlocks.total}</span>
                    </div>
                    <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                      {([
                        ["ALL", `All (${checklistBlocks.total})`],
                        ["ACTION", `Needs action (${checklistBlocks.cAction})`],
                        ["FILLED", `Filled (${checklistBlocks.cFilled})`],
                        ["NA", `N/A (${checklistBlocks.cNa})`],
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setChecklistFilter(key)}
                          className={`h-10 px-4 rounded-full text-xs font-bold whitespace-nowrap border transition ${
                            checklistFilter === key ? "bg-[#141413] text-white border-[#141413]" : "bg-[#F6F6F4] text-[#5C5C57] border-[#E4E4DF]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2.5">
                      {checklistBlocks.blocks.length === 0 ? (
                        <div className="py-8 text-center space-y-2">
                          <div className="text-sm font-bold text-[#6E6D66]">No checklist items in this filter.</div>
                          <button
                            type="button"
                            onClick={() => setChecklistFilter("ALL")}
                            className="h-9 px-4 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs font-bold text-[#141413]"
                          >
                            Show all items
                          </button>
                        </div>
                      ) : (
                        checklistBlocks.blocks.map((blk) => {
                        const isOpen = openBlocks[blk.key] ?? (blk.ready < blk.total || checklistFilter !== "ALL");
                        return (
                          <div key={blk.key} className="rounded-2xl border border-[#E4E4DF] overflow-hidden bg-[#F6F6F4]">
                            <button
                              type="button"
                              onClick={() => setOpenBlocks((prev) => ({ ...prev, [blk.key]: !isOpen }))}
                              className="w-full min-h-[52px] px-4 py-3 bg-white flex items-center justify-between text-left font-extrabold text-sm"
                            >
                              <span>{blk.name}</span>
                              <span className="px-2.5 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-xs font-bold tabular-nums">{blk.ready}/{blk.total}</span>
                            </button>
                            {isOpen && (
                              <div className="p-2.5 border-t border-[#E4E4DF] space-y-2">
                                {[...blk.segments.entries()].map(([segName, segItems]) => (
                                  <div key={segName} className="space-y-2">
                                    <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#787770] px-1 pt-1">{segName}</div>
                                    {segItems.map((item) => {
                                      const res = maps.resultById.get(item.id);
                                      const st = statusMeta(res?.status ?? "missing");
                                      return (
                                        <button
                                          key={item.id}
                                          type="button"
                                          onClick={() => openDetail(item.id)}
                                          className={`w-full text-left p-3.5 rounded-xl bg-white border transition space-y-1 ${
                                            selectedItemId === item.id ? "border-[#141413] ring-2 ring-[#141413]/15" : "border-[#E4E4DF] hover:border-[#C9C8C0]"
                                          }`}
                                        >
                                          <div className="flex items-start justify-between gap-2">
                                            <span className="text-sm font-bold leading-snug">{item.title}</span>
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border shrink-0 ${st.cls}`}>{st.label}</span>
                                          </div>
                                          <div className="text-xs text-[#6E6D66]">{summarizeValue(item, res)}</div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }))}
                    </div>
                  </section>
                )}

                {/* TAB: FLAGS */}
                {activeTab === "flags" && (
                  <section className="rounded-2xl bg-white border border-[#E4E4DF] p-4 shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[15px] font-extrabold">Risk Flags &amp; Conflicts</h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-xs font-extrabold">{data?.flags.length ?? 0}</span>
                    </div>
                    {(data?.flags.length ?? 0) === 0 ? (
                      <div className="py-6 text-center text-sm text-[#6E6D66]">No risk flags raised yet.</div>
                    ) : (
                      data!.flags.map((f, idx) => (
                        <div key={idx} className="p-3.5 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] space-y-2">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                            f.level === "high" ? "bg-[#FDF2F1] text-[#C8372D] border-[#F5C6C2]" : f.level === "medium" ? "bg-[#FEF6E7] text-[#9A5B13] border-[#F3D7A5]" : "bg-white text-[#5C5C57] border-[#E4E4DF]"
                          }`}>
                            {f.level}
                          </span>
                          <p className="text-sm text-[#141413]">{f.text}</p>
                          {f.itemIds.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {f.itemIds.map((id) => (
                                <button
                                  key={id}
                                  type="button"
                                  onClick={() => openDetail(id)}
                                  className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E4E4DF] text-xs font-bold text-[#141413]"
                                >
                                  {maps.itemById.get(id)?.title || id}
                                </button>
                              ))}
                            </div>
                          )}
                          {f.evidence.map((ev, i) =>
                            ev.kind === "photo" && maps.photoByFile.get(ev.file) ? (
                              <PhotoEvidenceCard key={i} url={maps.photoByFile.get(ev.file)!.url} caption={ev.note} box={ev.box} />
                            ) : ev.kind === "quote" ? (
                              <div key={i} className="p-2.5 rounded-xl bg-white border border-[#E4E4DF] text-xs space-y-1">
                                <div className="font-extrabold text-[#141413] tabular-nums">
                                  {formatTime(ev.timeSeconds)} · {data?.segments[ev.segmentIndex]?.speaker || "Speaker"}
                                </div>
                                <div className="text-[#5C5C57]">"{ev.quote}"</div>
                              </div>
                            ) : null
                          )}
                        </div>
                      ))
                    )}
                  </section>
                )}

                {/* TAB: PROOF BOARD */}
                {activeTab === "proof" && (
                  <div className="space-y-4">
                    {analytics?.configured && (
                      <section className="rounded-2xl bg-white border border-[#E4E4DF] p-4 shadow-xs space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#787770]">ClickHouse Cloud · Live SQL</div>
                            <h3 className="text-[15px] font-extrabold">AI Agent Observability</h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => void fetchAnalytics()}
                            className="h-8 px-3 rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-xs font-bold text-[#141413]"
                          >
                            Refresh
                          </button>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                          <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF]">
                            <div className="text-[10px] font-extrabold uppercase text-[#787770]">Events Logged</div>
                            <div className="text-lg font-extrabold tabular-nums mt-0.5">{analytics.summary.totalEvents}</div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF]">
                            <div className="text-[10px] font-extrabold uppercase text-[#787770]">p95 Latency</div>
                            <div className="text-lg font-extrabold tabular-nums mt-0.5">
                              {(analytics.summary.p95LatencyMs / 1000).toFixed(1)}s
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF]">
                            <div className="text-[10px] font-extrabold uppercase text-[#787770]">Photo Gate</div>
                            <div className="text-lg font-extrabold tabular-nums mt-0.5">
                              {analytics.summary.gateAccepted} ok / {analytics.summary.gateRefused} ref
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF]">
                            <div className="text-[10px] font-extrabold uppercase text-[#787770]">Gemini Tokens</div>
                            <div className="text-lg font-extrabold tabular-nums mt-0.5">
                              {analytics.summary.totalTokens >= 1000
                                ? `${(analytics.summary.totalTokens / 1000).toFixed(1)}k`
                                : analytics.summary.totalTokens}
                            </div>
                          </div>
                        </div>

                        {analytics.byType.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {analytics.byType.map((row) => (
                              <span
                                key={row.eventType}
                                className="px-2.5 py-1 rounded-full bg-[#F6F6F4] border border-[#E4E4DF] text-[11px] font-bold text-[#141413] tabular-nums"
                              >
                                {row.eventType}: {row.count} ({(row.avgMs / 1000).toFixed(1)}s avg)
                              </span>
                            ))}
                          </div>
                        )}

                        {analytics.recent.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#787770]">Recent Live Traces</div>
                            {analytics.recent.slice(0, 5).map((ev, idx) => (
                              <div key={idx} className="p-2.5 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-extrabold text-[#141413] truncate">
                                    {ev.clientName} · <span className="font-bold text-[#6E6D66]">{ev.eventType}</span>
                                  </div>
                                  {ev.detail && <div className="text-[11px] text-[#5C5C57] truncate">{ev.detail}</div>}
                                </div>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border shrink-0 ${
                                  ev.status === "refused" || ev.status === "denied" || ev.status === "error"
                                    ? "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                                    : "bg-[#E9F9F0] text-[#118C53] border-[#B6EBD0]"
                                }`}>
                                  {ev.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    )}

                    <section className="rounded-2xl bg-white border border-[#E4E4DF] p-4 shadow-xs space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-[15px] font-extrabold">Proof Board (4-visit eval)</h3>
                        <span className="px-2.5 py-0.5 rounded-full bg-[#F6F6F4] text-[#6E6D66] text-xs font-extrabold">{proofVisits.length}</span>
                      </div>
                      <p className="text-xs text-[#6E6D66]">Measured pipeline performance vs. a single plain prompt, including a modified conditional checklist and honest limits.</p>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {proofVisits.map((v) => (
                          <div key={v.id} className="p-4 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] space-y-2">
                            <div className="text-sm font-extrabold">{v.name}</div>
                            <div className="text-xs text-[#5C5C57] tabular-nums">
                              Pipeline: <strong>{v.pipelineChoiceScore}</strong> choices, <strong>{v.pipelineTrapScore}</strong> traps ({v.pipelineSeconds}s) | Plain prompt: {v.baselineChoiceScore} ({v.baselineSeconds}s)
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {v.checks.map((c, i) => (
                                <span key={i} className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                  c.passed ? "bg-[#EEF7F2] text-[#1E7F4E] border-[#BCE0CC]" : "bg-[#FDF2F1] text-[#C8372D] border-[#F5C6C2]"
                                }`}>
                                  {c.passed ? "PASS" : "MISS"}: {c.name}
                                </span>
                              ))}
                            </div>
                            <div className={`text-xs ${v.honestFailures.length > 0 ? "text-[#C8372D]" : "text-[#1E7F4E]"}`}>
                              {v.honestFailures.length > 0 ? `Honest limits: ${v.honestFailures.join(" | ")}` : "No misses on this visit."}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  </div>
                )}
              </div>

              {/* DESKTOP INSPECTOR & MOBILE BOTTOM SHEET (2C) */}
              {activeTab !== "proof" && (
                <>
                  {sheetOpen && (
                    <div
                      onClick={() => setSheetOpen(false)}
                      className="fixed inset-0 z-40 bg-[#141413]/45 backdrop-blur-[2px] lg:hidden"
                    />
                  )}
                  <aside
                    className={`bg-white border-[#E4E4DF] lg:sticky lg:top-20 lg:max-h-[calc(100vh-160px)] lg:overflow-y-auto lg:rounded-2xl lg:border lg:p-4 lg:shadow-xs
                      max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-50 max-lg:max-h-[88dvh] max-lg:overflow-y-auto max-lg:rounded-t-3xl max-lg:p-4 max-lg:pb-8 max-lg:shadow-2xl max-lg:transition-transform max-lg:duration-200
                      ${sheetOpen ? "max-lg:translate-y-0" : "max-lg:translate-y-full max-lg:pointer-events-none"}`}
                  >
                    <div className="w-11 h-1 rounded-full bg-[#D5D4CC] mx-auto mb-3 lg:hidden" />
                    {!selectedItem ? (
                      <div className="py-10 text-center text-sm text-[#6E6D66]">Tap any blocker or checklist item to inspect evidence or edit.</div>
                    ) : (
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${statusMeta(selectedResult?.status ?? "missing").cls}`}>
                              {statusMeta(selectedResult?.status ?? "missing").label}
                            </span>
                            <h3 className="text-base font-extrabold mt-1">{selectedItem.title}</h3>
                          </div>
                          <button type="button" onClick={() => { setSheetOpen(false); setSelectedItemId(null); }} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center shrink-0">
                            <X className="w-4 h-4" />
                          </button>
                        </div>

                        {selectedItem.description && <p className="text-xs text-[#6E6D66]">{selectedItem.description}</p>}
                        {selectedResult?.note && (
                          <div className="p-2.5 rounded-xl bg-[#F6F6F4] border-l-4 border-l-[#141413] text-xs text-[#141413]">{selectedResult.note}</div>
                        )}

                        {/* Quotes */}
                        {(selectedResult?.evidence ?? []).filter((e) => e.kind === "quote").map((q, i) =>
                          q.kind === "quote" ? (
                            <div key={i} className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs space-y-1">
                              <div className="font-extrabold text-[#141413] tabular-nums">
                                {formatTime(q.timeSeconds)} · {data?.segments[q.segmentIndex]?.speaker || "Speaker"}
                              </div>
                              <div className="text-[#5C5C57]">"{q.quote}"</div>
                            </div>
                          ) : null
                        )}

                        {/* Photo Evidence */}
                        {(selectedResult?.evidence ?? []).filter((e) => e.kind === "photo").map((ev, i) => {
                          if (ev.kind !== "photo") return null;
                          const ph = maps.photoByFile.get(ev.file);
                          return ph ? <PhotoEvidenceCard key={i} url={ph.url} caption={ev.note || ph.file} box={ev.box} /> : null;
                        })}

                        {/* Edit Controls */}
                        <div className="pt-3 border-t border-[#E4E4DF] space-y-2.5">
                          <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#787770]">Edit or override</div>
                          {selectedItem.type === "Image" ? (
                            <div className="space-y-2">
                              {(selectedItem.parts.length > 0 ? selectedItem.parts : [{ id: "", text: selectedItem.title }]).map((part) => {
                                const hasImg = (selectedResult?.images ?? []).some((im) =>
                                  part.id ? im.partId === part.id : Boolean(im.file)
                                );
                                return (
                                  <div key={part.id || "main"} className="p-3 rounded-xl border border-[#E4E4DF] flex items-center justify-between gap-2">
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="text-xs font-bold leading-snug">{part.text}</div>
                                      {"description" in part && part.description && (
                                        <div className="text-[11px] text-[#6E6D66] leading-snug">{part.description}</div>
                                      )}
                                      <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                                        hasImg
                                          ? "bg-[#E9F9F0] text-[#118C53] border-[#B6EBD0]"
                                          : "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                                      }`}>
                                        {hasImg ? "Filled" : "Missing"}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openQrCapture(selectedItem.id, part.id || null, part.text)}
                                      className="h-10 px-3.5 rounded-xl bg-[#141413] text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
                                    >
                                      <Camera className="w-4 h-4" />
                                      <span>{hasImg ? "Retake" : "Take photo"}</span>
                                    </button>
                                  </div>
                                );
                              })}
                              <button
                                type="button"
                                onClick={() => { setNaModal({ itemId: selectedItem.id, title: selectedItem.title }); setNaReason(""); }}
                                className="w-full h-11 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#5C5C57] text-xs font-bold"
                              >
                                Mark Not Applicable
                              </button>
                            </div>
                          ) : selectedItem.type === "Radio" || selectedItem.type === "Checkbox" ? (
                            <div className="space-y-2">
                              {selectedItem.parts.map((part) => {
                                const checked = editPartIds.includes(part.id);
                                return (
                                  <button
                                    key={part.id}
                                    type="button"
                                    onClick={() => {
                                      if (selectedItem.type === "Radio") setEditPartIds([part.id]);
                                      else setEditPartIds((prev) => (prev.includes(part.id) ? prev.filter((x) => x !== part.id) : [...prev, part.id]));
                                    }}
                                    className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border text-left text-sm font-semibold flex items-center justify-between transition ${
                                      checked ? "bg-[#141413] border-[#141413] text-white" : "bg-white border-[#E4E4DF] text-[#141413]"
                                    }`}
                                  >
                                    <span>{part.text}</span>
                                    {checked && <CheckCircle2 className="w-4 h-4 text-white shrink-0" />}
                                  </button>
                                );
                              })}
                              <div className="flex gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={editPartIds.length === 0}
                                  onClick={() => submitOverride({ itemId: selectedItem.id, partIds: editPartIds })}
                                  className="flex-1 h-12 rounded-xl bg-[#141413] text-white text-sm font-extrabold disabled:opacity-40"
                                >
                                  Save &amp; Clear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setNaModal({ itemId: selectedItem.id, title: selectedItem.title }); setNaReason(""); }}
                                  className="h-12 px-4 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#5C5C57] text-sm font-bold"
                                >
                                  N/A
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <textarea
                                rows={3}
                                value={editText}
                                onChange={(e) => setEditText(e.target.value)}
                                placeholder="Enter answer..."
                                className="w-full rounded-xl border border-[#D5D4CC] p-3 text-base sm:text-sm"
                              />
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={!editText.trim()}
                                  onClick={() => submitOverride({ itemId: selectedItem.id, text: editText.trim() })}
                                  className="flex-1 h-12 rounded-xl bg-[#141413] text-white text-sm font-extrabold disabled:opacity-40"
                                >
                                  Save &amp; Clear
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setNaModal({ itemId: selectedItem.id, title: selectedItem.title }); setNaReason(""); }}
                                  className="h-12 px-4 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#5C5C57] text-sm font-bold"
                                >
                                  N/A
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </aside>
                </>
              )}
            </div>
          </main>

          {/* CALM, BIG TOUCH-FRIENDLY BOTTOM CHROME (FLOATING PILL ON DESKTOP) */}
          <div className={`fixed bottom-0 inset-x-0 z-30 bg-white/97 backdrop-blur border-t border-[#E4E4DF] shadow-[0_-4px_20px_rgba(20,20,19,0.06)] pb-safe ${
            activeTab === "proof"
              ? "lg:hidden"
              : "lg:bottom-5 lg:inset-x-auto lg:left-1/2 lg:-translate-x-1/2 lg:w-auto lg:min-w-[560px] lg:rounded-2xl lg:border lg:border-[#E4E4DF] lg:shadow-xl lg:shadow-black/10 lg:pb-0 lg:overflow-hidden"
          }`}>
            {(recording || transcribing) && (
              <div className="bg-[#141413] text-white px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-extrabold tabular-nums">
                    <span className={`w-2.5 h-2.5 rounded-full ${recording ? "bg-[#ED543C] animate-pulse" : "bg-[#16B368] animate-pulse"}`} />
                    <span>{recording ? `Recording ${formatTime(recordSeconds)}` : "Finalizing transcript..."}</span>
                  </div>
                  {recording && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={cancelVoiceNote}
                        className="h-8 px-3 rounded-lg bg-white/15 text-white text-xs font-bold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={toggleVoiceNote}
                        className="h-8 px-3.5 rounded-lg bg-[#ED543C] text-white text-xs font-extrabold"
                      >
                        Stop &amp; Apply
                      </button>
                    </div>
                  )}
                </div>
                <div className="text-xs text-white/85 leading-snug max-h-14 overflow-y-auto">
                  {liveTranscript ? (
                    <span>"{liveTranscript}"</span>
                  ) : (
                    <span className="text-white/55">
                      {recording ? "Listening... live words will appear here as you speak." : "Saving voice note to visit..."}
                    </span>
                  )}
                </div>
              </div>
            )}
            {activeTab !== "proof" && (
              <div className="max-w-2xl mx-auto px-3 py-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={openMultiCamera}
                  className="w-[50px] lg:w-auto lg:px-3.5 h-[50px] lg:h-11 rounded-2xl lg:rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[#141413] flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition text-xs font-bold"
                  title="Multi-shot site camera"
                  aria-label="Multi-shot site camera"
                >
                  <Camera className="w-5 h-5 lg:w-4 lg:h-4" />
                  <span className="hidden lg:inline">Photo</span>
                </button>
                <button
                  type="button"
                  disabled={transcribing}
                  onClick={toggleVoiceNote}
                  title="Record conversation"
                  aria-label={recording ? "Stop and apply voice note" : "Record voice note"}
                  className={`w-[50px] lg:w-auto lg:px-3.5 h-[50px] lg:h-11 rounded-2xl lg:rounded-xl border flex items-center justify-center gap-1.5 shrink-0 active:scale-95 transition disabled:opacity-50 text-xs font-bold ${
                    recording ? "bg-[#ED543C] border-[#ED543C] text-white ring-4 ring-[#ED543C]/25" : "bg-[#F6F6F4] hover:bg-[#EFEFEA] border-[#E4E4DF] text-[#141413]"
                  }`}
                >
                  {recording ? <Square className="w-5 h-5 lg:w-4 lg:h-4" /> : <Mic className="w-5 h-5 lg:w-4 lg:h-4" />}
                  <span className="hidden lg:inline">{recording ? "Stop" : "Voice"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  title="Import files"
                  aria-label="Import visit files"
                  className="w-[50px] lg:w-auto lg:px-3.5 h-[50px] lg:h-11 rounded-2xl lg:rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-[#141413] flex items-center justify-center gap-1.5 shrink-0 active:scale-95 transition text-xs font-bold"
                >
                  <Paperclip className="w-5 h-5 lg:w-4 lg:h-4" />
                  <span className="hidden lg:inline">Import</span>
                </button>
                <button
                  type="button"
                  disabled={analyzing}
                  aria-label="Analyze visit"
                  onClick={() => runAnalyze(false)}
                  className="flex-1 lg:min-w-[170px] h-[50px] lg:h-11 rounded-2xl lg:rounded-xl bg-[#141413] hover:bg-[#262624] text-white font-extrabold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-50"
                >
                  <ShieldCheck className="w-5 h-5 lg:w-4 lg:h-4" />
                  <span>{analyzing ? "Checking..." : "Check Visit"}</span>
                </button>
              </div>
            )}

            <nav className="lg:hidden grid grid-cols-4 gap-1 px-2 py-1.5 border-t border-[#EFEFEA]">
              {([
                ["gate", "Gate", Shield, blockers.length > 0 ? String(blockers.length) : "OK", blockers.length > 0 ? "bg-[#ED543C] text-white" : "bg-[#16B368] text-white"],
                ["checklist", "Checklist", CheckCircle2, `${metrics.ready}/${metrics.total}`, "bg-[#EFEFEA] text-[#141413]"],
                ["flags", "Flags", Flag, String(data?.flags.length ?? 0), (data?.flags.length ?? 0) > 0 ? "bg-[#ED543C] text-white" : "bg-[#EFEFEA] text-[#141413]"],
                ["proof", "Proof", BarChart3, String(proofVisits.length), "bg-[#EFEFEA] text-[#141413]"],
              ] as const).map(([id, label, Icon, badge, badgeCls]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`relative min-h-[58px] rounded-xl flex flex-col items-center justify-center gap-1 text-xs font-bold transition ${
                    activeTab === id ? "bg-[#EFEFEA] text-[#141413]" : "text-[#787770]"
                  }`}
                >
                  <Icon className="w-[22px] h-[22px]" />
                  <span>{label}</span>
                  <span className={`absolute top-1 right-2 px-1.5 min-w-[20px] h-5 rounded-full text-[10px] font-extrabold flex items-center justify-center ${badgeCls}`}>
                    {badge}
                  </span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}

      {/* NEW VISIT MODAL */}
      {newVisitOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setNewVisitOpen(false); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-center justify-center p-4"
        >
          <form onSubmit={createVisit} className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Start New Site Visit</h3>
              <button type="button" onClick={() => setNewVisitOpen(false)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#5C5C57]">Client or Property Name</label>
              <input value={newClientName} onChange={(e) => setNewClientName(e.target.value)} required placeholder="e.g. Weber House, Hauptstr. 12" className="w-full h-12 rounded-xl border border-[#D5D4CC] px-3.5 text-base sm:text-sm" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-bold text-[#5C5C57]">Project Scope</label>
              <input value={newClientSub} onChange={(e) => setNewClientSub(e.target.value)} placeholder="e.g. Oil boiler to Heat pump" className="w-full h-12 rounded-xl border border-[#D5D4CC] px-3.5 text-base sm:text-sm" />
            </div>
            <button type="submit" className="w-full h-12 rounded-xl bg-[#141413] text-white font-extrabold text-sm">Create &amp; Open Visit</button>
          </form>
        </div>
      )}

      {/* IMPORT MODAL */}
      {uploadOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setUploadOpen(false); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Import Visit Files</h3>
              <button type="button" onClick={() => setUploadOpen(false)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs font-bold flex items-center justify-between">
              <span>{data?.photos.length ?? 0} photos · {data?.segments.length ?? 0} transcript segments loaded</span>
              {uploadingFiles && <span className="text-[#ED543C] animate-pulse">Uploading...</span>}
            </div>
            <label className={`relative overflow-hidden w-full h-12 rounded-xl border border-[#D5D4CC] bg-white font-bold text-sm flex items-center justify-center cursor-pointer ${uploadingFiles ? "opacity-50 pointer-events-none" : ""}`}>
              <span>Import transcript (.json)</span>
              <input
                type="file"
                accept=".json,application/json"
                disabled={uploadingFiles}
                className="absolute inset-0 opacity-0 cursor-pointer"
                onChange={(e) => {
                  const input = e.currentTarget;
                  const file = input.files?.[0];
                  if (file) void uploadTranscript(file).finally(() => { input.value = ""; });
                }}
              />
            </label>
            <label className={`relative overflow-hidden w-full h-12 rounded-xl border border-[#D5D4CC] bg-white font-bold text-sm flex items-center justify-center cursor-pointer ${uploadingFiles ? "opacity-50 pointer-events-none" : ""}`}>
              <span>{uploadingFiles ? "Uploading photos..." : "Import photos (JPEG / PNG)"}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/*"
                multiple
                disabled={uploadingFiles}
                className="absolute inset-0 opacity-0 cursor-pointer"
                onChange={(e) => {
                  const input = e.currentTarget;
                  const files = input.files ? Array.from(input.files) : [];
                  if (files.length) void uploadPhotos(files).finally(() => { input.value = ""; });
                }}
              />
            </label>
            <button type="button" disabled={uploadingFiles} onClick={() => { setUploadOpen(false); runAnalyze(false); }} className="w-full h-12 rounded-xl bg-[#141413] text-white font-extrabold text-sm disabled:opacity-40">Analyze visit now</button>
          </div>
        </div>
      )}

      {/* PHOTO CAPTURE & SINGLE HOMEOWNER GUIDE MODAL */}
      {qrModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setQrModal(null); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-end lg:items-center justify-center p-0 lg:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl lg:rounded-3xl bg-white p-5 pb-8 lg:pb-5 shadow-2xl space-y-3.5">
            <div className="w-11 h-1 rounded-full bg-[#D5D4CC] mx-auto lg:hidden" />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold truncate">{qrModal.title}</h3>
                {qrModal.subtitle && <p className="text-xs text-[#6E6D66] mt-0.5">{qrModal.subtitle}</p>}
              </div>
              <button type="button" onClick={() => setQrModal(null)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center shrink-0"><X className="w-4 h-4" /></button>
            </div>

            {qrModal.mode === "slot" && (
              <div className="space-y-2">
                <label className="relative overflow-hidden w-full h-14 rounded-2xl bg-[#141413] text-white font-extrabold text-[15px] flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition shadow-md">
                  <Camera className="w-5 h-5" />
                  <span>Open camera &amp; verify</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="absolute inset-0 opacity-0 cursor-pointer"
                    onChange={(e) => {
                      const input = e.currentTarget;
                      const file = input.files?.[0];
                      if (file) void handleQrFile(file).finally(() => { input.value = ""; });
                    }}
                  />
                </label>
                <label className="relative overflow-hidden w-full h-11 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] font-bold text-xs flex items-center justify-center cursor-pointer active:scale-[0.98] transition">
                  <span>Choose from gallery</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="absolute inset-0 opacity-0 cursor-pointer"
                    onChange={(e) => {
                      const input = e.currentTarget;
                      const file = input.files?.[0];
                      if (file) void handleQrFile(file).finally(() => { input.value = ""; });
                    }}
                  />
                </label>
              </div>
            )}

            {qrModal.status && (
              <div className={`p-3.5 rounded-2xl text-xs font-bold text-center border ${
                qrModal.status.startsWith("ACCEPTED")
                  ? "bg-[#E9F9F0] text-[#118C53] border-[#B6EBD0]"
                  : qrModal.status.startsWith("REFUSED")
                    ? "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                    : "bg-[#F6F6F4] text-[#141413] border-[#E4E4DF]"
              }`}>
                {qrModal.status}
              </div>
            )}

            {qrModal.mode === "visit" ? (
              qrModal.loading ? (
                <div className="py-6 text-center text-sm text-[#6E6D66]">Generating guided homeowner link...</div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3.5 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] flex flex-col items-center gap-2.5">
                    {qrModal.qr && <img src={qrModal.qr} alt="Homeowner photo guide QR" className="w-48 h-48 rounded-xl bg-white p-2" />}
                    {qrModal.url && (
                      <a href={qrModal.url} target="_blank" rel="noreferrer" className="text-xs text-[#141413] underline break-all text-center">
                        {qrModal.url}
                      </a>
                    )}
                  </div>
                  {qrModal.url && (
                    <div className="space-y-2.5">
                      <form onSubmit={sendHomeownerSms} className="flex gap-2">
                        <input
                          type="tel"
                          value={smsPhone}
                          onChange={(e) => setSmsPhone(e.target.value)}
                          placeholder="Homeowner phone (+49...)"
                          className="flex-1 h-12 rounded-2xl border border-[#D5D4CC] bg-white px-3.5 text-base sm:text-sm font-medium"
                        />
                        <button
                          type="submit"
                          disabled={smsSending || !smsPhone.trim()}
                          className="h-12 px-4 rounded-2xl bg-[#141413] text-white font-extrabold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-40 shrink-0"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>{smsSending ? "Sending..." : "Send SMS"}</span>
                        </button>
                      </form>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={shareQrUrl}
                          className="flex-1 h-11 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] font-extrabold text-xs flex items-center justify-center gap-2 active:scale-[0.98] transition"
                        >
                          <Share2 className="w-4 h-4" />
                          <span>Share link</span>
                        </button>
                        <button
                          type="button"
                          onClick={copyQrUrl}
                          className="h-11 px-4 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] font-extrabold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
                        >
                          {qrModal.copied ? <Check className="w-4 h-4 text-[#118C53]" /> : <Copy className="w-4 h-4" />}
                          <span>{qrModal.copied ? "Copied" : "Copy"}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : (
              <>
                <div className="hidden lg:block">
                  {qrModal.loading ? (
                    <div className="py-6 text-center text-sm text-[#6E6D66]">Generating phone capture QR...</div>
                  ) : (
                    <div className="p-3 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] flex flex-col items-center gap-2">
                      <div className="text-[11px] font-bold text-[#6E6D66]">Scan on phone or copy link</div>
                      {qrModal.qr && <img src={qrModal.qr} alt="Capture QR" className="w-44 h-44 rounded-xl bg-white p-2" />}
                      {qrModal.url && (
                        <button type="button" onClick={copyQrUrl} className="h-9 px-3 rounded-lg bg-white border border-[#E4E4DF] text-xs font-bold flex items-center gap-1.5">
                          {qrModal.copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{qrModal.copied ? "Copied" : "Copy link"}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <details className="lg:hidden rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] p-3">
                  <summary className="text-xs font-bold text-[#5C5C57] cursor-pointer list-none flex items-center justify-between">
                    <span>Need a link for another phone?</span>
                    <ChevronRight className="w-4 h-4" />
                  </summary>
                  <div className="pt-3 flex flex-col items-center gap-2">
                    {qrModal.qr && <img src={qrModal.qr} alt="Capture QR" className="w-40 h-40 rounded-xl bg-white p-2" />}
                    {qrModal.url && (
                      <button type="button" onClick={copyQrUrl} className="w-full h-10 rounded-xl bg-white border border-[#E4E4DF] text-xs font-bold flex items-center justify-center gap-1.5">
                        {qrModal.copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{qrModal.copied ? "Copied" : "Copy link"}</span>
                      </button>
                    )}
                  </div>
                </details>
              </>
            )}
          </div>
        </div>
      )}

      {/* N/A MODAL */}
      {naModal && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setNaModal(null); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!naReason.trim()) return;
              submitOverride({ itemId: naModal.itemId, notApplicableReason: naReason.trim() });
              setNaModal(null);
            }}
            className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold truncate">Not applicable: {naModal.title}</h3>
              <button type="button" onClick={() => setNaModal(null)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center"><X className="w-4 h-4" /></button>
            </div>
            <textarea
              rows={3}
              required
              value={naReason}
              onChange={(e) => setNaReason(e.target.value)}
              placeholder="Why does this item not apply?"
              className="w-full rounded-xl border border-[#D5D4CC] p-3 text-base sm:text-sm"
            />
            <button type="submit" className="w-full h-12 rounded-xl bg-[#141413] text-white font-extrabold text-sm">Save as N/A</button>
          </form>
        </div>
      )}

      {/* MULTI-SHOT LIVE CAMERA OVERLAY */}
      {cameraOpen && (
        <div className="fixed inset-0 z-[55] bg-[#141413] text-white flex flex-col">
          <div className="px-4 py-3 pt-safe flex items-center justify-between gap-2 border-b border-white/10">
            <div className="min-w-0">
              <div className="text-sm font-extrabold">Multi-Shot Site Camera</div>
              <div className="text-xs text-white/65 tabular-nums">
                {burstShots.length} snapped · {photoBlockerCount} photo blocker{photoBlockerCount === 1 ? "" : "s"} left
              </div>
            </div>
            <button type="button" onClick={stopCamera} className="h-10 px-4 rounded-full bg-white text-[#141413] text-xs font-extrabold shrink-0">
              Done
            </button>
          </div>

          <div className="flex-1 relative bg-black flex items-center justify-center overflow-hidden">
            {cameraFlash && <div className="absolute inset-0 z-20 bg-white/80 pointer-events-none" />}
            {cameraError ? (
              <div className="p-6 text-center space-y-4 max-w-xs">
                <div className="text-sm text-white/85">{cameraError}</div>
                <label className="relative overflow-hidden w-full h-12 rounded-2xl bg-white text-[#141413] font-extrabold text-sm flex items-center justify-center gap-2 cursor-pointer">
                  <Camera className="w-4 h-4" />
                  <span>Open Device Camera</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="absolute inset-0 opacity-0 cursor-pointer"
                    onChange={(e) => {
                      const input = e.currentTarget;
                      const files = input.files ? Array.from(input.files) : [];
                      if (files.length) void snapMultipleFiles(files).finally(() => { input.value = ""; });
                    }}
                  />
                </label>
              </div>
            ) : (
              <video ref={videoRef} playsInline muted autoPlay className="w-full h-full object-cover" />
            )}
          </div>

          {burstShots.length > 0 && (
            <div className="px-3 py-2 bg-black/80 flex gap-2 overflow-x-auto no-scrollbar border-t border-white/10">
              {burstShots.map((s) => (
                <div key={s.id} className="relative shrink-0">
                  <img src={s.preview} alt="Captured" className="w-14 h-14 rounded-xl object-cover border border-white/25" />
                  <span className={`absolute -bottom-1 inset-x-0.5 text-center text-[9px] font-extrabold rounded px-1 truncate ${
                    s.status === "ok" ? "bg-[#16B368] text-white" : s.status === "flagged" ? "bg-[#ED543C] text-white" : "bg-black/80 text-white"
                  }`}>
                    {s.status === "uploading" ? "..." : s.note || s.status}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="px-5 py-4 pb-safe bg-[#141413] border-t border-white/10 flex items-center justify-between gap-4">
            <label className="relative overflow-hidden h-12 px-4 rounded-2xl bg-white/15 text-white text-xs font-bold flex items-center justify-center cursor-pointer">
              <span>Gallery (Multi)</span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="absolute inset-0 opacity-0 cursor-pointer"
                onChange={(e) => {
                  const input = e.currentTarget;
                  const files = input.files ? Array.from(input.files) : [];
                  if (files.length) void snapMultipleFiles(files).finally(() => { input.value = ""; });
                }}
              />
            </label>

            <button
              type="button"
              onClick={captureVideoFrame}
              disabled={Boolean(cameraError)}
              aria-label="Take photo"
              className="w-[72px] h-[72px] rounded-full bg-white border-4 border-white/35 active:scale-90 transition disabled:opacity-30 shrink-0"
            />

            <button type="button" onClick={stopCamera} className="h-12 px-4 rounded-2xl bg-white/15 text-white text-xs font-bold">
              Finish ({burstShots.length})
            </button>
          </div>
        </div>
      )}

      {/* VISIT SOURCES DRAWER (Photos + Transcript & Voice Notes) */}
      {sourcesOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setSourcesOpen(null); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-end lg:items-center justify-center p-0 lg:p-4"
        >
          <div className="w-full max-w-xl max-h-[86dvh] rounded-t-3xl lg:rounded-3xl bg-white flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-[#E4E4DF] space-y-3">
              <div className="w-11 h-1 rounded-full bg-[#D5D4CC] mx-auto lg:hidden" />
              <div className="flex items-center justify-between">
                <h3 className="text-base font-extrabold">Added to This Visit</h3>
                <button type="button" onClick={() => setSourcesOpen(null)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF]">
                <button
                  type="button"
                  onClick={() => setSourcesOpen("photos")}
                  className={`h-10 rounded-xl text-xs font-extrabold transition ${sourcesOpen === "photos" ? "bg-[#141413] text-white" : "text-[#5C5C57]"}`}
                >
                  Photos ({data?.photos.length ?? 0})
                </button>
                <button
                  type="button"
                  onClick={() => setSourcesOpen("transcript")}
                  className={`h-10 rounded-xl text-xs font-extrabold transition ${sourcesOpen === "transcript" ? "bg-[#141413] text-white" : "text-[#5C5C57]"}`}
                >
                  Transcript &amp; Notes ({data?.segments.length ?? 0})
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 pb-8">
              {sourcesOpen === "photos" ? (
                (data?.photos.length ?? 0) === 0 ? (
                  <div className="py-10 text-center text-sm text-[#6E6D66]">No photos added yet. Tap the Camera button to snap multiple photos.</div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {data!.photos.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setLightboxPhoto(p)}
                        className="text-left rounded-2xl overflow-hidden border border-[#E4E4DF] bg-[#F6F6F4] active:scale-[0.98] transition"
                      >
                        <img src={p.url} alt={p.file} loading="lazy" className="w-full h-28 object-cover bg-[#1C1C1A]" />
                        <div className="p-2 space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[11px] font-bold truncate">{p.file}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-extrabold ${p.usable ? "bg-[#E9F9F0] text-[#118C53]" : "bg-[#FEF0EC] text-[#D94326]"}`}>
                              {p.usable ? "OK" : "FLAG"}
                            </span>
                          </div>
                          {!p.usable && p.issues.length > 0 && (
                            <div className="text-[10px] text-[#D94326] leading-tight">{p.issues.join(", ")}</div>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : (data?.segments.length ?? 0) === 0 ? (
                <div className="py-10 text-center text-sm text-[#6E6D66]">No transcript or voice notes yet. Tap the Mic button to record.</div>
              ) : (
                <div className="space-y-2">
                  {data!.segments.map((seg, i) => {
                    const isHomeowner = /homeowner|customer|client/i.test(seg.speaker);
                    return (
                      <div key={i} className="p-3 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${
                            isHomeowner
                              ? "bg-[#FEF0EC] text-[#D94326] border-[#FACBC0]"
                              : "bg-[#141413] text-white border-[#141413]"
                          }`}>
                            {seg.speaker}
                          </span>
                          <span className="text-[11px] font-bold text-[#6E6D66] tabular-nums">{formatTime(seg.timeSeconds)}</span>
                        </div>
                        <div className="text-[#141413] leading-relaxed">{seg.text}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ASK COPILOT VOICE ASSISTANT SHEET */}
      {askOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) closeAskSheet(); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-end lg:items-center justify-center p-0 lg:p-4"
        >
          <div className="w-full max-w-md max-h-[85dvh] rounded-t-3xl lg:rounded-3xl bg-white flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-[#E4E4DF] space-y-2">
              <div className="w-11 h-1 rounded-full bg-[#D5D4CC] mx-auto lg:hidden" />
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold truncate">Ask VisitProof</h3>
                  <p className="text-xs text-[#6E6D66] truncate">
                    Real-time Gradium voice · {data?.activeVisit?.clientName || "this visit"}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {callMode && (
                    <button
                      type="button"
                      onClick={stopCallMode}
                      className="h-9 px-3 rounded-xl text-xs font-extrabold flex items-center gap-1.5 active:scale-95 transition bg-[#ED543C] text-white"
                    >
                      <PhoneOff className="w-3.5 h-3.5" />
                      <span>End Call</span>
                    </button>
                  )}
                  <button type="button" onClick={closeAskSheet} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center shrink-0">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {callMode ? (
              <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-5 bg-[#FAF9F7]">
                <div
                  className={`w-28 h-28 rounded-full flex items-center justify-center shadow-lg transition-all duration-300 ${
                    callState === "speaking"
                      ? "bg-gradient-to-br from-[#16B368] to-[#118C53] scale-105 ring-8 ring-[#16B368]/20"
                      : callState === "thinking"
                        ? "bg-[#141413] scale-95 animate-pulse ring-8 ring-[#141413]/15"
                        : "bg-gradient-to-br from-[#F27127] via-[#ED543C] to-[#E6496E] ring-8 ring-[#ED543C]/20"
                  }`}
                >
                  <AudioLines className="w-11 h-11 text-white" />
                </div>

                <div className="space-y-1.5 max-w-xs">
                  <div className="text-xs font-extrabold uppercase tracking-widest text-[#787770]">
                    {callState === "connecting"
                      ? "Connecting to Gradium..."
                      : callState === "listening"
                        ? "Listening (hands-free)"
                        : callState === "thinking"
                          ? "Checking visit evidence..."
                          : "Speaking"}
                  </div>
                  <p className="text-sm font-bold text-[#141413] min-h-[44px] leading-relaxed">
                    {callLiveText ||
                      (callState === "listening"
                        ? "Ask a question or say an update (e.g. 'Set meter cabinet replacement to Yes')."
                        : "")}
                  </p>
                </div>

                <div className="flex items-center gap-2.5 w-full pt-2">
                  {callState === "speaking" ? (
                    <button
                      type="button"
                      onClick={interruptCall}
                      className="flex-1 h-12 rounded-2xl bg-[#141413] text-white text-sm font-extrabold"
                    >
                      Interrupt &amp; Speak
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const ws = callSessionRef.current?.ws;
                        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "commit" }));
                      }}
                      disabled={!callLiveText || callState !== "listening"}
                      className="flex-1 h-12 rounded-2xl bg-[#141413] text-white text-sm font-extrabold disabled:opacity-35"
                    >
                      Send Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={stopCallMode}
                    className="h-12 px-5 rounded-2xl bg-[#ED543C] text-white text-sm font-extrabold flex items-center gap-1.5"
                  >
                    <PhoneOff className="w-4 h-4" />
                    <span>End</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div ref={askScrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
                  {askHistory.length === 0 && !askPendingQuestion ? (
                    <div className="space-y-3 py-2">
                      <p className="text-xs text-[#6E6D66]">
                        Tap <strong>Call Mode</strong> above for hands-free real-time voice, or try a quick question:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {[
                          "What do I still need to ask the homeowner?",
                          "Which photos are still missing?",
                          "Are there any red flags or conflicts?",
                        ].map((q) => (
                          <button
                            key={q}
                            type="button"
                            disabled={askBusy}
                            onClick={() => void askTextQuestion(q)}
                            className="text-left px-3 py-2 rounded-xl bg-[#F6F6F4] hover:bg-[#EFEFEA] border border-[#E4E4DF] text-xs font-bold text-[#141413] active:scale-[0.98] transition disabled:opacity-50"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {askHistory.map((turn) => (
                        <div key={turn.id} className="space-y-2">
                          <div className="ml-8 p-3 rounded-2xl rounded-tr-sm bg-[#141413] text-white text-xs font-semibold">
                            {turn.question}
                          </div>
                          <div className="mr-6 p-3.5 rounded-2xl rounded-tl-sm bg-[#F6F6F4] border border-[#E4E4DF] text-xs text-[#141413] space-y-2">
                            {Boolean(turn.updatedCount && turn.updatedCount > 0) && (
                              <span className="inline-block px-2 py-0.5 rounded-full bg-[#E9F9F0] text-[#118C53] border border-[#B6EBD0] text-[10px] font-extrabold">
                                Updated {turn.updatedCount} checklist item{turn.updatedCount === 1 ? "" : "s"}
                              </span>
                            )}
                            <p className="leading-relaxed">{turn.answer}</p>
                            {turn.audioBase64 && (
                              <button
                                type="button"
                                onClick={() => void playBase64Wav(turn.audioBase64!)}
                                className="h-8 px-2.5 rounded-lg bg-white border border-[#E4E4DF] text-[11px] font-bold text-[#141413] inline-flex items-center gap-1.5"
                              >
                                <Volume2 className="w-3.5 h-3.5" />
                                <span>Replay voice</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {askPendingQuestion && (
                        <div className="space-y-2">
                          <div className="ml-8 p-3 rounded-2xl rounded-tr-sm bg-[#141413] text-white text-xs font-semibold opacity-85">
                            {askPendingQuestion}
                          </div>
                          <div className="mr-6 p-3 rounded-2xl rounded-tl-sm bg-[#F6F6F4] border border-[#E4E4DF] text-xs font-bold text-[#6E6D66] animate-pulse">
                            Checking visit evidence...
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="p-4 pb-safe border-t border-[#E4E4DF] bg-[#FAF9F7] space-y-2.5">
                  <button
                    type="button"
                    disabled={askBusy}
                    onClick={startCallMode}
                    className="w-full h-14 rounded-2xl bg-[#141413] text-white font-extrabold text-sm flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-50"
                  >
                    <Phone className="w-5 h-5 text-[#16B368]" />
                    <span>Start Hands-Free Call Mode</span>
                  </button>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void askTextQuestion(askInput);
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      value={askInput}
                      onChange={(e) => setAskInput(e.target.value)}
                      disabled={askBusy}
                      placeholder="Or type a question..."
                      className="flex-1 h-11 rounded-xl border border-[#D5D4CC] bg-white px-3 text-base sm:text-sm font-medium"
                    />
                    <button
                      type="submit"
                      disabled={askBusy || !askInput.trim()}
                      aria-label="Send question"
                      className="w-11 h-11 rounded-xl bg-[#141413] text-white flex items-center justify-center disabled:opacity-40 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* PHOTO LIGHTBOX */}
      {lightboxPhoto && (
        <div
          onClick={() => setLightboxPhoto(null)}
          className="fixed inset-0 z-[65] bg-black/90 flex flex-col items-center justify-center p-4 gap-3"
        >
          <button
            type="button"
            onClick={() => setLightboxPhoto(null)}
            aria-label="Close photo preview"
            className="self-end w-10 h-10 rounded-full bg-white/15 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxPhoto.url}
            alt={lightboxPhoto.file}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[78dvh] rounded-2xl object-contain"
          />
          <div className="text-xs text-white/80 font-bold text-center">
            {lightboxPhoto.file}
            {!lightboxPhoto.usable && lightboxPhoto.issues.length > 0 ? ` · ${lightboxPhoto.issues.join(", ")}` : ""}
          </div>
        </div>
      )}

      {/* VONAGE 2FA SIGN-OFF MODAL */}
      {twoFaOpen && (
        <div
          onClick={(e) => { if (e.target === e.currentTarget) setTwoFaOpen(false); }}
          className="fixed inset-0 z-50 bg-[#141413]/50 flex items-end lg:items-center justify-center p-0 lg:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl lg:rounded-3xl bg-white p-5 pb-safe shadow-2xl space-y-4">
            <div className="w-11 h-1 rounded-full bg-[#D5D4CC] mx-auto lg:hidden" />
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-extrabold truncate">Consultant Sign-Off (Vonage 2FA)</h3>
                <p className="text-xs text-[#6E6D66] mt-0.5">
                  Verify your identity with a 6-digit SMS code to lock and export {data?.activeVisit?.clientName || "this visit"}.
                </p>
              </div>
              <button type="button" onClick={() => setTwoFaOpen(false)} className="w-9 h-9 rounded-full bg-[#F6F6F4] flex items-center justify-center shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>

            {twoFaVerified ? (
              <div className="space-y-3">
                <div className="p-4 rounded-2xl bg-[#E9F9F0] border border-[#B6EBD0] text-[#118C53] text-xs font-bold flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>Access granted. Identity verified via Vonage 2FA. Handoff &amp; export unlocked.</span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { void copyHandoffSummary(); setTwoFaOpen(false); }}
                    className="flex-1 h-12 rounded-2xl bg-[#141413] text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
                  >
                    <Copy className="w-4 h-4" />
                    <span>Copy Handoff</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { exportVisitJson(); setTwoFaOpen(false); }}
                    className="flex-1 h-12 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#141413] text-xs font-extrabold flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    <span>Export JSON</span>
                  </button>
                </div>
              </div>
            ) : !twoFaReqId ? (
              <form onSubmit={startTwoFa} className="space-y-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#5C5C57]">Consultant mobile number</label>
                  <input
                    type="tel"
                    required
                    value={twoFaPhone}
                    onChange={(e) => setTwoFaPhone(e.target.value)}
                    placeholder="+49 170 1234567"
                    className="w-full h-12 rounded-xl border border-[#D5D4CC] px-3.5 text-base sm:text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={twoFaBusy || !twoFaPhone.trim()}
                  className="w-full h-12 rounded-2xl bg-[#141413] text-white font-extrabold text-sm disabled:opacity-40"
                >
                  {twoFaBusy ? "Sending 6-digit code..." : "Send 2FA Code via Vonage"}
                </button>
              </form>
            ) : (
              <form onSubmit={verifyTwoFa} className="space-y-3">
                <div className="p-3 rounded-xl bg-[#F6F6F4] border border-[#E4E4DF] text-xs text-[#5C5C57]">
                  Code sent via Vonage Verify to <strong className="text-[#141413]">{twoFaSentTo}</strong>.
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-[#5C5C57]">Enter 6-digit verification code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    required
                    value={twoFaCode}
                    onChange={(e) => setTwoFaCode(e.target.value)}
                    placeholder="123456"
                    className="w-full h-12 rounded-xl border border-[#D5D4CC] px-3.5 text-base sm:text-sm tracking-widest font-extrabold text-center"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={twoFaBusy || twoFaCode.trim().length < 4}
                    className="flex-1 h-12 rounded-2xl bg-[#141413] text-white font-extrabold text-sm disabled:opacity-40"
                  >
                    {twoFaBusy ? "Verifying..." : "Verify & Unlock"}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setTwoFaReqId(null); setTwoFaCode(""); setTwoFaResult(null); }}
                    className="h-12 px-4 rounded-2xl bg-[#F6F6F4] border border-[#E4E4DF] text-[#5C5C57] text-xs font-bold"
                  >
                    Resend
                  </button>
                </div>
              </form>
            )}

            {twoFaResult && !twoFaVerified && (
              <div className="p-3 rounded-2xl bg-[#FEF0EC] border border-[#FACBC0] text-[#D94326] text-xs font-bold text-center">
                Access denied: {twoFaResult.msg}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TOAST */}
      {toast && (
        <div className="fixed bottom-36 lg:bottom-20 left-1/2 -translate-x-1/2 z-[60] bg-[#141413] text-white px-4 py-2.5 rounded-full text-xs font-bold shadow-xl flex items-center gap-2 max-w-[90vw]">
          {toast.tone === "ok" ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#16B368] shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[#E8C58E] shrink-0" />
          )}
          <span className="truncate">{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
