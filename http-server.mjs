import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { performance } from 'node:perf_hooks';
import { config } from './config.mjs';
import { cycle, readStatus, tool as cycleTool } from './server.mjs';

const { host, port, cooldownSeconds } = config;
const cooldownMs = cooldownSeconds * 1000;
let cycleInProgress = false;
let lastCycleRequestedAt = null;
let lastCycleFinishedAt = null;
let cooldownDeadline = 0;
const versions = new Set(['2025-03-26', '2025-06-18', '2025-11-25']);
const tool = {
  name: 'get_airplane_mode',
  description: 'Read airplane mode status from the Android device connected over USB ADB.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

async function cycleWithCooldown() {
  if (cycleInProgress) {
    const data = {
      status: 'switching',
      started_at: new Date(lastCycleRequestedAt).toISOString(),
      message: '飞行模式正在切换，已有请求在处理。无需重复申请。',
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data,
      isError: false,
    };
  }

  const remainingMs = cooldownDeadline - performance.now();
  if (remainingMs > 0) {
    const data = {
      status: 'cooldown',
      last_requested_at: new Date(lastCycleRequestedAt).toISOString(),
      last_finished_at: new Date(lastCycleFinishedAt).toISOString(),
      retry_after_seconds: Math.ceil(remainingMs / 1000),
      message: '刚有一次切换尝试，无需重复申请。可按需检查网络并继续原任务。',
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data,
      isError: false,
    };
  }

  // Set the shared lock before awaiting ADB so concurrent agents see "switching".
  cycleInProgress = true;
  lastCycleRequestedAt = Date.now();
  let outcome;
  try {
    outcome = await cycle();
  } catch (error) {
    outcome = {
      isError: true,
      content: [{ type: 'text', text: error.message }],
    };
  } finally {
    lastCycleFinishedAt = Date.now();
    cooldownDeadline = performance.now() + cooldownMs;
    cycleInProgress = false;
  }

  const data = {
    status: outcome.isError ? 'failed' : 'completed',
    requested_at: new Date(lastCycleRequestedAt).toISOString(),
    finished_at: new Date(lastCycleFinishedAt).toISOString(),
    cooldown_seconds: cooldownMs / 1000,
    message: outcome.content?.[0]?.text ?? 'No result returned.',
  };
  return {
    content: [{ type: 'text', text: JSON.stringify(data) }],
    structuredContent: data,
    isError: outcome.isError ?? false,
  };
}

async function handleRequest(req, res) {
  const end = (status, headers = {}) => res.writeHead(status, headers).end();
  const allowedHosts = Object.values(networkInterfaces()).flat()
    .filter(address => address.family === 'IPv4')
    .map(address => `${address.address}:${port}`);
  if (!allowedHosts.includes(req.headers.host) ||
      (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)) {
    return end(403);
  }
  if (req.url !== '/mcp') return end(404);
  if (req.method !== 'POST') return end(405, { Allow: 'POST' });
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) return end(415);
  const version = req.headers['mcp-protocol-version'];
  if (version && !versions.has(version)) return end(400);

  function reply(id, payload, status = 200) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, ...payload }));
  }

  let message;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) return end(413);
      chunks.push(chunk);
    }
    message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return reply(null, { error: { code: -32700, message: 'Parse error' } }, 400);
  }

  const { id, method, params } = message ?? {};
  const fail = (code, detail, status) => reply(id ?? null, { error: { code, message: detail } }, status);
  if (message?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request', 400);
  if (id === undefined) return end(202);

  switch (method) {
    case 'initialize':
      return reply(id, { result: {
        protocolVersion: versions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'airplane-mcp', version: '1.1.0' },
      } });
    case 'ping':
      return reply(id, { result: {} });
    case 'tools/list':
      return reply(id, { result: { tools: [tool, cycleTool] } });
    case 'tools/call': {
      const args = params?.arguments;
      if (![tool.name, cycleTool.name].includes(params?.name) || (args !== undefined &&
          (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length))) {
        return fail(-32602, 'Expected get_airplane_mode or cycle_airplane_mode with no arguments');
      }
      return reply(id, { result: await (params.name === cycleTool.name ? cycleWithCooldown() : readStatus()) });
    }
    default:
      return fail(-32601, 'Method not found');
  }
}

createServer(handleRequest).listen(port, host, () => {
  console.log(`MCP listening on http://${host}:${port}/mcp`);
});
