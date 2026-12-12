import { expect, test } from '@playwright/test';
import { bootApp, resetWorkspace } from './_helpers';

/**
 * Ask result rendering (mocked backend on the CSP-allowed local-dev origin).
 *
 *  AR1. footnoteMarkers — the backend sends paragraph text with [[fn:N]] markers: the top
 *       match and the source cards show footnote buttons (paragraph in the local corpus) or
 *       nothing (paragraph not loaded), never the raw markers; Copy writes clean text.
 */

test.beforeEach(async ({ page }) => {
  await resetWorkspace(page);
});

test('AR1. footnoteMarkers · no raw [[fn:N]] in the answer or the sources', async ({ page, context }) => {
  try { await context.grantPermissions(['clipboard-read', 'clipboard-write']); } catch { /* WebKit */ }
  const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  await page.route('http://127.0.0.1:8767/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ status: 200, headers: cors, body: path.endsWith('/api/ask') ? JSON.stringify(ASK_FIXTURE) : '{"ok":true}' });
  });
  await bootApp(page, '/index.html?ask=' + encodeURIComponent('http://127.0.0.1:8767') + '#ask');
  await page.locator('#ask-q').fill('notification requirements for peaceful assembly');
  await page.locator('#ask-go').click();
  const answer = page.locator('.ask-answer-body');
  await expect(answer).toContainText('Having to apply for permission', { timeout: 20_000 });
  await expect(answer).not.toContainText('[[fn:');
  await expect(page.locator('.ask-source-text').first()).not.toContainText('[[fn:');
  await expect(page.locator('.ask-source-text').nth(1)).toContainText('with a marker. And more text');
  await expect(page.locator('.ask-source-text').nth(1)).not.toContainText('[[fn:');
  // ¶70 is in the local corpus: its markers are footnote buttons, as in the reader.
  expect(await answer.locator('[data-fn], .fn-mark, button').count()).toBeGreaterThan(0);
  await page.locator('.ask-source').first().locator('[data-act="copy"]').click();
  const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (copied !== null) expect(copied).not.toContain('[[fn:');
});

async function mockAsk(page, payload, urls: string[] = []) {
  const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
  await page.route('http://127.0.0.1:8767/**', (route) => {
    const u = new URL(route.request().url());
    if (u.pathname.endsWith('/api/ask')) urls.push(u.toString());
    return route.fulfill({ status: 200, headers: cors, body: u.pathname.endsWith('/api/ask') ? JSON.stringify(payload) : '{"ok":true}' });
  });
  await bootApp(page, '/index.html?ask=' + encodeURIComponent('http://127.0.0.1:8767') + '#ask');
  await page.locator('#ask-q').fill('notification requirements for peaceful assembly');
  await page.locator('#ask-go').click();
}

const gcSource = (i: number) => ({
  paraId: `ccpr-c-gc-37-90${i}`, docId: 'ccpr-c-gc-37', signature: 'CCPR/C/GC/37', committee: 'CCPR', year: 2020,
  title: 'GC37 test', status: null, text: `${900 + i}. Synthetic general comment paragraph ${i}.`,
  match: { bandLabel: 'good', score100: 60 },
});
const jurSource = (i: number, extra: Record<string, unknown> = {}) => ({
  sourceId: `J${i}`, type: 'jur', paraId: `cat-c-49-d-435-2010-00${i}`, docId: 'cat-c-49-d-435-2010',
  signature: 'CAT/C/49/D/435/2010', committee: 'CAT', year: 2012, country: 'Sweden',
  outcome: 'merits_no_violation', decisionType: 'Decision on merits', title: `Case ${i} v. Sweden`,
  headerText: 'Consideration of the merits', n: `7.${i}`, role: 'committee',
  text: `Case law paragraph ${i}.`, footnotes: [], link: null, match: { bandLabel: 'good', score100: 62 }, ...extra,
});
const baseResp = (n: number) => ({
  query: 'q', answer: gcSource(0).text, retrieval: { answer_basis: { top_match: 'general_comments', ai_written_answer: false, query_rewritten_by_ai: false, case_law_used_for_top_match: false } },
  sources: Array.from({ length: n }, (_, i) => gcSource(i)),
});

