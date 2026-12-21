import { computed, reactive, ref } from "vue";
import {
  useRoute,
  useRouter,
  type LocationQuery,
  type LocationQueryRaw,
  type RouteLocationNormalized,
} from "vue-router";
import { call, toast } from "frappe-ui";
import { useCachedCall } from "./call";
import { columnWidths, saveColumnWidths, useColumnKeys } from "./columns";
import { showError } from "./notify";
import { useQueryState } from "./query";

const API = "next_hire.api.layouts.";

export type LayoutPage = "Candidates" | "Jobs" | "Offers";
export type LayoutColumn = { key: string; width: string | null };

/** A saved layout of a list page: its URL query and its table columns. */
export type Layout = {
  name: string;
  title: string;
  shared: boolean;
  mine: boolean;
  /** The user may save changes, rename, share or delete it. */
  editable: boolean;
  query: Record<string, string>;
  columns: LayoutColumn[];
};

export type Layouts = {
  layouts: Layout[];
  default: string | null;
};

/** How a list page keeps its state: the URL keys a layout saves, and its table. */
export type LayoutSetup = {
  page: LayoutPage;
  /** The URL keys of the page's filters, search, sort and view. */
  keys: readonly string[];
  /** Every column key of the table, in the default order. */
  columns: readonly string[];
  /** Columns that always show. */
  fixed?: readonly string[];
  /** The table's width storage key; a layout keeps its own widths under `<key>:<layout>`. */
  storageKey: string;
};

// The layout each page opens with, from the boot data, kept in step with the menu.
// Read on first use: the dev server loads the boot data after the modules.
const defaults = reactive<Partial<Record<LayoutPage, Layout>>>({});
let defaultsLoaded = false;
function pageDefaults() {
  if (!defaultsLoaded && window.user) {
    defaultsLoaded = true;
    Object.assign(defaults, window.default_layouts ?? {});
  }
  return defaults;
}

function tableKey(storageKey: string, layout: string | null | undefined) {
  return layout ? `${storageKey}:${layout}` : storageKey;
}

function widthsOf(layout: Layout): Record<string, string> {
  return Object.fromEntries(
    layout.columns
      .filter((column) => column.width)
      .map((column) => [column.key, column.width as string])
  );
}

// Only the page's own keys: a shared layout cannot put anything else in the URL.
function layoutQuery(
  layout: Layout,
  keys: readonly string[]
): LocationQueryRaw {
  const columns = layout.columns.map((column) => column.key);
  return {
    ...pick(layout.query, keys),
    ...(columns.length ? { columns: JSON.stringify(columns) } : {}),
    layout: layout.name,
  };
}

/** Opens the page with the user's default layout when it is opened with no query. */
export function openWithDefault(
  setup: Pick<LayoutSetup, "page" | "storageKey" | "keys">
) {
  return (to: RouteLocationNormalized) => {
    const layout = pageDefaults()[setup.page];
    if (!layout || Object.keys(to.query).length) return true;
    saveColumnWidths(tableKey(setup.storageKey, layout.name), widthsOf(layout));
    return {
      name: to.name ?? undefined,
      params: to.params,
      query: layoutQuery(layout, setup.keys),
    };
  };
}

