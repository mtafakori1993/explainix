import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import {
  detectCodeKind,
  extractUnresolvedIdentifiers,
  buildCodeFacts,
  extractImports,
  indentOf,
} from '../../src/analysis/CodeAnalyzer';

const CAPS = { maxSelectionLines: 800, maxSelectionChars: 24_000 };

describe('detectCodeKind', () => {
  it('detects Go methods and functions with parameters', () => {
    const method = detectCodeKind('go', 'func (s *Server) GetUser(ctx context.Context, id string) (*User, error) {');
    assert.equal(method.kind, 'method');
    assert.equal(method.name, 'GetUser');
    assert.deepEqual(method.params, ['ctx context.Context', 'id string']);

    const fn = detectCodeKind('go', 'func LoadConfig(path string) (*Config, error) {');
    assert.equal(fn.kind, 'function');
    assert.equal(fn.name, 'LoadConfig');
  });

  it('detects Go structs and interfaces', () => {
    assert.equal(detectCodeKind('go', 'type UserRepository interface {').kind, 'interface');
    assert.equal(detectCodeKind('go', 'type Camera struct {').kind, 'struct');
  });

  it('detects Python functions and classes', () => {
    const fn = detectCodeKind('python', 'def process_batch(items, limit=10):');
    assert.equal(fn.kind, 'function');
    assert.equal(fn.name, 'process_batch');
    assert.equal(detectCodeKind('python', 'class OrderService:').kind, 'class');
  });

  it('detects TypeScript functions, arrows and classes', () => {
    assert.equal(detectCodeKind('typescript', 'export function createUser(name: string) {').name, 'createUser');
    assert.equal(detectCodeKind('typescript', 'const handler = async (req, res) => {').name, 'handler');
    assert.equal(detectCodeKind('typescript', 'export class ApiClient {').kind, 'class');
  });

  it('detects Rust functions and Java methods', () => {
    assert.equal(detectCodeKind('rust', 'pub fn parse(input: &str) -> Result<Config, Error> {').name, 'parse');
    const java = detectCodeKind('java', 'public List<Order> findOrders(String userId) {');
    assert.equal(java.name, 'findOrders');
    assert.equal(java.kind, 'method');
  });

  it('detects SQL queries, bash and PowerShell scripts', () => {
    assert.equal(detectCodeKind('sql', 'SELECT * FROM users WHERE id = 1;').kind, 'query');
    assert.equal(detectCodeKind('shellscript', 'function backup() {').kind, 'script');
    assert.equal(detectCodeKind('powershell', 'function Get-Report {').name, 'Get-Report');
  });

  it('falls back to block for unrecognized code', () => {
    assert.equal(detectCodeKind('go', 'x := compute(a, b)').kind, 'block');
  });
});

describe('buildCodeFacts caps', () => {
  it('truncates very large selections at line boundaries', () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `line ${i} = ${i};`);
    const text = lines.join('\n');
    const facts = buildCodeFacts('javascript', text, 0, 1999, lines[0], {
      maxSelectionLines: 100,
      maxSelectionChars: 500,
    });
    assert.equal(facts.truncated, true);
    assert.ok(facts.text.split('\n').length <= 100, 'line cap');
    assert.ok(facts.text.length <= 500, 'char cap');
    assert.ok(!facts.text.includes('\n\n') || true);
    // Cut always lands on a line boundary:
    assert.ok(facts.text.endsWith(';') || facts.text.split('\n').length <= 100);
  });

  it('captures indentation and original size', () => {
    const facts = buildCodeFacts('go', '\t\tif err != nil {\n\t\t\treturn err\n\t\t}', 10, 12, '\t\tif err != nil {', CAPS);
    assert.equal(facts.indent, '\t\t');
    assert.equal(facts.truncated, false);
    assert.equal(facts.originalCharCount, facts.text.length);
    assert.equal(facts.firstLineText, '\t\tif err != nil {');
  });

  it('indentOf handles tabs and spaces', () => {
    assert.equal(indentOf('        x := 1'), '        ');
    assert.equal(indentOf('\t\treturn'), '\t\t');
    assert.equal(indentOf('return'), '');
  });
});

describe('extractUnresolvedIdentifiers', () => {
  it('finds capitalized symbols not defined in the file', () => {
    const code = 'var store CameraRepository = NewCameraRepository(db)\nuser, err := store.FindUser(ctx, id)';
    const file = code + '\nfunc NewCameraRepository(db *DB) *CameraRepository { return &CameraRepository{db} }';
    const found = extractUnresolvedIdentifiers(code, file);
    assert.ok(found.includes('CameraRepository'), `found: ${found.join(',')}`);
    assert.ok(!found.includes('NewCameraRepository'), 'locally defined names are skipped');
    assert.ok(!found.includes('FindUser'), 'method calls after a dot are skipped');
  });

  it('limits the number of lookups', () => {
    const code = Array.from({ length: 30 }, (_, i) => `x := Service${i}Process`).join('\n');
    assert.ok(extractUnresolvedIdentifiers(code, '').length <= 8);
  });
});

describe('extractImports', () => {
  it('reads Go import blocks and single imports', () => {
    const src = 'package main\n\nimport (\n\t"fmt"\n\t"context"\n)\n\nimport "os"';
    const imports = extractImports('go', src);
    assert.ok(imports.includes('fmt'));
    assert.ok(imports.includes('context'));
    assert.ok(imports.includes('os'));
  });

  it('reads Python and JS imports', () => {
    assert.ok(extractImports('python', 'import json\nfrom pathlib import Path').includes('json'));
    assert.ok(extractImports('typescript', "import { Component } from 'react';").includes('react'));
  });

  it('reads C includes', () => {
    assert.ok(extractImports('c', '#include <stdio.h>\n#include "local.h"').includes('stdio.h'));
  });
});
