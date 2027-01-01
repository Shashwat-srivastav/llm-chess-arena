'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', 'hierarchy', 'personas.json');
const load = () => JSON.parse(fs.readFileSync(file, 'utf8'));

function startingKeys(back, pawn) {
  const officers = ['R-a', 'N-b', 'B-c', 'Q-d', 'K-e', 'B-f', 'N-g', 'R-h'].map(k => k + back);
  const pawns = [...'abcdefgh'].map(f => `P-${f}${pawn}`);
  return [...officers, ...pawns].sort();
}

const isText = v => typeof v === 'string' && v.trim().length > 0;

test('personas.json is valid JSON with version, notes and both sides', () => {
  const data = load();
  assert.equal(data.version, '1');
  assert.ok(isText(data.notes));
  assert.deepEqual(Object.keys(data.sides).sort(), ['b', 'w']);
});

test('each side has exactly its 16 starting-piece keys', () => {
  const { sides } = load();
  assert.deepEqual(Object.keys(sides.w).sort(), startingKeys(1, 2));
  assert.deepEqual(Object.keys(sides.b).sort(), startingKeys(8, 7));
});

test('every persona field is a non-empty single-line string', () => {
  for (const side of Object.values(load().sides)) {
    for (const [key, persona] of Object.entries(side)) {
      assert.deepEqual(Object.keys(persona).sort(), ['name', 'temperament', 'voice'], key);
      for (const value of Object.values(persona)) {
        assert.ok(isText(value) && !value.includes('\n'), key);
      }
    }
  }
});

test('all 32 names are unique', () => {
  const names = Object.values(load().sides).flatMap(s => Object.values(s).map(p => p.name.toLowerCase()));
  assert.equal(names.length, 32);
  assert.equal(new Set(names).size, 32);
});