function pick(query: LocationQuery, keys: readonly string[]) {
  const picked: Record<string, string> = {};
  for (const key of [...keys].sort()) {
    const raw = query[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (value) picked[key] = value;
  }
  return picked;
}

/**
 * The saved layouts of a list page, the one open (`?layout=`), whether the page
 * differs from it, and the menu's actions.
 */
export function useListLayout(setup: LayoutSetup) {
  const route = useRoute();
  const router = useRouter();
  const name = useQueryState("layout");
  const columnKeys = useColumnKeys(setup.columns, setup.fixed);
  const list = useCachedCall<Layouts>(API + "get_layouts", () => ({
    page: setup.page,
  }));

  const layouts = computed(() => list.data?.layouts ?? []);
  const current = computed(
    () => layouts.value.find((layout) => layout.name === name.value) ?? null
  );
  const defaultName = computed(
    () => list.data?.default ?? pageDefaults()[setup.page]?.name ?? null
  );
  const storageKey = computed(() => tableKey(setup.storageKey, name.value));
  const saving = ref(false);

  /** The page as a layout saves it. */
  function snapshot() {
    const widths = columnWidths(storageKey.value).value;
    return {
      query: pick(route.query, setup.keys),
      columns: columnKeys.value.map((key) => ({
        key,
        width: widths[key] ?? null,
      })),
    };
  }

  function sameAs(layout: Layout) {
    const now = snapshot();
    const saved = layout.columns.length
      ? layout.columns
      : setup.columns.map((key) => ({ key, width: null }));
    return (
      JSON.stringify(now.query) ===
        JSON.stringify(pick(layout.query, setup.keys)) &&
      JSON.stringify(now.columns) ===
        JSON.stringify(
          saved.map((column) => ({
            key: column.key,
            width: column.width ?? null,
          }))
        )
    );
  }

  const dirty = computed(() =>
    Boolean(current.value && !sameAs(current.value))
  );
  /** No layout is open, and the page has filters, a sort or columns worth saving. */
  const unsaved = computed(
    () =>
      !current.value &&
      (Object.keys(pick(route.query, setup.keys)).length > 0 ||
        columnKeys.value.join() !== setup.columns.join())
  );

  /** Opens a layout, or the page without one. Back returns to the one before. */
  function apply(layout: Layout | null) {
    const rest: LocationQueryRaw = {};
    for (const [key, value] of Object.entries(route.query)) {
      if (!setup.keys.includes(key) && key !== "columns" && key !== "layout")
        rest[key] = value;
    }
    if (layout)
      saveColumnWidths(
        tableKey(setup.storageKey, layout.name),
        widthsOf(layout)
      );
    router.push({
      query: { ...rest, ...(layout ? layoutQuery(layout, setup.keys) : {}) },
    });
  }

  async function send(params: Record<string, unknown>, failure: string) {
    saving.value = true;
    try {
      const saved = (await call(API + "save_layout", {
        page: setup.page,
        ...params,
      })) as Layout;
      if (pageDefaults()[setup.page]?.name === saved.name)
        pageDefaults()[setup.page] = saved;
      await list.reload();
      return saved;
    } catch (error) {
      showError(error, failure);
      return null;
    } finally {
      saving.value = false;
    }
  }

  /** Saves the page as a new layout and opens it. */
  async function saveAs(title: string, shared: boolean) {
    const now = snapshot();
    const saved = await send(
      { title, shared: shared ? 1 : 0, query: now.query, columns: now.columns },
      "Could not save the layout"
    );
    if (!saved) return false;
    saveColumnWidths(tableKey(setup.storageKey, saved.name), widthsOf(saved));
    name.value = saved.name;
    toast.success(`Saved ${saved.title}`);
    return true;
  }

  /** Saves the page's changes into the open layout. */
  async function saveChanges() {
    const layout = current.value;
    if (!layout) return false;
    const now = snapshot();
    const saved = await send(
      {
        name: layout.name,
        title: layout.title,
        query: now.query,
        columns: now.columns,
      },
      "Could not save the layout"
    );
    if (saved) toast.success(`Saved ${saved.title}`);
    return Boolean(saved);
  }

  /** Renames or shares a layout; its filters and columns stay as saved. */
  async function update(layout: Layout, title: string, shared: boolean) {
    const saved = await send(
      {
        name: layout.name,
        title,
        query: layout.query,
        columns: layout.columns,
        ...(shared !== layout.shared ? { shared: shared ? 1 : 0 } : {}),
      },
      "Could not change the layout"
    );
    return Boolean(saved);
  }

  async function remove(layout: Layout) {
    saving.value = true;
    try {
      await call(API + "delete_layout", { name: layout.name });
      if (pageDefaults()[setup.page]?.name === layout.name)
        delete pageDefaults()[setup.page];
      if (name.value === layout.name) apply(null);
      toast.success(`Deleted ${layout.title}`);
      await list.reload();
      return true;
    } catch (error) {
      showError(error, "Could not delete the layout");
      return false;
    } finally {
      saving.value = false;
    }
  }

  /** The layout the page opens with for this user, or none. */
  async function setDefault(layout: Layout | null) {
    try {
      await call(API + "set_default", {
        page: setup.page,
        name: layout?.name ?? "",
      });
      if (layout) pageDefaults()[setup.page] = layout;
      else delete pageDefaults()[setup.page];
      await list.reload();
      toast.success(
        layout
          ? `${layout.title} is now your default view`
          : "Removed from default view"
      );
    } catch (error) {
      showError(error, "Could not change the default view");
    }
  }

  return reactive({
    page: setup.page,
    columnKeys,
    storageKey,
    layouts,
    current,
    defaultName,
    dirty,
    unsaved,
    saving,
    loading: computed(() => list.pending),
    apply,
    saveAs,
    saveChanges,
    update,
    remove,
    setDefault,
  });
}

export type ListLayout = ReturnType<typeof useListLayout>;
