import { describe, it, expect } from 'vitest';
import { SkillRegistry } from '../src/core/SkillRegistry.js';
import { ContextEngine } from '../src/core/ContextEngine.js';
import type { Skill } from '../src/types/index.js';

function makeSkill(id: string, toolNames: string[]): Skill {
  return {
    id, name: id, description: id,
    tools: toolNames.map(n => ({ name: n, description: n, inputSchema: { type: 'object' as const, properties: {} } })),
    handlers: Object.fromEntries(toolNames.map(n => [n, async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })])),
  };
}

describe('SkillRegistry', () => {
  it('registers and routes', async () => {
    const r = new SkillRegistry();
    r.register(makeSkill('a', ['t1', 't2']));
    expect(r.size).toBe(1);
    expect(r.toolCount).toBe(2);
    const res = await r.getHandler('t1')!({});
    expect(res.content[0].text).toBe('ok');
  });

  it('rejects conflicts', () => {
    const r = new SkillRegistry();
    r.register(makeSkill('a', ['t1']));
    expect(() => r.register(makeSkill('a', ['t2']))).toThrow('already');
    expect(() => r.register(makeSkill('b', ['t1']))).toThrow('conflict');
  });

  it('unregisters with dispose', async () => {
    const r = new SkillRegistry();
    let disposed = false;
    const s = makeSkill('x', ['t1']);
    s.dispose = async () => { disposed = true; };
    r.register(s);
    await r.unregister('x');
    expect(r.size).toBe(0);
    expect(disposed).toBe(true);
  });
});

describe('ContextEngine', () => {
  it('caches results', () => {
    const ce = new ContextEngine();
    expect(ce.checkCache('test_tool', { a: 1 }).hit).toBe(false);
    ce.processResponse('test_tool', { a: 1 }, 'some result');
    const cached = ce.checkCache('test_tool', { a: 1 });
    expect(cached.hit).toBe(true);
    ce.dispose();
  });

  it('skips cache for uncacheable tools', () => {
    const ce = new ContextEngine();
    ce.processResponse('harness_init', {}, 'init result');
    expect(ce.checkCache('harness_init', {}).hit).toBe(false);
    ce.dispose();
  });

  it('refines long responses', () => {
    const ce = new ContextEngine();
    const long = 'A'.repeat(3000);
    const r = ce.processResponse('t', {}, long);
    expect(r.output.length).toBeLessThan(long.length);
    expect(r.stats.strategy).not.toBe('passthrough');
    ce.dispose();
  });

  it('passes through short responses', () => {
    const ce = new ContextEngine();
    const r = ce.processResponse('t', {}, 'hello');
    expect(r.stats.strategy).toBe('passthrough');
    ce.dispose();
  });

  it('builds RAG history and searches', () => {
    const ce = new ContextEngine();
    ce.processResponse('analyze', { code: 'test.ts' }, 'function hello world return');
    ce.processResponse('review', { file: 'test.ts' }, 'no issues found in test');
    const related = ce.getRelevantContext('analyze', { code: 'test.ts' });
    expect(related).not.toBeNull();
    ce.dispose();
  });

  it('disposes cleanly', () => {
    const ce = new ContextEngine();
    ce.processResponse('t1', {}, 'data');
    ce.dispose();
    expect(ce.getStats().historySize).toBe(0);
  });
});
