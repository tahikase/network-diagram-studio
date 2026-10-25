import { APP_VERSION } from '../version';

const ENDPOINT = 'https://learn.microsoft.com/api/mcp';
const PROTOCOL = '2025-03-26';
const SEARCH_TOOL = 'microsoft_docs_search';
export interface LearnArticle { title: string; url: string }

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readResponse(response: Response, id: number): Promise<unknown> {
  if (!response.body) throw new Error('Microsoft Learn returned an empty response.');
  const contentType = response.headers.get('content-type') ?? '';
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        const reply = rpcResult(text + decoder.decode(), contentType, id);
        if (reply) return reply.value;
        throw new Error('Microsoft Learn returned an unsupported response.');
      }
      bytes += value.byteLength;
      if (bytes > 1_048_576) {
        throw new Error('Microsoft Learn returned an oversized response.');
      }
      text += decoder.decode(value, { stream: true });
      if (contentType.includes('text/event-stream')) {
        const reply = rpcResult(text, contentType, id, true);
        if (reply) return reply.value;
      }
    }
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}

function rpcResult(text: string, contentType: string, id: number, incomplete = false): { value: unknown } | undefined {
  const events = text.replace(/\r\n?/g, '\n').split('\n\n');
  const messages: unknown[] = contentType.includes('text/event-stream')
    ? (incomplete ? events.slice(0, -1) : events).flatMap(event => {
      const data = event.split('\n').filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).replace(/^ /, '')).join('\n');
      return data ? [JSON.parse(data) as unknown] : [];
    })
    : contentType.includes('application/json') ? [JSON.parse(text) as unknown] : [];
  for (const message of messages) {
    if (!record(message) || message.jsonrpc !== '2.0' || message.id !== id || 'method' in message) continue;
    if ('error' in message) {
      throw new Error(record(message.error) && typeof message.error.message === 'string'
        ? message.error.message : 'Microsoft Learn rejected the request.');
    }
    if ('result' in message) return { value: message.result };
  }
}

function learnUrl(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.hostname !== 'learn.microsoft.com' || url.port ||
    url.username || url.password) return null;
  url.hash = '';
  return url.href;
}

function articles(result: unknown): LearnArticle[] {
  if (!record(result) || result.isError === true) throw new Error('Microsoft Learn could not complete the search.');
  let payload: unknown = result.structuredContent;
  if (payload === undefined) {
    const text = Array.isArray(result.content)
      ? result.content.find(item => record(item) && item.type === 'text' && typeof item.text === 'string') : undefined;
    if (!record(text) || typeof text.text !== 'string') throw new Error('Microsoft Learn returned no search data.');
    payload = JSON.parse(text.text) as unknown;
  }
  if (!record(payload) || !Array.isArray(payload.results) || payload.results.length > 100) {
    throw new Error('Microsoft Learn returned invalid search data.');
  }
  const unique = new Map<string, LearnArticle>();
  for (const item of payload.results) {
    if (!record(item) || typeof item.title !== 'string' || typeof item.contentUrl !== 'string' ||
      !item.title.trim() || item.title.length > 1024 || item.contentUrl.length > 8192) {
      throw new Error('Microsoft Learn returned an invalid article.');
    }
    const url = learnUrl(item.contentUrl);
    if (url && !unique.has(url)) unique.set(url, { title: item.title.trim(), url });
  }
  return [...unique.values()];
}

export async function searchAzureArticles(keywords: string, signal: AbortSignal): Promise<LearnArticle[]> {
  const query = keywords.trim();
  if (!query || query.length > 240) throw new Error('Enter between 1 and 240 search characters.');
  const timeout = AbortSignal.timeout(25_000), combined = AbortSignal.any([signal, timeout]);
  let sequence = 0, session: string | null = null;
  const request = async (method: string, params?: Record<string, unknown>, notification = false): Promise<unknown> => {
    const id = ++sequence;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': PROTOCOL,
    };
    if (session) headers['Mcp-Session-Id'] = session;
    const response = await fetch(ENDPOINT, {
      method: 'POST', credentials: 'omit', redirect: 'error', headers, signal: combined,
      body: JSON.stringify({ jsonrpc: '2.0', ...(notification ? {} : { id }), method, ...(params ? { params } : {}) }),
    });
    if (!response.ok) throw new Error(`Microsoft Learn: HTTP ${response.status}.`);
    session = response.headers.get('Mcp-Session-Id') ?? session;
    if (notification) {
      await response.body?.cancel();
      return;
    }
    return readResponse(response, id);
  };
  try {
    const initialized = await request('initialize', {
      protocolVersion: PROTOCOL, capabilities: {},
      clientInfo: { name: 'NetworkDiagramStudio-Docs', version: APP_VERSION },
    });
    if (!record(initialized) || initialized.protocolVersion !== PROTOCOL) {
      throw new Error('Microsoft Learn requires an unsupported MCP version.');
    }
    await request('notifications/initialized', undefined, true);
    let cursor: string | undefined, found = false;
    for (let page = 0; page < 4; page++) {
      const listing = await request('tools/list', cursor ? { cursor } : {});
      if (!record(listing) || !Array.isArray(listing.tools)) throw new Error('Microsoft Learn returned an invalid tools list.');
      if (listing.tools.some(tool => record(tool) && tool.name === SEARCH_TOOL)) { found = true; break; }
      if (typeof listing.nextCursor !== 'string' || !listing.nextCursor) break;
      cursor = listing.nextCursor;
    }
    if (!found) throw new Error('The Microsoft Learn search tool is unavailable.');
    const result = await request('tools/call', {
      name: SEARCH_TOOL, arguments: { query: /\bazure\b/i.test(query) ? query : `Azure ${query}` },
    });
    return articles(result);
  } catch (error) {
    if (timeout.aborted && !signal.aborted) throw new Error('Microsoft Learn search timed out.');
    throw error;
  }
}
