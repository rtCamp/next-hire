<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
	Button,
	call,
	Checkbox,
	DatePicker,
	Dialog,
	Select,
	Spinner,
	TabButtons,
	TabList,
	TabPanel,
	Tabs,
	TabTrigger,
	Textarea,
	TextInput,
	toast,
} from "frappe-ui";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "../settings/SettingsField.vue";
import StagesEditor, { stagesError } from "./StagesEditor.vue";
import UserListPicker from "../UserListPicker.vue";
import SkillListPicker from "./SkillListPicker.vue";
import RichTextField from "../RichTextField.vue";
import ApplicationFormEditor from "./ApplicationFormEditor.vue";
import {
	DocType,
	EMAIL_TEMPLATE,
	HR_MANAGER_ROLE,
	INTERVIEW_PIPELINE_TEMPLATE,
	JobOpeningStatus,
	LinkDocType,
} from "../../constants";
import { getCall, useCachedCall } from "../../data/call";
import {
	CREATE_JOB,
	GET_DESIGNATION_SKILLS,
	GET_JOB_FORM,
	GET_PIPELINE_TEMPLATE,
	UPDATE_JOB,
	type ExtraField,
	type JobForm,
	type JobFormTab,
	type JobFormValues,
	type StageRow,
	questionProblem,
} from "../../data/jobForm";
import { plural } from "../../data/format";
import { jobRoute } from "../../data/jobs";
import { showError } from "../../data/notify";
import { keepEdits } from "../../data/records";

const props = defineProps<{ job?: string; title?: string; initialTab?: JobFormTab }>();

// The candidates in each stage of a saved job: the Stages tab shows them (Now), and a
// stage that has some cannot be removed until they move, as on the Hiring plan. Those
// past the time limit show a red "N overdue" badge.
const stageCounts = useCachedCall<{
	stages: { stage: string; candidates: number | null; overdue: number | null }[];
}>(
	"next_hire.api.jobs.get_job_stages",
	() => ({ name: props.job }),
	() => Boolean(props.job)
);
const counts = computed(() =>
	props.job && stageCounts.data
		? Object.fromEntries(stageCounts.data.stages.map((row) => [row.stage, row.candidates]))
		: null
);
const overdue = computed(() =>
	props.job && stageCounts.data
		? Object.fromEntries(stageCounts.data.stages.map((row) => [row.stage, row.overdue]))
		: null
);
const emit = defineEmits<{ saved: [name: string] }>();
const open = defineModel<boolean>("open", { default: false });

const router = useRouter();
const editing = computed(() => Boolean(props.job));

const tab = ref<JobFormTab>("details");
const PANEL_HEIGHT = "h-[min(34rem,calc(100dvh-22rem))]";
const PANEL = `${PANEL_HEIGHT} -mx-1 overflow-y-auto px-1 pb-1 data-[state=inactive]:hidden`;

type StartFrom = "blank" | "copy";
const startFrom = ref<StartFrom>("blank");
const copyFrom = ref<string | null>(null);
const company = ref<string | null>(null);
const startOptions = [
	{ label: "Blank job", value: "blank" },
	{ label: "Copy a job", value: "copy" },
];

const form = useCachedCall<JobForm>(
	GET_JOB_FORM,
	() => ({
		name: props.job,
		copy_from: !props.job && startFrom.value === "copy" ? copyFrom.value : undefined,
	}),
	// A copy loads once its source is picked.
	() => open.value && (editing.value || startFrom.value === "blank" || Boolean(copyFrom.value))
);

const values = ref<JobFormValues | null>(null);
const saved = ref("");
const RICH_FIELDS = ["description", "custom_nh_benefits", "custom_nh_assignment_instructions"];
const richEdited = ref(new Set<string>());
function reset() {
	const data = form.data;
	values.value = data ? structuredClone(data.values) : null;
	saved.value = JSON.stringify(values.value);
	company.value = data?.company ?? null;
	richEdited.value = new Set();
}
watch(
	() => RICH_FIELDS.map((field) => values.value?.[field]),
	(next) => {
		if (!saved.value) return;
		const before = JSON.parse(saved.value) as JobFormValues | null;
		if (!before) return;
		RICH_FIELDS.forEach((field, index) => {
			if (!richEdited.value.has(field)) before[field] = next[index];
		});
		saved.value = JSON.stringify(before);
	}
);
function markEdited(field: string) {
	richEdited.value = new Set([...richEdited.value, field]);
}
watch(
	() => form.data,
	(next, previous) => {
		// A new job, or nothing typed yet: start from the new answer. A copy fills the form.
		if (!editing.value || !next || !previous || !values.value || !changed.value)
			return reset();
		values.value = keepEdits(values.value, JSON.parse(saved.value), next.values);
		saved.value = JSON.stringify(next.values);
	}
);
// Immediate: the dialog mounts already open the first time it is used. The form
// loads only while the dialog is open, so each open loads it again and the dialog
// never starts from a stale copy of the job.
watch(
	open,
	(isOpen) => {
		if (!isOpen) return;
		tab.value = props.initialTab ?? "details";
		startFrom.value = "blank";
		copyFrom.value = null;
		reset();
	},
	{ immediate: true }
);
watch(startFrom, (next) => next === "blank" && (copyFrom.value = null));

