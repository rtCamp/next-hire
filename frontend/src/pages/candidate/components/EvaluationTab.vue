<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { Badge, Button, Dropdown, Tooltip, toast } from "frappe-ui";
import UserAvatar from "../../../components/UserAvatar.vue";
import ConfirmSend from "../../../components/ConfirmSend.vue";
import EmptyState from "../../../components/state/EmptyState.vue";
import AvatarRow from "./AvatarRow.vue";
import EmailReadDialog from "./EmailReadDialog.vue";
import FeedbackCard from "./FeedbackCard.vue";
import ReminderLine from "./ReminderLine.vue";
import FormSetupDialog from "../../../components/evaluation/FormSetupDialog.vue";
import { INTERVIEW_UNDECIDED, VERDICTS, type Verdict } from "../../../constants";
import { boot } from "../../../data/boot";
import { copyText } from "../../../data/clipboard";
import { daysAgo, plural, shortDate, siteToday } from "../../../data/format";
import { showError } from "../../../data/notify";
import type { Person } from "../../../data/people";
import type { Feedback, Interview, Interviews } from "../utils/api";
import { evaluateRoute } from "../../../data/candidates";
import { VERDICT_FILLS, isYes, verdictOf } from "../utils/evaluation";
import { useFeedbackReminders } from "../utils/reminders";

const props = defineProps<{
	name: string;
	/** The candidate's name, for the reminder's confirm. */
	candidateName: string;
	interviews: Interviews | null;
	loading: boolean;
	/** The user just submitted an evaluation: show the "feedback is in" note. */
	submitted: boolean;
}>();
const emit = defineEmits<{ evaluate: [interview: string]; dismiss: [] }>();
const router = useRouter();

const SCALE = [
	{ value: 1, label: "Strong no" },
	{ value: 2, label: "No" },
	{ value: 3, label: "Neutral" },
	{ value: 4, label: "Yes" },
	{ value: 5, label: "Strong yes" },
];
// Scores this far apart on one skill count as a disagreement.
const SPREAD = 2;
const LOW_AVERAGE = 3.5;

const rows = computed(() => props.interviews?.interviews ?? []);

// A round whose Interview Type has no evaluation form yet cannot be evaluated. Users who
// may edit Interview Types set it up here, without a seat on its panel.
const emptyForms = computed(() => props.interviews?.empty_forms ?? []);
const settingUp = ref<string | null>(null);
const setupOpen = ref(false);
function setUp(interviewType: string) {
	settingUp.value = interviewType;
	setupOpen.value = true;
}
type FeedbackRow = Feedback & { interview: string | null; verdict: Verdict | null };
const feedback = computed<FeedbackRow[]>(() =>
	rows.value.flatMap((interview) =>
		interview.feedback.map((item) => ({
			...item,
			interview: interview.title,
			verdict: verdictOf(item),
		}))
	)
);

