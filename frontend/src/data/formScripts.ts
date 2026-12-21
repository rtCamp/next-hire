import { ref, watch, type Ref } from "vue";
import { call, toast } from "frappe-ui";
import { DocType } from "../constants";
import { showError } from "./notify";
import type { RecordField, RecordValues } from "./records";

export type FormScript = {
  filters?: (fieldname: string) => string | null;
  field?: (field: RecordField) => RecordField;
};

export type FormScriptEditor = {
  isNew?: () => boolean;
  fields?: () => RecordField[];
  changed?: Ref<boolean>;
  markSaved?: () => void;
};

export function useFormScript(
  doctype: () => string,
  values: Ref<RecordValues>,
  editor: FormScriptEditor = {}
): FormScript {
  if (doctype() === DocType.STAFFING_PLAN) staffingPlanScript(values);
  if (doctype() === DocType.JOB_OFFER) {
    jobOfferScript(values, editor);
    const frequency = usePayrollFrequency(values);
    return {
      filters: (fieldname) => jobOfferFilters(fieldname, values.value),
      field: (field) => jobOfferField(field, frequency.value),
    };
  }
  return {};
}

function jobOfferField(field: RecordField, frequency: string | null) {
  if (field.fieldname !== "ctc_breakup" || !frequency) return field;
  return {
    ...field,
    columns: field.columns?.map((column) =>
      column.fieldname === "per_cycle"
        ? { ...column, label: frequency }
        : column
    ),
  };
}

function usePayrollFrequency(values: Ref<RecordValues>) {
  const frequency = ref<string | null>(null);
  watch(
    () => values.value.salary_structure as string | null,
    async (structure) => {
      frequency.value = null;
      if (!structure) return;
      try {
        const found = await call<{ payroll_frequency: string } | null>(
          "frappe.client.get_value",
          {
            doctype: DocType.SALARY_STRUCTURE,
            filters: structure,
            fieldname: "payroll_frequency",
          }
        );
        if (values.value.salary_structure === structure)
          frequency.value = found?.payroll_frequency ?? null;
      } catch (error) {
        showError(error, "Could not load the payroll frequency");
      }
    },
    { immediate: true }
  );
  return frequency;
}

function jobOfferFilters(fieldname: string, doc: RecordValues): string | null {
  const filters: Record<string, Record<string, unknown>> = {
    select_terms: { hr: 1 },
    salary_structure: { company: doc.company, docstatus: 1, is_active: "Yes" },
    department: { company: doc.company },
    reports_to: { company: doc.company, status: "Active" },
    offer_letter_print_format: { doc_type: DocType.JOB_OFFER, disabled: 0 },
  };
  return filters[fieldname] ? JSON.stringify(filters[fieldname]) : null;
}

const LEAVE_ALLOCATIONS =
  "hrms.hr.doctype.job_offer.job_offer.get_leave_allocations";
const HOLIDAY_SUMMARY =
  "hrms.hr.doctype.job_offer.job_offer.get_holiday_summary";

const TERMS_TEXT =
  "erpnext.setup.doctype.terms_and_conditions.terms_and_conditions.get_terms_and_conditions";