const showCompany = computed(() => startFrom.value === "blank" || Boolean(copyFrom.value));

const changed = computed(
	() => Boolean(values.value) && JSON.stringify(values.value) !== saved.value
);
const missingTables = computed(() => form.data?.missing_tables ?? []);
const extraMissing = computed(() =>
	(form.data?.extra ?? []).filter(
		(field) => field.reqd && isEmpty(values.value?.[field.fieldname])
	)
);
// The first application question that cannot be saved, as "Question 3: …", else the
// first stage, as "Stage 2: …".
const questionError = computed(() => {
	const rows = values.value?.custom_nh_application_form ?? [];
	const index = rows.findIndex((row) => questionProblem(row));
	if (index >= 0) return `Question ${index + 1}: ${questionProblem(rows[index])}`;
	return stagesError(values.value?.custom_nh_stages ?? []);
});

const rangeError = computed(() => {
	const lower = Number(values.value?.lower_range) || 0;
	const upper = Number(values.value?.upper_range) || 0;
	return lower && upper && lower > upper
		? `${label("lower_range")} cannot be above ${label("upper_range")}.`
		: "";
});
const ready = computed(() => {
	const data = values.value;
	if (!data?.job_title?.trim() || !data.designation) return false;
	if (!editing.value && (!company.value || missingTables.value.length)) return false;
	return !extraMissing.value.length && !questionError.value && !rangeError.value;
});
const saving = ref(false);

// Escape, a click outside and Cancel ask before unsaved changes are lost. The dialog's
// `open` is bound one way: a close it asks for goes through `requestClose`, which
// keeps it open while the question shows in the footer.
const confirmingDiscard = ref(false);
watch(open, () => (confirmingDiscard.value = false));
function requestClose() {
	if (saving.value) return;
	if (changed.value) confirmingDiscard.value = true;
	else open.value = false;
}
function discard() {
	confirmingDiscard.value = false;
	open.value = false;
}

function isEmpty(value: unknown) {
	return value == null || value === "" || (Array.isArray(value) && !value.length);
}

function has(field: string) {
	return Boolean(form.data?.fields[field]);
}
function label(field: string) {
	return form.data?.fields[field]?.label ?? field;
}
function locked(field: string) {
	return form.data?.fields[field]?.read_only ?? true;
}
function choices(options: string[] | null | undefined) {
	return (options ?? []).map((option) => ({ label: option, value: option }));
}

/** Select values cannot be empty, so "Not set" uses this one. */
const NOT_SET = "__not_set__";
function selectValue(field: string) {
	return computed({
		get: () => (values.value?.[field] as string | null) || NOT_SET,
		set: (next: string) => {
			if (values.value) values.value[field] = next === NOT_SET ? null : next;
		},
	});
}
function selectOptions(options: string[] | null | undefined) {
	return [{ label: "Not set", value: NOT_SET }, ...choices(options)];
}
const priority = selectValue("custom_nh_priority");
const status = computed({
	get: () => values.value?.status ?? "",
	set: (next: string) => {
		if (values.value) values.value.status = next;
	},
});
const salaryPer = selectValue("salary_per");

const workMode = computed({
	get: () => values.value?.custom_nh_work_mode ?? "",
	set: (next: string) => {
		if (values.value) values.value.custom_nh_work_mode = next || null;
	},
});

/** A number input's text as a number, or null when empty. */
function toNumber(text: string | number | null | undefined, whole = false): number | null {
	if (text === "" || text == null) return null;
	const value = Math.max(0, Number(text));
	if (!Number.isFinite(value)) return null;
	return whole ? Math.floor(value) : value;
}

