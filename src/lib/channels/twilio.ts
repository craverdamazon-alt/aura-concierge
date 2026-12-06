export function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildTwimlMessage(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeXml(
    text.slice(0, 1500)
  )}</Message></Response>`;
}

export function buildTwimlVoiceGather(params: {
  prompt: string;
  actionUrl: string;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Gather input="speech" speechTimeout="auto" action="${escapeXml(
    params.actionUrl
  )}" method="POST">
    <Say voice="Polly.Joanna-Neural">${escapeXml(params.prompt)}</Say>
  </Gather>
  <Say voice="Polly.Joanna-Neural">I did not catch that. Call back anytime you need Aura.</Say>
</Response>`;
}

export async function sendTwilioMessage(params: {
  to: string;
  body: string;
  isWhatsApp?: boolean;
}): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const from = params.isWhatsApp
    ? process.env.TWILIO_WHATSAPP_NUMBER?.trim() ||
      (process.env.TWILIO_PHONE_NUMBER?.trim()
        ? `whatsapp:${process.env.TWILIO_PHONE_NUMBER.trim()}`
        : "")
    : process.env.TWILIO_PHONE_NUMBER?.trim();

  if (!sid || !token || !from) return false;

  const to =
    params.isWhatsApp && !params.to.startsWith("whatsapp:")
      ? `whatsapp:${params.to}`
      : params.to;

  const auth = Buffer.from(`${sid}:${token}`).toString("base64");
  const form = new URLSearchParams({
    From: from,
    To: to,
    Body: params.body.slice(0, 1500),
  });

  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    }
  );

  return res.ok;
}

export function isAllowedPhone(from: string): boolean {
  const owner = process.env.CONCIERGE_OWNER_PHONE?.trim();
  if (!owner) return true;
  const normalizedFrom = from.replace(/^whatsapp:/i, "").trim();
  return normalizedFrom === owner;
}
