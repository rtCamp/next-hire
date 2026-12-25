<script setup lang="ts">
import { computed, ref } from "vue";
import { Badge, Button, call, Dropdown, Progress } from "frappe-ui";
import type { RouteLocationRaw } from "vue-router";
import UserAvatar from "../../../components/UserAvatar.vue";
import StatusBadge from "../../../components/StatusBadge.vue";
import ProfileField from "./ProfileField.vue";
import MatchDialog from "./MatchDialog.vue";
import OtherApplicationsDialog from "./OtherApplicationsDialog.vue";
import FieldLayoutDialog from "./FieldLayoutDialog.vue";
import FadedScroll from "../../../components/FadedScroll.vue";
import {
	DocType,
	EMPLOYEE_REFERRAL_SOURCE,
	JobApplicantStatus,
	LinkDocType,
} from "../../../constants";
import { canWrite } from "../../../data/boot";
import { daysAgo, plural, shortDate, timeRange, weekdayDate } from "../../../data/format";
import { jobRoute } from "../../../data/jobs";
import { candidateRoute } from "../../../data/candidates";
import {
	aiResult,
	expectedSalary,
	FLAG_LABELS,
	matchLevel,
	nextInterview,
	type Candidate,
	type FieldEdit,
	type Interview,
	type LayoutField,
} from "../utils/api";

const props = defineProps<{
	candidate: Candidate;
	/** Null while loading, or when the user cannot read Interview. */
	interviews: Interview[] | null;
	/** The status being saved, if any. */
	saving: string | null;
	/** Below lg the page shows the summary above the tabs and the fields in a Profile tab. */
	part?: "all" | "summary" | "fields";
}>();
const emit = defineEmits<{
	status: [status: string];
	stage: [stage: string];
	/** A profile field was saved. */
	saved: [];
}>();

const candidate = computed(() => props.candidate);
const isClosed = computed(() =>
	[JobApplicantStatus.REJECTED, JobApplicantStatus.ACCEPTED].includes(
		candidate.value.status as typeof JobApplicantStatus.REJECTED
	)
);

const stageOptions = computed(() =>
	candidate.value.stages.map((row) => ({
		label: row.stage === candidate.value.stage ? `${row.stage} (current)` : row.stage,
		icon: row.stage === candidate.value.stage ? "lucide-check" : undefined,
		disabled: row.stage === candidate.value.stage,
		onClick: () => emit("stage", row.stage),
	}))
);
const hasStages = computed(() => candidate.value.stages.length > 0);

// The site's statuses; the current one is listed but cannot be picked. Rejected goes
// through the Reject dialog (the parent asks for the reason).
const statusOptions = computed(() =>
	candidate.value.statuses.map((status) => ({
		label: status === candidate.value.status ? `${status} (current)` : status,
		icon: status === candidate.value.status ? "lucide-check" : undefined,
		disabled: status === candidate.value.status,
		onClick: () => emit("status", status),
	}))
);
// The job form opens on its Stages tab (`?edit=stages` on the Job page), for users
// who may edit jobs.
const addStagesRoute = computed(() =>
	candidate.value.job && canWrite(DocType.JOB_OPENING)
		? { ...jobRoute(candidate.value.job.name), query: { edit: "stages" } }
		: null
);
const stageLimit = computed(
	() =>
		candidate.value.stages.find((row) => row.stage === candidate.value.stage)?.time_limit ??
		null
);
const daysInStage = computed(() =>
	candidate.value.stage_since ? Math.max(daysAgo(candidate.value.stage_since), 0) : null
);

const stageBarColor = computed(() => {
	if (!stageLimit.value || daysInStage.value == null) return "";
	const used = daysInStage.value / stageLimit.value;
	if (used > 1) return "[&_[role=progressbar]>div]:!bg-surface-red-6";
	if (used >= 0.6) return "[&_[role=progressbar]>div]:!bg-surface-orange-6";
	return "[&_[role=progressbar]>div]:!bg-surface-green-6";
});

const daysInStatus = computed(() => Math.max(daysAgo(candidate.value.status_since), 0));
const next = computed(() => nextInterview(props.interviews));

type Row = {
	key?: string;
	label: string;
	display: string | null;
	edit?: FieldEdit | null;
	/** A range's second field, beside `edit` (the expected salary). */
	pair?: FieldEdit | null;
	/** Opens this page when the value is clicked (a linked record). */
	to?: RouteLocationRaw | null;
};

