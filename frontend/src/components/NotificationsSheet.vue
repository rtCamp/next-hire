<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRouter } from "vue-router";
import { Button, TabButtons } from "frappe-ui";
import UserAvatar from "./UserAvatar.vue";
import NotificationJourney from "./NotificationJourney.vue";
import EmptyState from "./state/EmptyState.vue";
import SkeletonList from "./skeleton/SkeletonList.vue";
import { APP_ROUTE } from "../constants";
import { deskUrl } from "../data/desk";
import { daysAgo, relativeTime, shortDate } from "../data/format";
import { useCachedCall } from "../data/call";
import { showError } from "../data/notify";
import {
	GET_NOTIFICATIONS,
	markRead,
	reopened,
	unreadCount,
	type AppNotification,
	type NotificationTab,
	type Notifications,
} from "../data/notifications";

const props = defineProps<{
	/** Where the sheet starts: the sidebar's right edge, in px. */
	left: number;
}>();
const open = defineModel<boolean>("open", { required: true });
const router = useRouter();

const PAGE = 20;
const MAX = 50;
const tab = ref<NotificationTab>("all");
const limit = ref(PAGE);
const tabs = [
	{ label: "All", value: "all" },
	{ label: "Unread", value: "unread" },
	{ label: "Mentions", value: "mention" },
];
const list = useCachedCall<Notifications>(
	GET_NOTIFICATIONS,
	() => ({ tab: tab.value, limit: limit.value }),
	() => open.value
);
watch(tab, () => (limit.value = PAGE));

// A modal sheet: Escape closes it wherever the focus is, Tab stays inside it, and closing
// gives the focus back to what opened it (the sidebar's Notifications).
const sheet = ref<HTMLElement | null>(null);
let opener: HTMLElement | null = null;
const FOCUSABLE = 'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])';

function onKeydown(event: KeyboardEvent) {
	if (event.key === "Escape") {
		event.preventDefault();
		open.value = false;
		return;
	}
	if (event.key !== "Tab" || !sheet.value) return;
	const items = Array.from(sheet.value.querySelectorAll<HTMLElement>(FOCUSABLE));
	const first = items[0];
	const last = items.at(-1);
	const inside = sheet.value.contains(document.activeElement);
	if (
		event.shiftKey &&
		(!inside || document.activeElement === first || document.activeElement === sheet.value)
	) {
		event.preventDefault();
		last?.focus();
	} else if (!event.shiftKey && (!inside || document.activeElement === last)) {
		event.preventDefault();
		first?.focus();
	}
}

watch(open, async (isOpen) => {
	if (!isOpen) {
		document.removeEventListener("keydown", onKeydown);
		opener?.focus();
		opener = null;
		return;
	}
	opener = document.activeElement as HTMLElement | null;
	document.addEventListener("keydown", onKeydown);
	void list.reload();
	await nextTick();
	sheet.value?.focus();
});
onBeforeUnmount(() => document.removeEventListener("keydown", onKeydown));
watch(
	() => list.data?.unread,
	(count) => count != null && (unreadCount.value = count)
);

const ICONS: Record<string, string> = {
	Mention: "lucide-at-sign",
	Assignment: "lucide-user-plus",
	Share: "lucide-share-2",
	Alert: "lucide-bell",
	"Energy Point": "lucide-star",
};

function dayLabel(value: string): string {
	const days = daysAgo(value);
	if (days === 0) return "Today";
	if (days === 1) return "Yesterday";
	return shortDate(value);
}

const groups = computed(() => {
	const groups: { label: string; items: AppNotification[] }[] = [];
	for (const item of list.data?.items ?? []) {
		const label = dayLabel(item.on);
		const last = groups.at(-1);
		if (last?.label === label) last.items.push(item);
		else groups.push({ label, items: [item] });
	}
	return groups;
});

function person(item: AppNotification) {
	return item.by ? list.data?.people[item.by] : undefined;
}

const busy = ref<string | null>(null);
async function setRead(names: string[] | undefined, read: boolean, key: string) {
	busy.value = key;
	try {
		await markRead(names, read);
		await list.reload();
	} catch (error) {
		showError(error, read ? "Could not mark as read" : "Could not mark as unread");
	} finally {
		busy.value = null;
	}
}

async function openItem(item: AppNotification) {
	if (!item.read) {
		markRead([item.name]).catch((error) => showError(error, "Could not mark as read"));
	}
	if (item.path?.startsWith(`${APP_ROUTE}/`)) {
		open.value = false;
		const target = item.path.slice(APP_ROUTE.length);
		if (router.resolve(target).fullPath === router.currentRoute.value.fullPath)
			reopened.value++;
		else await router.push(target);
	} else if (item.doctype && item.docname) {
		window.open(deskUrl(item.doctype, item.docname), "_blank", "noopener");
	}
}
</script>

