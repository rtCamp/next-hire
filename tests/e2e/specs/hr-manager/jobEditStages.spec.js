const { test } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { priorityCase } from "../../helpers/jobEditDataDetails";
import { emptyJobCase, noStagesCase, postingCase } from "../../helpers/jobEditDataPosting";
import {
	addSkillCase,
	closedJobCase,
	formSkillsCase,
	noFailedRequestsCase,
	skillsCardCase,
	useDesignationSkillsCase,
} from "../../helpers/jobEditDataSkills";
import {
	addStageCase,
	keyboardReorderCase,
	overdueCase,
	stageActionsCase,
	stagesTableCase,
	teamEmailCase,
} from "../../helpers/jobEditDataStages";
import { focusStaysCase, planCardsCase, stagePositionCase } from "../../helpers/jobEditDataExtra";

test.describe("HR Manager: Job page, stages and skills", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-09: Stages and time limits match Desk", { tag: "@pr" }, stagesTableCase);

	test("JP-25: Overdue badge on a stage", overdueCase);

	test(
		"JP-133: Hiring team card, stages table and required skills equal Desk",
		{ tag: "@pr" },
		planCardsCase
	);

	test("JP-11: Required skills", skillsCardCase);

	test("JP-12: Posting tab", postingCase);

	test("JP-34: Job with no stages, skills or description", emptyJobCase);

	test("JP-N69: Edit stages: a job cannot be left with no stages", noStagesCase);

	test("JP-134: Closed job: badge, Add candidate off, tiles and days open", closedJobCase);

	test(
		"JP-23: Edit job, Edit stages, Edit skills and the stage dialog",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			await priorityCase({ page, hiring, api });
			await addStageCase({ page, hiring, api });
			await addSkillCase({ page, hiring, api });
		}
	);

	test("JP-113: Reorder a stage with the keyboard", keyboardReorderCase);

	test("JP-115: Stage details: add a team email and save", teamEmailCase);

	test("JP-116: Required skills: remove and add one", formSkillsCase);

	test(
		"JP-125: Edit skills: Use the designation's skills puts them back",
		useDesignationSkillsCase
	);

	test("JP-131: Edit stages: Move up, Duplicate, Remove with Undo and Cancel", stageActionsCase);

	test("JP-N53: Job page: every tab loads with no failed request", noFailedRequestsCase);

	test("JP-N54: Stage dialog says the stage's place in the pipeline", async ({
		page,
		hiring,
		api,
	}) => {
		test.fail(true, "B-NEW-JE1: the stage dialog says Stage 0 of 4 whatever the stage");
		await stagePositionCase({ page, hiring, api });
	});

	test("JP-N55: Edit stages: focus stays on the moved handle (BP-11)", async ({
		page,
		hiring,
		api,
	}) => {
		await focusStaysCase({ page, hiring, api });
	});
});
