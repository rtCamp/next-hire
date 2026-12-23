<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, Dialog, Progress, Select, Spinner, toast } from "frappe-ui";
import AddTargetFields from "./AddTargetFields.vue";
import { plural } from "../../../data/format";
import { showError } from "../../../data/notify";
import {
	SOURCING_API,
	addInBatches,
	splitName,
	uploadPrivate,
	useAddContext,
	newTarget,
	type AddTarget,
	type CandidateRow,
	type Duplicate,
} from "../../../data/sourcing";

const props = defineProps<{ job: string | null }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ added: [] }>();

const IMPORT_FIELDS = [
	{ value: "full_name", label: "Full name" },
	{ value: "first_name", label: "First name" },
	{ value: "last_name", label: "Last name" },
	{ value: "email", label: "Email" },
	{ value: "phone", label: "Phone" },
	{ value: "current_title", label: "Current title" },
	{ value: "current_company", label: "Current company" },
	{ value: "resume_link", label: "Resume link" },
	{ value: "country", label: "Country" },
	{ value: "source", label: "Source" },
	{ value: "notes", label: "Notes" },
	{ value: "skip", label: "Don't import" },
];

const TEMPLATE = [
	[
		"Full name",
		"Email",
		"Phone",
		"Country",
		"Current title",
		"Current company",
		"Resume link",
		"Source",
		"Notes",
	],
	[
		"Priya Sharma",
		"priya.sharma@example.com",
		"+91 98765 43210",
		"India",
		"Product Manager",
		"Acme Software",
		"https://drive.example.com/priya-sharma-resume.pdf",
		"Website Listing",
		"Met at the Pune product meetup",
	],
	[
		"Daniel Okafor",
		"daniel.okafor@example.com",
		"+44 7700 900123",
		"United Kingdom",
		"Senior Engineer",
		"Northwind Labs",
		"",
		"Campaign",
		"Open to relocation",
	],
];

type Sheet = { columns: string[]; rows: string[][]; suggested: string[] };

const step = ref<"upload" | "match" | "review">("upload");
const fileName = ref("");
const sheet = ref<Sheet | null>(null);
const mapping = ref<string[]>([]);
const target = ref<AddTarget>(blankTarget());
const context = useAddContext(() => (open.value ? target.value.job : null));
function blankTarget(): AddTarget {
	return newTarget(props.job);
}
watch(open, (isOpen) => {
	if (!isOpen) return;
	step.value = "upload";
	sheet.value = null;
	fileName.value = "";
	target.value = blankTarget();
});

const reading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
async function pick(event: Event) {
	const input = event.target as HTMLInputElement;
	const file = input.files?.[0];
	input.value = "";
	if (file) await readFile(file);
}
async function readFile(file: File) {
	reading.value = true;
	fileName.value = file.name;
	try {
		const url = await uploadPrivate(file);
		sheet.value = await call<Sheet>(SOURCING_API + "read_spreadsheet", { file_url: url });
		mapping.value = [...sheet.value.suggested];
		step.value = "match";
	} catch (error) {
		showError(error, "Could not read the file");
	} finally {
		reading.value = false;
	}
}

function downloadTemplate() {
	const csv = TEMPLATE.map((line) =>
		line.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")
	).join("\n");
	const blob = new Blob([csv + "\n"], { type: "text/csv" });
	const link = document.createElement("a");
	link.href = URL.createObjectURL(blob);
	link.download = "candidates-template.csv";
	link.click();
	URL.revokeObjectURL(link.href);
}

const rows = computed<CandidateRow[]>(() => {
	if (!sheet.value) return [];
	return sheet.value.rows.map((line) => {
		const row: Record<string, string> = {};
		mapping.value.forEach((field, index) => {
			if (field !== "skip" && line[index])
				row[field] = row[field] ? `${row[field]} ${line[index]}` : line[index];
		});
		const name = row.full_name ? splitName(row.full_name) : {};
		return { ...row, ...name, email: (row.email ?? "").trim().toLowerCase() } as CandidateRow;
	});
});
const hasEmail = computed(() => mapping.value.includes("email"));
const hasName = computed(() =>
	mapping.value.some((field) => ["full_name", "first_name"].includes(field))
);

