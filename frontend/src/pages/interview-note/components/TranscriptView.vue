<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { Button } from "frappe-ui";
import DebouncedInput from "../../../components/DebouncedInput.vue";
import UserAvatar from "../../../components/UserAvatar.vue";
import type { TranscriptLine } from "../../../data/interviewNotes";
import { useQueryState } from "../../../data/query";
import { BREAK_GAP } from "../utils/transcript";

const props = defineProps<{ lines: TranscriptLine[]; startedOn: string | null }>();

// Lines further apart than this from the same speaker start a new turn.
const TURN_GAP = 60;
// The time a line counts as speech, at most: a line's start is all Meet gives.
const MAX_LINE_SECONDS = 30;

const find = useQueryState("s");
const searchBox = ref<HTMLElement | null>(null);
const searchOpen = ref(Boolean(find.value));
async function openSearch() {
	searchOpen.value = true;
	await nextTick();
	searchBox.value?.querySelector("input")?.focus();
}

function typed(): string {
	return searchBox.value?.querySelector("input")?.value.trim() ?? "";
}

function closeSearch(event: FocusEvent) {
	if ((event.target as HTMLElement).tagName !== "INPUT") return;
	if (!typed() && !searchBox.value?.contains(event.relatedTarget as Node | null))
		searchOpen.value = false;
}

function clearSearch() {
	const input = searchBox.value?.querySelector("input");
	if (input) {
		input.value = "";
		input.dispatchEvent(new Event("input"));
	}
	find.value = "";
	searchOpen.value = false;
}
const speaker = useQueryState("speaker");

type Turn = {
	speaker: string;
	at: number;
	texts: string[];
	/** Minutes of silence before this turn, when it is a break. */
	breakBefore: number | null;
};

const start = computed(() =>
	props.startedOn ? new Date(props.startedOn.replace(" ", "T")) : null
);

function clockAt(seconds: number): string {
	if (!start.value) return "";
	return new Date(start.value.getTime() + seconds * 1000).toLocaleTimeString(undefined, {
		hour: "numeric",
		minute: "2-digit",
	});
}

const speakers = computed(() => {
	const talk = new Map<string, number>();
	props.lines.forEach((line, index) => {
		const next = props.lines[index + 1];
		const seconds = next ? Math.min(next.at - line.at, MAX_LINE_SECONDS) : 10;
		const name = line.speaker || "Unknown speaker";
		talk.set(name, (talk.get(name) ?? 0) + Math.max(seconds, 1));
	});
	const total = [...talk.values()].reduce((sum, value) => sum + value, 0) || 1;
	return [...talk.entries()]
		.map(([name, seconds]) => ({ name, share: Math.round((seconds / total) * 100) }))
		.sort((a, b) => b.share - a.share);
});

const query = computed(() => (find.value || "").trim().toLowerCase());

const turns = computed<Turn[]>(() => {
	const result: Turn[] = [];
	let previous: TranscriptLine | null = null;
	for (const line of props.lines) {
		const name = line.speaker || "Unknown speaker";
		const gap = previous ? line.at - previous.at : 0;
		const last = result[result.length - 1];
		if (last && last.speaker === name && gap <= TURN_GAP) last.texts.push(line.text);
		else
			result.push({
				speaker: name,
				at: line.at,
				texts: [line.text],
				breakBefore: previous && gap > BREAK_GAP ? Math.round(gap / 60) : null,
			});
		previous = line;
	}
	return result.filter(
		(turn) =>
			(!speaker.value || turn.speaker === speaker.value) &&
			(!query.value ||
				turn.speaker.toLowerCase().includes(query.value) ||
				turn.texts.some((text) => text.toLowerCase().includes(query.value)))
	);
});

/** The text in pieces, the found words marked, without HTML. */
function pieces(text: string): { text: string; hit: boolean }[] {
	if (!query.value) return [{ text, hit: false }];
	const result: { text: string; hit: boolean }[] = [];
	const lower = text.toLowerCase();
	let from = 0;
	for (let at = lower.indexOf(query.value); at !== -1; at = lower.indexOf(query.value, from)) {
		if (at > from) result.push({ text: text.slice(from, at), hit: false });
		result.push({ text: text.slice(at, at + query.value.length), hit: true });
		from = at + query.value.length;
	}
	if (from < text.length) result.push({ text: text.slice(from), hit: false });
	return result;
}