function average(values: number[]): number | null {
	if (!values.length) return null;
	return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

const overall = computed(() =>
	average(
		feedback.value.map((item) => item.rating).filter((value): value is number => value != null)
	)
);
// The overall score as a percent of 5, for the half gauge.
const overallPercent = computed(() =>
	overall.value == null ? null : Math.round((overall.value / 5) * 100)
);

function roundLabel(row: Interview): string {
	return `${row.title || "Interview"}${row.date ? ` · ${shortDate(row.date)}` : ""}`;
}

const rounds = computed(() =>
	rows.value
		.filter(
			(row) =>
				row.ended ||
				(row.date && row.date <= siteToday()) ||
				row.panel.some((member) => member.submitted)
		)
		.map((row) => {
			const open = INTERVIEW_UNDECIDED.includes(row.status);
			const submitted = row.panel.filter((member) => member.submitted);
			const pending = open ? row.panel.filter((member) => !member.submitted) : [];
			return { row, submitted, pending, total: submitted.length + pending.length };
		})
		.filter((round) => round.total)
);
const panel = computed(() => {
	const submitted = rounds.value.flatMap((round) => round.submitted);
	return {
		total: rounds.value.reduce((sum, round) => sum + round.total, 0),
		submitted,
		pending: rounds.value.flatMap((round) => round.pending),
		// Each person once, for the avatars.
		people: [...new Map(submitted.map((member) => [member.user, member])).values()],
	};
});

const feedbackGroups = computed(() =>
	rows.value
		.filter((row) => row.feedback.length)
		.map((row) => ({
			row,
			items: feedback.value.filter((item) =>
				row.feedback.some((own) => own.name === item.name)
			),
		}))
);

const verdicts = computed(() =>
	feedback.value.map((item) => item.verdict).filter((value): value is Verdict => Boolean(value))
);
const recommended = computed(() => {
	const yes = verdicts.value.filter(isYes).length;
	const no = verdicts.value.length - yes;
	if (!verdicts.value.length) return null;
	return {
		label: yes > no ? "Most say hire" : no > yes ? "Most say no hire" : "Split",
		theme: (yes > no ? "green" : no > yes ? "red" : "amber") as "green" | "red" | "amber",
		text: `${yes} of ${verdicts.value.length} would hire, ${no} would not`,
	};
});

type SkillRow = {
	skill: string;
	scores: { person: Person; rating: number }[];
	average: number | null;
	note: string;
	disagree: boolean;
};
const skills = computed<SkillRow[]>(() => {
	const bySkill = new Map<string, { person: Person; rating: number }[]>();
	for (const item of feedback.value) {
		for (const skill of item.skills) {
			if (skill.rating == null) continue;
			bySkill.set(skill.skill, [
				...(bySkill.get(skill.skill) ?? []),
				{ person: item.interviewer, rating: skill.rating },
			]);
		}
	}
	return [...bySkill].map(([skill, scores]) => {
		const ratings = scores.map((score) => score.rating);
		const low = Math.min(...ratings);
		const high = Math.max(...ratings);
		const disagree = high - low >= SPREAD;
		const range = low === high ? `${low}` : `${low} to ${high}`;
		return {
			skill,
			scores,
			average: average(ratings),
			disagree,
			note: `${disagree ? "Disagree" : "Close"} · scores ${range}`,
		};
	});
});

const agreement = computed(() => {
	if (!verdicts.value.length) return null;
	const yes = verdicts.value.filter(isYes).length;
	const split = yes > 0 && yes < verdicts.value.length;
	const apart = skills.value.filter((row) => row.disagree).length;
	return {
		label: split ? "Split" : apart ? "Mostly agree" : "Agree",
		theme: (split ? "amber" : apart ? "blue" : "green") as "amber" | "blue" | "green",
		text: split
			? `The panel is split on hiring${
					apart ? `, and ${plural(apart, "skill")} differ by 2 or more` : ""
			  }`
			: apart
			? `Same verdict, but ${plural(apart, "skill")} differ by 2 or more`
			: "Same verdict, and close scores on every skill",
	};
});

// The recommendation bar: one part per panel member, colored by their verdict.
const breakdown = computed(() => {
	const given = feedback.value.filter((item) => item.verdict);
	const total = given.length + panel.value.pending.length;
	const legend = [...VERDICTS]
		.reverse()
		.map((verdict) => {
			const people = given.filter((item) => item.verdict === verdict);
			return { verdict: verdict as Verdict, people: people.map((item) => item.interviewer) };
		})
		.filter((row) => row.people.length);
	return {
		total,
		parts: [
			...[...given]
				.sort((a, b) => VERDICTS.indexOf(b.verdict!) - VERDICTS.indexOf(a.verdict!))
				.map((item) => ({
					person: item.interviewer,
					verdict: item.verdict as Verdict | null,
				})),
			...panel.value.pending.map((person) => ({ person: person as Person, verdict: null })),
		],
		legend,
	};
});

function inCell(row: SkillRow, cell: number) {
	return row.scores.filter(
		(score) => Math.min(Math.max(Math.round(score.rating), 1), 5) === cell
	);
}

// People who gave feedback, for the legend above the grid.
const reviewers = computed(() => {
	const seen = new Map<string, Person>();
	for (const item of feedback.value) seen.set(item.interviewer.user, item.interviewer);
	return [...seen.values()];
});

// Add evaluation: the user's own interviews they may evaluate now.
const mine = computed(() => rows.value.filter((row) => row.can_evaluate));
const evaluateOptions = computed(() =>
	mine.value.map((row) => ({
		label: `${row.title || "Interview"}${row.date ? ` · ${shortDate(row.date)}` : ""}`,
		onClick: () => emit("evaluate", row.name),
	}))
);

// Waiting on: panel members of ended, undecided interviews without feedback.
const waiting = computed(() =>
	rows.value
		.filter((row) => row.ended && INTERVIEW_UNDECIDED.includes(row.status))
		.flatMap((row) =>
			row.panel
				.filter((member) => !member.submitted)
				.map((member) => ({
					interview: row,
					member,
					late: row.date ? daysAgo(row.date) : 0,
				}))
		)
);
const {
	canRemind,
	remindOpen,
	remindRow,
	readOpen,
	reading,
	remindersOf,
	remindedToday,
	askRemind,
	remind,
	readReminder,
} = useFeedbackReminders(() => props.interviews);
function scorecardLink(interview: string): string {
	return new URL(
		router.resolve(evaluateRoute(props.name, interview)).href,
		window.location.origin
	).href;
}
async function copyScorecardLink(interview: string) {
	const url = scorecardLink(interview);
	if (await copyText(url)) toast.success("Scorecard link copied");
	else showError(`Could not copy. The link is ${url}`, "Could not copy");
}
</script>

<template>
	<div class="flex flex-col gap-6">
		<div class="flex items-center justify-between gap-2">
			<h2 class="text-lg font-medium text-ink-gray-9">Evaluation</h2>
			<Button
				v-if="mine.length === 1"
				variant="solid"
				icon-left="lucide-clipboard-check"
				label="Add evaluation"
				@click="emit('evaluate', mine[0].name)"
			/>
			<Dropdown v-else-if="mine.length > 1" :options="evaluateOptions" align="end">
				<Button
					variant="solid"
					icon-left="lucide-clipboard-check"
					icon-right="lucide-chevron-down"
					label="Add evaluation"
				/>
			</Dropdown>
		</div>

		<div
			v-for="type in emptyForms"
			:key="type"
			class="flex flex-wrap items-center gap-3 rounded-4 border border-outline-amber-2 bg-surface-amber-1 px-3 py-2.5"
			role="status"
		>
			<span
				class="lucide-clipboard-list size-4 shrink-0 text-ink-amber-8"
				aria-hidden="true"
			/>
			<span class="min-w-0 flex-1 text-p-sm text-ink-amber-8">
				<span class="font-medium">{{ type }}</span> has no evaluation form yet, so its
				panel cannot evaluate.
				<template v-if="!interviews?.can_edit_forms"
					>Ask an HR manager to set it up.</template
				>
			</span>
			<Button
				v-if="interviews?.can_edit_forms"
				icon-left="lucide-list-plus"
				label="Set up evaluation form"
				@click="setUp(type)"
			/>
		</div>
		<FormSetupDialog v-model:open="setupOpen" :interview-type="settingUp" />

		<div
			v-if="submitted"
			class="flex items-start gap-3 rounded-4 border border-outline-green-2 bg-surface-green-1 px-3 py-2.5"
			role="status"
		>
			<span
				class="lucide-circle-check mt-0.5 size-4 shrink-0 text-ink-green-7"
				aria-hidden="true"
			/>
			<span class="flex-1 text-p-base text-ink-gray-8">
				Your feedback is in. The scores, the recommendation and the breakdown below now
				include it.
			</span>
			<Button
				variant="ghost"
				icon="lucide-x"
				aria-label="Dismiss"
				@click="emit('dismiss')"
			/>
		</div>

		<div v-if="loading" class="h-28 rounded-4 bg-surface-gray-2 motion-safe:animate-pulse" />
		<p v-else-if="interviews && interviews.interviews === null" class="text-ink-gray-5">
			You cannot see this candidate's interviews.
		</p>
		<div
			v-else-if="!feedback.length && !panel.total"
			class="relative h-28 rounded-4 bg-surface-gray-1"
		>
			<EmptyState
				title="No feedback yet"
				description="Interview feedback shows here once the panel submits it."
			/>
		</div>

		<template v-else>
			<section v-if="waiting.length" class="flex flex-col gap-2">
				<h3 class="text-base font-medium text-ink-gray-9">Waiting on</h3>
				<div
					v-for="row in waiting"
					:key="`${row.interview.name}|${row.member.user}`"
					class="flex flex-wrap items-center gap-3 rounded-4 border border-outline-amber-2 bg-surface-amber-1 px-3 py-2.5"
				>
					<UserAvatar
						:label="row.member.full_name"
						:image="row.member.image ?? undefined"
						size="md"
					/>
					<span class="flex min-w-0 flex-1 flex-col">
						<span class="truncate text-base text-ink-gray-9">{{
							row.member.full_name
						}}</span>
						<span class="truncate text-sm text-ink-gray-6">
							{{
								[
									row.member.designation,
									row.interview.title,
									row.interview.date ? shortDate(row.interview.date) : null,
								]
									.filter(Boolean)
									.join(" · ")
							}}
						</span>
						<ReminderLine
							:reminders="remindersOf(row.interview, row.member)"
							@read="readReminder"
						/>
					</span>
					<Badge
						:theme="row.late > 0 ? 'red' : 'amber'"
						:label="row.late > 0 ? `${plural(row.late, 'day')} late` : 'Due today'"
					/>
					<Button
						v-if="canRemind && row.member.user !== boot.user"
						:icon-left="
							remindedToday(row.interview, row.member)
								? 'lucide-check'
								: 'lucide-bell'
						"
						:disabled="remindedToday(row.interview, row.member)"
						:aria-label="
							remindedToday(row.interview, row.member)
								? `Reminder sent to ${row.member.full_name}`
								: `Send reminder to ${row.member.full_name}`
						"
						@click="askRemind(row.interview, row.member)"
					>
						{{
							remindedToday(row.interview, row.member)
								? "Reminder sent"
								: "Send reminder"
						}}
					</Button>
					<Tooltip text="Copy scorecard link" :hover-delay="300">
						<Button
							variant="subtle"
							icon="lucide-copy"
							aria-label="Copy scorecard link"
							@click="copyScorecardLink(row.interview.name)"
						/>
					</Tooltip>
				</div>
			</section>

			<section
				class="grid grid-cols-[repeat(auto-fit,minmax(11.25rem,1fr))] divide-outline-gray-1 rounded-4 border border-outline-gray-1 max-sm:divide-y sm:divide-x"
			>
				<div class="flex flex-col gap-1 px-4 py-3.5">
					<span class="flex items-center gap-1.5 text-sm text-ink-gray-6">
						<svg viewBox="0 0 24 24" class="size-4 shrink-0" aria-hidden="true">
							<path
								d="M12 2.5l2.94 5.96 6.56.95-4.75 4.63 1.12 6.53L12 17.49l-5.87 3.08 1.12-6.53L2.5 9.41l6.56-.95z"
								class="fill-[var(--surface-amber-5)] stroke-[var(--surface-amber-6)]"
								stroke-width="1"
								stroke-linejoin="round"
							/>
						</svg>
						Overall score
					</span>
					<span class="text-2xl font-semibold tabular-nums text-ink-gray-9">
						{{ overall ?? "—" }}<span class="text-lg text-ink-gray-5">/5</span>
					</span>
					<!-- A half gauge: the gray track, then the score's share of it. -->
					<div class="relative mt-2 w-full max-w-44 self-center">
						<svg
							viewBox="0 0 100 56"
							class="w-full"
							role="img"
							:aria-label="
								overallPercent == null
									? 'No score yet'
									: `Overall score ${overallPercent} percent`
							"
						>
							<path
								d="M 10 50 A 40 40 0 0 1 90 50"
								fill="none"
								stroke-width="12"
								stroke-linecap="round"
								class="stroke-[var(--surface-gray-2)]"
							/>
							<path
								v-if="overallPercent"
								d="M 10 50 A 40 40 0 0 1 90 50"
								fill="none"
								stroke-width="12"
								stroke-linecap="round"
								pathLength="100"
								:stroke-dasharray="`${overallPercent} 100`"
								class="stroke-[var(--surface-cyan-7)]"
							/>
						</svg>
						<span class="absolute inset-x-0 -bottom-1 flex flex-col items-center">
							<span class="text-xl font-semibold tabular-nums text-ink-gray-9">{{
								overallPercent == null ? "—" : `${overallPercent}%`
							}}</span>
							<span class="text-sm text-ink-gray-5">Score</span>
						</span>
					</div>
				</div>
				<div class="flex flex-col gap-1.5 px-4 py-3.5">
					<span class="text-sm text-ink-gray-6">Recommended</span>
					<template v-if="recommended">
						<Badge
							:theme="recommended.theme"
							:label="recommended.label"
							class="self-start"
						/>
						<span class="text-p-sm text-ink-gray-6">{{ recommended.text }}</span>
					</template>
					<span v-else class="text-ink-gray-6">No verdict yet</span>
				</div>
				<div class="flex flex-col gap-1.5 px-4 py-3.5">
					<span class="text-sm text-ink-gray-6">Agreement</span>
					<template v-if="agreement">
						<Badge
							:theme="agreement.theme"
							:label="agreement.label"
							class="self-start"
						/>
						<span class="text-p-sm text-ink-gray-6">{{ agreement.text }}</span>
					</template>
					<span v-else class="text-ink-gray-6">No verdict yet</span>
				</div>
				<div class="flex flex-col gap-1.5 px-4 py-3.5">
					<span class="text-sm text-ink-gray-6">Who gave feedback</span>
					<span class="text-2xl font-semibold tabular-nums text-ink-gray-9">
						{{ panel.submitted.length }} of {{ panel.total }}
					</span>
					<span v-if="!rounds.length" class="text-sm text-ink-gray-5"
						>No feedback due yet</span
					>
					<ul v-else class="flex flex-col gap-1.5">
						<li v-for="round in rounds" :key="round.row.name" class="flex flex-col">
							<span class="flex items-baseline justify-between gap-2 text-sm">
								<span
									class="truncate text-ink-gray-8"
									:title="roundLabel(round.row)"
									>{{ roundLabel(round.row) }}</span
								>
								<span class="shrink-0 tabular-nums text-ink-gray-6"
									>{{ round.submitted.length }} of {{ round.total }}</span
								>
							</span>
							<span
								class="text-p-xs"
								:class="
									round.pending.length ? 'text-ink-amber-8' : 'text-ink-green-7'
								"
							>
								{{
									round.pending.length
										? `Waiting on ${round.pending
												.map((member) => member.full_name)
												.join(", ")}`
										: "All feedback in"
								}}
							</span>
						</li>
					</ul>
					<AvatarRow v-if="panel.people.length" :people="panel.people" />
				</div>
			</section>

			<section v-if="breakdown.parts.length" class="flex flex-col gap-3">
				<h3 class="text-base font-medium text-ink-gray-9">Recommendation breakdown</h3>
				<div
					class="flex h-3 gap-0.5 overflow-hidden rounded-full"
					role="img"
					:aria-label="
						breakdown.legend
							.map((row) => `${row.verdict}: ${row.people.length}`)
							.join(', ')
					"
				>
					<Tooltip
						v-for="(part, index) in breakdown.parts"
						:key="`${part.person.user}-${index}`"
						:text="`${part.person.full_name}: ${part.verdict ?? 'Not answered'}`"
					>
						<span
							class="flex-1"
							:class="
								part.verdict ? VERDICT_FILLS[part.verdict] : 'bg-surface-gray-3'
							"
						/>
					</Tooltip>
				</div>
				<ul class="flex flex-wrap gap-x-6 gap-y-2">
					<li
						v-for="row in breakdown.legend"
						:key="row.verdict"
						class="flex items-center gap-2 text-sm"
					>
						<span
							class="size-2.5 rounded-full"
							:class="VERDICT_FILLS[row.verdict]"
							aria-hidden="true"
						/>
						<span class="text-ink-gray-9">{{ row.verdict }}</span>
						<span class="text-ink-gray-5"
							>{{ row.people.length }} of {{ breakdown.total }} ·
							{{ row.people.map((person) => person.full_name).join(", ") }}</span
						>
					</li>
					<li v-if="panel.pending.length" class="flex items-center gap-2 text-sm">
						<span class="size-2.5 rounded-full bg-surface-gray-3" aria-hidden="true" />
						<span class="text-ink-gray-9">Not answered</span>
						<span class="text-ink-gray-5"
							>{{ panel.pending.length }} of {{ breakdown.total }}</span
						>
					</li>
				</ul>
			</section>

			<section v-if="skills.length" class="flex flex-col gap-3">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<h3 class="text-base font-medium text-ink-gray-9">How each person scored</h3>
					<span class="flex flex-wrap gap-2">
						<span
							v-for="person in reviewers"
							:key="person.user"
							class="flex items-center gap-1.5 text-sm text-ink-gray-7"
						>
							<UserAvatar
								:label="person.full_name"
								:image="person.image ?? undefined"
								size="xs"
							/>
							{{ person.full_name }}
						</span>
					</span>
				</div>
				<div class="overflow-x-auto">
					<table class="w-full min-w-[42.5rem] border-separate border-spacing-y-1.5">
						<thead>
							<tr class="text-left text-xs text-ink-gray-5">
								<th class="font-normal">Skill</th>
								<th
									v-for="cell in SCALE"
									:key="cell.value"
									class="w-16 text-center font-normal"
								>
									<span class="flex flex-col">
										<span class="tabular-nums">{{ cell.value }}</span>
										<span>{{ cell.label }}</span>
									</span>
								</th>
								<th class="w-20 text-right font-normal">Average</th>
							</tr>
						</thead>
						<tbody>
							<tr v-for="row in skills" :key="row.skill">
								<td class="pr-3">
									<span class="flex flex-col">
										<span class="text-base text-ink-gray-9">{{
											row.skill
										}}</span>
										<span
											class="text-xs"
											:class="
												row.disagree
													? 'text-ink-orange-7'
													: 'text-ink-gray-5'
											"
											>{{ row.note }}</span
										>
									</span>
								</td>
								<td
									v-for="cell in SCALE"
									:key="cell.value"
									class="h-9 border-y border-outline-gray-2 bg-surface-gray-1 text-center"
									:class="
										cell.value === 5
											? 'rounded-r-4 border-r'
											: cell.value === 1
											? 'rounded-l-4 border-l'
											: ''
									"
								>
									<span class="isolate inline-flex">
										<Tooltip
											v-for="(score, index) in inCell(row, cell.value)"
											:key="score.person.user"
											:text="`${score.person.full_name}: ${score.rating}`"
										>
											<!-- The hover of the other avatar rows (AvatarStack). -->
											<span
												class="relative flex shrink-0 cursor-pointer rounded-full transition-transform duration-150 ease-out hover:z-10 hover:-translate-y-0.5 hover:scale-110 motion-reduce:transition-none motion-reduce:hover:transform-none"
												:class="index ? '-ml-1.5' : ''"
											>
												<UserAvatar
													:label="score.person.full_name"
													:image="score.person.image ?? undefined"
													size="sm"
													class="ring-2 ring-[var(--surface-gray-1)]"
												/>
											</span>
										</Tooltip>
									</span>
								</td>
								<td class="text-right">
									<span
										class="text-lg font-medium tabular-nums"
										:class="
											row.average != null && row.average < LOW_AVERAGE
												? 'text-ink-orange-7'
												: 'text-ink-gray-9'
										"
										>{{ row.average ?? "—" }}</span
									>
									<span class="block text-xs text-ink-gray-5">out of 5</span>
								</td>
							</tr>
						</tbody>
					</table>
				</div>
			</section>

			<section class="flex flex-col gap-3">
				<h3 class="text-base font-medium text-ink-gray-9">Individual evaluations</h3>
				<div
					v-for="group in feedbackGroups"
					:key="group.row.name"
					class="flex flex-col gap-2"
				>
					<h4 class="text-sm text-ink-gray-6">
						<span class="font-medium text-ink-gray-8">{{
							group.row.title || "Interview"
						}}</span>
						{{ group.row.date ? `· ${shortDate(group.row.date)}` : "" }} ·
						{{ plural(group.items.length, "evaluation") }}
					</h4>
					<FeedbackCard v-for="item in group.items" :key="item.name" :feedback="item" />
				</div>
				<p v-if="!feedback.length" class="text-ink-gray-5">No feedback you can see yet.</p>
			</section>
		</template>

		<ConfirmSend
			v-if="remindRow"
			v-model:open="remindOpen"
			:title="`Remind ${remindRow.member.full_name}?`"
			:message="`This emails the feedback reminder to ${remindRow.member.full_name} about ${candidateName}'s interview. They can get one a day at most.`"
			:send="remind"
		/>
		<EmailReadDialog v-model:open="readOpen" :name="name" :communication="reading" />
	</div>
</template>