// The hiring managers, a table of users (`custom_nh_hiring_managers`), as a list.
const managers = computed({
	get: () => (values.value?.custom_nh_hiring_managers ?? []).map((row) => row.user),
	set: (users: string[]) =>
		setValue(
			"custom_nh_hiring_managers",
			users.map((user) => ({ user }))
		),
});

// The required skills, a table of skills (`custom_nh_required_skills`), as a list.
const requiredSkills = computed({
	get: () => (values.value?.custom_nh_required_skills ?? []).map((row) => row.skill),
	set: (skills: string[]) =>
		setValue(
			"custom_nh_required_skills",
			skills.map((skill) => ({ skill }))
		),
});

// Picking a designation fills the required skills with its skills, as the server does:
// at once when the job has none or still has the old designation's, else after asking.
const pendingSkills = ref<{ designation: string; skills: string[] } | null>(null);
const loadingSkills = ref(false);
// A form loaded again (another open, another copy) drops the question.
watch(values, () => (pendingSkills.value = null));
function sameSkills(a: string[], b: string[]) {
	return a.length === b.length && a.every((skill, index) => skill === b[index]);
}
// Each pick counts; only the latest pick's answer is used.
let picks = 0;
async function pickDesignation(name: string | null) {
	if (!values.value) return;
	const before = values.value.designation;
	values.value.designation = name;
	pendingSkills.value = null;
	if (!name || name === before) return;
	if (!has("custom_nh_required_skills") || locked("custom_nh_required_skills")) return;
	const pick = ++picks;
	loadingSkills.value = true;
	try {
		const [skills, oldSkills] = await Promise.all([
			getCall<string[]>(GET_DESIGNATION_SKILLS, { designation: name }),
			before ? getCall<string[]>(GET_DESIGNATION_SKILLS, { designation: before }) : [],
		]);
		// Another designation was picked while these loaded: its own answer applies.
		if (pick !== picks || values.value?.designation !== name) return;
		const current = requiredSkills.value;
		if (!current.length || sameSkills(current, oldSkills)) requiredSkills.value = skills;
		// A designation without skills keeps the job's own: nothing to offer.
		else if (skills.length && !sameSkills(current, skills))
			pendingSkills.value = { designation: name, skills };
	} catch (error) {
		if (pick === picks) showError(error, "Could not load the designation's skills");
	} finally {
		if (pick === picks) loadingSkills.value = false;
	}
}
function replaceSkills() {
	if (pendingSkills.value) requiredSkills.value = pendingSkills.value.skills;
	pendingSkills.value = null;
}

function setValue(field: string, value: unknown) {
	if (values.value) values.value[field] = value;
}

function extraValue(field: ExtraField) {
	return values.value?.[field.fieldname] as string | number | null;
}

const jobType = computed({
	get: () => values.value?.custom_nh_job_type ?? "",
	set: (next: string) => {
		if (values.value) values.value.custom_nh_job_type = next || null;
	},
});

// The Staffing Plan picker lists the submitted plans of the job's company that have a
// row for its designation, the plans the server accepts.
const staffingPlanFilters = computed(() => {
	const filters: unknown[][] = [["docstatus", "=", 1]];
	const jobCompany = editing.value ? form.data?.company : company.value;
	if (jobCompany) filters.push(["company", "=", jobCompany]);
	if (values.value?.designation)
		filters.push([DocType.STAFFING_PLAN_DETAIL, "designation", "=", values.value.designation]);
	return JSON.stringify(filters);
});

// Picking a pipeline template fills the stages. A job that has stages asks first.
const pendingTemplate = ref<{ name: string; rows: StageRow[] } | null>(null);
const loadingTemplate = ref(false);
async function pickTemplate(name: string | null) {
	if (!values.value) return;
	values.value.custom_nh_pipeline_template = name;
	pendingTemplate.value = null;
	if (!name) return;
	loadingTemplate.value = true;
	try {
		const rows = await getCall<StageRow[]>(GET_PIPELINE_TEMPLATE, { name });
		if (values.value.custom_nh_stages.some((row) => row.stage)) {
			pendingTemplate.value = { name, rows };
		} else {
			values.value.custom_nh_stages = rows;
		}
	} catch (error) {
		showError(error, "Could not load the template");
	} finally {
		loadingTemplate.value = false;
	}
}
function replaceStages() {
	if (values.value && pendingTemplate.value)
		values.value.custom_nh_stages = pendingTemplate.value.rows;
	pendingTemplate.value = null;
}