// Review: emails already in the job.
const duplicates = ref<Record<string, Duplicate>>({});
const checking = ref(false);
async function review() {
	step.value = "review";
	if (!target.value.job) return;
	checking.value = true;
	try {
		duplicates.value = await call<Record<string, Duplicate>>(
			SOURCING_API + "check_duplicates",
			{
				job: target.value.job,
				emails: JSON.stringify(rows.value.map((row) => row.email).filter(Boolean)),
			}
		);
	} catch (error) {
		showError(error, "Could not check for duplicates");
	} finally {
		checking.value = false;
	}
}
watch(
	() => target.value.job,
	() => step.value === "review" && review()
);
// A rough check, so a row the server would refuse is not counted as ready.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const validEmail = (row: { email?: string }) => Boolean(row.email && EMAIL.test(row.email));
const ready = computed(() => {
	const seen = new Set<string>();
	return rows.value.filter((row) => {
		if (!validEmail(row) || duplicates.value[row.email!]?.in_job || seen.has(row.email!))
			return false;
		seen.add(row.email);
		return true;
	});
});
const missingEmail = computed(() => rows.value.filter((row) => !validEmail(row)).length);
const duplicateCount = computed(() => rows.value.length - missingEmail.value - ready.value.length);

const saving = ref(false);
const done = ref(0);
async function importRows() {
	if (!ready.value.length || !target.value.job) return;
	saving.value = true;
	done.value = 0;
	try {
		const result = await addInBatches(
			target.value,
			ready.value,
			(count) => (done.value = count)
		);
		const notes = [
			result.skipped.length || duplicateCount.value
				? `${plural(result.skipped.length + duplicateCount.value, "duplicate")} skipped`
				: "",
			result.failed.length ? `${result.failed.length} failed` : "",
		].filter(Boolean);
		if (result.added.length) {
			toast.success(`${plural(result.added.length, "candidate")} imported`, {
				description: [target.value.stage && `To ${target.value.stage}`, ...notes]
					.filter(Boolean)
					.join(" · "),
			});
			emit("added");
		}
		// Only the failed rows stay, so the counts and Import show what is left.
		const failed = new Set(result.failed.map((row) => ready.value[row.index]));
		if (result.failed.length && sheet.value) {
			const lines = sheet.value.rows.filter((_, index) => failed.has(rows.value[index]));
			sheet.value = { ...sheet.value, rows: lines };
		}
		if (result.failed.length)
			showError(
				result.failed
					.slice(0, 5)
					.map((row) => `${row.email || `Row ${row.index + 2}`}: ${row.error}`)
					.join(" "),
				`Could not import ${plural(result.failed.length, "row")}`
			);
		else open.value = false;
	} catch (error) {
		showError(error, "Could not import the candidates");
	} finally {
		saving.value = false;
	}
}

const STEPS = [
	{ key: "upload", label: "Upload" },
	{ key: "match", label: "Match columns" },
	{ key: "review", label: "Review" },
] as const;
const stepIndex = computed(() => STEPS.findIndex((row) => row.key === step.value));
</script>

