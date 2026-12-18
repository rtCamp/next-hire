import { siteDate } from "../utils/dateUtils";
import { stripTags } from "../utils/stringUtils";

// Data and number helpers for the candidate Interview and Evaluation tests.

// The points of a verdict, as next_hire/constants.py VERDICT_POINTS.
export const POINTS = { "Strong no": 1, No: 2, Yes: 4, "Strong yes": 5 };

const round1 = (value) => Math.round(value * 10) / 10;

/** The score out of 5 of one feedback: the average points of its answers and its recommendation. */
export const evaluationScore = (answers, recommendation) => {
	const points = [...answers.map((row) => row.verdict), recommendation]
		.filter((verdict) => verdict in POINTS)
		.map((verdict) => POINTS[verdict]);
	return points.length
		? round1(points.reduce((sum, value) => sum + value, 0) / points.length)
		: null;
};

/** An Interview Feedback from Desk with the numbers the page shows: `score`, `verdict` and `skills` (skill to points). */
export const readFeedback = async (api, name) => {
	const doc = await api.getDocument("Interview Feedback", name);
	const answers = doc.custom_nh_answers ?? [];
	const skills = {};
	for (const row of doc.skill_assessment ?? []) skills[row.skill] = round1(row.rating * 5);
	return {
		name,
		doc,
		answers,
		verdict: doc.custom_nh_recommendation,
		score: evaluationScore(answers, doc.custom_nh_recommendation),
		skills,
	};
};

/** "10:00:00" to "10:00 AM", as the app shows a time. */
export const clockLabel = (time) => {
	const [hours, minutes] = time.split(":").map(Number);
	const suffix = hours >= 12 ? "PM" : "AM";
	return `${hours % 12 || 12}:${String(minutes).padStart(2, "0")} ${suffix}`;
};

export const timeRangeLabel = (from, to) => `${clockLabel(from)} – ${clockLabel(to)}`;

/** "2026-11-16" to "Nov 16" and to "Mon". */
export const shortDateLabel = (iso) => {
	const [year, month, day] = iso.split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
};
export const weekdayLabel = (iso) => {
	const [year, month, day] = iso.split("-").map(Number);
	return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
		weekday: "short",
		timeZone: "UTC",
	});
};

/** The message of a refused call, in both of Frappe's error shapes, without HTML. */
export const refusalText = ({ body }) => {
	const error = body?.errors?.[0];
	let message = error?.message;
	if (!message) {
		try {
			message = JSON.parse(JSON.parse(body._server_messages)[0]).message;
		} catch {
			message = String(body?.exception ?? JSON.stringify(body));
		}
	}
	return stripTags(message);
};

/**
 * A job, a candidate in the job's Interview stage and its dated interview with a panel and the
 * feedback of some panel members. `feedback` is a list of `{ as, verdict, comment, skillVerdicts }`.
 * `day` is -1 (yesterday) so the interview has ended and may be evaluated.
 */
export const panelCase = async (
	hiring,
	{
		panel = ["interviewer", "interviewer2"],
		feedback = [],
		day = -1,
		hour = 10,
		hiringManagers,
	} = {}
) => {
	const masters = await hiring.masters();
	const job = await hiring.createJob({ hiringManagers });
	const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
	const interview = await hiring.createInterview({ applicant, panel, day, hour });
	const feedbacks = [];
	for (const item of feedback)
		feedbacks.push(await hiring.submitFeedback({ interview, ...item }));
	return { masters, job, applicant, interview, feedbacks };
};

/** The round number of an interview as the page shows it: the place of its type's stage in the job. */
export const roundOf = async (api, job, interviewType) => {
	const doc = await api.getDocument("Job Opening", job.name);
	const stages = doc.custom_nh_stages ?? [];
	const index = stages.findIndex((row) => row.interview_type === interviewType);
	return { number: index + 1, stage: stages[index]?.stage };
};

/** Today in the site's time zone and a day offset, for the Interview date checks. */
export const dayOf = async (api, offset = 0) => siteDate(await api.getSiteTimeZone(), offset);

/**
 * Tracks the Interview Feedback a test made through the page, oldest first, so the cleanup deletes
 * the newest (the amended one) first. Call it right after the page saved the feedback.
 */
export const trackFeedback = async (seed, api, interview, role = "hr-manager") => {
	const rows = await api
		.as(role)
		.getDocList("Interview Feedback", [["interview", "=", interview]], {
			fields: ["name", "creation"],
			orderBy: "creation asc",
		});
	for (const row of rows) seed.track("Interview Feedback", row.name, role, row.creation);
	return rows;
};
