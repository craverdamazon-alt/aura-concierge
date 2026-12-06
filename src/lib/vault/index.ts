import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface VaultEntry {
  id: string;
  label: string;
  domain: string; // e.g. "opentable.com" or "rustdesk" (non-web note/app)
  username: string;
  password: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultEntryMetadata {
  id: string;
  label: string;
  domain: string;
  username: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
  autoLockAt: string | null;
  entryCount: number;
  entries: VaultEntryMetadata[];
}

interface EncryptedVaultFile {
  version: 1;
  kdf: "scrypt";
  kdfParams: {
    N: number;
    r: number;
    p: number;
    keyLen: number;
  };
  saltBase64: string;
  ivBase64: string;
  authTagBase64: string;
  ciphertextBase64: string;
}

interface VaultRuntimeState {
  derivedKey: Buffer | null;
  salt: Buffer | null;
  kdfParams: { N: number; r: number; p: number; keyLen: number } | null;
  entries: VaultEntry[];
  autoLockAt: number | null;
  lockTimer: ReturnType<typeof setTimeout> | null;
}

declare global {
  var __conciergeVaultState: VaultRuntimeState | undefined;
}

const DEFAULT_AUTO_LOCK_MS = 15 * 60 * 1000; // 15 minutes

// Lower N only in unit tests so Vitest stays fast while production uses full N=65536 (64 MB RAM-hard)
function getScryptParams() {
  const isTest = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  return {
    N: isTest ? 16384 : 65536,
    r: 8,
    p: 1,
    keyLen: 32,
  };
}

const state: VaultRuntimeState =
  globalThis.__conciergeVaultState ??
  (globalThis.__conciergeVaultState = {
    derivedKey: null,
    salt: null,
    kdfParams: null,
    entries: [],
    autoLockAt: null,
    lockTimer: null,
  });

function resolveVaultPath(): string {
  const configured =
    process.env.CONCIERGE_VAULT_PATH || ".concierge-data/vault.enc";
  return path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
}

function toMetadata(entry: VaultEntry): VaultEntryMetadata {
  return {
    id: entry.id,
    label: entry.label,
    domain: entry.domain,
    username: entry.username,
    notes: entry.notes,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withScheme = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const host = new URL(withScheme).hostname.toLowerCase();
    return host.replace(/^www\./, "");
  } catch {
    return trimmed.replace(/^www\./, "");
  }
}

/**
 * Strict anti-phishing domain check executed in TypeScript (never trusted to the LLM).
 * Only permits HTTPS (or localhost for testing) and exact host or true subdomain match.
 */
export function isDomainAllowedForAutofill(
  pageUrl: string,
  entryDomain: string
): { allowed: boolean; reason: string } {
  const targetDomain = normalizeDomain(entryDomain);
  if (!targetDomain || !targetDomain.includes(".")) {
    return {
      allowed: false,
      reason: `Vault entry domain "${entryDomain}" is not a web domain (manual copy only).`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return { allowed: false, reason: "Active browser URL is invalid." };
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
  const isLocal = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol !== "https:" && !isLocal) {
    return {
      allowed: false,
      reason: `Refused to autofill credentials over insecure protocol (${parsed.protocol}). HTTPS is required.`,
    };
  }

  if (host === targetDomain || host.endsWith(`.${targetDomain}`)) {
    return { allowed: true, reason: `Matched allowed domain ${targetDomain}` };
  }

  return {
    allowed: false,
    reason: `Domain mismatch: active site "${host}" does not match allowed vault domain "${targetDomain}".`,
  };
}

function deriveKey(
  masterPassword: string,
  salt: Buffer,
  params: { N: number; r: number; p: number; keyLen: number }
): Buffer {
  return crypto.scryptSync(masterPassword, salt, params.keyLen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: 128 * 1024 * 1024,
  });
}

function scheduleAutoLock() {
  if (state.lockTimer) {
    clearTimeout(state.lockTimer);
    state.lockTimer = null;
  }
  if (!state.derivedKey) {
    state.autoLockAt = null;
    return;
  }
  const timeoutMs = DEFAULT_AUTO_LOCK_MS;
  state.autoLockAt = Date.now() + timeoutMs;
  state.lockTimer = setTimeout(() => {
    lockVault();
  }, timeoutMs);
}

function persistUnlockedVault() {
  if (!state.derivedKey || !state.salt || !state.kdfParams) {
    throw new Error("Vault is locked");
  }

  const vaultPath = resolveVaultPath();
  fs.mkdirSync(path.dirname(vaultPath), { recursive: true });

  // Always generate a fresh 96-bit random IV on every write (mandatory for AES-GCM security)
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", state.derivedKey, iv);
  const plaintext = Buffer.from(JSON.stringify({ entries: state.entries }), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  plaintext.fill(0);

  const envelope: EncryptedVaultFile = {
    version: 1,
    kdf: "scrypt",
    kdfParams: state.kdfParams,
    saltBase64: state.salt.toString("base64"),
    ivBase64: iv.toString("base64"),
    authTagBase64: authTag.toString("base64"),
    ciphertextBase64: encrypted.toString("base64"),
  };

  // Atomic write via temp file to avoid corruption if power drops mid-write
  const tmpPath = `${vaultPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { mode: 0o600 });
  fs.renameSync(tmpPath, vaultPath);
}

export function isVaultInitialized(): boolean {
  return fs.existsSync(resolveVaultPath());
}

export function getVaultStatus(): VaultStatus {
  const initialized = isVaultInitialized();
  const unlocked = Boolean(state.derivedKey);
  return {
    initialized,
    unlocked,
    autoLockAt:
      unlocked && state.autoLockAt ? new Date(state.autoLockAt).toISOString() : null,
    entryCount: unlocked ? state.entries.length : 0,
    entries: unlocked ? state.entries.map(toMetadata) : [],
  };
}

export function initializeVault(masterPassword: string): VaultStatus {
  if (isVaultInitialized()) {
    throw new Error("Vault is already initialized. Use unlock instead.");
  }
  if (!masterPassword || masterPassword.length < 10) {
    throw new Error("Master password must be at least 10 characters long.");
  }

  const salt = crypto.randomBytes(32);
  const kdfParams = getScryptParams();
  const key = deriveKey(masterPassword, salt, kdfParams);

  state.derivedKey = key;
  state.salt = salt;
  state.kdfParams = kdfParams;
  state.entries = [];

  persistUnlockedVault();
  scheduleAutoLock();
  return getVaultStatus();
}

export function unlockVault(masterPassword: string): VaultStatus {
  const vaultPath = resolveVaultPath();
  if (!fs.existsSync(vaultPath)) {
    throw new Error("Vault has not been initialized yet.");
  }

  const raw = fs.readFileSync(vaultPath, "utf8");
  const envelope = JSON.parse(raw) as EncryptedVaultFile;
  if (envelope.version !== 1 || envelope.kdf !== "scrypt") {
    throw new Error("Unsupported vault format.");
  }

  const salt = Buffer.from(envelope.saltBase64, "base64");
  const iv = Buffer.from(envelope.ivBase64, "base64");
  const authTag = Buffer.from(envelope.authTagBase64, "base64");
  const ciphertext = Buffer.from(envelope.ciphertextBase64, "base64");
  const key = deriveKey(masterPassword, salt, envelope.kdfParams);

  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString("utf8")) as {
      entries?: VaultEntry[];
    };
    decrypted.fill(0);

    // Wipe previous key if any before swapping in the new one
    if (state.derivedKey) state.derivedKey.fill(0);
    state.derivedKey = key;
    state.salt = salt;
    state.kdfParams = envelope.kdfParams;
    state.entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    scheduleAutoLock();
    return getVaultStatus();
  } catch {
    key.fill(0);
    throw new Error(
      "Invalid master password or vault file has been tampered with."
    );
  }
}

export function lockVault(): VaultStatus {
  if (state.lockTimer) {
    clearTimeout(state.lockTimer);
    state.lockTimer = null;
  }
  if (state.derivedKey) {
    state.derivedKey.fill(0);
    state.derivedKey = null;
  }
  if (state.salt) {
    state.salt.fill(0);
    state.salt = null;
  }
  state.kdfParams = null;
  state.entries = [];
  state.autoLockAt = null;
  return getVaultStatus();
}

export function addVaultEntry(params: {
  label: string;
  domain: string;
  username: string;
  password: string;
  notes?: string;
}): VaultEntryMetadata {
  if (!state.derivedKey) {
    throw new Error("Vault is locked. Unlock it first.");
  }

  const now = new Date().toISOString();
  const entry: VaultEntry = {
    id: `vlt_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
    label: params.label.trim(),
    domain: normalizeDomain(params.domain) || params.domain.trim().toLowerCase(),
    username: params.username.trim(),
    password: params.password,
    notes: (params.notes || "").trim(),
    createdAt: now,
    updatedAt: now,
  };

  state.entries = [entry, ...state.entries];
  persistUnlockedVault();
  scheduleAutoLock();
  return toMetadata(entry);
}

export function deleteVaultEntry(id: string): boolean {
  if (!state.derivedKey) {
    throw new Error("Vault is locked. Unlock it first.");
  }
  const before = state.entries.length;
  state.entries = state.entries.filter((e) => e.id !== id);
  if (state.entries.length === before) return false;
  persistUnlockedVault();
  scheduleAutoLock();
  return true;
}

/**
 * Internal-only secret accessor — NEVER return this object to any LLM tool output or log.
 */
export function getVaultEntrySecret(id: string): VaultEntry | null {
  if (!state.derivedKey) return null;
  scheduleAutoLock();
  return state.entries.find((e) => e.id === id) ?? null;
}

export function listVaultMetadata(): VaultEntryMetadata[] {
  if (!state.derivedKey) return [];
  scheduleAutoLock();
  return state.entries.map(toMetadata);
}

export function generateStrongPassword(length = 20): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_+=";
  const all = upper + lower + digits + symbols;

  const chars: string[] = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  const targetLen = Math.max(12, Math.min(64, length));
  while (chars.length < targetLen) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}