function jobOfferScript(values: Ref<RecordValues>, editor: FormScriptEditor) {
  const isNew = editor.isNew ?? (() => false);
  // A fill as the form loads is part of what it starts with, not a change to save. It
  // counts as saved only when nothing but its own fields changed while it loaded.
  const others = (keys: string[]) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(values.value).filter(([key]) => !keys.includes(key))
      )
    );
  async function fill(
    loading: boolean,
    keys: string[],
    run: () => Promise<void>
  ) {
    const clean = loading && !editor.changed?.value;
    const before = clean ? others(keys) : null;
    await run();
    if (clean && others(keys) === before) editor.markSaved?.();
  }
  // Each watcher reads the values object too: a new object is a load, not a pick.
  watch(
    () => [values.value, values.value.job_offer_term_template] as const,
    async ([record, template], [before]) => {
      if (record !== before || !template) return;
      try {
        const doc = await call<{ offer_terms?: Record<string, unknown>[] }>(
          "frappe.client.get",
          { doctype: "Job Offer Term Template", name: template }
        );
        if (values.value.job_offer_term_template !== template) return;
        values.value.offer_terms = (doc.offer_terms ?? []).map((row) => ({
          offer_term: row.offer_term,
          value: row.value,
        }));
      } catch (error) {
        showError(error, "Could not load the term template");
      }
    }
  );
  watch(
    () => [values.value, values.value.select_terms] as const,
    async ([record, terms], [before]) => {
      if (record !== before || !terms) return;
      try {
        const text = await call<string>(TERMS_TEXT, {
          template_name: terms,
          doc: values.value,
        });
        if (values.value.select_terms === terms) values.value.terms = text;
      } catch (error) {
        showError(error, "Could not load the terms and conditions");
      }
    }
  );
  // A new offer loads with the latest holiday list and leave policy: Desk's form then
  // fills their summary at once. A saved one keeps what it saved.
  watch(
    () => [values.value, values.value.leave_policy] as const,
    async ([record, policy], previous) => {
      const before = previous?.[0];
      const rows = values.value.leave_allocations as unknown[] | null;
      const loading = record !== before;
      if (loading && (!isNew() || !policy || rows?.length)) return;
      await fill(loading, ["leave_allocations"], async () => {
        try {
          const found = policy
            ? await call<Record<string, unknown>[]>(LEAVE_ALLOCATIONS, {
                leave_policy: policy,
              })
            : [];
          if (values.value.leave_policy === policy)
            values.value.leave_allocations = found;
        } catch (error) {
          showError(error, "Could not load the leave allocations");
        }
      });
    },
    { immediate: true }
  );
  watch(
    () => [values.value, values.value.holiday_list] as const,
    async ([record, list], previous) => {
      const before = previous?.[0];
      const loading = record !== before;
      if (loading && (!isNew() || !list || values.value.weekly_off_days))
        return;
      await fill(
        loading,
        ["weekly_off_days", "total_public_holidays"],
        async () => {
          try {
            const summary = list
              ? await call<Record<string, unknown>>(HOLIDAY_SUMMARY, {
                  holiday_list: list,
                })
              : { weekly_off_days: "", total_public_holidays: 0 };
            if (values.value.holiday_list === list)
              Object.assign(values.value, summary);
          } catch (error) {
            showError(error, "Could not load the holiday summary");
          }
        }
      );
    },
    { immediate: true }
  );
  compensationScript(values, editor.fields ?? (() => []));
}

const COMPENSATION =
  "hrms.hr.doctype.job_offer.job_offer.get_compensation_details";
// The fields HRMS's form recalculates the CTC break-up on, with the salary structure
// and every custom field (regional inputs such as a tax regime), as Desk binds them.
const COMPENSATION_INPUTS = [
  "calculate_component_amount_from",
  "base",
  "variable",
  "ctc",
  "company",
  "grade",
  "branch",
  "employment_type",
  "department",
  "designation",
  "date_of_joining",
  "offer_date",
];
const BASE_AND_VARIABLE = "Base and Variable";

/**
 * HRMS's Job Offer form: picking a salary structure sets the basis to Base and Variable
 * (clearing it clears the basis); a change to the structure or a compensation input
 * fetches base, CTC, gross and the CTC break-up from HRMS, as Desk does before saving.
 */
