import type { Fragment } from "../lib/records.ts";

/** A query fragment with empty defaults. */
export const frag = (f: Partial<Fragment> & Pick<Fragment, "name">): Fragment => ({
  type: "soft_navigation", view: null, page: null, viewSources: [null], pageSources: [null], paths: [], elements: [], count: 1, ...f,
});
