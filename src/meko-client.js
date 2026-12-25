import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Resolve Meko MCP connection settings from environment variables or local `meko token --json`.
 * Works seamlessly against Meko Local (http://127.0.0.1:7777/mcp) and Meko Cloud (https://mcp.mekodata.ai/mcp).
 */
export function resolveMekoConfig() {
  if (process.env.MEKO_MCP_URL && process.env.MEKO_API_KEY) {
    const mcpUrl = process.env.MEKO_MCP_URL.replace(/\/+$/, '');
    const isLocal = mcpUrl.includes('127.0.0.1') || mcpUrl.includes('localhost');
    const isCloudDefault = mcpUrl.includes('mcp.mekodata.ai');
    const baseUrl = process.env.MEKO_REST_URL
      ? process.env.MEKO_REST_URL.replace(/\/+$/, '')
      : isCloudDefault
        ? 'https://api.mekodata.ai/api/v1'
        : mcpUrl.replace(/\/mcp$/, '/api/v1');
    const webUrl = isCloudDefault ? 'https://cloud.mekodata.ai' : mcpUrl.replace(/\/mcp$/, '');
    return {
      mcpUrl,
      restUrl: baseUrl,
      webUrl,
      token: process.env.MEKO_API_KEY,
      mode: isLocal ? 'local' : 'cloud',
    };
  }

  try {
    const raw = execFileSync('meko', ['token', '--json'], { encoding: 'utf8', timeout: 5000 });
    const parsed = JSON.parse(raw);
    if (!parsed.running || !parsed.url || !parsed.token) {
      throw new Error('Local Meko daemon is not running. Start it with `meko start`.');
    }
    const mcpUrl = parsed.url.replace(/\/+$/, '');
    return {
      mcpUrl,
      restUrl: mcpUrl.replace(/\/mcp$/, '/api/v1'),
      webUrl: (parsed.web_url || mcpUrl.replace(/\/mcp$/, '')).replace(/\/+$/, ''),
      token: parsed.token,
      mode: parsed.cloud?.linked ? 'local+cloud' : 'local',
    };
  } catch (err) {
    throw new Error(
      `Could not resolve Meko endpoint. Either run \`meko start\` locally or set MEKO_MCP_URL and MEKO_API_KEY. Details: ${err.message}`
    );
  }
}

export function extractMekoTokenStats(tokenSavings) {
  if (!tokenSavings || typeof tokenSavings !== 'object') {
    return { tokens_sent: 0, tokens_saved: 0 };
  }
  const perSourceSent =
    (tokenSavings.memory?.tokens_sent || 0) +
    (tokenSavings.knowledge_base?.tokens_sent || 0) +
    (tokenSavings.conversation?.tokens_sent || 0);
  const tokens_saved = tokenSavings.tokens_saved || 0;
  const tokens_sent =
    perSourceSent > 0
      ? perSourceSent
      : tokenSavings.tokens_sent ?? Math.max(0, (tokenSavings.total_tokens || 0) - tokens_saved);
  return { tokens_sent, tokens_saved };
}

export class MekoClient {
  constructor(config = resolveMekoConfig()) {
    this.config = config;
    this.nextId = 1;
    this.callAudit = [];
    this.sessionId = null;
    this.serverInfo = null;
    this.supportedTools = new Set();
    this.contextSearchSupportsFilters = false;
    this.hasDatapackMetricsTool = false;
    this.hasTrackTokenUsage = false;
    this.hasSelfLearning = false;
    this.hasUploadFile = false;
    this.hasUploadDocument = false;
  }

  async initialize() {
    const res = await this._rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'crosstrail', version: '2.0.0' },
    });
    this.serverInfo = res?.serverInfo || null;

    if (this.supportedTools.size === 0) {
      const tools = await this.listTools();
      this.supportedTools = new Set(tools.map((t) => t.name));
      const csTool = tools.find((t) => t.name === 'context_search');
      this.contextSearchSupportsFilters = Boolean(csTool?.inputSchema?.properties?.filters);
      this.hasDatapackMetricsTool = this.supportedTools.has('datapack_metrics');
      this.hasTrackTokenUsage = this.supportedTools.has('track_token_usage');
      this.hasSelfLearning = this.supportedTools.has('selflearning_status');
      this.hasUploadFile = this.supportedTools.has('knowledgebase_upload_file');
      this.hasUploadDocument = this.supportedTools.has('knowledgebase_upload_document');
    }

    if (!this.controlConversationId) {
      const conv = await this.conversationCreate({
        agent_id: 'crosstrail_orchestrator',
        title: 'CrossTrail Control Plane',
        session_id: 'crosstrail-control-plane',
      });
      this.controlConversationId = conv?.id || null;
    }
    return res;
  }

  _withControlConv(args = {}) {
    if (!args.conversation_id && this.controlConversationId) {
      return { ...args, conversation_id: this.controlConversationId };
    }
    return args;
  }

  async listTools() {
    const res = await this._rpc('tools/list', {});
    return res.tools || [];
  }

  async callTool(name, args = {}) {
    const started = Date.now();
    const res = await this._rpc('tools/call', { name, arguments: args });
    const latencyMs = Date.now() - started;

    let payload = null;
    if (res?.structuredContent?.result) {
      try {
        payload = JSON.parse(res.structuredContent.result);
      } catch {
        payload = res.structuredContent.result;
      }
    } else if (Array.isArray(res?.content) && res.content[0]?.text) {
      try {
        payload = JSON.parse(res.content[0].text);
      } catch {
        payload = res.content[0].text;
      }
    } else {
      payload = res;
    }

    const isError = Boolean(res?.isError || (payload && typeof payload === 'object' && payload.error));
    this.callAudit.push({
      tool: name,
      agent_id: args.agent_id || null,
      datapack_id: args.datapack_id || null,
      conversation_id: args.conversation_id || null,
      latency_ms: latencyMs,
      ok: !isError,
      error: isError ? (payload?.error || payload?.detail || 'mcp_tool_error') : null,
      timestamp: new Date().toISOString(),
    });

    if (res?.isError) {
      throw new Error(`Meko MCP tool ${name} failed: ${typeof payload === 'string' ? payload : JSON.stringify(payload)}`);
    }
    return payload;
  }

  async restGet(pathStr) {
    const url = `${this.config.restUrl}${pathStr.startsWith('/') ? pathStr : `/${pathStr}`}`;
    for (let attempt = 0; attempt < 4; attempt++) {
      let resp;
      try {
        resp = await fetch(url, {
          headers: {
            Authorization: `Bearer ${this.config.token}`,
            Accept: 'application/json',
            'User-Agent': 'crosstrail/2.0',
          },
          signal: AbortSignal.timeout(30000),
        });
      } catch (netErr) {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, (attempt + 1) * 2000));
          continue;
        }
        throw netErr;
      }
      const text = await resp.text();
      if ([429, 502, 503, 504].includes(resp.status) && attempt < 3) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 2000));
        continue;
      }
      if (!resp.ok) {
        throw new Error(`Meko REST GET ${pathStr} returned HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }
      const parsed = JSON.parse(text);
      return parsed?.data !== undefined ? parsed.data : parsed;
    }
    throw new Error(`Meko REST GET ${pathStr} failed after retries`);
  }

  async _rpc(method, params) {
    const id = this.nextId++;
    for (let attempt = 0; attempt < 5; attempt++) {
      const headers = {
        Authorization: `Bearer ${this.config.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'User-Agent': 'crosstrail/2.0',
      };
      if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;
      let resp;
      try {
        resp = await fetch(this.config.mcpUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
          signal: AbortSignal.timeout(35000),
        });
      } catch (netErr) {
        if (attempt < 4) {
          await new Promise((r) => setTimeout(r, (attempt + 1) * 2000));
          continue;
        }
        throw netErr;
      }
      const sid = resp.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      const ct = resp.headers.get('content-type') || '';
      const text = await resp.text();
      if ([429, 502, 503, 504].includes(resp.status) && attempt < 4) {
        await new Promise((r) => setTimeout(r, (attempt + 1) * 2500));
        continue;
      }
      if (!resp.ok) {
        throw new Error(`Meko MCP HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }
      let parsed;
      if (ct.includes('text/event-stream')) {
        const dataLines = text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .filter(Boolean);
        parsed = JSON.parse(dataLines[dataLines.length - 1]);
      } else {
        parsed = JSON.parse(text);
      }
      if (parsed.error) {
        throw new Error(`Meko MCP JSON-RPC error ${parsed.error.code}: ${parsed.error.message}`);
      }
      return parsed.result;
    }
    throw new Error(`Meko MCP ${method} failed after retries`);
  }

  // Convenience wrappers matching exact Meko MCP schemas
  async projectList() {
    return this.callTool('project_list', this._withControlConv({}));
  }

  async projectCreate({ project_name, description, folders }) {
    const res = await this.callTool('project_create', this._withControlConv({ project_name, description, folders }));
    if (res?.error) throw new Error(`project_create failed: ${res.error} (${res.detail || ''})`);
    return res;
  }

  async projectDescribe(project_id) {
    return this.callTool('project_describe', this._withControlConv({ project_id }));
  }

  async projectAddDatapack({ datapack_id, folder_id }) {
    return this.callTool('project_add_datapack', this._withControlConv({ datapack_id, folder_id }));
  }

  async projectStats(project_id) {
    return this.callTool('project_stats', this._withControlConv({ project_id }));
  }

  async datapackList(query = '') {
    const args = query ? { query, limit: 100 } : { limit: 100 };
    return this.callTool('datapack_list', this._withControlConv(args));
  }

  async datapackCreate({ name, folder_id }) {
    const args = { name };
    if (folder_id) args.folder_id = folder_id;
    for (let attempt = 0; attempt < 15; attempt++) {
      const res = await this.callTool('datapack_create', this._withControlConv(args));
      if (res?.error && String(res.detail || res.error).toLowerCase().includes('being deleted')) {
        // Meko Cloud deletes datapacks asynchronously; wait for name release and retry cleanly
        this.callAudit.pop();
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      if (res?.error) throw new Error(`datapack_create(${name}) failed: ${res.error} (${res.detail || ''})`);
      return res;
    }
    throw new Error(`datapack_create(${name}) timed out waiting for previous datapack deletion to finish`);
  }

  async datapackUpdate({ datapack_id, name, description, conversation_search_opt_out }) {
    const args = { datapack_id };
    if (name !== undefined && name !== null) args.name = name;
    if (description !== undefined && description !== null) args.description = description;
    if (conversation_search_opt_out !== undefined && conversation_search_opt_out !== null) {
      args.conversation_search_opt_out = conversation_search_opt_out;
    }
    const res = await this.callTool('datapack_update', this._withControlConv(args));
    if (res?.error) throw new Error(`datapack_update(${datapack_id}) failed: ${res.error} (${res.detail || ''})`);
    return res;
  }

  async datapackDelete(datapack_id) {
    return this.callTool('datapack_delete', this._withControlConv({ datapack_id }));
  }

  async datapackDescribe(datapack_id, conversation_id) {
    return this.callTool('datapack_describe', this._withControlConv({ datapack_id, conversation_id, include_status: true }));
  }

  async datapackMetrics(datapack_id, days = 90, conversation_id) {
    if (this.hasDatapackMetricsTool) {
      return this.callTool('datapack_metrics', this._withControlConv({ datapack_id, days, conversation_id }));
    }
    // Meko Cloud exposes metrics via REST /datapacks/{id}/metrics and Self-Learning MCP
    const restMetrics = await this.restGet(`/datapacks/${datapack_id}/metrics`);
    let selfLearning = null;
    if (this.hasSelfLearning) {
      try {
        selfLearning = await this.selfLearningStatus(datapack_id, '30d', conversation_id);
      } catch {
        // Optional enrichment
      }
    }
    const tokensSaved = Number(restMetrics?.tokens_saved_total || 0);
    const tokensRaw = Number(restMetrics?.tokens_if_raw_total || 0);
    const tokensSent = Math.max(0, tokensRaw - tokensSaved);
    const rawPct = restMetrics?.savings_pct;
    const savedPct =
      rawPct !== undefined && rawPct !== null
        ? Number((Number(rawPct) <= 1 ? Number(rawPct) * 100 : Number(rawPct)).toFixed(1))
        : tokensRaw > 0
          ? Number(((tokensSaved / tokensRaw) * 100).toFixed(1))
          : 0;
    const high = Number(restMetrics?.score_high_total || 0);
    const mid = Number(restMetrics?.score_mid_total || 0);
    const low = Number(restMetrics?.score_low_total || 0);
    const scoredTotal = high + mid + low;
    const relevantPct = scoredTotal > 0 ? Math.round(((high + mid) / scoredTotal) * 100) : 0;

    return {
      datapack_id,
      days,
      searches: Number(restMetrics?.total_requests || 0),
      context_efficiency: {
        saved_pct: savedPct,
        tokens_saved: tokensSaved,
        tokens_sent: tokensSent,
      },
      context_relevance: {
        high,
        mid,
        low,
        relevant_pct: relevantPct,
      },
      self_learning: selfLearning,
      raw_rest_metrics: restMetrics,
    };
  }

  async selfLearningStatus(datapack_id, last = '30d', conversation_id) {
    return this.callTool('selflearning_status', this._withControlConv({ datapack_id, last, conversation_id }));
  }

  async trackTokenUsage({ conversation_id, datapack_id, name, input_tokens = 0, output_tokens = 0, total_tokens, model, message_id }) {
    if (!this.hasTrackTokenUsage) return null;
    const args = {
      conversation_id,
      name,
      input_tokens,
      output_tokens,
      total_tokens: total_tokens ?? input_tokens + output_tokens,
    };
    if (datapack_id) args.datapack_id = datapack_id;
    if (model) args.model = model;
    if (message_id) args.message_id = message_id;
    return this.callTool('track_token_usage', args);
  }

  async uploadPlaybookFile({ datapack_id, conversation_id, agent_id, path: filePath }) {
    if (this.hasUploadFile) {
      return this.callTool('knowledgebase_upload_file', {
        datapack_id,
        conversation_id,
        agent_id,
        path: filePath,
      });
    }
    if (!this.hasUploadDocument) {
      throw new Error('Neither knowledgebase_upload_file nor knowledgebase_upload_document is exposed by Meko MCP.');
    }

    const buf = readFileSync(filePath);
    const filename = path.basename(filePath);
    const size = buf.length;
    const content_hash = crypto.createHash('sha256').update(buf).digest('hex');
    const content_head_base64 = buf.subarray(0, Math.min(3072, size)).toString('base64');

    const init = await this.callTool('knowledgebase_upload_document', {
      datapack_id,
      conversation_id,
      agent_id,
      filename,
      size,
      content_hash,
      content_head_base64,
    });

    if (!init?.already_uploaded && init?.url && init?.fields) {
      const form = new FormData();
      for (const [k, v] of Object.entries(init.fields)) {
        form.append(k, String(v));
      }
      form.append('file', new Blob([buf], { type: 'text/markdown' }), filename);
      const upResp = await fetch(init.url, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) });
      if (!upResp.ok && upResp.status !== 204) {
        const errTxt = await upResp.text();
        throw new Error(`S3 presigned upload failed for ${filename} (HTTP ${upResp.status}): ${errTxt.slice(0, 300)}`);
      }
    }

    const docKey = init?.key || init?.document_key;
    let finalStatus = init?.status || 'uploaded';
    if (docKey && this.supportedTools.has('knowledgebase_document_status')) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const st = await this.callTool('knowledgebase_document_status', {
          datapack_id,
          conversation_id,
          agent_id,
          document_key: docKey,
        });
        const state = String(st?.state || st?.status || '').toLowerCase();
        finalStatus = state || finalStatus;
        if (['indexed', 'ready', 'completed', 'complete', 'done', 'active'].includes(state)) {
          return { ...init, ...st, status: state, document_id: st?.document_id || init?.document_id || docKey };
        }
        if (['failed', 'error', 'rejected'].includes(state)) {
          throw new Error(`Knowledge base indexing failed for ${filename}: ${JSON.stringify(st)}`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    return { ...init, status: finalStatus, document_id: init?.document_id || docKey || null };
  }

  async conversationCreate({ datapack_id, agent_id, title, session_id, metadata }) {
    return this.callTool('conversation_create', {
      datapack_id,
      agent_id,
      title,
      session_id,
      metadata: metadata ? JSON.stringify(metadata) : undefined,
    });
  }

  async conversationAddMessage({ datapack_id, conversation_id, agent_id, input, output, reasoning, plan, seed, metadata }) {
    const args = {
      datapack_id,
      conversation_id,
      agent_id,
      input,
      output,
    };
    if (reasoning) args.reasoning = reasoning;
    if (plan) args.plan = Array.isArray(plan) ? plan.map(String) : [String(plan)];
    if (seed) args.seed = seed;
    if (metadata) args.metadata = JSON.stringify(metadata);
    return this.callTool('conversation_add_message', args);
  }

  async conversationGet({ datapack_id, conversation_id, agent_id, include_messages = true }) {
    return this.callTool('conversation_get', {
      datapack_id,
      conversation_id,
      agent_id,
      include_messages,
      limit: 100,
    });
  }

  async memoryAdd({ datapack_id, conversation_id, agent_id, text, metadata }) {
    const args = {
      datapack_id,
      conversation_id,
      agent_id,
      text,
    };
    if (metadata) args.metadata = JSON.stringify(metadata);
    return this.callTool('memory_add', args);
  }

  async memoryPromote({ datapack_id, conversation_id, agent_id, memory_ids }) {
    return this.callTool('memory_promote', {
      datapack_id,
      conversation_id,
      agent_id,
      memory_ids,
    });
  }

  async memoryGetAll({ datapack_id, conversation_id, agent_id, promoted = false }) {
    return this.callTool('memory_get_all', {
      datapack_id,
      conversation_id,
      agent_id,
      promoted,
    });
  }

  async contextSearch({ datapack_id, conversation_id, agent_id, query, limit = 8, filters, force_source }) {
    const args = {
      datapack_id,
      conversation_id,
      agent_id,
      query,
      limit,
    };
    if (filters && this.contextSearchSupportsFilters) args.filters = JSON.stringify(filters);
    if (force_source) args.force_source = force_source;
    return this.callTool('context_search', args);
  }

  async artifactPut({ datapack_id, conversation_id, agent_id, filename, content_type, content }) {
    const content_base64 = Buffer.from(content, 'utf8').toString('base64');
    return this.callTool('artifact_put', {
      datapack_id,
      conversation_id,
      agent_id,
      filename,
      content_type,
      content_base64,
    });
  }

  async artifactGet({ datapack_id, conversation_id, agent_id, content_hash }) {
    const res = await this.callTool('artifact_get', {
      datapack_id,
      conversation_id,
      agent_id,
      content_hash,
    });
    if (res?.content_base64) {
      res.decoded_text = Buffer.from(res.content_base64, 'base64').toString('utf8');
    }
    return res;
  }
}
