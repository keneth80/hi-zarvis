/**
 * Dashboard — 경량 실시간 모니터링 UI
 * 
 * MCP 서버와 같은 프로세스에서 별도 포트(기본 3800)로 서빙.
 * 외부 의존성 없이 Node.js 내장 http 모듈만 사용.
 * 
 * 기능:
 * - 실시간 파이프라인 이벤트 (SSE 스트림)
 * - Vault / ContextEngine / Skills 상태
 * - 절감 통계 차트
 */

import { createServer as createHttpServer, IncomingMessage, ServerResponse } from 'http';
import type { ApiKeyVault } from './ApiKeyVault.js';
import type { ContextEngine, ContextStats } from './ContextEngine.js';
import type { SkillRegistry } from './SkillRegistry.js';
import type { ProxyConfigurator } from './ProxyConfigurator.js';

export interface DashboardRefs {
  vault: ApiKeyVault;
  context: ContextEngine;
  registry: SkillRegistry;
  proxy: ProxyConfigurator;
}

interface PipelineEvent {
  timestamp: number;
  tool: string;
  phase: 'cache_hit' | 'execute' | 'sanitize' | 'refine' | 'rag';
  detail: string;
  tokensSaved: number;
}

export class Dashboard {
  private refs: DashboardRefs;
  private port: number;
  private httpServer: ReturnType<typeof createHttpServer> | null = null;
  private events: PipelineEvent[] = [];
  private sseClients: Set<ServerResponse> = new Set();
  private readonly MAX_EVENTS = 100;

  constructor(refs: DashboardRefs, port = 3800) {
    this.refs = refs;
    this.port = port;
  }

  /** 파이프라인 이벤트 기록 (index.ts에서 호출) */
  public pushEvent(event: PipelineEvent): void {
    if (this.events.length >= this.MAX_EVENTS) this.events.shift();
    this.events.push(event);

    // SSE로 실시간 전송
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      try { client.write(data); } catch { this.sseClients.delete(client); }
    }
  }

  /** 대시보드 서버 시작 */
  public start(): void {
    this.httpServer = createHttpServer((req, res) => this.handleRequest(req, res));
    this.httpServer.listen(this.port, () => {
      console.error(`[HI-ZARVIS] Dashboard: http://localhost:${this.port}`);
    });
    this.httpServer.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        console.error(`[HI-ZARVIS] Dashboard port ${this.port} in use, trying ${this.port + 1}`);
        this.port++;
        this.httpServer!.listen(this.port);
      }
    });
  }

  public stop(): void {
    for (const client of this.sseClients) {
      try { client.end(); } catch { /* ignore */ }
    }
    this.sseClients.clear();
    this.httpServer?.close();
    this.events = [];
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url || '/';

    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (url === '/api/events') {
      // SSE 스트림
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      this.sseClients.add(res);
      req.on('close', () => this.sseClients.delete(res));

      // 최근 이벤트 전송
      for (const ev of this.events.slice(-20)) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      }
      return;
    }

    if (url === '/api/status') {
      const stats = this.refs.context.getStats();
      const inv = this.refs.vault.getInventory();
      const skills = this.refs.registry.listSkills();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        vault: { count: inv.length, providers: [...new Set(inv.map(i => i.provider))] },
        context: stats,
        skills: skills,
        events: this.events.slice(-20),
        proxy: this.refs.proxy.getConfig().enabled,
      }));
      return;
    }

    // 메인 HTML
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(DASHBOARD_HTML);
  }
}

// ============================================================================
// Dashboard HTML (Single Page, No Dependencies)
// ============================================================================

