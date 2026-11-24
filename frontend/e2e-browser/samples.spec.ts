import { browser, expect } from '@wdio/globals';
import { it } from 'mocha';
import { tableFromIPC } from 'apache-arrow';
import { role, checked, post, screenshot, captureResponse, stubResponse, setTestPreferences, press } from './fixtures';

it('downloads Twitter CSV and Honi Soit ZIP samples into offline Tables', async () => {
  await browser.url('/');
  await role('tab', { name: 'Samples', exact: true }).click();
  await expect(role('checkbox', { name: 'ADO', exact: true })).toBeDisplayed({ wait: 60_000 });
  await role('button', { name: 'Show files in ADO', exact: true }).click();
  await checked(role('checkbox', { name: 'ADO/twitter', exact: true }), true);
  await checked(role('checkbox', { name: 'SCL', exact: true }), true);
  const preparation = await captureResponse('/api/project/samples/prepare', () => role('button', { name: 'Import selected', exact: true }).click());
  expect(preparation.response.status).toBe(200);
  const prepared = JSON.parse(preparation.body) as { commit: string; id: string; plan: { files: { path: string }[] } };
  expect(prepared.commit).toMatch(/^[a-f0-9]{40}$/);
  expect(prepared.plan.files.some((file) => file.path.endsWith('candidate_info_gender.csv'))).toBe(true);
  expect(prepared.plan.files.some((file) => file.path.startsWith('SCL/Honi_Soit/'))).toBe(true);
  const selection = role('region', { name: 'Choose import contents', exact: true });
  await expect(selection).toBeDisplayed();
  const imported = await captureResponse('/api/project/samples/import', () => role('button', { name: 'Import selected', exact: true }, selection).click());
  expect(imported.response.status).toBe(200);
  const result = JSON.parse(imported.body) as { table_names: string[] };
  expect(result.table_names.length).toBeGreaterThanOrEqual(3);
  await expect(browser.$$('.react-flow__node')).toBeElementsArrayOfSize(result.table_names.length);
  const response = await post('/api/project/sql', { statements: [{ sql: "SELECT (SELECT count(*) FROM duckdb_tables() WHERE schema_name='data') AS tables, (SELECT count(*) FROM duckdb_views() WHERE schema_name='data') AS views, (SELECT count(*) FROM data.qldelection2020_candidate_tweets) AS tweets" }] });
  expect(response.ok).toBe(true);
  const rows = tableFromIPC(new Uint8Array(await response.arrayBuffer())).toArray();
  expect(Number(rows[0].tables)).toBe(result.table_names.length);
  expect(Number(rows[0].views)).toBe(0);
  expect(Number(rows[0].tweets)).toBeGreaterThan(0);
  await screenshot('samples-downloaded-tables.png');
  await browser.refresh();
  await browser.$('[aria-label="Data Block graph"]').waitForExist();
  await expect(browser.$$('.react-flow__node')).toBeElementsArrayOfSize(result.table_names.length);
  await role('button', { name: 'Task history', exact: true }).click();
  await expect(role('button', { name: /Task: Download sample data/ })).toBeDisplayed();
  await expect(role('button', { name: /Task: Import sample data/ })).toBeDisplayed();
  await press('Escape');
});

for (const theme of ['light-2026', 'dark-2026'] as const) {
  it(`shows a nested sample tree and formatted README in ${theme} at wide and narrow widths`, async () => {
    const commit = 'a'.repeat(40);
    await setTestPreferences({ theme });
    await stubResponse('/api/project/samples', () => JSON.stringify({ commit, schema_version: 1, readmes: ['ADO/twitter/README.md'], collections: [{ id: 'ADO/twitter', name: 'Tweets', description: 'Removed brief introduction', total_size_bytes: 2000, files: [{ path: 'ADO/twitter/tweets.csv', size_bytes: 1500, supported: true }, { path: 'ADO/twitter/candidates.xlsx', size_bytes: 500, supported: true }] }] }));
    await stubResponse('/api/project/samples/readme', () => JSON.stringify({ content: '# Queensland Election\n\nDataset documentation with **formatted text**.\n\n| Field | Meaning |\n|---|---|\n| text | Tweet text |', url: `https://raw.githubusercontent.com/example/samples/${commit}/ADO/twitter/README.md` }));
    await browser.url('/');
    await role('tab', { name: 'Samples', exact: true }).click();
    await role('button', { name: 'Show files in ADO', exact: true }).click();
    await role('button', { name: 'Show files in ADO/twitter', exact: true }).click();
    await checked(role('checkbox', { name: 'tweets.csv', exact: true }), true);
    await expect(role('checkbox', { name: 'ADO', exact: true })).toHaveAttribute('aria-checked', 'mixed');
    for (const width of [1600, 800]) {
      await browser.setViewport({ width, height: 1000 });
      await screenshot(`samples-tree-${theme}-${width}.png`);
      const pane = role('tabpanel', { name: 'Samples', exact: true });
      expect(await pane.execute((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await role('button', { name: 'Read README for ADO/twitter', exact: true }).click();
      await expect(role('heading', { name: 'Queensland Election', exact: true })).toBeDisplayed();
      await screenshot(`samples-readme-${theme}-${width}.png`);
      await press('Escape');
      await expect(role('checkbox', { name: 'tweets.csv', exact: true })).toHaveAttribute('aria-checked', 'true');
    }
  });
}
