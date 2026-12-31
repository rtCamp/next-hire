const { test: base, expect, devices } = require("@playwright/test");
const {
  hasUsableSession,
  storeStorageState,
} = require("./helpers/storageStateHelper");
const { authPath } = require("./utils/authPaths");
const { Seeder } = require("./helpers/seeder");
const api = require("./utils/api/apiClient");
const { HiringData } = require("./helpers/hiringData");

const test = base.extend({
  // The saved browser login of this project's role. One file per role, shared by all workers.
  authState: [
    async ({}, use, testInfo) => {
      const role = testInfo.project.metadata.TEST_ROLE;
      if (!role) {
        throw new Error("`metadata.TEST_ROLE` must be set on the project");
      }

      const outPath = authPath(role, false);

      // Safety net: globalSetup should have left a usable session.
      if (!(await hasUsableSession(outPath))) {
        console.log(
          `No usable session for ${role} on disk - signing in again.`
        );
        await storeStorageState(role, false, outPath);
      }

      await use(outPath);
    },
    { scope: "worker" },
  ],

  storageState: async ({ authState }, use) => {
    await use(authState);
  },

  api: async ({}, use, testInfo) => {
    await use(api.bindApi(testInfo.project.metadata.TEST_ROLE));
  },

  // Creates records through the API and deletes them when the test ends.
  seed: async ({}, use, testInfo) => {
    const seeder = new Seeder(testInfo.project.metadata.TEST_ROLE);
    await use(seeder);
    await seeder.cleanup();
  },

  // Builders for jobs, candidates, interviews, feedback, offers and the like. Everything
  // they make is tracked by `seed`, so it is deleted when the test ends.
  hiring: async ({ seed, api }, use) => {
    await use(new HiringData({ seed, api }));
  },
});

module.exports = { test, expect, devices };