function compensationScript(
  values: Ref<RecordValues>,
  fields: () => RecordField[]
) {
  const signature = () => {
    const doc = values.value;
    const solved =
      doc.calculate_component_amount_from === "CTC" ? "base" : "ctc";
    const custom = fields()
      .filter((field) => field.is_custom_field && field.fieldname)
      .map((field) => field.fieldname!);
    return JSON.stringify(
      ["salary_structure", ...COMPENSATION_INPUTS, ...custom]
        .filter((field) => field !== solved)
        .map((field) => doc[field] ?? null)
    );
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(
    () => [values.value, signature(), values.value.salary_structure] as const,
    ([record, , structure], [before, , structureBefore]) => {
      clearTimeout(timer);
      if (record !== before) return;
      // As Desk: only a new salary structure sets or clears the basis.
      if (structure !== structureBefore && setBasis(values.value)) return;
      timer = setTimeout(update, 400);
    }
  );

  async function update() {
    const doc = values.value;
    if (!doc.salary_structure) {
      if ((doc.ctc_breakup as unknown[] | null)?.length || doc.gross) {
        doc.ctc_breakup = [];
        doc.gross = 0;
      }
      return;
    }
    const driver =
      doc.calculate_component_amount_from === "CTC" ? doc.ctc : doc.base;
    if (!doc.calculate_component_amount_from || !driver) return;
    const sent = signature();
    try {
      const details = await call<{
        base: number;
        ctc: number;
        gross: number;
        components: Record<string, unknown>[];
        ctc_adjusted: boolean;
      }>(COMPENSATION, { offer: JSON.stringify(doc) });
      if (signature() !== sent || values.value !== doc) return;
      Object.assign(doc, {
        base: details.base,
        ctc: details.ctc,
        gross: details.gross,
        ctc_breakup: details.components,
      });
      if (details.ctc_adjusted)
        toast.warning(
          `CTC set to ${details.ctc.toLocaleString()}, the closest this salary structure can produce.`
        );
    } catch (error) {
      showError(error, "Could not calculate the compensation");
    }
  }
}

/** Desk's basis rule; true when it changed the basis, whose change then recalculates. */
function setBasis(doc: RecordValues): boolean {
  if (!doc.salary_structure) {
    if (!doc.calculate_component_amount_from) return false;
    doc.calculate_component_amount_from = "";
    return true;
  }
  if (doc.calculate_component_amount_from) return false;
  doc.calculate_component_amount_from = BASE_AND_VARIABLE;
  return true;
}

type StaffingRow = {
  designation?: string | null;
  vacancies?: number | null;
  current_count?: number | null;
  current_openings?: number | null;
  number_of_positions?: number | null;
  estimated_cost_per_position?: number | null;
  total_estimated_cost?: number | null;
  [field: string]: unknown;
};

const COUNTS =
  "hrms.hr.doctype.staffing_plan.staffing_plan.get_designation_counts";
const whole = (value: unknown) => Math.trunc(Number(value) || 0);

/**
 * HRMS's Staffing Plan form: picking a designation fetches its current employees and
 * open jobs; Number of Positions is the vacancies plus the current employees; each
 * row's Total Estimated Cost is vacancies times the cost per position, and the plan's
 * Total Estimated Budget is their sum.
 */
function staffingPlanScript(values: Ref<RecordValues>) {
  const rows = () =>
    (values.value.staffing_details as StaffingRow[] | null) ?? [];
  // The designation each row had and the company, so counts are fetched only when
  // they change. A new company fetches every row again.
  let known: (string | null | undefined)[] = rows().map(
    (row) => row.designation
  );
  let knownCompany = values.value.company as string | null | undefined;
  // A record that loads (a new values object) is not a change: start from its rows.
  watch(
    () => values.value,
    () => {
      known = rows().map((row) => row.designation);
      knownCompany = values.value.company as string | null | undefined;
    },
    { flush: "sync" }
  );

  watch(
    () =>
      [values.value.company, ...rows().map((row) => row.designation)].join("|"),
    async () => {
      const company = values.value.company as string | null;
      const companyChanged = company !== knownCompany;
      const current = rows().map((row) => row.designation);
      const changed = current
        .map((designation, index) => ({ designation, index }))
        .filter(
          ({ designation, index }) =>
            designation && (companyChanged || designation !== known[index])
        );
      known = current;
      knownCompany = company;
      if (!company) return;
      for (const { designation, index } of changed) {
        try {
          const counts = await call<
            { employee_count: number; job_openings: number } | false
          >(COUNTS, { designation, company });
          // The answer is for a company or designation no longer picked: drop it.
          if (values.value.company !== company) return;
          const row = rows()[index];
          if (!counts || !row || row.designation !== designation) continue;
          setRow(index, {
            current_count: counts.employee_count,
            current_openings: counts.job_openings,
          });
        } catch (error) {
          showError(error, "Could not count the employees of the designation");
        }
      }
    }
  );

  watch(
    () =>
      rows()
        .map((row) =>
          [
            row.vacancies,
            row.current_count,
            row.estimated_cost_per_position,
          ].join(",")
        )
        .join("|"),
    () => {
      let budget = 0;
      rows().forEach((row, index) => {
        const vacancies = whole(row.vacancies);
        const positions = vacancies + whole(row.current_count);
        const cost =
          vacancies > 0 && row.estimated_cost_per_position
            ? vacancies * Number(row.estimated_cost_per_position)
            : 0;
        budget += cost;
        if (
          whole(row.number_of_positions) !== positions ||
          Number(row.total_estimated_cost ?? 0) !== cost
        )
          setRow(index, {
            number_of_positions: positions,
            total_estimated_cost: cost,
          });
      });
      if (Number(values.value.total_estimated_budget ?? 0) !== budget)
        values.value.total_estimated_budget = budget;
    }
  );

  function setRow(index: number, change: Partial<StaffingRow>) {
    values.value.staffing_details = rows().map((row, at) =>
      at === index ? { ...row, ...change } : row
    );
  }
}