<template>
	<Dialog v-model:open="open" title="Import from spreadsheet" size="2xl" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			Bulk add candidates{{ context.data?.title ? ` to ${context.data.title}` : "" }}
		</Dialog.Description>

		<ol class="mb-4 flex items-center gap-2 text-sm" aria-label="Steps">
			<template v-for="(row, index) in STEPS" :key="row.key">
				<li v-if="index" class="h-px w-6 bg-surface-gray-3" aria-hidden="true" />
				<li
					class="flex items-center gap-1.5"
					:class="index === stepIndex ? 'text-ink-gray-9' : 'text-ink-gray-5'"
					:aria-current="index === stepIndex ? 'step' : undefined"
				>
					<span
						class="flex size-5 items-center justify-center rounded-full text-xs"
						:class="
							index < stepIndex
								? 'bg-surface-green-2 text-ink-green-7'
								: index === stepIndex
								? 'bg-surface-gray-10 text-ink-base dark:text-ink-gray-1'
								: 'bg-surface-gray-2'
						"
					>
						<span
							v-if="index < stepIndex"
							class="lucide-check size-3"
							aria-hidden="true"
						/>
						<template v-else>{{ index + 1 }}</template>
					</span>
					{{ row.label }}
				</li>
			</template>
		</ol>

		<div
			class="-mx-4 max-h-[min(36rem,calc(100dvh-18rem))] overflow-y-auto px-4 sm:-mx-6 sm:px-6"
		>
			<div
				v-if="step === 'upload'"
				class="flex flex-col items-center gap-2 rounded-4 border border-dashed border-outline-gray-3 px-4 py-8 text-center"
				@dragover.prevent
				@drop.prevent="(event: DragEvent) => event.dataTransfer?.files?.[0] && readFile(event.dataTransfer.files[0])"
			>
				<Spinner v-if="reading" class="size-5 text-ink-gray-5" />
				<span v-else class="lucide-sheet size-5 text-ink-gray-5" aria-hidden="true" />
				<span class="text-base text-ink-gray-9">{{
					reading ? `Reading ${fileName}…` : "Drop a CSV or Excel file"
				}}</span>
				<span class="text-p-sm text-ink-gray-6"
					>The first row is the column names · up to 500 candidates</span
				>
				<span class="flex gap-2">
					<Button
						icon-left="lucide-upload"
						label="Browse files"
						:disabled="reading"
						@click="fileInput?.click()"
					/>
					<Button
						variant="ghost"
						icon-left="lucide-download"
						label="Download the template"
						@click="downloadTemplate"
					/>
				</span>
				<input
					ref="fileInput"
					type="file"
					class="hidden"
					accept=".csv,.xlsx,.xls"
					@change="pick"
				/>
			</div>

			<div v-else-if="step === 'match' && sheet" class="flex flex-col gap-3">
				<span class="text-sm text-ink-gray-6">
					{{ fileName }} · {{ plural(sheet.rows.length, "row") }} ·
					{{ plural(sheet.columns.length, "column") }}
				</span>
				<table class="w-full text-left">
					<thead>
						<tr class="text-xs text-ink-gray-5">
							<th class="pb-2 font-normal">Column in your file</th>
							<th class="pb-2 font-normal">Candidate field</th>
							<th class="pb-2 font-normal">First row</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-outline-gray-1">
						<tr v-for="(column, index) in sheet.columns" :key="index">
							<td class="py-2 pr-3 text-base text-ink-gray-9">
								{{ column || `Column ${index + 1}` }}
							</td>
							<td class="w-52 py-2 pr-3">
								<Select
									v-model="mapping[index]"
									:options="IMPORT_FIELDS"
									:aria-label="`Field for ${column}`"
								/>
							</td>
							<td class="max-w-48 truncate py-2 text-sm text-ink-gray-6">
								{{ sheet.rows[0]?.[index] }}
							</td>
						</tr>
					</tbody>
				</table>
				<p v-if="!hasEmail" class="text-p-sm text-ink-red-6">
					Match one column to Email: every candidate needs one.
				</p>
				<p v-else-if="!hasName" class="text-p-sm text-ink-amber-8">
					No name column: names are taken from the emails.
				</p>
			</div>

			<div v-else-if="step === 'review'" class="flex flex-col gap-4">
				<dl
					class="grid grid-cols-3 divide-x divide-outline-gray-1 rounded-4 border border-outline-gray-1"
				>
					<div class="flex flex-col gap-0.5 px-4 py-3">
						<dt class="text-sm text-ink-gray-6">Ready to add</dt>
						<dd class="text-xl font-semibold tabular-nums text-ink-gray-9">
							<Spinner v-if="checking" class="size-4" />
							<template v-else>{{ ready.length }}</template>
						</dd>
					</div>
					<div class="flex flex-col gap-0.5 px-4 py-3">
						<dt class="text-sm text-ink-gray-6">Duplicates, skipped</dt>
						<dd class="text-xl font-semibold tabular-nums text-ink-gray-9">
							{{ checking ? "—" : duplicateCount }}
						</dd>
					</div>
					<div class="flex flex-col gap-0.5 px-4 py-3">
						<dt class="text-sm text-ink-gray-6">No valid email</dt>
						<dd class="text-xl font-semibold tabular-nums text-ink-gray-9">
							{{ missingEmail }}
						</dd>
					</div>
				</dl>
				<AddTargetFields
					v-model="target"
					:stages="context.data?.stages ?? []"
					:designation="context.data?.designation ?? null"
					:pick-job="!job"
				/>
				<Progress
					v-if="saving"
					:value="(done / Math.max(ready.length, 1)) * 100"
					size="sm"
					:label="`Importing ${done} of ${ready.length}`"
				/>
			</div>
		</div>

		<template #actions>
			<div class="flex flex-wrap justify-end gap-2">
				<Button
					v-if="step !== 'upload'"
					icon-left="lucide-arrow-left"
					label="Back"
					:disabled="saving"
					@click="step = step === 'review' ? 'match' : 'upload'"
				/>
				<span class="flex-1" />
				<Button label="Cancel" :disabled="saving" @click="open = false" />
				<Button
					v-if="step === 'match'"
					variant="solid"
					label="Continue to review"
					:disabled="!hasEmail"
					@click="review"
				/>
				<Button
					v-else-if="step === 'review'"
					variant="solid"
					:label="`Import ${plural(ready.length, 'candidate')}`"
					:disabled="
						!ready.length || checking || !target.job || context.data?.open === false
					"
					:loading="saving"
					@click="importRows"
				/>
			</div>
		</template>
	</Dialog>
</template>
