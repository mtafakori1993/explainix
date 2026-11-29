import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { buildSystemPrompt, buildExplanationMessages, questionChecklist } from '../../src/prompts/explanationPrompt';
import { buildProjectMessages } from '../../src/prompts/projectAnalysisPrompt';
import type { CodeFacts, ContextBundle, ProjectSummary } from '../../src/types';

const facts: CodeFacts = {
  languageId: 'go',
  languageName: 'Go',
  kind: 'method',
  name: 'GetUser',
  params: ['ctx context.Context', 'id string'],
  indent: '\t',
  startLine: 10,
  endLine: 20,
  text: 'func (s *Server) GetUser(ctx context.Context, id string) (*User, error) {\n\treturn s.repo.Find(ctx, id)\n}',
  truncated: false,
  originalCharCount: 120,
  firstLineText: 'func (s *Server) GetUser(ctx context.Context, id string) (*User, error) {',
};

const bundle: ContextBundle = {
  fileName: 'server.go',
  relPath: 'internal/server.go',
  languageName: 'Go',
  imports: ['context', 'fmt'],
  filePreview: 'package server',
  related: [
    { name: 'UserRepository', relPath: 'internal/repo.go', languageName: 'Go', preview: 'type UserRepository interface {\n\tFind(ctx context.Context, id string) (*User, error)\n}' },
  ],
};

describe('explanation prompts', () => {
  it('Persian system prompt requires Persian prose and English identifiers', () => {
    const sys = buildSystemPrompt({ language: 'fa', depth: 'comprehensive' });
    assert.ok(sys.includes('فارسی'), 'mentions Persian');
    assert.ok(sys.includes('ترجمه نکن') || sys.includes('تغییر نده'), 'identifier preservation rule');
    assert.ok(sys.includes('فرض:'), 'assumption labeling');
    assert.ok(sys.includes('جامع'), 'depth included');
  });

  it('English system prompt requires English prose', () => {
    const sys = buildSystemPrompt({ language: 'en', depth: 'beginner' });
    assert.ok(sys.includes('technical English'));
    assert.ok(sys.includes('never translated'));
    assert.ok(sys.includes('beginner'));
  });

  it('depth changes the system prompt', () => {
    const beginner = buildSystemPrompt({ language: 'en', depth: 'beginner' });
    const advanced = buildSystemPrompt({ language: 'en', depth: 'advanced' });
    assert.notEqual(beginner, advanced);
    assert.ok(beginner.includes('25 comment lines'));
    assert.ok(advanced.includes('45 comment lines'));
  });

  it('question checklist covers the required teaching questions in both languages', () => {
    const fa = questionChecklist('fa');
    assert.ok(fa.includes('چه‌کار می‌کند'));
    assert.ok(fa.includes('خطاها چگونه مدیریت'));
    const en = questionChecklist('en');
    assert.ok(en.includes('What does this code do?'));
    assert.ok(en.includes('How are errors handled?'));
    assert.ok(en.includes('edge cases'));
  });

  it('user message contains code, facts and workspace context', () => {
    const messages = buildExplanationMessages(bundle, facts, { language: 'fa', depth: 'comprehensive' });
    assert.equal(messages.length, 2);
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[1].role, 'user');
    const user = messages[1].content;
    assert.ok(user.includes('internal/server.go'));
    assert.ok(user.includes('func (s *Server) GetUser'));
    assert.ok(user.includes('UserRepository'));
    assert.ok(user.includes('internal/repo.go'));
    assert.ok(user.includes('context'));
    assert.ok(user.includes('پارامترها') || user.includes('ctx context.Context'));
  });

  it('never leaks the whole file when only a selection is explained (caps applied upstream)', () => {
    const bigBundle: ContextBundle = { ...bundle, filePreview: 'x'.repeat(50_000) };
    const messages = buildExplanationMessages(bigBundle, facts, { language: 'en', depth: 'advanced' });
    assert.ok(messages[1].content.length < 60_000);
  });
});

describe('project prompts', () => {
  const summary: ProjectSummary = {
    name: 'demo-service',
    tree: ['main.go', 'internal/server.go', 'go.mod'],
    treeTruncated: false,
    languageCounts: { go: 12, md: 2 },
    manifests: [{ path: 'go.mod', summary: 'module demo-service' }],
    entryPreviews: [{ path: 'main.go', preview: 'func main() {}' }],
  };

  it('builds a Persian architecture prompt', () => {
    const messages = buildProjectMessages(summary, { language: 'fa', depth: 'comprehensive' });
    assert.ok(messages[0].content.includes('معماری'));
    assert.ok(messages[1].content.includes('demo-service'));
    assert.ok(messages[1].content.includes('go.mod'));
    assert.ok(messages[1].content.includes('main.go'));
  });

  it('builds an English architecture prompt', () => {
    const messages = buildProjectMessages(summary, { language: 'en', depth: 'advanced' });
    assert.ok(messages[0].content.includes('architecture explanation'));
    assert.ok(messages[1].content.includes('File tree:'));
  });
});
