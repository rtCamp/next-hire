<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, Spinner, Dialog, toast } from "frappe-ui";
import DialogBody from "../DialogBody.vue";
import EmailBody from "../EmailBody.vue";
import LinkCombobox from "../LinkCombobox.vue";
import SettingsField from "../settings/SettingsField.vue";
import { useCachedCall } from "../../data/call";
import {
	forgetCandidateLists,
	GET_REJECTION_OPTIONS,
	REJECT,
	type RejectionOptions,
	type RejectResult,
} from "../../data/candidates";
import { plural } from "../../data/format";
import { showError } from "../../data/notify";
import { DocType } from "../../constants";
import { canRead } from "../../data/boot";

const props = defineProps<{
	names: string[];
	/** The candidate's name, when one is rejected: the title and the email preview. */
	applicantName?: string;
	/** "Project Manager · Technical interview", under the title. */
	context?: string;
}>();
const emit = defineEmits<{ done: [changed: number] }>();
const open = defineModel<boolean>("open", { default: false });

const reason = ref<string | null>(null);
// Each opening starts with the Default rejection reason of Settings, when one is set,
// once; HR can change or clear it.
let prefilled = false;
watch(open, (isOpen) => {
	if (!isOpen) return;
	reason.value = null;
	prefilled = false;
});

const single = computed(() => props.names.length === 1);
const options = useCachedCall<RejectionOptions>(
	GET_REJECTION_OPTIONS,
	() => ({
		...(reason.value ? { reason: reason.value } : {}),
		...(single.value && reason.value ? { name: props.names[0] } : {}),
	}),
	() => open.value
);

watch(
	() => [open.value, options.data] as const,
	([isOpen, data]) => {
		if (!isOpen || prefilled || !data) return;
		prefilled = true;
		if (data.default_reason && !reason.value) reason.value = data.default_reason;
	}
);

const answered = computed(() => (options.data?.reason ?? null) === reason.value);
const template = computed(() => (answered.value ? options.data?.template ?? null : null));
const preview = computed(() => (answered.value ? options.data?.email ?? null : null));
const emailError = computed(() => (answered.value ? options.data?.email_error ?? null : null));
const canEmail = computed(() => Boolean(options.data?.can_email));
const emailLoading = computed(
	() =>
		Boolean(reason.value) &&
		!options.error &&
		(!answered.value ||
			(single.value &&
				canEmail.value &&
				Boolean(template.value) &&
				!preview.value &&
				!emailError.value))
);
const firstName = computed(() => props.applicantName?.split(" ")[0] ?? "");
const title = computed(() =>
	props.applicantName
		? `Reject ${props.applicantName}`
		: `Reject ${plural(props.names.length, "candidate")}`
);
const emailLabel = computed(() =>
	single.value ? `Reject and email ${firstName.value || "them"}` : "Reject and email them"
);

const saving = ref<"only" | "email" | null>(null);
async function reject(sendEmail: boolean) {
	if (!reason.value) return;
	saving.value = sendEmail ? "email" : "only";
	try {
		const result = await call<RejectResult>(REJECT, {
			names: props.names,
			reason: reason.value,
			send_email: sendEmail ? 1 : 0,
		});
		const notes = [
			sendEmail ? `${plural(result.emailed, "email")} sent` : "",
			result.skipped.length
				? `${plural(result.skipped.length, "candidate")} already rejected`
				: "",
		].filter(Boolean);
		if (result.changed.length || result.skipped.length)
			toast.success(
				`${plural(result.changed.length, "candidate")} rejected`,
				notes.length ? { description: notes.join(" · ") } : undefined
			);
		if (result.failed.length)
			showError(
				result.failed.map((row) => `${row.name}: ${row.error}`).join(" "),
				`Could not reject ${plural(result.failed.length, "candidate")}`
			);
		forgetCandidateLists();
		emit("done", result.changed.length);
		open.value = false;
	} catch (error) {
		showError(error, "Could not reject");
	} finally {
		saving.value = null;
	}
}
</script>

<template>
	<Dialog v-model:open="open" :title="title" size="lg" :dismissible="!saving">
		<Dialog.Description v-if="context" class="-mt-2 mb-3 text-p-base text-ink-gray-6">
			{{ context }}
		</Dialog.Description>
		<DialogBody>
			<div v-if="options.pending" class="flex h-32 items-center justify-center">
				<Spinner class="size-5 text-ink-gray-5" aria-label="Loading the reasons" />
			</div>
			<div v-else class="flex flex-col gap-4">
				<SettingsField label="Reason" description="Only your team sees this" required>
					<LinkCombobox
						v-model="reason"
						:doctype="DocType.REJECTION_REASON"
						:limit="5"
						required
						:actions="false"
						:placeholder="
							options.data?.has_reasons ? 'Pick a reason' : 'No reasons yet'
						"
						aria-label="Reason"
					/>
				</SettingsField>
				<RouterLink
					v-if="!options.data?.has_reasons && canRead(DocType.REJECTION_REASON)"
					:to="{ name: 'RejectionReasons' }"
					class="self-start text-sm text-ink-gray-8 underline"
					@click="open = false"
					>Add reasons in Setup > Rejection Reason</RouterLink
				>

				<div class="flex flex-col gap-2 rounded-4 border border-outline-gray-2 p-3">
					<span class="text-base font-medium text-ink-gray-9"
						>Application update email</span
					>
					<template v-if="!reason">
						<span class="text-sm text-ink-gray-5"
							>Pick a reason to see the email.</span
						>
					</template>
					<div v-else-if="emailLoading" class="flex h-16 items-center justify-center">
						<Spinner class="size-4 text-ink-gray-5" aria-label="Loading the email" />
					</div>
					<template v-else-if="!canEmail">
						<span class="text-sm text-ink-gray-6">
							You cannot email candidates. Reject only leaves the email out.
						</span>
					</template>
					<template v-else-if="emailError">
						<span class="text-sm text-ink-red-7">{{ emailError }}</span>
					</template>
					<template v-else-if="!template">
						<span class="text-sm text-ink-gray-6">
							No email for this reason. Set an email on the reason, or a default
							rejection reason with one in Settings > General.
						</span>
					</template>
					<template v-else-if="single && preview">
						<span class="text-sm text-ink-gray-6">
							To {{ preview.to || "no email address" }} · {{ preview.subject }}
						</span>
						<div class="max-h-56 overflow-y-auto rounded-3 bg-surface-gray-1 p-3">
							<EmailBody :html="preview.message" />
						</div>
						<span class="text-xs text-ink-gray-5">
							The "{{ preview.template }}" template. The reason is not in the email
							unless the template adds it.
						</span>
					</template>
					<span v-else class="text-sm text-ink-gray-6">
						Each candidate gets the "{{ template }}" email. The reason is not in it
						unless the template adds it.
					</span>
				</div>
			</div>
		</DialogBody>

		<template #actions>
			<div class="flex flex-wrap justify-end gap-2">
				<Button label="Cancel" :disabled="Boolean(saving)" @click="open = false" />
				<Button
					label="Reject only"
					:disabled="!reason || Boolean(saving)"
					:loading="saving === 'only'"
					@click="reject(false)"
				/>
				<Button
					class="max-w-full"
					variant="solid"
					theme="red"
					:label="emailLabel"
					:disabled="
						!reason ||
						!template ||
						!canEmail ||
						emailLoading ||
						Boolean(emailError) ||
						Boolean(saving)
					"
					:loading="saving === 'email'"
					@click="reject(true)"
				/>
			</div>
		</template>
	</Dialog>
</template>
