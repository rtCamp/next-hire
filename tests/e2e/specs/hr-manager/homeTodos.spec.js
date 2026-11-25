import {
	homeDescribe,
	todoAddAndTick,
	todoAddFails,
	todoDoubleClick,
	todoLinked,
	todoLong,
	todoTickFails,
} from "../../helpers/homeTodoScenarios";
import { keyboardDialog } from "../../helpers/homeUiScenarios";

const ROLE = "hr-manager";

homeDescribe("HR Manager: Home My ToDos", (home) => {
	todoAddAndTick("H-13, H-14, H-15, H-16, H-17, H-46, H-72", ROLE, {
		home,
		typed: "Tom & Jerry",
		pr: true,
	});
	todoAddAndTick("H-49", ROLE, {
		home,
		typed: "ampersand test: Tom & Jerry <script>x</script>",
	});
	todoLinked("H-47", ROLE, { home });
	todoLong("H-48", ROLE, { home });
	keyboardDialog("H-18", ROLE, { home });
	todoAddFails("H-N01", ROLE, { home });
	todoTickFails("H-N02", ROLE, { home });
	todoDoubleClick("H-N03", ROLE, { home });
});
