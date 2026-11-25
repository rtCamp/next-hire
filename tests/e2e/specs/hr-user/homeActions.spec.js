import {
	emptyCards,
	outOfOffice,
	reminderDialogs,
	timeOffBalances,
} from "../../helpers/homeActionScenarios";
import { failedRequest, homeDescribe, loadsClean } from "../../helpers/homeScenarios";
import { keyboardWalk, layoutFits } from "../../helpers/homeUiScenarios";

const ROLE = "hr-user";
const LANDMARKS = [
	"Search",
	"Notifications",
	"Previous month",
	"Next month",
	"Open calendar",
	"Add new",
	"View all →",
	"Add",
];

homeDescribe("HR User: Home Nudge, Remind, out of office, time off and layout", (home) => {
	loadsClean("H-73", ROLE, { staff: true, home });
	failedRequest("H-79", ROLE, { home });
	reminderDialogs("H-67", ROLE, { home });
	outOfOffice("H-83, H-106", ROLE, { home, panelist: "interviewer3" });
	timeOffBalances("H-82", ROLE, { home });
	emptyCards("H-N27", ROLE, { home, staff: true });
	layoutFits("H-50, H-81", ROLE, { staff: true, home });
	keyboardWalk("H-N28", ROLE, { home, landmarks: LANDMARKS, presses: 160 });
});
