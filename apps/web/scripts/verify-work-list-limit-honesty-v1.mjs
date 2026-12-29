import { readFile } from 'node:fs/promises';
import ts from 'typescript';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function loadTsModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
}

function makeItem(index) {
  return {
    id: `work-${index}`,
    employeeId: '30000000-0000-0000-4000-8000-0000000000a1',
    employeeName: 'Ana',
    title: `Trabalho ${index}`,
    description: '',
    state: 'review-ready',
    result: null,
    createdAt: '2026-12-29T10:00:00.000Z',
    updatedAt: '2026-12-29T10:00:00.000Z',
  };
}

const workOverviewModule = await loadTsModule('../src/workOverview.ts');
const { visibleWorkList } = workOverviewModule;
assert(typeof visibleWorkList === 'function', 'visibleWorkList helper must exist in workOverview.ts');

const underLimit = Array.from({ length: 3 }, (_, i) => makeItem(i));
const under = visibleWorkList(underLimit);
assert(under.visible.length === 3, 'under_limit: all items must be visible');
assert(under.capped === false, 'under_limit: capped must be false');
assert(under.hiddenCount === 0, 'under_limit: hiddenCount must be 0');
assert(under.total === 3, 'under_limit: total must be 3');

const atLimit = Array.from({ length: 50 }, (_, i) => makeItem(i));
const at = visibleWorkList(atLimit);
assert(at.visible.length === 50, 'at_limit: all 50 items must be visible');
assert(at.capped === false, 'at_limit: capped must be false when count equals the limit');

const overLimit = Array.from({ length: 53 }, (_, i) => makeItem(i));
const over = visibleWorkList(overLimit);
assert(over.visible.length === 50, 'over_limit: visible must stop at the limit');
assert(over.capped === true, 'over_limit: capped must be true');
assert(over.hiddenCount === 3, 'over_limit: hiddenCount must be the remainder');
assert(over.total === 53, 'over_limit: total must be the full filtered count');

const custom = visibleWorkList(overLimit, 5);
assert(custom.visible.length === 5 && custom.capped === true && custom.hiddenCount === 48, 'custom_limit: helper must honor an explicit limit');

const pageSource = await readFile(new URL('../src/pages/WorkPage.tsx', import.meta.url), 'utf8');
assert(!pageSource.includes('filteredWork.slice(0, 50)'), 'WorkPage must not slice the list silently');
assert(pageSource.includes('visibleWorkList('), 'WorkPage must use visibleWorkList');
assert(/pode haver mais/i.test(pageSource), 'WorkPage must warn in plain language when the list is capped');
assert(!pageSource.includes('trabalhos visíveis'), 'WorkPage must not call the capped list count "visible"');
assert(pageSource.includes('trabalhos encontrados'), 'WorkPage must label the filtered total as found, not visible');

console.log('verify-work-list-limit-honesty-v1: OK');
