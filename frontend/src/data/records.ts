import { computed, ref, watch } from "vue";
import { call } from "frappe-ui";
import { useCachedCall } from "./call";
import { stripTags } from "./html";
import { showError } from "./notify";
import type { StatusTheme } from "./status";

const API = "next_hire.api.records.";
export const GET_RECORD_FORM = API + "get_record_form";
export const SAVE_RECORD = API + "save_record";
export const SUBMIT_RECORD = API + "submit_record";
export const CANCEL_RECORD = API + "cancel_record";
export const AMEND_RECORD = API + "amend_record";

export type RecordField = {
  fieldname?: string;
  label: string;
  fieldtype: string;
  options?: string | string[] | null;
  reqd?: boolean;
  read_only?: boolean;
  description?: string | null;
  depends_on?: string | null;
  mandatory_depends_on?: string | null;
  read_only_depends_on?: string | null;
  columns?: RecordField[];
  fetch_from?: string | null;
  fetch_if_empty?: boolean;
  in_list_view?: boolean;
  is_custom_field?: boolean;
  parent?: string;
  columns_width?: number | null;
};

export type RecordValues = Record<string, unknown>;

export type RecordForm = {
  name: string | null;
  modified: string | null;
  fields: RecordField[];
  values: RecordValues;
  needs_name: boolean;
  hide_empty_read_only: boolean;
  can_write: boolean;
  can_delete: boolean;
  docstatus: number;
  is_submittable: boolean;
  can_submit: boolean;
  can_cancel: boolean;
  can_amend: boolean;
};

/** A submittable record's docstatus as a word, with its badge. */
export type RecordState = "draft" | "submitted" | "cancelled";
export const RECORD_STATES: Record<
  RecordState,
  { label: string; theme: StatusTheme }
> = {
  draft: { label: "Draft", theme: "gray" },
  submitted: { label: "Submitted", theme: "green" },
  cancelled: { label: "Cancelled", theme: "red" },
};

export const GROUP_TYPES = ["Section Break", "Tab Break"];
export const TABLE_TYPES = ["Table", "Table MultiSelect"];

export function useRecordForm(
  doctype: () => string,
  name: () => string | null,
  ready: () => boolean,
  defaults: () => Record<string, unknown> | undefined = () => undefined
) {
  return useCachedCall<RecordForm>(
    GET_RECORD_FORM,
    () => ({
      doctype: doctype(),
      name: name() ?? undefined,
      // Only a new record takes defaults, sent as JSON so the cache key stays stable.
      defaults:
        name() === null && defaults() ? JSON.stringify(defaults()) : undefined,
    }),
    ready
  );
}

/**
 * A Desk show-when rule (`depends_on`, `mandatory_depends_on`, `read_only_depends_on`)
 * against the form's values, as Desk evaluates it: `eval:` followed by a JavaScript
 * expression of `doc`, or a field name that must be set. The rules come from the
 * doctype, which only administrators edit, like in Desk. A rule that fails to run
 * counts as true, so the field still shows.
 */
export function ruleHolds(
  rule: string | null | undefined,
  doc: RecordValues
): boolean {
  if (!rule) return true;
  const text = rule.trim();
  if (!text.startsWith("eval:")) return isSet(doc[text]);
  const expression = text.slice(5).replace(/[\s;]+$/, "");
  try {
    return Boolean(new Function("doc", `return (${expression});`)(doc));
  } catch {
    return true;
  }
}

export function isEmptyHtml(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value !== "string") return false;
  if (/<(img|video|iframe|hr)\b/i.test(value)) return false;
  return !stripTags(value)
    .replace(/&nbsp;|\u00a0/g, "")
    .trim();
}

export function isSet(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return value !== null && value !== undefined && value !== "" && value !== 0;
}

export const WIDE_TYPES = [
  "Small Text",
  "Text",
  "Long Text",
  "Code",
  "HTML Editor",
  "JSON",
  "Text Editor",
  "Table",
  "Table MultiSelect",
  "HTML",
];

/**
 * A form's values after a new answer for the record on screen: the fresh copy that comes
 * after the cached one, or a refresh after a save elsewhere. The fields the user changed
 * since `saved` (the values last loaded) keep their value, the others take the fresh
 * one, so a refresh neither undoes their typing nor leaves the rest stale. `compared`
 * is `current` as it compares with `saved` (an emptied editor as "").
 */
