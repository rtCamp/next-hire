import { homeDescribe, loadsClean } from "../../helpers/homeScenarios";

homeDescribe("HR Manager: Home", (home) => {
	loadsClean("H-01", "hr-manager", { staff: true, home });
});
