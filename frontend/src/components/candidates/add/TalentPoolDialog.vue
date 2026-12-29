<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Badge, Button, call, Checkbox, Dialog, TabButtons, toast } from "frappe-ui";
import UserAvatar from "../../UserAvatar.vue";
import AddTargetFields from "./AddTargetFields.vue";
import DebouncedInput from "../../DebouncedInput.vue";
import { useCachedCall } from "../../../data/call";
import { plural } from "../../../data/format";
import { showError } from "../../../data/notify";
import {
	ADD_BATCH,
	SOURCING_API,
	useAddContext,
	type AddResult,
	newTarget,
	type AddTarget,
} from "../../../data/sourcing";

const props = defineProps<{ job: string }>();
const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ added: [] }>();

type PoolRow = {
	kind: "applicant" | "referral";
	id: string;
	name: string;
	email: string | null;
	tag: "silver" | "past" | "referral";
	context: string;
};
type Pool = { counts: Record<"all" | "silver" | "past" | "referral", number>; rows: PoolRow[] };

const kind = ref<"all" | "silver" | "past" | "referral">("all");
const search = ref("");
const selected = ref(new Map<string, PoolRow>());
const target = ref<AddTarget>(blankTarget());
const context = useAddContext(() => (open.value ? props.job : null));
function blankTarget(): AddTarget {
	return newTarget(props.job);
}
watch(open, (isOpen) => {
	if (!isOpen) return;
	kind.value = "all";
	search.value = "";
	selected.value = new Map();
	target.value = blankTarget();
});

const pool = useCachedCall<Pool>(
	SOURCING_API + "get_talent_pool",
	() => ({ job: props.job, kind: kind.value, txt: search.value, limit: 50 }),
	() => open.value
);
const kindOptions = computed(() => {
	const counts = pool.data?.counts;
	const label = (text: string, key: keyof Pool["counts"]) =>
		counts ? `${text} · ${counts[key]}` : text;
	return [
		{ value: "all", label: label("All", "all") },
		{ value: "silver", label: label("Silver medalists", "silver") },
		{ value: "past", label: label("Past applicants", "past") },
		{ value: "referral", label: label("Referrals", "referral") },
	];
});
const TAGS = {
	silver: { theme: "green", label: "Silver medalist" },
	past: { theme: "gray", label: "Past applicant" },
	referral: { theme: "blue", label: "Referral" },
} as const;

function toggle(row: PoolRow, on: boolean) {
	const next = new Map(selected.value);
	if (on) next.set(`${row.kind}:${row.id}`, row);
	else next.delete(`${row.kind}:${row.id}`);
	selected.value = next;
}

const addLabel = computed(() =>
	[
		`Add${selected.value.size ? ` ${selected.value.size}` : ""}`,
		target.value.stage && `to ${target.value.stage}`,
	]
		.filter(Boolean)
		.join(" ")
);

const saving = ref(false);
async function add() {
	const rows = [...selected.value.values()];
	if (!rows.length) return;
	saving.value = true;
	const result: AddResult = { added: [], skipped: [], failed: [] };
	try {
		for (let start = 0; start < rows.length; start += ADD_BATCH) {
			const batch = rows.slice(start, start + ADD_BATCH);
			const part = await call<AddResult>(SOURCING_API + "add_from_pool", {
				job: props.job,
				applicants: JSON.stringify(
					batch.filter((row) => row.kind === "applicant").map((row) => row.id)
				),
				referrals: JSON.stringify(
					batch.filter((row) => row.kind === "referral").map((row) => row.id)
				),
				stage: target.value.stage,
				send_emails: target.value.sendEmails ? 1 : 0,
			});
			result.added.push(...part.added);
			result.skipped.push(...part.skipped);
			result.failed.push(...part.failed);
		}
		if (result.added.length) {
			toast.success(`${plural(result.added.length, "candidate")} added`, {
				description: [
					target.value.stage && `To ${target.value.stage}`,
					result.skipped.length && `${result.skipped.length} already in the job`,
				]
					.filter(Boolean)
					.join(" · "),
			});
			emit("added");
		}
		if (result.failed.length)
			showError(result.failed.map((row) => row.error).join(" "), "Some could not be added");
		else open.value = false;
	} catch (error) {
		if (result.added.length) emit("added");
		showError(error, "Could not add them");
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<Dialog v-model:open="open" title="Add from talent pool" size="2xl" :dismissible="!saving">
		<Dialog.Description class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			People who applied before or were referred, for {{ context.data?.title ?? "this job" }}
		</Dialog.Description>

		<div class="flex flex-col gap-3">
			<DebouncedInput
				v-model="search"
				icon
				:loading="pool.fetching"
				placeholder="Search by name or email"
				aria-label="Search the talent pool"
			/>
			<TabButtons
				v-model="kind"
				:options="kindOptions"
				aria-label="Who"
				class="max-sm:overflow-x-auto"
			/>

			<div
				class="-mx-4 h-[min(24rem,calc(100dvh-26rem))] overflow-y-auto px-4 sm:-mx-6 sm:px-6"
			>
				<div v-if="pool.pending" class="flex flex-col gap-2">
					<div
						v-for="i in 5"
						:key="i"
						class="h-14 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse"
					/>
				</div>
				<p v-else-if="!pool.data?.rows.length" class="py-10 text-center text-ink-gray-5">
					{{ search ? `Nobody matches "${search}".` : "Nobody in this group." }}
				</p>
				<ul
					v-else
					class="flex flex-col divide-y divide-outline-gray-1"
					:class="{ 'opacity-60': pool.refreshing }"
				>
					<li v-for="row in pool.data.rows" :key="`${row.kind}:${row.id}`">
						<label class="flex cursor-pointer items-center gap-3 py-2.5">
							<Checkbox
								:model-value="selected.has(`${row.kind}:${row.id}`)"
								@update:model-value="(on) => toggle(row, Boolean(on))"
							/>
							<UserAvatar :label="row.name" size="md" />
							<span class="flex min-w-0 flex-1 flex-col">
								<span class="flex items-center gap-2">
									<span class="truncate text-base text-ink-gray-9">{{
										row.name
									}}</span>
									<Badge
										:theme="TAGS[row.tag].theme"
										:label="TAGS[row.tag].label"
									/>
								</span>
								<span class="truncate text-sm text-ink-gray-5">{{
									row.context
								}}</span>
							</span>
						</label>
					</li>
				</ul>
			</div>

			<AddTargetFields
				v-model="target"
				:stages="context.data?.stages ?? []"
				:designation="context.data?.designation ?? null"
				:show-source="false"
				:show-owner="false"
			/>
		</div>

		<template #actions>
			<div class="flex flex-wrap items-center justify-end gap-2">
				<span class="flex-1 text-sm text-ink-gray-5">
					{{
						selected.size
							? `${selected.size} selected · past feedback stays on their old application`
							: "Pick the people to add"
					}}
				</span>
				<Button label="Cancel" :disabled="saving" @click="open = false" />
				<Button
					variant="solid"
					:label="addLabel"
					:disabled="!selected.size || context.data?.open === false"
					:loading="saving"
					@click="add"
				/>
			</div>
		</template>
	</Dialog>
</template>
