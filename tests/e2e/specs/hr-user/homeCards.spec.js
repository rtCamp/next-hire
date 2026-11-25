import {
	applicantsEqualDesk,
	cardsEqualDesk,
	evaluationsEqualDesk,
	homeDescribe,
	monthArrows,
	offersEqualDesk,
	pendingEqualDesk,
	scheduleEqualDesk,
	tilesEqualDesk,
	todosEqualDesk,
} from "../../helpers/homeScenarios";

const ROLE = "hr-user";

homeDescribe("HR User: Home numbers equal Desk", (home) => {
	tilesEqualDesk("H-51, H-65, H-97, H-110", ROLE, { home });
	cardsEqualDesk("H-66", ROLE, { home });
	evaluationsEqualDesk("H-69", ROLE, { home });
	scheduleEqualDesk("H-N20", ROLE, { home });
	applicantsEqualDesk("H-N21", ROLE, { home });
	todosEqualDesk("H-N22", ROLE, { home });
	offersEqualDesk("H-N23", ROLE, { home });
	pendingEqualDesk("H-N24", ROLE, { home });
	monthArrows("H-N25", ROLE, { home });
});
