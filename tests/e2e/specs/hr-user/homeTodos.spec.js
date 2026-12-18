import {
	homeDescribe,
	todoAddAndTick,
	todoDialogFlow,
	todoEditAndDone,
	todoLinked,
	todoLong,
} from "../../helpers/homeTodoScenarios";
import { keyboardDialog } from "../../helpers/homeUiScenarios";

const ROLE = "hr-user";

homeDescribe("HR User: Home My ToDos", (home) => {
	todoAddAndTick("H-76", ROLE, { home, typed: "HRU todo" });
	todoAddAndTick("H-68", ROLE, { home, typed: "HR User todo: Tom & Jerry" });
	todoAddAndTick("H-77", ROLE, { home, typed: 'HRU todo <b>x</b> & "q" 日本' });
	todoDialogFlow("H-78", ROLE, { home });
	todoEditAndDone("H-100", ROLE, { home });
	todoLinked("H-105", ROLE, { home });
	todoLong("H-N26", ROLE, { home });
	keyboardDialog("H-80", ROLE, { home });
});
