export interface DiagnosticPoint {
  id: string;
  state: string;
  observedAt?: string;
  sampleFailed?: boolean;
}

export interface Diagnostics {
  schemaVersion: number;
  generatedAt: string;
  serverTime: string;
  freshness: string;
  ageMs?: number;
  cacheAt?: string;
  cacheFailed?: boolean;
  architecture: string;
  installedVersion?: string;
  installedCommit?: string;
  uptimeSeconds?: number;
  services: (DiagnosticPoint & { active: string; result?: string; automaticRestarts?: number; executableIdentity?: 'PASS' | 'FAIL' | 'UNKNOWN'; runningMatchesDisk?: boolean })[] | null;
  checks: DiagnosticPoint[] | null;
  cacheVolume?: { filesystemBytes: number; filesystemAvailableBytes: number };
  rendererConfigured?: boolean;
  recovery?: { phase: string; current: boolean; observedAt: string };
  management?: {
    policy: string;
    listeners: { scope: string; state: string; reason: string; observedAt: string; currentBoot?: boolean }[];
    requiresAuthorization: boolean;
    policyPreserved: boolean;
  };
  health?: Health;
  maintenance?: {
    observedAt: string;
    aptDailyTimer: string;
    aptUpgradeTimer: string;
    periodicUnattendedUpgrade: string;
    securityUpdates: string;
    serviceRestarts: string;
    automaticReboot: string;
    activity: string;
    rebootRequired: string;
    customRestartPolicy?: boolean;
  };
}

export interface Evidence {
  state: 'current' | 'retained' | 'aging' | 'expired' | 'unknown';
  ageMs?: number;
  observedAt?: string;
  sampleFailed?: boolean;
}
export interface HealthAlert {
  id: string;
  severity: 'error' | 'warning';
  component: string;
  reasonCode: string;
  targetId: string;
  evidence?: Evidence;
}
export interface Health {
  state: 'healthy' | 'warning' | 'error' | 'unknown';
  phase: 'steady' | 'collecting' | 'recovering';
  sample: Evidence;
  services: { id: string; lifecycle: string; version: string; versionRetained?: boolean; evidence: Evidence }[];
  checks: { id: string; result: string; evidence: Evidence }[];
  alerts: HealthAlert[];
  disk?: { totalBytes: number; availableBytes: number; pressureBytes: number; pressurePercent: number;
    usedBytes?: number; reservedBytes?: number; evidence: Evidence };
}

export type State = 'loading' | 'healthy' | 'degraded' | 'unknown' | 'empty' | 'unconfigured' | 'stale' | 'unavailable' | 'error';

export interface RendererConfig {
  originHost: string;
  cdnHost: string;
  channelId: string;
  accountId: string;
  tokenPresent: boolean;
}
export interface Group {
  origin: string;
  channel: string;
  mode: string;
  tokenId: string;
  localClients: number;
  acknowledgedClients: number;
  upstreamConnected: boolean;
  upstreamReady: boolean;
  reconnects?: number;
  generation?: number;
  connectedSeconds?: number;
  queuedMessages?: number;
}
export interface Status {
  version: number;
  available: boolean;
  state: State;
  message: string;
  generatedAt?: string;
  uptimeSeconds: number;
  localClients: number;
  acknowledgedClients: number;
  activeHubs: number;
  upstreamConnections: number;
  savedUpstreamConnections: number;
  reconnects?: number;
  slowDisconnects?: number;
  queueOverflows?: number;
  goroutines?: number;
  quality?: { link: string; recentGrowth: string[]; alertCode?: 'upstream-degraded' | 'connections-growing' };
  groups: Group[];
}
export interface Traffic {
  nginxState?: State;
  points?: { time: string; entries: number; upstreamRequests: number }[];
  state: State;
  observedAt?: string;
  windowFrom?: string;
  windowThrough?: string;
  sampleBounded?: boolean;
  entries: number;
  errors: number;
  responseBytes: number;
  hitResponseBytes: number;
  upstreamRequests: number;
  counts?: Record<string, number>;
}
export interface Candidate {
  host: string;
  types: string[];
  samples: string[];
  compatible: boolean;
  verified: boolean;
  valid: boolean;
}
export interface Discovery {
  sourceHost: string;
  channelId: string;
  accountId: string;
  token: string;
  recommendedHost: string;
  candidates: Candidate[];
  warnings: string[];
}
interface Reply {
  ok: boolean;
  message?: string;
  csrfToken?: string;
}
export class RequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
let nonce = '';
export async function request<T extends object>(
  path: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T & Reply> {
  const headers: Record<string, string> = {};
  if (body) {
    headers['Content-Type'] = 'application/json';
    if (nonce) headers['X-CSRF-Token'] = nonce;
  }
  const response = await fetch('/api/v2/' + path, {
    method: body ? 'POST' : 'GET', headers, signal,
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin', cache: 'no-store',
  });
  let reply: T & Reply;
  try { reply = await response.json() as T & Reply; }
  catch { throw new RequestError('服务响应不可用', response.status); }
  if (reply.csrfToken) nonce = reply.csrfToken;
  if (!response.ok || !reply.ok) {
    if (response.status === 401 && path !== 'login') location.assign('/login');
    throw new RequestError(reply.message ?? '请求失败', response.status);
  }
  return reply;
}