/** The field as an in-place edit, when the user may change it (`editable`). */
function editOf(
	field: keyof Candidate & string,
	kind: FieldEdit["kind"],
	link?: { doctype: string; valueLabel?: string | null; valueImage?: string | null }
): FieldEdit | null {
	if (!candidate.value.editable.includes(field)) return null;
	const value = candidate.value[field] as string | number | null;
	return { field, kind, value, ...link };
}
// An empty notice period is stored as 0, so the field opens empty for it.
const noticeEdit = computed<FieldEdit | null>(() => {
	const edit = editOf("custom_nh_notice_period", "number");
	return edit && { ...edit, value: edit.value || null, unit: "weeks", integer: true };
});
const salaryEditable = computed(() =>
	["currency", "lower_range", "upper_range"].every((field) =>
		candidate.value.editable.includes(field)
	)
);
const isReferral = computed(
	() =>
		candidate.value.source === EMPLOYEE_REFERRAL_SOURCE || Boolean(candidate.value.source_name)
);

// The owner is an assignment (ToDo), not a field: `set_owner` changes it.
const owner = computed<Row>(() => ({
	label: "Owner",
	display: candidate.value.assignee?.full_name ?? null,
	edit: candidate.value.can_write
		? {
				field: "assignee",
				kind: "link",
				value: candidate.value.assignee?.user ?? null,
				doctype: LinkDocType.USER,
				valueLabel: candidate.value.assignee?.full_name,
				valueImage: candidate.value.assignee?.image,
				// Desk users only (`search_users`), the hiring team first.
				hiringFirst: true,
				save: (user) =>
					call("next_hire.api.candidate.set_owner", {
						name: candidate.value.name,
						user: user || null,
					}),
		  }
		: null,
}));

const UTM_LABELS = {
	source: "Source",
	medium: "Medium",
	campaign: "Campaign",
	term: "Term",
	content: "Content",
} as const;
// Only the UTM parts the candidate's link carried.
const campaign = computed<Row[]>(() =>
	(Object.keys(UTM_LABELS) as (keyof typeof UTM_LABELS)[])
		.filter((part) => candidate.value.utm[part])
		.map((part) => ({
			key: part,
			label: UTM_LABELS[part],
			display: candidate.value.utm[part] ?? null,
		}))
);

function rowOf(field: LayoutField): Row | null {
	const c = candidate.value;
	switch (field.key) {
		case "assignee":
			return owner.value;
		case "expected_salary":
			return {
				label: field.label,
				display: expectedSalary(c),
				edit: salaryEditable.value ? editOf("lower_range", "number") : null,
				pair: salaryEditable.value ? editOf("upper_range", "number") : null,
			};
		case "currency":
			return salaryEditable.value
				? {
						label: field.label,
						display: c.currency,
						edit: editOf("currency", "link", { doctype: LinkDocType.CURRENCY }),
				  }
				: null;
		case "creation":
			return { label: field.label, display: shortDate(c.creation) };
		case "custom_nh_notice_period":
			return {
				label: field.label,
				display: c.custom_nh_notice_period
					? plural(c.custom_nh_notice_period, "week")
					: null,
				edit: noticeEdit.value,
			};
		case "source_name":
			return isReferral.value
				? {
						label: field.label,
						display: c.referrer?.name ?? null,
						edit: editOf("source_name", "link", {
							doctype: LinkDocType.EMPLOYEE,
							valueLabel: c.referrer?.name,
							valueImage: c.referrer?.image,
						}),
				  }
				: null;
		case "custom_nh_previous_application":
			return c.previous_application
				? {
						label: field.label,
						display: [
							c.previous_application.job_title,
							shortDate(c.previous_application.applied_on),
						]
							.filter(Boolean)
							.join(" · "),
						to: candidateRoute(c.previous_application.name),
				  }
				: null;
		case "custom_nh_assignment_deadline":
			return c.assignment_deadline
				? { label: field.label, display: shortDate(c.assignment_deadline) }
				: null;
		case "custom_nh_rejection_reason":
			// Set through Reject, so read only here.
			return c.rejection_reason ? { label: field.label, display: c.rejection_reason } : null;
	}
	return fieldRow(field);
}