function toggleSpeaker(name: string) {
	speaker.value = speaker.value === name ? "" : name;
}
</script>

<template>
	<section class="flex min-w-0 flex-col">
		<div class="sticky top-0 z-20 bg-surface-base">
			<div
				class="flex flex-wrap items-center justify-between gap-2 border-b border-outline-gray-1 px-4 py-3"
			>
				<span class="flex flex-col gap-0.5">
					<h2 class="text-md font-semibold text-ink-gray-9">Transcript</h2>
					<span class="text-xs text-ink-gray-5">
						{{ speakers.length }} {{ speakers.length === 1 ? "speaker" : "speakers" }}
						<template v-if="start">
							· {{ clockAt(0) }} – {{ clockAt(lines[lines.length - 1].at) }}
						</template>
					</span>
				</span>
				<Button
					variant="subtle"
					:icon="searchOpen ? 'lucide-x' : 'lucide-search'"
					:aria-label="searchOpen ? 'Close search' : 'Find in transcript'"
					:tooltip="searchOpen ? 'Close search' : 'Find in transcript'"
					:aria-expanded="searchOpen"
					@mousedown.prevent
					@click="searchOpen ? clearSearch() : openSearch()"
				/>
			</div>

			<div
				class="grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
				:class="searchOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'"
			>
				<div class="overflow-hidden">
					<div
						ref="searchBox"
						class="border-b border-outline-gray-1 px-4 py-2.5"
						@focusout="closeSearch"
					>
						<DebouncedInput
							v-model="find"
							icon
							placeholder="Find in transcript"
							class="w-full"
							:tabindex="searchOpen ? 0 : -1"
						/>
					</div>
				</div>
			</div>

			<div class="flex flex-wrap gap-1.5 border-b border-outline-gray-1 px-4 py-2.5">
				<Button
					v-for="person in speakers"
					:key="person.name"
					size="sm"
					:variant="speaker === person.name ? 'solid' : 'subtle'"
					:aria-pressed="speaker === person.name"
					@click="toggleSpeaker(person.name)"
				>
					<template #prefix>
						<UserAvatar :label="person.name" size="xs" />
					</template>
					{{ person.name }} · {{ person.share }}%
				</Button>
			</div>
		</div>

		<p v-if="!turns.length" class="px-4 py-6 text-sm text-ink-gray-5">
			{{
				query
					? `Nothing matches “${find}”.`
					: speaker
					? `${speaker} did not speak.`
					: "No lines."
			}}
		</p>
		<ol v-else class="flex flex-col px-4 py-3">
			<li
				v-for="(turn, index) in turns"
				:key="index"
				:data-at="turn.at"
				class="flex scroll-mt-32 flex-col"
			>
				<div
					v-if="turn.breakBefore"
					class="my-2 flex items-center gap-2 text-xs text-ink-gray-5"
				>
					<span class="h-px flex-1 bg-surface-gray-3" aria-hidden="true" />
					Resumed at {{ clockAt(turn.at) }} · {{ turn.breakBefore }} min later
					<span class="h-px flex-1 bg-surface-gray-3" aria-hidden="true" />
				</div>
				<div class="grid grid-cols-[4rem_1.75rem_minmax(0,1fr)] gap-x-3">
					<span class="pt-1.5 text-right text-xs tabular-nums text-ink-gray-5">
						{{ clockAt(turn.at) }}
					</span>
					<span class="relative flex justify-center">
						<UserAvatar :label="turn.speaker" size="md" class="relative z-10" />
						<span
							v-if="index < turns.length - 1 && !turns[index + 1].breakBefore"
							class="absolute bottom-0 top-7 w-px bg-surface-gray-3"
							aria-hidden="true"
						/>
					</span>
					<div class="flex min-w-0 flex-col gap-1 pb-4">
						<span class="pt-1 text-sm font-medium text-ink-gray-9">{{
							turn.speaker
						}}</span>
						<p
							v-for="(text, line) in turn.texts"
							:key="line"
							class="text-base text-ink-gray-8"
						>
							<template v-for="(piece, part) in pieces(text)" :key="part">
								<mark
									v-if="piece.hit"
									class="rounded-1 bg-surface-amber-2 text-ink-gray-9"
									>{{ piece.text }}</mark
								><template v-else>{{ piece.text }}</template>
							</template>
						</p>
					</div>
				</div>
			</li>
		</ol>
	</section>
</template>
