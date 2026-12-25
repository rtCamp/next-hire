"""Reads the Add candidate form's fields from a resume's text."""

import re

import frappe

# Contact details a resume shows near its top.
EMAIL_PATTERN = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PHONE_PATTERN = re.compile(r"\+?\d[\d\s().-]{8,}\d")
# A phone number has this many digits, with the country code.
PHONE_DIGITS = (10, 15)
# The name is looked for in the first lines only.
NAME_LINES = 6
NAME_WORD = re.compile(r"^[A-Za-z][A-Za-z.'-]*$")
NOT_A_NAME = ("resume", "curriculum", "vitae", "profile", "cv")
# Hook of functions `fn(text, file_url) -> dict` that read more fields from a resume.
RESUME_PARSERS_HOOK = "next_hire_resume_parsers"


def resume_fields(text: str, file_url: str | None = None) -> dict:
	"""`values` (name, email, phone and what the hook's parsers add) and `check`, the fields that
	are a guess. A later parser's values replace earlier ones."""
	values, check = {}, set()
	if not text:
		return {"values": values, "check": []}
	if email := EMAIL_PATTERN.search(text):
		values["email"] = email.group(0).lower()
	for match in PHONE_PATTERN.finditer(text):
		digits = re.sub(r"\D", "", match.group(0))
		if PHONE_DIGITS[0] <= len(digits) <= PHONE_DIGITS[1]:
			values["phone"] = re.sub(r"\s+", " ", match.group(0)).strip()
			check.add("phone")
			break
	if name := _name_line(text):
		values["first_name"], _, values["last_name"] = name.partition(" ")
		check.add("first_name")

	for method in frappe.get_hooks(RESUME_PARSERS_HOOK):
		try:
			found = frappe.get_attr(method)(text, file_url) or {}
		except Exception:
			frappe.log_error(f"Next Hire: resume parser {method} failed")
			continue
		values.update({key: value for key, value in (found.get("values") or found).items() if value})
		check.update(found.get("check") or [])
	return {"values": values, "check": sorted(check & set(values))}


def _name_line(text: str) -> str | None:
	"""The first of the top lines that reads as a name: two to four words of letters."""
	lines = [line.strip() for line in text.splitlines() if line.strip()][:NAME_LINES]
	for line in lines:
		words = line.split()
		if not 2 <= len(words) <= 4 or len(line) > 40:
			continue
		if any(word.lower().strip(".:") in NOT_A_NAME for word in words):
			continue
		if all(NAME_WORD.match(word) for word in words):
			return " ".join(word.capitalize() if word.isupper() else word for word in words)
	return None