export function keepEdits<T extends Record<string, unknown>>(
  compared: T,
  saved: T,
  fresh: T,
  current: T = compared
): T {
  const next = structuredClone(fresh) as Record<string, unknown>;
  for (const field of Object.keys(compared))
    if (JSON.stringify(compared[field]) !== JSON.stringify(saved[field]))
      next[field] = current[field];
  return next as T;
}

/**
 * The editing state of a record form: its values, whether they changed, the fields in
 * Desk's groups with their show, required and read-only rules, and what is missing.
 * `reset()` runs when a new form loads; a dialog also runs it when it opens.
 */
export function useRecordEditor(form: { data: RecordForm | null | undefined }) {
  const values = ref<RecordValues>({});
  const newName = ref("");
  const saved = ref("");
  // A rich text editor rewrites its HTML when it starts. Until the user types in it,
  // that rewrite is the saved value, not a change.
  const richEdited = ref(new Set<string>());
  function reset() {
    values.value = structuredClone(form.data?.values ?? {});
    newName.value = "";
    saved.value = snapshot(values.value);
    richEdited.value = new Set();
  }
  watch(
    () => form.data,
    (next, previous) => {
      if (
        !next ||
        !previous ||
        next.name !== previous.name ||
        !saved.value ||
        !changed.value
      )
        return reset();
      values.value = keepEdits(
        cleanRich(values.value),
        JSON.parse(saved.value) as RecordValues,
        next.values,
        values.value
      );
      saved.value = snapshot(next.values);
    }
  );
  const richFields = computed(() =>
    (form.data?.fields ?? [])
      .filter((f) => f.fieldtype === "Text Editor")
      .map((f) => f.fieldname!)
  );
  watch(
    () => richFields.value.map((field) => values.value[field]),
    (next) => {
      const before = saved.value
        ? (JSON.parse(saved.value) as RecordValues)
        : null;
      if (!before) return;
      richFields.value.forEach((field, index) => {
        if (!richEdited.value.has(field)) before[field] = next[index];
      });
      saved.value = snapshot(before);
    }
  );
  function markEdited(field: string) {
    richEdited.value = new Set([...richEdited.value, field]);
  }
  /** After a save: the form holds what the record holds, so its reload replaces it all. */
  function markSaved() {
    saved.value = snapshot(values.value);
  }

  /** The values as JSON, with an emptied editor ("<p></p>", a lone line break) as "". */
  function snapshot(source: RecordValues) {
    return JSON.stringify(cleanRich(source));
  }
  /** The values to save: an emptied editor saves "", so a cleared text stays cleared. */
  function cleanRich(source: RecordValues): RecordValues {
    const clean = { ...source };
    for (const field of richFields.value)
      if (isEmptyHtml(clean[field])) clean[field] = "";
    return clean;
  }
  const toSave = () => cleanRich(values.value);

  const editable = computed(() => Boolean(form.data?.can_write));
  const changed = computed(
    () =>
      snapshot(values.value) !== saved.value || Boolean(newName.value.trim())
  );

  // Desk hides a read-only field without a value when System Settings says so.
  function visible(field: RecordField) {
    if (
      form.data?.hide_empty_read_only &&
      field.read_only &&
      !TABLE_TYPES.includes(field.fieldtype) &&
      field.fieldtype !== "HTML" &&
      !isSet(values.value[field.fieldname!])
    )
      return false;
    return ruleHolds(field.depends_on, values.value);
  }
  function required(field: RecordField) {
    return (
      Boolean(field.reqd) ||
      (Boolean(field.mandatory_depends_on) &&
        ruleHolds(field.mandatory_depends_on, values.value))
    );
  }
  function locked(field: RecordField) {
    return (
      !editable.value ||
      Boolean(field.read_only) ||
      (Boolean(field.read_only_depends_on) &&
        ruleHolds(field.read_only_depends_on, values.value))
    );
  }

  const groups = computed(() => {
    const result: {
      label: string | null;
      tab: string | null;
      fields: RecordField[];
    }[] = [{ label: null, tab: null, fields: [] }];
    let tab: string | null = null;
    for (const field of form.data?.fields ?? []) {
      if (field.fieldtype === "Tab Break") tab = field.label;
      if (GROUP_TYPES.includes(field.fieldtype))
        result.push({ label: field.label, tab, fields: [] });
      else result[result.length - 1].fields.push(field);
    }
    return result
      .map((group) => ({ ...group, fields: group.fields.filter(visible) }))
      .filter((group) => group.fields.length);
  });

  const missing = computed(() => {
    const fields = groups.value.flatMap((group) => group.fields);
    // The name asked for apart from the fields (`needs_name`) counts as one.
    const name =
      form.data?.needs_name && !newName.value.trim()
        ? [
            {
              fieldname: "__newname",
              label: "Name",
              fieldtype: "Data",
            } as RecordField,
          ]
        : [];
    return [
      ...name,
      ...fields.filter(
        (field) => required(field) && !locked(field) && !hasValue(field)
      ),
      ...fields.flatMap((field) => missingCells(field)),
    ];
  });
  function hasValue(field: RecordField) {
    const value = values.value[field.fieldname!];
    return field.fieldtype === "Text Editor"
      ? !isEmptyHtml(value)
      : isSet(value);
  }
  function missingCells(field: RecordField): RecordField[] {
    if (!TABLE_TYPES.includes(field.fieldtype) || locked(field)) return [];
    const rows =
      (values.value[field.fieldname!] as RecordValues[] | null) ?? [];
    const needed = (field.columns ?? []).filter(
      (column) => column.reqd && column.fieldtype !== "Check"
    );
    return rows.flatMap((row, index) =>
      Object.values(row).some(isSet)
        ? needed
            .filter((column) => !isSet(row[column.fieldname!]))
            .map((column) => ({
              ...column,
              label: `${column.label} (row ${index + 1})`,
              parent: field.fieldname,
            }))
        : []
    );
  }
  const ready = computed(() => !missing.value.length);

  return {
    values,
    toSave,
    newName,
    reset,
    markEdited,
    markSaved,
    editable,
    changed,
    required,
    locked,
    groups,
    missing,
    ready,
  };
}