function changedValues() {
	const original: Record<string, unknown> = form.data?.values ?? {};
	return Object.fromEntries(
		Object.entries(values.value ?? {}).filter(([field, value]) =>
			RICH_FIELDS.includes(field)
				? richEdited.value.has(field) && value !== original[field]
				: JSON.stringify(value) !== JSON.stringify(original[field])
		)
	);
}

async function save() {
	if (!values.value || !ready.value) return;
	saving.value = true;
	try {
		if (props.job) {
			// The name comes back: a site that names jobs by their title renames the job.
			const name = (await call(UPDATE_JOB, {
				name: props.job,
				values: changedValues(),
				modified: form.data?.modified ?? undefined,
			})) as string | null;
			toast.success("Job saved");
			emit("saved", name || props.job);
			open.value = false;
		} else {
			const name = (await call(CREATE_JOB, {
				values: values.value,
				company: company.value,
				copy_from: startFrom.value === "copy" ? copyFrom.value : undefined,
			})) as string;
			toast.success("Job created");
			emit("saved", name);
			open.value = false;
			router.push(jobRoute(name));
		}
	} catch (error) {
		showError(error, "Could not save the job");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog
		:open="open"
		:title="editing ? 'Edit job' : 'Create job'"
		size="4xl"
		:dismissible="!saving"
		@update:open="(isOpen: boolean) => (isOpen ? (open = true) : requestClose())"
	>
		<Dialog.Description class="-mt-2 mb-4 truncate text-p-base text-ink-gray-6">
			{{
				editing
					? title
					: form.data?.job_approval
					? "A new job is saved as Draft. It opens once an approver approves it."
					: "A new job opens as soon as it is created."
			}}
		</Dialog.Description>

		<div
			v-if="!editing"
			class="mb-4 grid gap-4 border-b border-outline-gray-1 pb-4 max-sm:grid-cols-1"
			:class="showCompany && startFrom === 'copy' ? 'grid-cols-3' : 'grid-cols-2'"
		>
			<SettingsField label="Start from" group>
				<TabButtons v-model="startFrom" :options="startOptions" aria-label="Start from" />
			</SettingsField>
			<SettingsField v-if="startFrom === 'copy'" label="Job to copy" required>
				<LinkCombobox
					v-model="copyFrom"
					:doctype="DocType.JOB_OPENING"
					required
					placeholder="Pick a job"
				/>
			</SettingsField>
			<SettingsField v-if="showCompany" label="Company" required>
				<LinkCombobox
					v-model="company"
					:doctype="LinkDocType.COMPANY"
					required
					placeholder="Pick a company"
				/>
			</SettingsField>
		</div>

		<p
			v-if="!editing && startFrom === 'copy' && !copyFrom"
			class="flex items-center justify-center text-center text-p-base text-ink-gray-6"
			:class="PANEL_HEIGHT"
		>
			Pick the job to copy. The new job gets its fields, its stages and everything else it
			has, with its own title, dates and assignment link.
		</p>
		<div v-else-if="!values" class="flex h-80 items-center justify-center">
			<Spinner
				v-if="!form.error"
				class="size-5 text-ink-gray-5"
				aria-label="Loading the job"
			/>
			<p v-else class="text-p-base text-ink-gray-6">{{ form.error.message }}</p>
		</div>

		<template v-else>
			<p
				v-if="!editing && missingTables.length"
				class="mb-4 rounded-4 bg-surface-amber-1 px-3 py-2 text-p-sm text-ink-amber-8"
			>
				Every job on this site needs {{ missingTables.join(", ") }}, which this form cannot
				fill yet. Copy a job that has it.
			</p>

			<Tabs v-model="tab" class="flex flex-col">
				<div class="shrink-0 max-sm:overflow-x-auto">
					<TabList class="shrink-0 max-sm:min-w-max">
						<TabTrigger value="details" label="Details" />
						<TabTrigger value="description" label="Description" />
						<TabTrigger v-if="has('custom_nh_stages')" value="stages" label="Stages" />
						<TabTrigger
							v-if="has('custom_nh_application_form')"
							value="application"
							label="Application form"
						/>
						<TabTrigger
							v-if="has('custom_nh_assignment_required')"
							value="assignment"
							label="Assignment"
						/>
					</TabList>
				</div>

				<TabPanel value="details" :class="['flex flex-col gap-4 pt-4', PANEL]">
					<SettingsField :label="label('job_title')" required>
						<TextInput v-model="values.job_title" :disabled="locked('job_title')" />
					</SettingsField>
					<div class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
						<SettingsField
							v-if="has('designation')"
							:label="label('designation')"
							required
						>
							<LinkCombobox
								:model-value="values.designation"
								:doctype="LinkDocType.DESIGNATION"
								required
								placeholder="Pick a designation"
								:disabled="locked('designation')"
								@update:model-value="pickDesignation"
							/>
						</SettingsField>
						<SettingsField v-if="has('department')" :label="label('department')">
							<LinkCombobox
								v-model="values.department"
								:doctype="LinkDocType.DEPARTMENT"
								placeholder="Not set"
								:disabled="locked('department')"
							/>
						</SettingsField>
						<SettingsField v-if="has('location')" :label="label('location')">
							<LinkCombobox
								v-model="values.location"
								:doctype="LinkDocType.BRANCH"
								placeholder="Not set"
								:disabled="locked('location')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('custom_nh_work_mode')"
							:label="label('custom_nh_work_mode')"
							group
						>
							<TabButtons
								v-model="workMode"
								:options="choices(form.data?.fields.custom_nh_work_mode?.options)"
								:disabled="locked('custom_nh_work_mode')"
								:aria-label="label('custom_nh_work_mode')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('employment_type')"
							:label="label('employment_type')"
						>
							<LinkCombobox
								v-model="values.employment_type"
								:doctype="LinkDocType.EMPLOYMENT_TYPE"
								placeholder="Not set"
								:disabled="locked('employment_type')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('custom_nh_job_type')"
							:label="label('custom_nh_job_type')"
							group
						>
							<TabButtons
								v-model="jobType"
								:options="choices(form.data?.fields.custom_nh_job_type?.options)"
								:disabled="locked('custom_nh_job_type')"
								:aria-label="label('custom_nh_job_type')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('status')"
							:label="label('status')"
							:description="
								status === JobOpeningStatus.CLOSED
									? 'A closed job takes no applications.'
									: undefined
							"
						>
							<Select
								v-model="status"
								:options="choices(form.data?.fields.status?.options)"
								:disabled="locked('status')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('custom_nh_priority')"
							:label="label('custom_nh_priority')"
						>
							<Select
								v-model="priority"
								:options="
									selectOptions(form.data?.fields.custom_nh_priority?.options)
								"
								:disabled="locked('custom_nh_priority')"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('vacancies')"
							:label="label('vacancies')"
							:description="
								locked('vacancies') ? 'Set by the job requisition.' : undefined
							"
						>
							<TextInput
								type="number"
								min="0"
								:model-value="values.vacancies ?? ''"
								:disabled="locked('vacancies')"
								@update:model-value="(text: string) => setValue('vacancies', toNumber(text, true))"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('staffing_plan')"
							:label="label('staffing_plan')"
							description="Empty picks the company's submitted plan for the designation, if there is one."
						>
							<LinkCombobox
								v-model="values.staffing_plan"
								:doctype="DocType.STAFFING_PLAN"
								:filters="staffingPlanFilters"
								placeholder="Not set"
								:disabled="locked('staffing_plan')"
							/>
						</SettingsField>
						<SettingsField v-if="has('closes_on')" :label="label('closes_on')">
							<DatePicker
								:model-value="values.closes_on ?? undefined"
								placeholder="No close date"
								:disabled="locked('closes_on')"
								@update:model-value="(date?: string) => setValue('closes_on', date || null)"
							/>
						</SettingsField>
						<SettingsField
							v-if="has('custom_nh_hiring_managers')"
							:label="label('custom_nh_hiring_managers')"
							group
						>
							<UserListPicker
								v-model="managers"
								:known="form.data?.hiring_managers"
								:user-role="HR_MANAGER_ROLE"
								placeholder="Add a hiring manager"
								:disabled="locked('custom_nh_hiring_managers')"
							/>
						</SettingsField>
					</div>

					<SettingsField
						v-if="has('custom_nh_required_skills')"
						:label="label('custom_nh_required_skills')"
						description="Filled from the designation. Add or remove skills for this job only."
						group
					>
						<div
							v-if="pendingSkills"
							class="mb-2 flex flex-wrap items-center gap-3 rounded-4 bg-surface-amber-1 px-3 py-2 text-p-sm text-ink-amber-8"
							role="status"
						>
							<span class="min-w-0 flex-1">
								Replace this job's skills with the
								{{ plural(pendingSkills.skills.length, "skill") }} of
								{{ pendingSkills.designation }}?
							</span>
							<Button label="Keep skills" @click="pendingSkills = null" />
							<Button variant="solid" label="Replace" @click="replaceSkills" />
						</div>
						<Spinner
							v-if="loadingSkills"
							class="mb-2 size-4 text-ink-gray-5"
							aria-label="Loading the designation's skills"
						/>
						<SkillListPicker
							v-model="requiredSkills"
							:disabled="locked('custom_nh_required_skills')"
						/>
					</SettingsField>

					<div
						v-if="form.data?.extra.length"
						class="flex flex-col gap-3 border-t border-outline-gray-1 pt-4"
					>
						<h4 class="text-base font-medium text-ink-gray-9">Also required</h4>
						<div class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
							<SettingsField
								v-for="field in form.data.extra"
								:key="field.fieldname"
								:label="field.label"
								:required="field.reqd"
								:class="
									['Small Text', 'Text', 'Long Text'].includes(
										field.fieldtype
									) && 'col-span-2 max-sm:col-span-1'
								"
							>
								<Textarea
									v-if="
										['Small Text', 'Text', 'Long Text'].includes(
											field.fieldtype
										)
									"
									:model-value="(extraValue(field) as string) ?? ''"
									:rows="3"
									:disabled="field.read_only"
									@update:model-value="(text: string) => setValue(field.fieldname, text)"
								/>
								<TextInput
									v-else-if="['Int', 'Float'].includes(field.fieldtype)"
									type="number"
									:model-value="extraValue(field) ?? ''"
									:disabled="field.read_only"
									@update:model-value="(text: string) => setValue(field.fieldname, toNumber(text, field.fieldtype === 'Int'))"
								/>
								<Select
									v-else-if="field.fieldtype === 'Select'"
									:model-value="(extraValue(field) as string) || NOT_SET"
									:options="selectOptions(field.options)"
									:disabled="field.read_only"
									@update:model-value="
										(next) =>
											setValue(
												field.fieldname,
												!next || next === NOT_SET ? null : next
											)
									"
								/>
								<LinkCombobox
									v-else-if="field.fieldtype === 'Link' && field.doctype"
									:model-value="(extraValue(field) as string) ?? null"
									:doctype="field.doctype"
									required
									:placeholder="`Pick ${field.label}`"
									:disabled="field.read_only"
									@update:model-value="(next: string | null) => setValue(field.fieldname, next)"
								/>
								<DatePicker
									v-else-if="field.fieldtype === 'Date'"
									:model-value="(extraValue(field) as string) ?? undefined"
									:disabled="field.read_only"
									@update:model-value="(date?: string) => setValue(field.fieldname, date || null)"
								/>
								<Checkbox
									v-else-if="field.fieldtype === 'Check'"
									:model-value="Boolean(extraValue(field))"
									:label="field.label"
									:disabled="field.read_only"
									@update:model-value="
										(checked) => setValue(field.fieldname, checked ? 1 : 0)
									"
								/>
								<TextInput
									v-else
									:model-value="(extraValue(field) as string) ?? ''"
									:disabled="field.read_only"
									@update:model-value="(text: string) => setValue(field.fieldname, text)"
								/>
							</SettingsField>
						</div>
					</div>

					<div
						v-if="has('currency') || has('lower_range') || has('upper_range')"
						class="flex flex-col gap-3 border-t border-outline-gray-1 pt-4"
					>
						<h4 class="text-base font-medium text-ink-gray-9">Salary range</h4>
						<div class="grid grid-cols-4 gap-4 max-sm:grid-cols-2">
							<SettingsField v-if="has('currency')" :label="label('currency')">
								<LinkCombobox
									v-model="values.currency"
									:doctype="LinkDocType.CURRENCY"
									placeholder="Not set"
									:disabled="locked('currency')"
								/>
							</SettingsField>
							<SettingsField v-if="has('lower_range')" :label="label('lower_range')">
								<TextInput
									type="number"
									min="0"
									:model-value="values.lower_range ?? ''"
									:disabled="locked('lower_range')"
									@update:model-value="(text: string) => setValue('lower_range', toNumber(text))"
								/>
							</SettingsField>
							<SettingsField v-if="has('upper_range')" :label="label('upper_range')">
								<TextInput
									type="number"
									min="0"
									:model-value="values.upper_range ?? ''"
									:disabled="locked('upper_range')"
									@update:model-value="(text: string) => setValue('upper_range', toNumber(text))"
								/>
							</SettingsField>
							<SettingsField v-if="has('salary_per')" :label="label('salary_per')">
								<Select
									v-model="salaryPer"
									:options="selectOptions(form.data?.fields.salary_per?.options)"
									:disabled="locked('salary_per')"
								/>
							</SettingsField>
						</div>
						<Checkbox
							v-if="has('publish_salary_range')"
							:model-value="Boolean(values.publish_salary_range)"
							:label="label('publish_salary_range')"
							:disabled="locked('publish_salary_range')"
							@update:model-value="
								(checked) => setValue('publish_salary_range', checked ? 1 : 0)
							"
						/>
						<p
							v-if="has('publish_salary_range')"
							class="-mt-2 text-p-sm text-ink-gray-5"
						>
							Shows the range on the job post. Unticked, it stays internal.
						</p>
					</div>
				</TabPanel>

				<TabPanel value="description" :class="['flex flex-col gap-4 pt-4', PANEL]">
					<SettingsField
						v-if="has('custom_nh_summary')"
						:label="label('custom_nh_summary')"
						description="One or two lines for job cards and listings. Optional."
					>
						<Textarea
							:model-value="values.custom_nh_summary ?? ''"
							:rows="2"
							:disabled="locked('custom_nh_summary')"
							@update:model-value="(text: string) => setValue('custom_nh_summary', text.trim() ? text : null)"
						/>
					</SettingsField>
					<RichTextField
						v-model="values.description"
						:label="label('description')"
						:disabled="locked('description')"
						placeholder="What the role is, what the person will do and what you look for"
						@edited="markEdited('description')"
					/>
					<SettingsField
						v-if="has('custom_nh_benefits')"
						:label="label('custom_nh_benefits')"
						description="What the job offers on top of pay, shown on the job post. Optional."
						group
					>
						<RichTextField
							v-model="values.custom_nh_benefits"
							:label="label('custom_nh_benefits')"
							:disabled="locked('custom_nh_benefits')"
							min-height="min-h-24"
							placeholder="Health cover, learning budget, remote work…"
							@edited="markEdited('custom_nh_benefits')"
						/>
					</SettingsField>
				</TabPanel>

				<TabPanel
					v-if="has('custom_nh_assignment_required')"
					value="assignment"
					:class="['pt-4', PANEL]"
				>
					<div class="flex flex-col gap-4">
						<Checkbox
							:model-value="Boolean(values.custom_nh_assignment_required)"
							:label="label('custom_nh_assignment_required')"
							:disabled="locked('custom_nh_assignment_required')"
							@update:model-value="
								(checked) =>
									setValue('custom_nh_assignment_required', checked ? 1 : 0)
							"
						/>
						<template v-if="values.custom_nh_assignment_required">
							<SettingsField
								v-if="has('custom_nh_assignment_instructions')"
								:label="label('custom_nh_assignment_instructions')"
								group
							>
								<RichTextField
									v-model="values.custom_nh_assignment_instructions"
									:label="label('custom_nh_assignment_instructions')"
									:disabled="locked('custom_nh_assignment_instructions')"
									min-height="min-h-32"
									placeholder="What the candidate builds or answers, and how it is judged"
									@edited="markEdited('custom_nh_assignment_instructions')"
								/>
							</SettingsField>
							<div
								class="grid grid-cols-[minmax(0,1fr)_10rem] gap-4 max-sm:grid-cols-1"
							>
								<SettingsField
									v-if="has('custom_nh_assignment_link')"
									:label="label('custom_nh_assignment_link')"
									description="Where candidates find or submit the assignment."
								>
									<TextInput
										:model-value="values.custom_nh_assignment_link ?? ''"
										type="url"
										placeholder="https://"
										:disabled="locked('custom_nh_assignment_link')"
										@update:model-value="(text: string) => setValue('custom_nh_assignment_link', text.trim() || null)"
									/>
								</SettingsField>
								<SettingsField
									v-if="has('custom_nh_assignment_days')"
									:label="label('custom_nh_assignment_days')"
								>
									<TextInput
										type="number"
										min="0"
										:model-value="values.custom_nh_assignment_days ?? ''"
										:disabled="locked('custom_nh_assignment_days')"
										@update:model-value="(text: string) => setValue('custom_nh_assignment_days', toNumber(text, true))"
									/>
								</SettingsField>
							</div>
						</template>
					</div>
				</TabPanel>

				<TabPanel v-if="has('custom_nh_stages')" value="stages" :class="['pt-4', PANEL]">
					<SettingsField
						v-if="has('custom_nh_pipeline_template')"
						:label="label('custom_nh_pipeline_template')"
						description="Fills the stages from a template. You can change them after."
						class="mb-4 sm:w-1/2"
					>
						<LinkCombobox
							:model-value="values?.custom_nh_pipeline_template ?? null"
							:doctype="INTERVIEW_PIPELINE_TEMPLATE"
							placeholder="No template"
							:disabled="locked('custom_nh_pipeline_template') || loadingTemplate"
							@update:model-value="pickTemplate"
						/>
					</SettingsField>
					<div
						v-if="pendingTemplate"
						class="mb-4 flex flex-wrap items-center gap-3 rounded-4 bg-surface-amber-1 px-3 py-2 text-p-sm text-ink-amber-8"
						role="status"
					>
						<span class="min-w-0 flex-1">
							Replace this job's stages with the
							{{ plural(pendingTemplate.rows.length, "stage") }} of
							{{ pendingTemplate.name }}?
						</span>
						<Button label="Keep stages" @click="pendingTemplate = null" />
						<Button variant="solid" label="Replace" @click="replaceStages" />
					</div>
					<p class="mb-2 text-p-sm text-ink-gray-6">
						A stage's team gets its team email, and a reminder when a candidate stays
						past its time limit.
					</p>
					<StagesEditor
						:model-value="values?.custom_nh_stages ?? []"
						@update:model-value="(rows) => setValue('custom_nh_stages', rows)"
						:disabled="locked('custom_nh_stages')"
						:counts="counts"
						:overdue="overdue"
					/>
					<SettingsField
						v-if="has('custom_nh_reminder_email_template')"
						:label="label('custom_nh_reminder_email_template')"
						description="Sent once to a stage's team for each candidate who stays in the stage past its time limit. A stage without a time limit or a team gets no reminder."
						class="mt-4 sm:w-1/2"
					>
						<LinkCombobox
							:model-value="values?.custom_nh_reminder_email_template ?? null"
							:doctype="EMAIL_TEMPLATE"
							placeholder="No reminder"
							:disabled="locked('custom_nh_reminder_email_template')"
							@update:model-value="
								(value) => setValue('custom_nh_reminder_email_template', value)
							"
						/>
					</SettingsField>
				</TabPanel>

				<TabPanel
					v-if="has('custom_nh_application_form')"
					value="application"
					:class="['pt-4', PANEL]"
				>
					<p class="mb-2 text-p-sm text-ink-gray-6">
						The questions candidates answer when they apply, in order, on top of the
						standard ones. Remove a question the job does not need.
					</p>
					<ApplicationFormEditor
						:model-value="values?.custom_nh_application_form ?? []"
						@update:model-value="
							(rows) => setValue('custom_nh_application_form', rows)
						"
						:applicant-fields="form.data?.applicant_fields ?? []"
						:disabled="locked('custom_nh_application_form')"
					/>
				</TabPanel>
			</Tabs>
		</template>

		<template #actions>
			<div class="flex w-full flex-wrap items-center justify-between gap-3">
				<template v-if="confirmingDiscard">
					<span class="text-sm text-ink-gray-7">Discard changes?</span>
					<div class="ml-auto flex gap-2">
						<Button label="Keep editing" @click="confirmingDiscard = false" />
						<Button variant="solid" theme="red" label="Discard" @click="discard" />
					</div>
				</template>
				<template v-else>
					<span
						class="text-sm"
						:class="questionError || rangeError ? 'text-ink-red-6' : 'text-ink-gray-5'"
						aria-live="polite"
					>
						{{ questionError || rangeError || (changed ? "Unsaved changes" : "") }}
					</span>
					<div class="ml-auto flex gap-2">
						<Button label="Cancel" :disabled="saving" @click="requestClose" />
						<Button
							variant="solid"
							:label="editing ? 'Save changes' : 'Create job'"
							:loading="saving || form.updating"
							:disabled="!ready || (editing && !changed)"
							@click="save"
						/>
					</div>
				</template>
			</div>
		</template>
	</Dialog>
</template>
