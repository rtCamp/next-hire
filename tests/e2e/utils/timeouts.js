// Scales an explicit wait; expect.timeout in the config only covers assertions.
const FACTOR = Number(process.env.TEST_TIMEOUT_FACTOR || (process.env.CI ? 3 : 2));

export const scaleTimeout = (ms) => Math.round(ms * FACTOR);