/** The missing field (or table cell) is one of these fields. */
export function isMissingIn(fields: RecordField[], missing: RecordField) {
  return fields.some(
    (field) =>
      field === missing ||
      (missing.parent !== undefined && field.fieldname === missing.parent)
  );
}

export async function fetchFrom(
  fields: RecordField[],
  changed: string,
  value: unknown,
  current: RecordValues
): Promise<RecordValues> {
  const link = fields.find((field) => field.fieldname === changed);
  const targets = fields.filter(
    (field) =>
      field.fetch_from?.startsWith(`${changed}.`) &&
      !(field.fetch_if_empty && isSet(current[field.fieldname!]))
  );
  if (
    !link ||
    link.fieldtype !== "Link" ||
    typeof link.options !== "string" ||
    !targets.length
  )
    return {};
  const source = (field: RecordField) =>
    field.fetch_from!.slice(changed.length + 1);
  if (!value)
    return Object.fromEntries(targets.map((field) => [field.fieldname!, null]));
  try {
    const found = await call<Record<string, unknown> | null>(
      "frappe.client.get_value",
      {
        doctype: link.options,
        filters: value,
        fieldname: [...new Set(targets.map(source))],
      }
    );
    return Object.fromEntries(
      targets.map((field) => [field.fieldname!, found?.[source(field)] ?? null])
    );
  } catch (error) {
    showError(error, `Could not fetch from ${link.label}`);
    return {};
  }
}

const DELETE_ITEMS = "frappe.desk.reportview.delete_items";
const DELETE_BATCH = 10;

export async function deleteRecords(
  doctype: string,
  names: string[]
): Promise<string[]> {
  const failed: string[] = [];
  for (let start = 0; start < names.length; start += DELETE_BATCH) {
    const answer = await call(DELETE_ITEMS, {
      doctype,
      items: JSON.stringify(names.slice(start, start + DELETE_BATCH)),
    });
    failed.push(...((answer as string[] | null) ?? []));
  }
  return failed;
}
