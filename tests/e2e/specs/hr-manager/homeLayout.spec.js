import { darkMode, keyboardWalk, layoutFits } from "../../helpers/homeUiScenarios";
import { homeDescribe } from "../../helpers/homeScenarios";

const ROLE = "hr-manager";
// The controls of Home in reading order, as Tab reaches them.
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

homeDescribe("HR Manager: Home keyboard, layout and theme", (home) => {
	keyboardWalk("H-24", ROLE, { home, landmarks: LANDMARKS, presses: 160 });
	layoutFits("H-25, H-50, H-81", ROLE, { staff: true, home });
	darkMode("H-91", ROLE, { home, jobPath: (job) => `/jobs/${job.name}` });
});
