// A Playwright `test` whose `mockApi` fixture is a fresh MockApi installed on the page before the
// test body runs. Use it for tests tagged @mock:
//
//   import { expect, test } from './support/mockFixture';
//   test('loads after exporting @mock', async ({ page, mockApi }) => { ... });

import { test as base } from '@playwright/test';
import { MockApi } from './mockApi';

export const test = base.extend<{ mockApi: MockApi }>({
  mockApi: async ({ page }, use) => {
    const mock = new MockApi();
    await mock.install(page);
    await use(mock);
  },
});

export { expect } from '@playwright/test';
