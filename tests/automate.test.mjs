import test from 'node:test';
import assert from 'node:assert/strict';
import { suggestAutomation, searchLinks, automationPrompt, PATTERNS } from '../src/automate.js';

test('수작업 이름 → 맞는 자동화 패턴(체결은 토크 공구, 운반은 슈트)', () => {
  assert.equal(suggestAutomation('커버 볼트 8개 체결')[0].id, 'fasten');
  assert.ok(suggestAutomation('트레이를 손으로 운반').some((p) => p.id === 'move'));
  assert.deepEqual(suggestAutomation(''), []);
  assert.deepEqual(suggestAutomation('zzz'), []);
});

test('모든 패턴은 아이디어·비용·주의 문구를 가짐(안전 주의 누락 방지)', () => {
  for (const p of PATTERNS) { assert.ok(p.ideas.length >= 2); assert.ok(p.cost); assert.ok(p.caution.length > 5); }
});

test('검색 링크는 https 고정 도메인이고 검색어를 인코딩함', () => {
  const p = suggestAutomation('볼트 체결')[0];
  for (const [, u] of searchLinks(p, '<script>&"')) {
    assert.match(u, /^https:\/\/(www\.kipris\.or\.kr|www\.youtube\.com|www\.google\.com)\//);
    assert.ok(!u.includes('<') && !u.includes('"'));
  }
});

test('AI 질문은 안전 기능 축소 제외 문구를 포함', () => {
  assert.match(automationPrompt('볼트 체결', 12, suggestAutomation('볼트 체결')), /안전 기능/);
});
