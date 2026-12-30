import { call } from "frappe-ui";
import {
  InterviewStatus,
  VERDICT_POINTS,
  VERDICTS,
  type Verdict,
} from "../../../constants";
import type { Feedback } from "./api";
import { type Answer, type EvaluationForm } from "../../../data/evaluationForm";

// The form editor's part lives in `data/evaluationForm.ts`, shared with the Setup page.
export {
  EVALUATION_API,
  countLabel,
  formItems,
  panelMinutes,
  type Answer,
  type EvaluationForm,
  type FormQuestion,
  type FormSkill,
  type LibraryQuestion,
  type LibrarySkill,
} from "../../../data/evaluationForm";

/** What the Evaluate modal loads for one interview (`get_evaluation`). */
export type Evaluation = {
  interview: {
    name: string;
    interview_type: string;
    round: string | null;
    applicant: string;
    applicant_name: string;
    job_title: string | null;
    date: string | null;
    status: string;
  };
  form: EvaluationForm;
  /** The user's submitted evaluation, to edit it. */
  mine: {
    name: string;
    recommendation: Verdict | null;
    comment: string;
    answers: {
      question: string | null;
      skill: string;
      verdict: Verdict;
      note: string | null;
    }[];
    score: number | null;
  } | null;
  /** Why the user cannot submit, or null. */
  blocker: string | null;
  /** The interview has notes the user may see and AI is set up: Comments offers a draft. */
  can_draft: boolean;
};

/** Badge colors of the verdicts. */
export const VERDICT_THEMES: Record<Verdict, "red" | "amber" | "green"> = {
  "Strong no": "red",
  No: "amber",
  Yes: "green",
  "Strong yes": "green",
};

/** Fills of the verdicts in the recommendation bar, worst to best. */
export const VERDICT_FILLS: Record<Verdict, string> = {
  "Strong no": "bg-surface-red-7",
  No: "bg-surface-orange-6",
  Yes: "bg-surface-green-6",
  "Strong yes": "bg-surface-green-7",
};

/** The verdict pickers' options, worst to best. */
export const VERDICT_OPTIONS = VERDICTS.map((verdict) => ({
  label: verdict,
  value: verdict,
}));

export function isVerdict(value: unknown): value is Verdict {
  return VERDICTS.includes(value as Verdict);
}

/**
 * A feedback's verdict: the form's recommendation, else the stock result of feedback
 * given in Desk (Cleared as Yes, Rejected as No).
 */
export function verdictOf(
  feedback: Pick<Feedback, "recommendation" | "result">
): Verdict | null {
  if (feedback.recommendation) return feedback.recommendation;
  if (feedback.result === InterviewStatus.CLEARED) return "Yes";
  if (feedback.result === InterviewStatus.REJECTED) return "No";
  return null;
}

export function isYes(verdict: Verdict): boolean {
  return VERDICT_POINTS[verdict] > 3;
}

/** The score out of 5: the average points of the answers and the recommendation. */
export function evaluationScore(
  answers: { verdict: Verdict | null }[],
  recommendation: Verdict | null
): number | null {
  const points = [...answers.map((row) => row.verdict), recommendation]
    .filter(isVerdict)
    .map((verdict) => VERDICT_POINTS[verdict]);
  if (!points.length) return null;
  return (
    Math.round(
      (points.reduce((sum, value) => sum + value, 0) / points.length) * 10
    ) / 10
  );
}

/**
 * "All say yes", "1 yes, 1 no, 1 pending": the panel's verdicts on one interview.
 * Null before anyone answered and with no one pending.
 */
export function verdictSummary(
  verdicts: (Verdict | null)[],
  pending: number
): string | null {
  const yes = verdicts.filter((verdict) => verdict && isYes(verdict)).length;
  const no = verdicts.filter((verdict) => verdict && !isYes(verdict)).length;
  if (!yes && !no) return pending ? `${pending} pending` : null;
  if (!pending && !no) return "All say yes";
  if (!pending && !yes) return "All say no";
  return [
    yes && `${yes} yes`,
    no && `${no} no`,
    pending && `${pending} pending`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** The tone of a verdict summary: green when all said yes, red when all said no. */
export function summaryTone(
  verdicts: (Verdict | null)[]
): "green" | "red" | "amber" | "gray" {
  const given = verdicts.filter(isVerdict);
  if (!given.length) return "gray";
  if (given.every(isYes)) return "green";
  if (!given.some(isYes)) return "red";
  return "amber";
}

/** Email the panel member the HRMS feedback reminder (`home.remind_feedback`). */
export function remindFeedback(
  interview: string,
  interviewer: string
): Promise<{ email: string | null }> {
  return call("next_hire.api.home.remind_feedback", { interview, interviewer });
}

/** A question the panelist marked as asked but has not rated yet. */
export function answerPending(answer: Answer): boolean {
  return answer.asked && !answer.verdict;
}

/** The questions the panelist asked and rated: the ones that count. */
export function ratedAnswers(answers: Answer[]): Answer[] {
  return answers.filter((answer) => answer.asked && answer.verdict);
}