const DASHBOARD_HTML = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>HI-ZARVIS Dashboard</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'SF Mono', 'Cascadia Code', 'Fira Code', monospace; background: #0a0e17; color: #e0e6f0; min-height: 100vh; }
  
  .header { background: linear-gradient(135deg, #0f1724 0%, #1a1f35 100%); padding: 16px 24px; border-bottom: 1px solid #1e2a42; display: flex; align-items: center; gap: 16px; }
  .header h1 { font-size: 18px; color: #60a5fa; }
  .header .dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; animation: pulse 2s infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
  .header .stat { font-size: 12px; color: #94a3b8; margin-left: auto; }
  
  .grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; padding: 16px 24px; }
  @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
  
  .card { background: #111827; border: 1px solid #1e2a42; border-radius: 8px; padding: 16px; }
  .card h2 { font-size: 13px; color: #94a3b8; margin-bottom: 12px; text-transform: uppercase; letter-spacing: 1px; }
  .card .value { font-size: 28px; font-weight: 700; color: #f0f4f8; }
  .card .sub { font-size: 12px; color: #64748b; margin-top: 4px; }
  
  .meter { height: 6px; background: #1e293b; border-radius: 3px; margin-top: 8px; overflow: hidden; }
  .meter .fill { height: 100%; border-radius: 3px; transition: width 0.5s ease; }
  .meter .fill.green { background: #22c55e; }
  .meter .fill.yellow { background: #eab308; }
  .meter .fill.red { background: #ef4444; }
  
  .events { grid-column: 1 / -1; max-height: 360px; overflow-y: auto; }
  .events h2 { position: sticky; top: 0; background: #111827; padding-bottom: 8px; z-index: 1; }
  .event-row { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid #1e2a4220; font-size: 12px; }
  .event-row .time { color: #475569; min-width: 60px; }
  .event-row .phase { padding: 2px 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
  .phase.cache_hit { background: #065f4620; color: #34d399; }
  .phase.execute { background: #1e3a5f20; color: #60a5fa; }
  .phase.sanitize { background: #5b21b620; color: #a78bfa; }
  .phase.refine { background: #78350f20; color: #fbbf24; }
  .phase.rag { background: #4c1d9520; color: #c084fc; }
  .event-row .tool { color: #e2e8f0; font-weight: 500; }
  .event-row .detail { color: #64748b; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .event-row .saved { color: #22c55e; min-width: 60px; text-align: right; }
  
  .skills { display: flex; flex-wrap: wrap; gap: 6px; }
  .skill-tag { padding: 4px 8px; background: #1e293b; border-radius: 4px; font-size: 11px; color: #94a3b8; }
</style>
</head>
<body>
<div class="header">
  <div class="dot"></div>
  <h1>🛡️ HI-ZARVIS</h1>
  <div class="stat" id="uptime">--</div>
</div>

<div class="grid">
  <div class="card">
    <h2>🔐 Vault</h2>
    <div class="value" id="vault-count">-</div>
    <div class="sub" id="vault-providers">-</div>
  </div>
  
  <div class="card">
    <h2>📊 토큰 절감</h2>
    <div class="value" id="tokens-saved">-</div>
    <div class="sub" id="tokens-detail">-</div>
  </div>
  
  <div class="card">
    <h2>🔧 Skills</h2>
    <div class="skills" id="skills-list"></div>
  </div>
  
  <div class="card">
    <h2>💾 Cache</h2>
    <div class="value" id="cache-hits">-</div>
    <div class="sub" id="cache-detail">-</div>
    <div class="meter"><div class="fill green" id="cache-bar" style="width:0%"></div></div>
  </div>
  
  <div class="card">
    <h2>🔍 RAG History</h2>
    <div class="value" id="rag-size">-</div>
    <div class="sub" id="rag-detail">-</div>
  </div>
  
  <div class="card">
    <h2>✂️ Refine</h2>
    <div class="value" id="refine-count">-</div>
    <div class="sub" id="refine-detail">-</div>
  </div>
  
  <div class="card events">
    <h2>📡 Pipeline Events</h2>
    <div id="event-list"></div>
  </div>
</div>

<script>
const startTime = Date.now();

function fmt(n) { return n >= 1000 ? (n/1000).toFixed(1) + 'K' : n.toString(); }
function ago(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return s + '초 전';
  return Math.floor(s / 60) + '분 전';
}

async function refresh() {
  try {
    const r = await fetch('/api/status');
    const d = await r.json();
    
    document.getElementById('vault-count').textContent = d.vault.count + '개';
    document.getElementById('vault-providers').textContent = d.vault.providers.join(', ') || '-';
    document.getElementById('tokens-saved').textContent = '~' + fmt(d.context.totalTokensSaved);
    document.getElementById('tokens-detail').textContent = 'Cache ' + fmt(d.context.cacheSaved) + ' + Refine ' + fmt(d.context.totalTokensSaved - d.context.cacheSaved);
    document.getElementById('cache-hits').textContent = d.context.cacheHits + ' hits';
    document.getElementById('cache-detail').textContent = d.context.cacheSize + '건 캐시 중';
    document.getElementById('cache-bar').style.width = Math.min(d.context.cacheSize * 2, 100) + '%';
    document.getElementById('rag-size').textContent = d.context.historySize + '건';
    document.getElementById('rag-detail').textContent = d.context.historySaved;
    document.getElementById('refine-count').textContent = d.context.totalRefined + '건';
    document.getElementById('refine-detail').textContent = '~' + fmt(d.context.totalTokensSaved) + ' 토큰 절감';
    
    const sl = document.getElementById('skills-list');
    sl.innerHTML = d.skills.map(s => '<span class="skill-tag">' + s.name + ' (' + s.toolCount + ')</span>').join('');
    
    const el = Math.floor((Date.now() - startTime) / 1000);
    document.getElementById('uptime').textContent = 'uptime: ' + Math.floor(el/60) + 'm ' + (el%60) + 's';
  } catch {}
}

// SSE 실시간 이벤트
const evtSource = new EventSource('/api/events');
evtSource.onmessage = (e) => {
  const ev = JSON.parse(e.data);
  const list = document.getElementById('event-list');
  const row = document.createElement('div');
  row.className = 'event-row';
  row.innerHTML = 
    '<span class="time">' + ago(ev.timestamp) + '</span>' +
    '<span class="phase ' + ev.phase + '">' + ev.phase + '</span>' +
    '<span class="tool">' + ev.tool + '</span>' +
    '<span class="detail">' + ev.detail + '</span>' +
    (ev.tokensSaved > 0 ? '<span class="saved">-' + fmt(ev.tokensSaved) + '</span>' : '<span class="saved"></span>');
  list.prepend(row);
  if (list.children.length > 50) list.removeChild(list.lastChild);
  refresh();
};

refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>`;