const KINDS: Record<string, FieldEdit["kind"]> = {
	Data: "text",
	Phone: "phone",
	Int: "number",
	Float: "number",
	Currency: "number",
	Percent: "number",
	Link: "link",
	Select: "select",
	Date: "date",
	Check: "check",
	"Small Text": "textarea",
};
function kindOf(field: LayoutField): FieldEdit["kind"] | undefined {
	if (field.fieldtype === "Data" && field.options === "Email") return "email";
	if (field.fieldtype === "Data" && field.options === "Phone") return "phone";
	return KINDS[field.fieldtype ?? ""];
}
function displayOf(field: LayoutField): string | null {
	const value = field.value;
	if (field.fieldtype === "Check") return value ? "Yes" : "No";
	if (value == null || value === "") return null;
	if (field.fieldtype === "Date" || field.fieldtype === "Datetime")
		return shortDate(String(value));
	if (field.fieldtype === "Rating") return `${Math.round(Number(value) * 5)} of 5`;
	return String(value);
}

function fieldRow(field: LayoutField): Row {
	const kind = kindOf(field);
	return {
		label: field.label,
		display: displayOf(field),
		edit:
			kind && candidate.value.editable.includes(field.key)
				? {
						field: field.key,
						kind,
						value: field.value ?? null,
						doctype: kind === "link" ? String(field.options) : undefined,
						options: Array.isArray(field.options) ? field.options : undefined,
						integer: field.fieldtype === "Int",
				  }
				: null,
	};
}

// The user's sections (Candidate Field Layout). A section with no row to show is left out.
const sections = computed(() =>
	candidate.value.layout
		.map((section) => ({
			title: section.label,
			rows: section.fields.flatMap((field) => {
				const row = rowOf(field);
				return row ? [{ ...row, key: field.key }] : [];
			}),
			// A long section scrolls on its own, faded at the edges, as in Frappe CRM.
			scroll: true,
		}))
		.filter((section) => section.rows.length)
);
const showLayout = ref(false);
// What each field shows now, for the layout dialog's preview.
const previewValues = computed(() =>
	Object.fromEntries(
		candidate.value.layout.flatMap((section) =>
			section.fields.map((field) => [field.key, rowOf(field)?.display ?? null])
		)
	)
);

// The sidebar shows the score and the first skills, the job's matched ones first;
// the dialog shows the rest.
const SKILLS_SHOWN = 8;
const showMatch = ref(false);
const matchedSkills = computed(
	() =>
		new Set(
			candidate.value.match.providers
				.flatMap((result) => result.matched ?? [])
				.map((skill) => skill.toLowerCase())
		)
);
const sidebarSkills = computed(() =>
	[...candidate.value.skills]
		.sort(
			(a, b) =>
				Number(matchedSkills.value.has(b.toLowerCase())) -
				Number(matchedSkills.value.has(a.toLowerCase()))
		)
		.slice(0, SKILLS_SHOWN)
);
const level = computed(() => matchLevel(candidate.value.match.score));

const aiReason = computed(() => aiResult(candidate.value.match)?.reason || "");
// Red badges: what the resume hides or says to an AI, and an assessment to check first.
const warnings = computed(() => {
	const kinds = [...new Set(candidate.value.resume_flags.map((flag) => flag.kind))];
	const labels = kinds.map((kind) => FLAG_LABELS[kind] ?? kind);
	if (aiResult(candidate.value.match)?.check?.length) labels.push("Check this one");
	return labels;
});

// The same email applied again or to other jobs: shown first, so HR sees it is the same person.
const others = computed(() => candidate.value.other_applications);
const showOthers = ref(false);
const othersLabel = computed(() => {
	const { count, more } = others.value;
	return more ? `Applied ${count}+ other times` : `Applied ${plural(count, "other time")}`;
});
</script>

