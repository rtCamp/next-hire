import {
  computed,
  reactive,
  ref,
  shallowReactive,
  shallowRef,
  watch,
} from "vue";
import { frappeRequest, useCall } from "frappe-ui";
import { errorMessage, showError } from "./notify";

export const API = "/api/v2/method/";

// The last answer for each endpoint and params, for the page session. In memory
// only: HR numbers and candidate lists are not written to the browser's storage.
// The oldest entries go once there are more than MAX_CACHED, so searches do not
// pile up.
const MAX_CACHED = 50;
const cache = shallowReactive(new Map<string, { data: unknown; at: number }>());

// Bumped by `refreshAll` after a change that other pages may show (a setting, a
// record in Setup): every call on screen then fetches its answer again, quietly.
const generation = ref(0);

/**
 * Fetch every call on screen again, quietly (the cached answer stays until the new
 * one comes). Run it after saving a setting or a Setup record, so every page shows
 * the change without a page reload.
 */
export function refreshAll(): void {
  generation.value++;
}

/**
 * Drop every cached answer of one method (its dotted path), whatever its params. For a
 * change that every answer carries, such as the user's side panel layout in each
 * candidate: a record opened later then loads fresh instead of showing the old copy
 * first. Calls on screen keep their answer; `refreshAll` fetches them again.
 */
export function forgetCalls(method: string): void {
  for (const key of [...cache.keys()])
    if (key.startsWith(`${method}:`)) cache.delete(key);
}

/** How many times `refreshAll` ran, for state kept outside these calls to follow it. */
export const refreshCount = computed(() => generation.value);

function cacheKey(method: string, params: Record<string, unknown>): string {
  return `${method}:${JSON.stringify(params)}`;
}

function remember(key: string, data: unknown) {
  cache.delete(key);
  cache.set(key, { data, at: Date.now() });
  if (cache.size > MAX_CACHED)
    cache.delete(cache.keys().next().value as string);
}

/** When the answer shown for these params was fetched, or undefined before the first answer. */
export function cachedAt(
  method: string,
  params: Record<string, unknown>
): number | undefined {
  return cache.get(cacheKey(method, params))?.at;
}

/**
 * GET params as Frappe reads them: a list or an object goes as JSON
 * (`fields=["name"]`). Sent as is, a one-item list reaches the server as plain
 * text (`fields=name`), which `frappe.client.get_list` cannot parse.
 */
export function queryParams(
  params: Record<string, unknown>
): Record<string, unknown> {
  const encoded: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params)) {
    encoded[key] =
      value !== null && typeof value === "object"
        ? JSON.stringify(value)
        : value;
  }
  return encoded;
}

/**
 * Calls a read-only method once, with GET, and returns its answer. frappe-ui's `call`
 * always POSTs, which a method whitelisted with `methods=["GET"]` refuses ("Not permitted").
 */
export function getCall<T>(
  method: string,
  params: Record<string, unknown> = {}
): Promise<T> {
  const set = Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== undefined)
  );
  return frappeRequest<T>({
    url: method,
    method: "GET",
    params: queryParams(set),
  });
}

/**
 * Calls one whitelisted method (its dotted path), and again every time its params change.
 *
 * Stale while revalidate: params seen before show their last answer at once,
 * and a request for fresh data still goes out. The fresh answer replaces it
 * quietly when it comes, so a new application or hire is never hidden.
 *
 * - `pending`: no data yet. Bind it to `DataState :loading` for the skeleton.
 * - `refreshing`: new params are loading and the card still shows the answer for
 *   the old params. Bind it to `DataState :refreshing`, so the card dims instead
 *   of swapping to a skeleton of another height and moving the page. A quiet
 *   refresh of cached params does not set it.
 * - `reload()`: fetch the same params again quietly, for example after an action
 *   changed a row. It returns a promise that settles when that answer (or error)
 *   is in, so a Refresh button can show that it is working.
 * - `fetching`: a request the user waits for is running (not a quiet refresh of
 *   params already on screen). Bind it to a spinner or a button's `loading`.
 * - `updating`: any request is running, a quiet refresh too. A form's Save waits for
 *   it, so it never saves the cached copy of a record that changed since.
 * - A failed request shows an error toast (`showError`).
 *
 * `enabled`: while it returns false, nothing is sent. Use it to load a slow,
 * secondary number only after the main list has loaded.
 */
export function useCachedCall<T>(
  method: string,
  params: () => Record<string, unknown>,
  enabled: () => boolean = () => true
) {
  const call = useCall<T, Record<string, unknown>>({
    url: API + method,
    immediate: false,
  });
  const data = shallowRef<T | null>(null);
  const error = shallowRef<Error | null>(null);
  const fetching = ref(false);
  const updating = ref(false);
  const version = ref(0);
  // The cache key of the answer on screen.
  const shownKey = ref<string | null>(null);
  let latest = 0;
  // Callers of `reload()` waiting for the next answer.
  let waiting: (() => void)[] = [];
  function settle() {
    const done = waiting;
    waiting = [];
    done.forEach((resolve) => resolve());
  }

  // The source is a string: an array would be a new value on every run, so any
  // change the params read (for example another URL key) would send the request again.
  watch(
    () =>
      enabled()
        ? `${version.value}.${generation.value}|${cacheKey(method, params())}`
        : null,
    async (source) => {
      if (source === null) return;
      const key = source.slice(source.indexOf("|") + 1);
      shownKey.value = key;
      const run = ++latest;
      const hit = cache.get(key);
      if (hit) {
        data.value = hit.data as T;
        error.value = null;
      }
      // Only a card without an answer for these params shows that it is loading.
      fetching.value = !hit;
      updating.value = true;
      try {
        // Changes that come together (a dialog's new record name, then `refreshAll`)
        // send one request: the earlier one would only be cancelled.
        await new Promise((resolve) => setTimeout(resolve));
        if (run !== latest) return;
        const answer = (await call.submit(queryParams(params()))) as T;
        if (run !== latest) return;
        remember(key, answer);
        data.value = answer;
        error.value = null;
      } catch (failure) {
        if (run !== latest) return;
        // Every failed request shows a toast, also a quiet refresh or "Load more".
        showError(failure, "Could not load the data");
        // A failed quiet refresh keeps the cached answer on screen.
        if (hit) return;
        // Inline errors show the server's message, the same as the toast.
        error.value = new Error(
          errorMessage(failure) || "Could not load the data"
        );
      } finally {
        if (run === latest) {
          fetching.value = false;
          updating.value = false;
          settle();
        }
      }
    },
    { immediate: true }
  );

  // Another call for the same method and params got a newer answer (for example
  // Settings reloaded what the Calendar also shows): show it here too.
  watch(
    () => (shownKey.value ? cache.get(shownKey.value) : undefined),
    (entry) => {
      if (entry && entry.data !== data.value) data.value = entry.data as T;
    }
  );

  return reactive({
    data,
    error,
    fetching,
    updating,
    pending: computed(() => fetching.value && data.value == null),
    refreshing: computed(() => fetching.value && data.value != null),
    reload: (): Promise<void> => {
      // Nothing is sent while disabled, so there is nothing to wait for.
      if (!enabled()) return Promise.resolve();
      version.value++;
      return new Promise<void>((resolve) => waiting.push(resolve));
    },
  });
}
