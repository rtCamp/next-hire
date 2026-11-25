import {
	cardsEqualDesk,
	evaluationsEqualDesk,
	failedRequest,
	homeDescribe,
	loadsClean,
	monthArrows,
	scheduleEqualDesk,
	tilesEqualDesk,
	todosEqualDesk,
} from "../../helpers/homeScenarios";
import { noReminders } from "../../helpers/homeActionScenarios";
import {
	avatarTooltip,
	cardsLeftOut,
	darkPages,
	homeLinks,
	ownDataOnly,
	requestsAndPalette,
	rowOpensCalendar,
} from "../../helpers/homePanelScenarios";
import { todoAddAndDelete, todoAddAndTick } from "../../helpers/homeTodoScenarios";
import { keyboardDialog, keyboardWalk, layoutFits } from "../../helpers/homeUiScenarios";

const ROLE = "interviewer";
const LANDMARKS = [
	"Search",
	"Notifications",
	"Previous month",
	"Next month",
	"Open calendar",
	"Add",
];

homeDescribe("Interviewer: Home shows only their own work", (home) => {
	loadsClean("H-115", ROLE, { staff: false, home });
	cardsEqualDesk("H-108, H-111", ROLE, { home, pr: true });
	ownDataOnly("H-88", ROLE, { home, pr: true });
	cardsLeftOut("H-89", ROLE, { home });
	requestsAndPalette("H-90", ROLE, { home });
	scheduleEqualDesk("H-92", ROLE, { home });
	evaluationsEqualDesk("H-93", ROLE, { home });
	noReminders("H-94", ROLE, { home });
	todoAddAndDelete("H-95", ROLE, { home });
	homeLinks("H-96", ROLE, { home });
	darkPages("H-99", ROLE, { home });
	rowOpensCalendar("H-102", ROLE, { home });
	avatarTooltip("H-103", ROLE, { home });
	keyboardWalk("H-104", ROLE, { home, landmarks: LANDMARKS, presses: 130 });
	tilesEqualDesk("H-N10", ROLE, { home });
	todosEqualDesk("H-N11", ROLE, { home });
	monthArrows("H-N12", ROLE, { home });
	failedRequest("H-N13", ROLE, { home });
	todoAddAndTick("H-N14", ROLE, { home, typed: "Tom & Jerry" });
	keyboardDialog("H-N15", ROLE, { home });
	layoutFits("H-N16", ROLE, { staff: false, home });
});