<template>
	<div class="flex flex-col gap-4 p-4">
		<template v-if="part !== 'fields'">
			<div class="flex flex-col items-center gap-1.5 pt-2 text-center">
				<UserAvatar :label="candidate.applicant_name" size="3xl" />
				<h1 class="mt-1 text-lg font-medium text-ink-gray-9">
					{{ candidate.applicant_name }}
				</h1>
				<div class="flex flex-wrap items-center justify-center gap-1.5">
					<StatusBadge :doctype="DocType.JOB_APPLICANT" :status="candidate.status" />
					<button
						v-if="others.count"
						type="button"
						class="rounded-4 focus-visible:ring-2 focus-visible:ring-outline-gray-3"
						@click="showOthers = true"
					>
						<Badge theme="amber" :label="othersLabel">
							<template #prefix>
								<span class="lucide-copy size-3" aria-hidden="true" />
							</template>
						</Badge>
					</button>
				</div>
				<p v-if="candidate.stage" class="text-xs text-ink-gray-6">
					Stage <span class="font-medium text-ink-gray-8">{{ candidate.stage }}</span>
					<template v-if="daysInStage != null">
						·
						<span
							:class="
								stageLimit && daysInStage > stageLimit
									? 'font-medium text-ink-red-7'
									: ''
							"
							>{{ plural(daysInStage, "day")
							}}<template v-if="stageLimit"> of {{ stageLimit }}</template></span
						>
					</template>
				</p>
			</div>

			<div v-if="candidate.can_write" class="grid grid-cols-2 gap-2 lg:flex lg:flex-col">
				<Dropdown :options="statusOptions" class="w-full">
					<Button
						class="w-full"
						icon-left="lucide-circle-dot"
						icon-right="lucide-chevron-down"
						label="Change status"
						:loading="Boolean(saving)"
					/>
				</Dropdown>
				<Dropdown v-if="hasStages" :options="stageOptions" class="w-full">
					<Button
						class="w-full"
						icon-left="lucide-arrow-right-left"
						icon-right="lucide-chevron-down"
						label="Move to stage"
						:loading="Boolean(saving)"
					/>
				</Dropdown>
				<template v-else>
					<Button
						class="w-full"
						icon-left="lucide-arrow-right-left"
						label="Move to stage"
						disabled
					/>
					<p class="col-span-2 text-xs text-ink-gray-5">
						This job has no stages yet.
						<RouterLink
							v-if="addStagesRoute"
							:to="addStagesRoute"
							class="text-ink-gray-8 underline"
							>Add stages to the job</RouterLink
						>
					</p>
				</template>
				<Button
					v-if="!isClosed"
					class="col-span-2"
					theme="red"
					icon-left="lucide-ban"
					label="Reject"
					:disabled="Boolean(saving)"
					@click="emit('status', JobApplicantStatus.REJECTED)"
				/>
			</div>

			<div class="grid grid-cols-2 gap-2">
				<div
					class="flex flex-col gap-1 rounded-4 border border-outline-gray-1 px-3 py-2.5"
				>
					<template v-if="candidate.stage && daysInStage != null">
						<span class="text-sm text-ink-gray-5">Time in stage</span>
						<span
							class="text-base font-medium"
							:class="
								stageLimit && daysInStage > stageLimit
									? 'text-ink-red-7'
									: 'text-ink-gray-9'
							"
							>{{ plural(daysInStage, "day")
							}}<template v-if="stageLimit"> of {{ stageLimit }}</template></span
						>
						<span class="truncate text-xs text-ink-gray-5">{{ candidate.stage }}</span>
						<Progress
							v-if="stageLimit"
							class="mt-1.5"
							:class="stageBarColor"
							:value="Math.min((daysInStage / stageLimit) * 100, 100)"
							size="md"
						/>
					</template>
					<template v-else>
						<span class="text-sm text-ink-gray-5">Time in status</span>
						<span class="text-base font-medium text-ink-gray-9">{{
							plural(daysInStatus, "day")
						}}</span>
						<span class="truncate text-xs text-ink-gray-5">{{
							candidate.status
						}}</span>
					</template>
				</div>
				<div
					class="flex flex-col gap-1 rounded-4 border border-outline-gray-1 px-3 py-2.5"
				>
					<span class="text-sm text-ink-gray-5">Next interview</span>
					<template v-if="next">
						<span class="text-base font-medium text-ink-gray-9">{{
							weekdayDate(next.date!)
						}}</span>
						<span class="truncate text-xs text-ink-gray-5">{{
							timeRange(next.from_time, next.to_time) || next.title
						}}</span>
					</template>
					<span v-else class="text-base text-ink-gray-6">None</span>
				</div>
			</div>
			<OtherApplicationsDialog
				v-if="others.count"
				v-model:open="showOthers"
				:candidate="candidate"
			/>
		</template>

		<template v-if="part !== 'summary'">
			<section
				v-for="(group, index) in [
					...sections,
					{ title: 'Campaign', rows: campaign, scroll: false },
				].filter((group) => group.rows.length)"
				:key="`${index}-${group.title}`"
				class="flex flex-col gap-3 border-t border-outline-gray-1 pt-4"
			>
				<div class="flex min-h-7 items-center justify-between gap-2">
					<h2 class="text-base font-medium text-ink-gray-9">{{ group.title }}</h2>
					<Button
						v-if="index === 0 && sections.length"
						variant="ghost"
						icon="lucide-square-pen"
						tooltip="Edit fields layout"
						aria-label="Edit fields layout"
						@click="showLayout = true"
					/>
				</div>
				<component
					:is="group.scroll ? FadedScroll : 'div'"
					:class="group.scroll ? 'max-h-72' : ''"
				>
					<dl
						class="grid grid-cols-[8.75rem_minmax(0,1fr)] items-start gap-y-2 text-base"
					>
						<ProfileField
							v-for="row in group.rows"
							:key="row.key ?? row.label"
							:label="row.label"
							:display="row.display"
							:edit="row.edit"
							:pair="row.pair"
							:to="row.to"
							:applicant="candidate.name"
							@saved="emit('saved')"
						/>
					</dl>
				</component>
			</section>
			<div
				v-if="!sections.length"
				class="flex items-center justify-between gap-2 border-t border-outline-gray-1 pt-4"
			>
				<p class="text-sm text-ink-gray-5">No fields in your side panel.</p>
				<Button
					label="Edit fields layout"
					icon-left="lucide-square-pen"
					@click="showLayout = true"
				/>
			</div>
			<FieldLayoutDialog v-model:open="showLayout" :values="previewValues" />

			<section class="flex flex-col gap-2 border-t border-outline-gray-1 pt-4">
				<h2 class="text-base font-medium text-ink-gray-9">Skills and match</h2>
				<button
					type="button"
					class="-mx-2 flex flex-col gap-2.5 rounded-4 px-2 py-2 text-left hover:bg-surface-gray-1 focus-visible:ring-2 focus-visible:ring-outline-gray-3"
					:aria-label="`Skills and match of ${candidate.applicant_name}: open the details`"
					@click="showMatch = true"
				>
					<span v-if="candidate.match.score != null" class="flex items-center gap-2">
						<span class="text-lg font-semibold tabular-nums text-ink-gray-9"
							>{{ Math.round(candidate.match.score) }}%</span
						>
						<Badge :theme="level.theme" :label="level.label" />
						<span
							class="lucide-chevron-right ml-auto size-4 text-ink-gray-5"
							aria-hidden="true"
						/>
					</span>
					<span v-if="warnings.length" class="flex flex-wrap gap-1.5">
						<Badge v-for="label in warnings" :key="label" theme="red" :label="label">
							<template #prefix>
								<span class="lucide-triangle-alert size-3" aria-hidden="true" />
							</template>
						</Badge>
					</span>
					<span v-if="aiReason" class="flex items-start gap-1.5 text-sm text-ink-gray-7">
						<span
							class="lucide-sparkles mt-0.5 size-3.5 shrink-0 text-ink-violet-7"
							aria-hidden="true"
						/>
						<span>{{ aiReason }}</span>
					</span>
					<span v-if="sidebarSkills.length" class="flex flex-wrap gap-1.5">
						<Badge
							v-for="skill in sidebarSkills"
							:key="skill"
							:theme="matchedSkills.has(skill.toLowerCase()) ? 'green' : 'gray'"
							:label="skill"
						/>
						<Badge
							v-if="candidate.skills.length > SKILLS_SHOWN"
							:label="`+${candidate.skills.length - SKILLS_SHOWN} more`"
						/>
					</span>
					<span v-else class="text-sm text-ink-gray-5">
						No skills found yet. They come from the resume once it is read.
					</span>
					<span class="text-xs text-ink-gray-5">
						{{
							candidate.match.score != null
								? "Green skills are ones the job asks for. See what matched and what is missing."
								: "See the skills found in the resume."
						}}
					</span>
				</button>
				<MatchDialog v-model:open="showMatch" :candidate="candidate" />
			</section>
		</template>
	</div>
</template>
