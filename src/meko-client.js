import { execFileSync } from 'node:child_process';

/**
 * Resolve Meko MCP connection settings from environment variables or local `meko token --json`.
 * Works seamlessly against Meko Local (http://127.0.0.1:7777/mcp) and Meko Cloud (https://mcp.mekodata.ai/mcp).
 */
export function resolveMekoConfig() {
  if (process.env.MEKO_MCP_URL && process.env.MEKO_API_KEY) {
    const mcpUrl = process.env.MEKO_MCP_URL.replace(/\/+$/, '');
    const baseUrl = process.env.MEKO_REST_URL
      ? process.env.MEKO_REST_URL.replace(/\/+$/, '')
      : mcpUrl.replace(/\/mcp$/, '/api/v1');
    return {
      mcpUrl,
      restUrl: baseUrl,
      webUrl: mcpUrl.replace(/\/mcp$/, ''),
      token: process.env.MEKO_API_KEY,
      mode: mcpUrl.includes('127.0.0.1') || mcpUrl.includes('localhost') ? 'local' : 'cloud',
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
  }

  async initialize() {
    const res = await this._rpc('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'crosstrail', version: '1.0.0' },
    });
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

  async restGet(path) {
    const url = `${this.config.restUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${this.config.token}`,
        Accept: 'application/json',
      },
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`Meko REST GET ${path} returned HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    const parsed = JSON.parse(text);
    return parsed?.data !== undefined ? parsed.data : parsed;
  }

  async _rpc(method, params) {
    const id = this.nextId++;
    const resp = await fetch(this.config.mcpUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`Meko MCP HTTP ${resp.status}: ${text.slice(0, 300)}`);
    }
    const parsed = JSON.parse(text);
    if (parsed.error) {
      throw new Error(`Meko MCP JSON-RPC error ${parsed.error.code}: ${parsed.error.message}`);
    }
    return parsed.result;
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
    const res = await this.callTool('datapack_create', this._withControlConv(args));
    if (res?.error) throw new Error(`datapack_create(${name}) failed: ${res.error} (${res.detail || ''})`);
    return res;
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
    return this.callTool('datapack_metrics', this._withControlConv({ datapack_id, days, conversation_id }));
  }

  async uploadPlaybookFile({ datapack_id, conversation_id, agent_id, path }) {
    return this.callTool('knowledgebase_upload_file', {
      datapack_id,
      conversation_id,
      agent_id,
      path,
    });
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
    if (plan) args.plan = plan;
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
    if (filters) args.filters = JSON.stringify(filters);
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
