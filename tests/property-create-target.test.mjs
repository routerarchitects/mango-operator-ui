import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve(import.meta.dirname, '..');

test('Property creation keeps its original parent when the hierarchy refreshes', () => {
  const portfolio = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'PropertyPortfolio.tsx'),
    'utf-8'
  );
  const modal = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'components', 'ScopeEditorModal.tsx'),
    'utf-8'
  );
  const page = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'pages', 'Properties', 'PropertiesPage.tsx'),
    'utf-8'
  );

  assert.ok(
    portfolio.includes('setCreateTarget({ ...currentSelected })') &&
      portfolio.includes('selected={createTarget}') &&
      portfolio.includes('parentAvailable={createTargetAvailable}'),
    'the create dialog must receive the parent captured when it was opened'
  );
  assert.equal(
    portfolio.includes('findTreeNode(nodes, selected.type, selected.id) || nodes[0]'),
    false,
    'an explicitly selected missing scope must never fall back to the first tree node'
  );
  assert.ok(
    modal.includes('!parentAvailable || !type || !allowedTypes.includes(type)') &&
      modal.includes('disabled={!name.trim() || !creationReady || create.isPending}'),
    'submission must remain disabled and must not issue a mutation after the parent disappears'
  );
  assert.equal(
    modal.includes('(allowedTypes[0] || type)'),
    false,
    'the selected creation type must not be silently replaced during a refresh'
  );
  assert.ok(
    page.includes("setCreateIntent({ type: 'property', parent: { ...selected } })") &&
      page.includes("setCreateIntent({ type: 'venue', parent: { ...selected } })") &&
      page.includes('selected={createIntent.parent}') &&
      page.includes('{createModal}</>'),
    'contextual creation must retain its captured target and remain fail-closed if that target disappears'
  );
});
