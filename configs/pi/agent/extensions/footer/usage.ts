import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { asRecord } from "./json.ts";
import { fromHeaders, fromPayload, type Limit } from "./limits.ts";

type Model = NonNullable<ExtensionContext["model"]>;
type UsageContext = Pick<ExtensionContext, "model" | "modelRegistry">;
type ProviderAuth = NonNullable<
  Awaited<ReturnType<ExtensionContext["modelRegistry"]["getProviderAuth"]>>
>["auth"];

export interface UsageSnapshot {
  limits: Limit[];
  source: string;
  /** Why there are no limits. */
  message?: string;
  /** Where the user can check their usage instead. */
  url?: string;
  /** Unix seconds. */
  capturedAt: number;
}

interface UsageAdapter {
  id: string;
  providers: string[];
  /** Official inference hosts. A login used with any other host is never sent to the endpoint. */
  hosts: string[];
  /** Fixed, so credentials only ever go to the provider and never to a model's proxy. */
  endpoint: string;
  url: string;
  headers?: Record<string, string>;
}

const ADAPTERS: UsageAdapter[] = [
  {
    id: "openai",
    providers: ["openai", "openai-codex"],
    hosts: ["api.openai.com", "chatgpt.com"],
    endpoint: "https://chatgpt.com/backend-api/wham/usage",
    url: "https://chatgpt.com/settings/usage",
  },
  {
    id: "anthropic",
    providers: ["anthropic"],
    hosts: ["api.anthropic.com"],
    endpoint: "https://api.anthropic.com/api/oauth/usage",
    url: "https://claude.ai/settings/usage",
    headers: { "anthropic-beta": "oauth-2025-04-20" },
  },
];

const FRESH_SECONDS = 300;
const MINUTE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

const nowSeconds = () => Date.now() / 1000;
const usageKey = (model: Model) => [model.provider, model.baseUrl, model.id].join(":");
const adapterFor = (model: Model | undefined) =>
  ADAPTERS.find(({ providers }) => model && providers.includes(model.provider));

function hostOf(url: string): string | undefined {
  return URL.canParse(url) ? new URL(url).hostname : undefined;
}

/** Find the ChatGPT workspace in the login's headers or, failing that, in its access token. */
function chatGptAccount(token: string, headers: ProviderAuth["headers"]): string | undefined {
  // Only this header is taken; other inference headers must not reach the usage endpoint.
  const header = Object.entries(headers ?? {}).find(
    ([name]) => name.toLowerCase() === "chatgpt-account-id",
  );
  if (header?.[1]) return header[1];
  try {
    const claims = asRecord(
      JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()),
    );
    const id = asRecord(claims["https://api.openai.com/auth"]).chatgpt_account_id;
    return typeof id === "string" ? id : undefined;
  } catch {
    // Not every access token is a JWT.
    return undefined;
  }
}

function requestHeaders(
  adapter: UsageAdapter,
  token: string,
  auth: ProviderAuth,
): Record<string, string> {
  const account = adapter.id === "openai" ? chatGptAccount(token, auth.headers) : undefined;
  return {
    ...adapter.headers,
    Authorization: `Bearer ${token}`,
    ...(account && { "ChatGPT-Account-Id": account }),
  };
}

function failure(status: number): { message: string; retryMs: number } {
  if (status === 401 || status === 403)
    return { message: "Usage API denied this login", retryMs: 15 * MINUTE_MS };
  return { message: `Usage API HTTP ${status}`, retryMs: (status === 429 ? 5 : 2) * MINUTE_MS };
}

/** Tracks quota per model from response headers, stream events and the provider's usage endpoint. */
export class UsageMonitor {
  private readonly onChange: () => void;
  private readonly request: typeof fetch;
  private readonly snapshots = new Map<string, UsageSnapshot>();
  private readonly nextPoll = new Map<string, number>();
  private readonly pending = new Set<string>();
  private readonly abort = new AbortController();

  constructor(onChange: () => void, request: typeof fetch = fetch) {
    this.onChange = onChange;
    this.request = request;
  }

  get(model: Model | undefined): UsageSnapshot {
    const now = nowSeconds();
    const found = model && this.snapshots.get(usageKey(model));
    if (found && now - found.capturedAt <= FRESH_SECONDS) {
      const limits = found.limits.filter(({ reset }) => !reset || reset > now);
      if (limits.length || !found.limits.length) return { ...found, limits };
    }
    return {
      limits: [],
      source: "none",
      capturedAt: now,
      message: "Usage not reported",
      url: adapterFor(model)?.url,
    };
  }

  observeHeaders(model: Model | undefined, headers: Record<string, string>): void {
    this.observe(model, fromHeaders(headers), "response headers");
  }

  observeStream(model: Model | undefined, data: unknown): void {
    const event = asRecord(data);
    const names = [event.type, event.method];
    if (names.includes("codex.rate_limits") || names.includes("account/rateLimits/updated")) {
      this.observe(model, fromPayload(event.params ?? event), "provider stream");
    }
  }

  /** Ask the provider's usage endpoint, at most once a minute per model unless forced. */
  async poll({ model, modelRegistry }: UsageContext, force = false): Promise<void> {
    const adapter = adapterFor(model);
    if (!model || !adapter || this.stopped) return;
    const key = usageKey(model);
    const now = Date.now();
    if (this.pending.has(key) || (!force && now < (this.nextPoll.get(key) ?? 0))) return;

    const host = hostOf(model.baseUrl);
    if (!modelRegistry.isUsingOAuth(model) || !host || !adapter.hosts.includes(host)) return;

    this.pending.add(key);
    this.nextPoll.set(key, now + MINUTE_MS);
    try {
      const auth = (await modelRegistry.getProviderAuth(model.provider))?.auth;
      if (this.stopped || !auth?.apiKey || (auth.baseUrl && hostOf(auth.baseUrl) !== host)) return;

      const response = await this.request(adapter.endpoint, {
        headers: requestHeaders(adapter, auth.apiKey, auth),
        redirect: "error",
        signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      if (response.ok) {
        const limits = fromPayload(await response.json());
        if (limits.length) this.observe(model, limits, `${adapter.id} usage API`);
        else this.explain(model, adapter, "Usage API returned no windows");
      } else {
        const { message, retryMs } = failure(response.status);
        this.nextPoll.set(key, now + retryMs);
        this.explain(model, adapter, message);
        await response.body?.cancel();
      }
    } catch {
      this.nextPoll.set(key, now + 2 * MINUTE_MS);
      this.explain(model, adapter, "Usage API unavailable");
    } finally {
      this.pending.delete(key);
    }
  }

  dispose(): void {
    this.abort.abort();
  }

  private get stopped(): boolean {
    return this.abort.signal.aborted;
  }

  private observe(model: Model | undefined, limits: Limit[], source: string): void {
    if (!model || !limits.length || this.stopped) return;
    const hasPlan = (known: Limit[]) => known.some(({ kind }) => kind === "subscription");
    // API throughput must not replace a plan's quota that is still fresh.
    if (!hasPlan(limits) && hasPlan(this.get(model).limits)) return;
    this.snapshots.set(usageKey(model), { limits, source, capturedAt: nowSeconds() });
    this.onChange();
  }

  /** Record why usage is missing, unless earlier limits are still fresh. */
  private explain(model: Model, { id, url }: UsageAdapter, message: string): void {
    if (this.stopped || this.get(model).limits.length) return;
    this.snapshots.set(usageKey(model), {
      limits: [],
      source: id,
      capturedAt: nowSeconds(),
      message,
      url,
    });
    this.onChange();
  }
}