<template>
	<Teleport to="body">
		<template v-if="open">
			<div
				class="fixed inset-0 z-40 bg-black-overlay-200 dark:bg-black-overlay-700"
				:style="{ left: `${props.left}px` }"
				aria-hidden="true"
				@click="open = false"
			/>
			<aside
				ref="sheet"
				role="dialog"
				aria-label="Notifications"
				aria-modal="true"
				tabindex="-1"
				class="fixed bottom-0 top-0 z-40 flex w-[30rem] flex-col border-e border-outline-gray-1 bg-surface-base shadow-2xl outline-none"
				:style="{ left: `${props.left}px`, maxWidth: `calc(100vw - ${props.left}px)` }"
			>
				<div class="flex items-center gap-2 px-5 pb-2.5 pt-3.5">
					<h2 class="text-lg font-semibold text-ink-gray-9">Notifications</h2>
					<span v-if="unreadCount" class="text-sm text-ink-gray-5"
						>{{ unreadCount }} unread</span
					>
					<span class="flex-1" />
					<Button
						v-if="unreadCount"
						variant="ghost"
						icon-left="lucide-check"
						label="Mark all as read"
						:loading="busy === 'all'"
						@click="setRead(undefined, true, 'all')"
					/>
					<Button
						variant="ghost"
						icon="lucide-x"
						aria-label="Close notifications"
						@click="open = false"
					/>
				</div>
				<div class="border-b border-outline-gray-1 px-4 pb-2.5">
					<TabButtons v-model="tab" :options="tabs" />
				</div>

				<div class="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-1">
					<div v-if="list.pending" class="p-3">
						<SkeletonList lead="avatar" />
					</div>
					<div v-else-if="list.error" class="relative h-40">
						<EmptyState
							title="Could not load notifications"
							:description="list.error.message"
						/>
					</div>
					<div v-else-if="!groups.length" class="relative h-40">
						<EmptyState
							:title="
								tab === 'unread'
									? 'You’re all caught up'
									: tab === 'mention'
									? 'No mentions'
									: 'No notifications yet'
							"
							:description="
								tab === 'mention'
									? 'When someone @mentions you on a candidate, it shows here.'
									: 'When someone @mentions you on a candidate, it shows here.'
							"
						/>
					</div>
					<div
						v-else
						class="transition-opacity"
						:class="list.refreshing ? 'opacity-50' : ''"
					>
						<section v-for="group in groups" :key="group.label">
							<h3 class="px-3 pb-1 pt-3 text-sm font-medium text-ink-gray-5">
								{{ group.label }}
							</h3>
							<div
								v-for="item in group.items"
								:key="item.name"
								class="group relative flex gap-3 rounded p-3"
								:class="
									item.read
										? 'hover:bg-surface-gray-1'
										: 'bg-surface-gray-1 hover:bg-surface-gray-2'
								"
							>
								<UserAvatar
									v-if="person(item)"
									:label="person(item)?.full_name"
									:seed="item.by"
									:image="person(item)?.image"
									size="lg"
								/>
								<span
									v-else
									class="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-gray-2 text-ink-gray-6"
									aria-hidden="true"
								>
									<span
										:class="ICONS[item.type] ?? 'lucide-bell'"
										class="size-4"
									/>
								</span>
								<div class="flex min-w-0 flex-1 flex-col gap-1.5">
									<div class="flex items-start gap-2">
										<button
											type="button"
											class="min-w-0 flex-1 text-left text-base text-ink-gray-7 outline-none after:absolute after:inset-0 after:rounded after:content-[''] hover:text-ink-gray-9 focus-visible:after:ring-2 focus-visible:after:ring-outline-gray-3"
											@click="openItem(item)"
										>
											<template v-if="item.type === 'Mention'">
												<span class="font-medium text-ink-gray-9">{{
													person(item)?.full_name ?? item.by
												}}</span>
												{{
													item.reply ? "replied on" : "mentioned you on"
												}}
												<span class="font-medium text-ink-gray-9">{{
													item.title
												}}</span>
											</template>
											<template v-else>{{ item.text }}</template>
										</button>
										<span class="shrink-0 pt-0.5 text-xs text-ink-gray-5">{{
											relativeTime(item.on)
										}}</span>
										<Button
											variant="ghost"
											size="sm"
											:icon="item.read ? 'lucide-mail' : 'lucide-mail-open'"
											:aria-label="
												item.read ? 'Mark as unread' : 'Mark as read'
											"
											:tooltip="
												item.read ? 'Mark as unread' : 'Mark as read'
											"
											:loading="busy === item.name"
											class="relative z-10 -my-1 shrink-0 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
											@click="setRead([item.name], !item.read, item.name)"
										/>
										<span
											v-if="!item.read"
											class="mt-1.5 size-2 shrink-0 rounded-full bg-surface-blue-6"
											aria-label="Unread"
										/>
									</div>
									<span
										v-if="item.subtitle"
										class="-mt-1 truncate text-sm text-ink-gray-5"
										>{{ item.subtitle }}</span
									>
									<p
										v-if="item.quote"
										class="rounded bg-surface-gray-2 px-2.5 py-2 text-p-sm text-ink-gray-8"
									>
										{{ item.quote }}
									</p>
									<NotificationJourney
										v-if="item.journey?.length"
										:journey="item.journey"
									/>
								</div>
							</div>
						</section>
						<div v-if="list.data?.has_more" class="flex justify-center pt-2">
							<Button
								v-if="limit < MAX"
								variant="ghost"
								label="Show older"
								:loading="list.fetching"
								@click="limit = Math.min(limit + PAGE, MAX)"
							/>
							<span v-else class="text-sm text-ink-gray-5"
								>Showing the latest {{ MAX }}.</span
							>
						</div>
					</div>
				</div>
			</aside>
		</template>
	</Teleport>
</template>
