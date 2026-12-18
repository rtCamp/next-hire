"""Settings, Match scoring: scoring candidates with AI (see `next_hire/utils/ai.py`).

`get_scoring` sends the settings and the fields that may be sent, `save_scoring` saves them
through a document save (so permissions and `NextHireSettings.validate_ai_match` apply),
and `test_scoring` sends the API one short request before the settings are saved, for
System Managers only: the server calls whatever address is typed, which could probe the
site's own network. The API key is never sent to the browser.
"""

import frappe
from frappe import _
from frappe.utils import cint, flt

from next_hire.utils.ai import AIMatchError, calls_today, field_list, sendable_fields, test_connection
from next_hire.utils.ai import daily_limit as model_calls_limit
from next_hire.utils.ai import max_tokens as claude_max_tokens
from next_hire.utils.constants import (
	AI_PROVIDER_ANTHROPIC,
	AI_PROVIDER_OPENAI,
	JOB_APPLICANT,
	JOB_OPENING,
	NEXT_HIRE_SETTINGS,
	SYSTEM_MANAGER,
)

PROVIDERS = (AI_PROVIDER_ANTHROPIC, AI_PROVIDER_OPENAI)


@frappe.whitelist(methods=["GET"])
def get_scoring() -> dict:
	"""The Match scoring settings, whether an API key is saved (never the key), and the
	Job Opening and Job Applicant fields that may be sent."""
	frappe.has_permission(NEXT_HIRE_SETTINGS, "read", throw=True)
	settings = frappe.get_cached_doc(NEXT_HIRE_SETTINGS)
	return {
		"enabled": bool(cint(settings.ai_match)),
		"provider": settings.ai_provider or AI_PROVIDER_ANTHROPIC,
		"base_url": settings.ai_base_url,
		"model": settings.ai_model,
		"weight": flt(settings.ai_match_weight) or 1,
		"max_tokens": claude_max_tokens(settings.ai_max_tokens),
		"has_api_key": bool(settings.get_password("ai_api_key", raise_exception=False)),
		"job_fields": field_list(settings.ai_job_fields),
		"candidate_fields": field_list(settings.ai_candidate_fields),
		"options": {"job": sendable_fields(JOB_OPENING), "candidate": sendable_fields(JOB_APPLICANT)},
		# Model calls today and the day's limit (`ai_daily_limit`).
		"calls_today": calls_today(),
		"daily_limit": model_calls_limit(),
		"can_write": bool(frappe.has_permission(NEXT_HIRE_SETTINGS, "write")),
		# Test connection makes the server call any address: System Managers only.
		"can_test": SYSTEM_MANAGER in frappe.get_roles(),
	}


@frappe.whitelist(methods=["POST"])
def save_scoring(
	enabled: int,
	provider: str,
	model: str,
	weight: float,
	job_fields: str | list,
	candidate_fields: str | list,
	base_url: str | None = None,
	api_key: str | None = None,
	daily_limit: int | None = None,
	max_tokens: int | None = None,
) -> dict:
	"""Save the Match scoring settings. An empty `api_key` keeps the saved key, unless the
	provider or the API address changes: the old key is then removed, so it is never sent
	to another server. `rescored` is True when the save scores the candidates again."""
	settings = frappe.get_doc(NEXT_HIRE_SETTINGS)
	provider = _provider(provider)
	base_url = (
		(base_url or "").strip().rstrip("/") if provider == AI_PROVIDER_OPENAI else settings.ai_base_url
	)
	moved = provider != (settings.ai_provider or AI_PROVIDER_ANTHROPIC) or (base_url or "") != (
		settings.ai_base_url or ""
	)
	settings.update(
		{
			"ai_match": cint(enabled),
			"ai_provider": provider,
			"ai_base_url": base_url,
			"ai_model": model,
			"ai_match_weight": flt(weight),
			"ai_daily_limit": cint(daily_limit) or None,
			"ai_max_tokens": cint(max_tokens) or None,
			"ai_job_fields": "\n".join(_list(job_fields)),
			"ai_candidate_fields": "\n".join(_list(candidate_fields)),
		}
	)
	if api_key:
		settings.ai_api_key = api_key
	elif moved:
		settings.ai_api_key = None
	settings.save()
	return {"rescored": bool(settings.flags.rescored)}


@frappe.whitelist(methods=["POST"])
def test_scoring(provider: str, model: str, base_url: str | None = None, api_key: str | None = None) -> None:
	"""Send the API one short request with these settings, before they are saved. Without
	`api_key`, the saved key is used, only for the saved provider and API address. System
	Managers only: the server calls the address given, inside its own network too."""
	frappe.only_for(SYSTEM_MANAGER)
	frappe.has_permission(NEXT_HIRE_SETTINGS, "write", throw=True)
	settings = frappe.get_cached_doc(NEXT_HIRE_SETTINGS)
	provider = _provider(provider)
	base_url = (base_url or "").strip().rstrip("/")
	if not (model or "").strip():
		frappe.throw(_("Set the Model first"))
	if provider == AI_PROVIDER_OPENAI and not base_url.startswith(("http://", "https://")):
		frappe.throw(_("Set the API Base URL first"))
	same_api = provider == (settings.ai_provider or AI_PROVIDER_ANTHROPIC) and (
		provider == AI_PROVIDER_ANTHROPIC or base_url == (settings.ai_base_url or "")
	)
	if not api_key and same_api:
		api_key = settings.get_password("ai_api_key", raise_exception=False)
	try:
		test_connection(
			frappe._dict(provider=provider, base_url=base_url, model=model.strip(), api_key=api_key or None)
		)
	except AIMatchError as error:
		frappe.throw(str(error), title=_("Match scoring did not connect"))


def _provider(provider: str | None) -> str:
	if provider not in PROVIDERS:
		frappe.throw(_("Provider must be one of: {0}").format(", ".join(PROVIDERS)))
	return provider


def _list(value: str | list | None) -> list[str]:
	values = frappe.parse_json(value) if isinstance(value, str) else value
	return [str(item).strip() for item in values or [] if str(item).strip()]
