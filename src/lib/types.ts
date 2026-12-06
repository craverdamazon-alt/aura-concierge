export type ChannelType = "web" | "telegram" | "sms" | "whatsapp" | "voice";

export type MessageRole = "user" | "assistant" | "system";

export type TaskStatus =
  | "running"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type TaskStepKind =
  | "thought"
  | "tool_call"
  | "tool_result"
  | "browser_frame"
  | "approval"
  | "info"
  | "error";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

export interface SessionRecord {
  id: string;
  title: string;
  channel: ChannelType;
  externalChatId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  sessionId: string;
  role: MessageRole;
  channel: ChannelType;
  content: string;
  metadataJson: string | null;
  createdAt: string;
}

export interface TaskRecord {
  id: string;
  sessionId: string;
  goal: string;
  status: TaskStatus;
  summary: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskStepRecord {
  id: string;
  taskId: string;
  stepNumber: number;
  kind: TaskStepKind;
  title: string;
  detail: string | null;
  toolName: string | null;
  screenshotBase64: string | null;
  pageUrl: string | null;
  createdAt: string;
}

export interface ApprovalRecord {
  id: string;
  taskId: string;
  sessionId: string;
  actionType: string;
  summary: string;
  riskReason: string;
  targetUrl: string | null;
  payloadJson: string | null;
  screenshotBase64: string | null;
  status: ApprovalStatus;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

export interface MemoryRecord {
  id: string;
  category: string;
  key: string;
  value: string;
  source: string;
  createdAt: string;
  updatedAt: string;
}

export type WatcherNotifyChannel = "web" | "telegram" | "both";
export type WatcherLastStatus = "idle" | "running" | "ok" | "alerted" | "error";
export type WatcherSessionMode = "reuse" | "new";

export interface WatcherRecord {
  id: string;
  name: string;
  prompt: string;
  intervalMinutes: number;
  dailyTime: string | null; // Optional "HH:MM" local wall-clock schedule
  onlyAlertIf: string | null;
  notifyChannel: WatcherNotifyChannel;
  notifyChatId: string | null;
  sessionMode: WatcherSessionMode;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
  lastStatus: WatcherLastStatus;
  lastSummary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrowserCookieSiteSummary {
  domain: string;
  count: number;
  secureCount: number;
  httpOnlyCount: number;
}

export interface BrowserStateSnapshot {
  isOpen: boolean;
  headless: boolean;
  muted?: boolean;
  currentUrl: string | null;
  pageTitle: string | null;
  screenshotBase64: string | null;
  updatedAt: string | null;
}

export type ConciergeEvent =
  | { type: "message_added"; sessionId: string; message: MessageRecord }
  | {
      type: "message_delta";
      sessionId: string;
      taskId: string;
      delta: string;
      reset?: boolean;
    }
  | { type: "task_updated"; sessionId: string; task: TaskRecord }
  | { type: "task_step"; sessionId: string; taskId: string; step: TaskStepRecord }
  | { type: "browser_frame"; sessionId: string; frame: BrowserStateSnapshot }
  | { type: "approval_requested"; sessionId: string; approval: ApprovalRecord }
  | { type: "approval_resolved"; sessionId: string; approval: ApprovalRecord }
  | { type: "memory_updated"; memory: MemoryRecord }
  | { type: "watcher_updated"; watcher: WatcherRecord };
