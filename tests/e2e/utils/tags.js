/**
 * The tags of a test: the ones given, plus `@pr` when the test runs on every pull request.
 * `yarn e2e:pr` runs the tests with this tag.
 *
 * @param {boolean | undefined} pr
 * @param {...string} tags
 */
export const tagsOf = (pr, ...tags) => ({ tag: pr ? [...tags, "@pr"] : tags });
