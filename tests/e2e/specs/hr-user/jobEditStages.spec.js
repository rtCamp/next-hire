const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { emptyJobCase } from "../../helpers/jobEditDataPosting";
import {
	addSkillCase,
	closedJobCase,
	noFailedRequestsCase,
	planValuesCase,
	removeSkillCase,
	useDesignationSkillsCase,
} from "../../helpers/jobEditDataSkills";
import {
	addStageCase,
	overdueCase,
	removeWithCandidateCase,
	reorderCase,
	stageActionsCase,
	stageDialogCase,
} from "../../helpers/jobEditDataStages";

test.describe("HR User: Job page, stages and skills", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-39: Stage dialog: change a time limit", stageDialogCase);

	test("JP-40: Edit stages: reorder, save, and removing a stage with a candidate", async ({
		page,
		hiring,
		api,
	}) => {
		await reorderCase({ page, hiring, api });
		await removeWithCandidateCase({ page, hiring, api });
	});

	test("JP-41: Edit skills: remove a skill", removeSkillCase);

	test(
		"JP-50: Edit stages: Duplicate, Move, Edit details, Remove with Undo and Add stage",
		stageActionsCase
	);

	test("JP-93: Edit stages: add a stage with a time limit", addStageCase);

	test("JP-81: Edit skills: Add a skill, Use the designation's skills, Save", async ({
		page,
		hiring,
		api,
	}) => {
		await useDesignationSkillsCase({ page, hiring, api });
		await addSkillCase({ page, hiring, api });
	});

	test("JP-63: Hiring plan tab: dates, role and budget (HR User)", planValuesCase);

	test("JP-65: Closed job, job with no candidates, job with no stages, skills or description (HR User)", async ({
		page,
		hiring,
		api,
	}) => {
		await closedJobCase({ page, hiring, api });
		await emptyJobCase({ page, hiring, api });
	});

	test("JP-80: Overdue badge on a stage (HR User)", overdueCase);

	test("JP-124: HR User: the Job page stage counts load", noFailedRequestsCase);
});
