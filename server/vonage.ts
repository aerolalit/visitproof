import { HttpError, maskPii } from "./security.ts";

export function normalizePhoneDigits(raw: string): string {
  const cleaned = raw.trim().replace(/[\s\-().]/g, "");
  const withoutPrefix = cleaned.startsWith("+")
    ? cleaned.slice(1)
    : cleaned.startsWith("00")
      ? cleaned.slice(2)
      : cleaned;
  if (!/^\d{8,15}$/.test(withoutPrefix)) {
    throw new HttpError(400, "Enter a valid phone number with country code (for example +491701234567)");
  }
  return withoutPrefix;
}

export async function sendVonageSms(
  toRaw: string,
  text: string
): Promise<{ messageId: string; to: string }> {
  const apiKey = process.env.VONAGE_API_KEY?.trim();
  const apiSecret = process.env.VONAGE_API_SECRET?.trim();
  if (!apiKey || !apiSecret) {
    throw new HttpError(503, "Vonage SMS is not configured yet (VONAGE_API_KEY/VONAGE_API_SECRET missing)");
  }

  const toDigits = normalizePhoneDigits(toRaw);
  const bodyText = text.trim();
  if (!bodyText) {
    throw new HttpError(400, "SMS text is required");
  }

  const res = await fetch("https://rest.nexmo.com/sms/json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      api_secret: apiSecret,
      from: process.env.VONAGE_FROM?.trim() || "VisitProof",
      to: toDigits,
      text: bodyText,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    messages?: { status?: string; "message-id"?: string; "error-text"?: string }[];
  };
  const first = payload.messages?.[0];
  if (!res.ok || !first || first.status !== "0") {
    const errDetail = maskPii(first?.["error-text"] || `HTTP ${res.status}`);
    throw new HttpError(502, `Vonage SMS failed: ${errDetail}`);
  }

  return {
    messageId: first["message-id"] || "sent",
    to: `+${toDigits}`,
  };
}
