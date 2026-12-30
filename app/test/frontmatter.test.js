'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../lib/frontmatter');

const RICH = `---
name: rich
description: >
  Folded text that
  goes on: here
tools:
  - Read
  - Agent(worker, researcher)
hooks:
  PreToolUse:
    - matcher: "Bash"
      hooks:
        - type: command
          command: "./check.sh # not a comment"
mcpServers:
  - playwright:
      type: stdio
      command: npx
      args: ["-y", "x"]
  - slack
# a comment line
custom-key:   'odd   spacing'
---

Body line one.

---
Not frontmatter.
`;

test('unknown keys survive an edit byte for byte', () => {
  const doc = F.split(RICH);
  F.set(doc, 'name', 'renamed');
  F.set(doc, 'color', 'cyan');
  const out = F.join(doc);
  const slice = (s) => s.slice(s.indexOf('hooks:'), s.indexOf("spacing'") + 8);
  assert.equal(slice(out), slice(RICH));
  assert.match(out, /^---\nname: renamed\n/);
  assert.match(out, /Not frontmatter\.\n$/);
  assert.equal(F.join(F.split(RICH)), RICH);
});

test('reads folded, literal, list and quoted values', () => {
  const doc = F.split(RICH);
  assert.equal(F.get(doc, 'description'), 'Folded text that goes on: here');
  assert.deepEqual(F.list(F.get(doc, 'tools')), ['Read', 'Agent(worker, researcher)']);
  assert.equal(F.get(doc, 'custom-key'), 'odd   spacing');
  const lit = F.split('---\na: |\n  one\n    two\nb: [x, "y, z", \'w\']\nc: it\'s fine # note\nd: \'it\'\'s\'\n---\nhi');
  assert.equal(F.get(lit, 'a'), 'one\n  two');
  assert.deepEqual(F.get(lit, 'b'), ['x', 'y, z', 'w']);
  assert.equal(F.get(lit, 'c'), "it's fine");
  assert.equal(F.get(lit, 'd'), "it's");
});

test('awkward text comes back the same', () => {
  for (const v of ['Use when: x', 'He said "go"', 'a #tag here', "it's", '# start', '- dash', 'yes', '12', '1.5', '@at', 'back\\slash', 'ends with colon:', '{a}', '[b]', '*star', '&amp', '%x', 'é ü 日本', '!bang', '`tick`', '? q', '> x', '| y']) {
    const doc = { entries: [], body: 'b', has: true };
    F.set(doc, 'description', v);
    assert.equal(F.get(F.split(F.join(doc)), 'description'), v, v);
  }
});

test('Windows line endings and a byte order mark are handled', () => {
  const crlf = '\uFEFF' + '---\nname: a\ndescription: b\n---\n\nHello\n\nthere\n'.replace(/\n/g, '\r\n');
  const doc = F.split(crlf);
  assert.equal(F.get(doc, 'name'), 'a');
  F.set(doc, 'color', 'red');
  assert.equal(F.join(doc), '---\r\nname: a\r\ndescription: b\r\ncolor: red\r\n---\r\n\r\nHello\r\n\r\nthere\r\n');
});

test('a file without settings is reported as such', () => {
  const doc = F.split('# Just a note\n');
  assert.equal(doc.has, false);
  assert.equal(doc.body, '# Just a note\n');
});
