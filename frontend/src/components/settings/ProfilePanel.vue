<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, FileUploader, Spinner, TextInput, toast } from "frappe-ui";
import UserAvatar from "../UserAvatar.vue";
import SettingsField from "./SettingsField.vue";
import SettingsFooter from "./SettingsFooter.vue";
import SettingsPage from "./SettingsPage.vue";
import { boot, setFullName } from "../../data/boot";
import { refreshAll, useCachedCall } from "../../data/call";
import { showError } from "../../data/notify";
import { saveSetting } from "../../data/settings";

type Profile = {
	email: string;
	full_name: string;
	first_name: string | null;
	last_name: string | null;
	mobile_no: string | null;
	user_image: string | null;
	designation: string | null;
	company: string | null;
	role: string | null;
};
type Form = { first_name: string; last_name: string; mobile_no: string };

const profile = useCachedCall<Profile>("next_hire.api.account.get_profile", () => ({}));

const form = ref<Form>({ first_name: "", last_name: "", mobile_no: "" });
function fromProfile(data: Profile): Form {
	return {
		first_name: data.first_name ?? "",
		last_name: data.last_name ?? "",
		mobile_no: data.mobile_no ?? "",
	};
}
watch(
	() => profile.data,
	(data) => data && (form.value = fromProfile(data)),
	{ immediate: true }
);

const changed = computed(
	() =>
		Boolean(profile.data) &&
		JSON.stringify(form.value) !== JSON.stringify(fromProfile(profile.data!))
);
const ready = computed(() => Boolean(form.value.first_name.trim()));

const subtitle = computed(() =>
	[profile.data?.designation, profile.data?.company, profile.data?.role]
		.filter(Boolean)
		.join(" · ")
);

const savingPhoto = ref(false);
async function setPhoto(url: string | null) {
	savingPhoto.value = true;
	try {
		await call("frappe.client.set_value", {
			doctype: "User",
			name: boot.user,
			fieldname: "user_image",
			value: url,
		});
		toast.success(url ? "Photo changed" : "Photo removed");
		profile.reload();
		refreshAll();
	} catch (error) {
		showError(error, "Could not save the photo");
	} finally {
		savingPhoto.value = false;
	}
}
function isImage(file: File): string | undefined {
	return file.type.startsWith("image/") ? undefined : "Pick an image file";
}
function uploaded(file: { file_url?: string }) {
	if (file.file_url) setPhoto(file.file_url);
}

const saving = ref(false);
const error = ref<string | null>(null);
watch(form, () => (error.value = null), { deep: true });
async function save() {
	saving.value = true;
	try {
		const ok = await saveSetting(
			"next_hire.api.account.save_profile",
			{
				values: {
					first_name: form.value.first_name.trim(),
					last_name: form.value.last_name.trim() || null,
					mobile_no: form.value.mobile_no.trim() || null,
				},
			},
			"Saved",
			(message) => (error.value = message)
		);
		if (!ok) return;
		await profile.reload();
		if (profile.data) setFullName(profile.data.full_name);
	} finally {
		saving.value = false;
	}
}
</script>

<template>
	<SettingsPage title="Profile" description="How you show to your team in Next Hire.">
		<div v-if="profile.pending" class="flex justify-center py-16">
			<Spinner class="size-5 text-ink-gray-5" aria-label="Loading your profile" />
		</div>
		<p v-else-if="profile.error" class="py-6 text-base text-ink-red-7">
			{{ profile.error.message }}
		</p>
		<template v-else-if="profile.data">
			<div class="flex flex-wrap items-center gap-4 border-b border-outline-gray-1 py-5">
				<UserAvatar
					:label="profile.data.full_name"
					:seed="profile.data.email"
					:image="profile.data.user_image ?? undefined"
					size="3xl"
					class="size-14"
				/>
				<div class="flex min-w-0 flex-1 flex-col text-wrap gap-0.5">
					<span class="truncate text-base font-medium text-ink-gray-9">{{
						profile.data.full_name
					}}</span>
					<span v-if="subtitle" class="flex text-sm text-ink-gray-5">{{
						subtitle
					}}</span>
				</div>
				<div class="flex items-center gap-2">
					<FileUploader
						:validate-file="isImage"
						:upload-args="{ doctype: 'User', docname: boot.user, private: false }"
						@success="uploaded"
						@failure="(error: unknown) => showError(error, 'Could not upload the photo')"
					>
						<template #default="{ uploading, openFileSelector }">
							<Button
								icon-left="lucide-upload"
								:label="profile.data.user_image ? 'Change photo' : 'Upload photo'"
								:loading="uploading || savingPhoto"
								@click="openFileSelector"
							/>
						</template>
					</FileUploader>
					<Button
						v-if="profile.data.user_image"
						variant="ghost"
						label="Remove"
						:disabled="savingPhoto"
						@click="setPhoto(null)"
					/>
				</div>
			</div>
			<div class="grid grid-cols-1 gap-x-4 gap-y-3 py-5 sm:grid-cols-2">
				<SettingsField label="First name" required>
					<TextInput v-model="form.first_name" autocomplete="given-name" />
				</SettingsField>
				<SettingsField label="Last name">
					<TextInput v-model="form.last_name" autocomplete="family-name" />
				</SettingsField>
				<SettingsField label="Phone">
					<TextInput v-model="form.mobile_no" type="tel" autocomplete="tel" />
				</SettingsField>
				<SettingsField label="Email">
					<TextInput :model-value="profile.data.email" disabled />
				</SettingsField>
			</div>
		</template>
	</SettingsPage>
	<SettingsFooter
		editable
		:changed="changed"
		:ready="ready"
		:saving="saving"
		:error="error"
		@cancel="profile.data && (form = fromProfile(profile.data))"
		@save="save"
	/>
</template>
