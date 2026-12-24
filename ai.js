// Claude API calls for MEP Code Finder, loaded as a browser module.
// The API key is the user's own; it stays in this browser and requests go straight to Anthropic.
import Anthropic from 'https://esm.sh/@anthropic-ai/sdk@1.25.0';

const MODELS = [
  { id: 'claude-opus-5-6', label: 'Claude Opus 5.6: most accurate (recommended)' },
  { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6: faster, about half the price' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5: cheapest, less careful' }
];

function client(key, fetchImpl) {
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 240000, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
}

// Turn SDK errors into a small code the page can explain.
function wrap(e) {
  if (e instanceof Anthropic.AuthenticationError) return { code: 'auth', message: 'Your API key was refused.' };
  if (e instanceof Anthropic.PermissionDeniedError) return { code: 'permission', message: e.message };
  if (e instanceof Anthropic.RateLimitError) return { code: 'rate_limited', message: 'Rate limit reached.' };
  if (e instanceof Anthropic.BadRequestError) return { code: 'bad_request', message: e.message };
  if (e instanceof Anthropic.APIConnectionError) return { code: 'network', message: 'Could not reach Anthropic. Check your internet connection.' };
  if (e instanceof Anthropic.APIError) return { code: 'api', message: e.message };
  return { code: e && e.code || 'other', message: (e && e.message) || String(e) };
}

function textOf(msg) {
  return msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
}
function sourcesOf(msgs) {
  const out = [], seen = new Set();
  for (const m of msgs) for (const b of m.content) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r.type === 'web_search_result' && r.url && !seen.has(r.url)) { seen.add(r.url); out.push({ url: r.url, title: r.title || r.url }); }
    }
  }
  return out;
}
function parseJson(t) {
  const s = String(t || ''), a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

// One request, with server-side fallback on a policy decline, and pause_turn continuation for web search.
async function run(cfg, prompt, { effort = 'medium', web = false, maxTokens = 16000, signal } = {}) {
  const c = client(cfg.key, cfg.fetch);
  const messages = [{ role: 'user', content: prompt }];
  const all = [];
  try {
    for (let turn = 0; turn < 4; turn++) {
      const params = {
        model: cfg.model || 'claude-opus-5-6',
        max_tokens: maxTokens,
        thinking: { type: 'adaptive' },
        output_config: { effort },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages
      };
      if (web) params.tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }];
      const msg = await c.beta.messages.stream(params, signal ? { signal } : undefined).finalMessage();
      all.push(msg);
      if (msg.stop_reason === 'refusal') throw { code: 'refusal', message: 'Claude declined to answer this.' };
      if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
      return { text: textOf(msg), sources: sourcesOf(all), stop: msg.stop_reason };
    }
    const last = all[all.length - 1];
    return { text: textOf(last), sources: sourcesOf(all), stop: last.stop_reason };
  } catch (e) {
    if (e && e.code && !(e instanceof Error)) throw e;
    throw wrap(e);
  }
}

// The page's interface: same shape as the in-Claude version (sample, sample.json, sample.limits).
function makeSample(cfg) {
  const sample = (prompt, opts = {}) => run(cfg, prompt, { effort: opts.modelTier === 'complex' ? 'high' : 'medium', web: !!opts.webSearch && cfg.web, maxTokens: 32000 });
  sample.json = async (prompt, opts = {}) => {
    const effort = opts.modelTier === 'quick' ? 'low' : 'medium';
    const r = await run(cfg, prompt, { effort });
    const v = parseJson(r.text);
    if (v) return v;
    const r2 = await run(cfg, prompt + '\n\nYour last reply was not valid JSON. Reply with the JSON object only.', { effort });
    const v2 = parseJson(r2.text);
    if (!v2) throw { code: 'bad_json', message: 'Claude did not return the expected format.' };
    return v2;
  };
  sample.limits = async () => ({ webSearch: !!cfg.web });
  return sample;
}

async function testKey(cfg) {
  const r = await run(cfg, 'Reply with the single word OK.', { effort: 'low', maxTokens: 2000 });
  return r.text.trim();
}

window.MEPAI = { MODELS, makeSample, testKey, parseJson };
window.dispatchEvent(new Event('mepai-ready'));