test('AR2. two groups · notice, 5+toggle for GCs and case law, outcome and opinion labels', async ({ page }) => {
  const urls: string[] = [];
  const jurSources = [
    jurSource(1, { outcome: 'violation_found' }),
    jurSource(2, { role: 'opinion' }),
    jurSource(3, { text: 'Footnoted text.[[fn:3]] More.', footnotes: [{ n: '3', text: 'A footnote.' }] }),
    jurSource(4, { outcome: 'inadmissible' }), jurSource(5), jurSource(6, { outcome: 'views' }), jurSource(7, { outcome: null }),
  ];
  await mockAsk(page, { ...baseResp(8), jurisprudence: { available: true, error: null, sources: jurSources, retrieval: {} } }, urls);
  const out = page.locator('#ask-output');
  await expect(out.locator('.ask-basis-note')).toContainText('Two kinds of source, searched separately for the same question', { timeout: 20_000 });
  await expect(out.locator('.ask-basis-note')).toContainText('No AI-written answer.');
  await expect(out.locator('.ask-answer-title')).toHaveText('Top match · verbatim · from General Comments');
  const gc = out.locator('.ask-group').first();
  await expect(gc.locator('.ask-source:visible')).toHaveCount(5);
  await gc.getByRole('button', { name: 'Show 3 more from General Comments' }).click();
  await expect(gc.locator('.ask-source:visible')).toHaveCount(8);
  const jur = out.locator('.ask-group-jur');
  await expect(jur.locator('.ask-group-title')).toContainText('Case law');
  await expect(jur.locator('.ask-group-hint')).toContainText('they are not a general rule');
  await expect(jur.locator('.ask-source:visible')).toHaveCount(5);
  await jur.getByRole('button', { name: 'Show 2 more cases' }).click();
  await expect(jur.locator('.ask-source:visible')).toHaveCount(7);
  await expect(jur.locator('.outcome-badge', { hasText: /^Violation$/ })).toHaveCount(1);
  await expect(jur.getByText("Individual opinion: a member's view, not the Committee's")).toHaveCount(1);
  await expect(jur.locator('.ask-source').nth(2).locator('.ask-source-text')).toContainText('Footnoted text.');
  expect(await out.innerText()).not.toContain('[[fn:');
  expect(await out.innerHTML()).not.toContain('[[fn:');
  expect(urls.some((u) => u.includes('jur_limit=10'))).toBe(true);
});

test('AR3. no jurisprudence key (older backend) · GC results only, no case-law section, no errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const resp: Record<string, unknown> = baseResp(3);
  (resp.retrieval as Record<string, unknown>) = {};
  await mockAsk(page, resp);
  const out = page.locator('#ask-output');
  await expect(out.locator('.ask-source')).toHaveCount(3, { timeout: 20_000 });
  await expect(out.locator('.ask-group-jur')).toHaveCount(0);
  await expect(out.locator('.ask-basis-note')).toContainText('verbatim from General Comments only');
  expect(errors).toEqual([]);
});

test('AR4. jurisprudence.error · message shown, GC section intact', async ({ page }) => {
  await mockAsk(page, { ...baseResp(3), jurisprudence: { available: true, error: 'boom', sources: [] } });
  const out = page.locator('#ask-output');
  await expect(out.locator('.ask-group-jur')).toContainText('Case law search failed this time; the General Comments results above are not affected.', { timeout: 20_000 });
  await expect(out.locator('.ask-group').first().locator('.ask-source')).toHaveCount(3);
});

// /api/ask response (recorded 2026-11-08); the second source is synthetic: a paragraph the
// local corpus does not hold.
const ASK_FIXTURE = {
  "query": "notification requirements for peaceful assembly",
  "answer": "70. Having to apply for permission from the authorities undercuts the idea that peaceful assembly is a basic right.[[fn:92]] Notification systems requiring that those who intend to organize a peaceful assembly must inform the authorities in advance and provide certain salient details are permissible to the extent necessary to assist the authorities in facilitating the smooth conduct of peaceful assemblies and protecting the rights of others.[[fn:93]] At the same time, this requirement must not be misused to stifle peaceful assemblies and, as in the case of other interferences with the right, must be justifiable on the grounds listed in article 21.[[fn:94]] The enforcement of notification requirements must not become an end in itself.[[fn:95]] Notification procedures should be transparent, not unduly bureaucratic,[[fn:96]] their demands on organizers must be proportionate to the potential public impact of the assembly concerned, and they should be free of charge.",
  "retrieval": {},
  "sources": [
    {
      "paraId": "ccpr-c-gc-37-0070",
      "docId": "ccpr-c-gc-37",
      "signature": "CCPR/C/GC/37",
      "committee": "CCPR",
      "year": 2020,
      "title": "GC37: the right of peaceful assembly (article 21)",
      "status": null,
      "text": "70. Having to apply for permission from the authorities undercuts the idea that peaceful assembly is a basic right.[[fn:92]] Notification systems requiring that those who intend to organize a peaceful assembly must inform the authorities in advance and provide certain salient details are permissible to the extent necessary to assist the authorities in facilitating the smooth conduct of peaceful assemblies and protecting the rights of others.[[fn:93]] At the same time, this requirement must not be misused to stifle peaceful assemblies and, as in the case of other interferences with the right, must be justifiable on the grounds listed in article 21.[[fn:94]] The enforcement of notification requirements must not become an end in itself.[[fn:95]] Notification procedures should be transparent, not unduly bureaucratic,[[fn:96]] their demands on organizers must be proportionate to the potential public impact of the assembly concerned, and they should be free of charge.",
      "match": {
        "bandLabel": "excellent",
        "score100": 91
      }
    },
    {
      "paraId": "ccpr-c-gc-37-9999",
      "docId": "ccpr-c-gc-37",
      "signature": "CCPR/C/GC/37",
      "committee": "CCPR",
      "year": 2020,
      "title": "GC37: the right of peaceful assembly (article 21)",
      "status": null,
      "text": "999. A paragraph the local corpus does not hold, with a marker.[[fn:7]] And more text.",
      "match": {
        "bandLabel": "excellent",
        "score100": 91
      }
    }
  ]
};
