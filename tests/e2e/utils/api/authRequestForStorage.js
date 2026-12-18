import { stripTags } from "../stringUtils";

/** What Frappe said about a failed request, so an error shows its message and not only the status. */
export const failureDetail = async (res) => {
	const body = await res.text().catch(() => "");
	let detail;
	try {
		const json = JSON.parse(body);
		// Frappe's user messages are a JSON string that holds JSON strings.
		const messages = JSON.parse(json._server_messages || "[]").map(
			(entry) => JSON.parse(entry).message
		);
		detail = messages.join("; ") || json.exception || json.message || "";
	} catch {
		detail = body.slice(0, 200);
	}
	const text = stripTags(detail).trim();
	return text ? ` - ${text}` : "";
};

/** Signs a request context in. The password goes only in the request body, never in an error. */
export const loginToSite = async (requestContext, email, password) => {
	const response = await requestContext.post("/api/method/login", {
		data: { usr: email, pwd: password },
	});

	if (!response.ok()) {
		throw new Error(
			`Login failed for ${email}: ${response.status()} ${response.statusText()}${await failureDetail(
				response
			)}`
		);
	}

	return response;
};
