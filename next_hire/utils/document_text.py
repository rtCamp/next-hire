"""Plain text of OpenDocument (ODT) and Rich Text (RTF) files, with the standard library
only, for `next_hire.utils.resume.extract_text`. Formatting, images and tables' layout are
dropped; the words stay, which is all the skills match and the resume check need."""

import html
import io
import re
import zipfile

# ODT elements that end a line, and the ones that stand for white space.
ODT_LINE_END = re.compile(r"</text:(?:p|h)>|<text:line-break\s*/>")
ODT_TAB = re.compile(r"<text:tab\s*/>")
ODT_SPACES = re.compile(r'<text:s(?:\s+text:c="(\d+)")?\s*/>')
TAGS = re.compile(r"<[^>]+>")
# The most a file inside a DOCX or ODT may expand to: a small zip can hold gigabytes.
MAX_UNZIPPED_BYTES = 20 * 1024 * 1024

# RTF groups whose text is not part of the document (fonts, colours, styles, metadata,
# pictures). A group starting with "\*" is one to skip as well.
RTF_SKIPPED = frozenset(
	(
		"fonttbl",
		"colortbl",
		"stylesheet",
		"info",
		"pict",
		"object",
		"header",
		"footer",
		"headerl",
		"headerr",
		"headerf",
		"footerl",
		"footerr",
		"footerf",
		"listtable",
		"listoverridetable",
		"rsidtbl",
		"generator",
		"themedata",
		"colorschememapping",
		"latentstyles",
		"datastore",
		"xmlnstbl",
	)
)
RTF_CHARACTERS = {
	"par": "\n",
	"line": "\n",
	"sect": "\n",
	"page": "\n",
	"tab": "\t",
	"cell": "\t",
	"row": "\n",
}
RTF_TOKEN = re.compile(
	r"\\([a-z]{1,32})(-?\d{1,10})?[ ]?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|(.)",
	re.IGNORECASE,
)


def read_zip_member(content: bytes, name: str) -> bytes:
	"""One file of a zip archive. Raises ValueError when it expands past MAX_UNZIPPED_BYTES."""
	with zipfile.ZipFile(io.BytesIO(content)) as archive:
		if archive.getinfo(name).file_size > MAX_UNZIPPED_BYTES:
			raise ValueError(f"{name} is larger than {MAX_UNZIPPED_BYTES} bytes unzipped")
		with archive.open(name) as member:
			data = member.read(MAX_UNZIPPED_BYTES + 1)
	if len(data) > MAX_UNZIPPED_BYTES:
		raise ValueError(f"{name} is larger than {MAX_UNZIPPED_BYTES} bytes unzipped")
	return data


def odt_text(content: bytes) -> str:
	xml = read_zip_member(content, "content.xml").decode("utf-8", "ignore")
	xml = ODT_LINE_END.sub("\n", xml)
	xml = ODT_TAB.sub("\t", xml)
	xml = ODT_SPACES.sub(lambda match: " " * int(match.group(1) or 1), xml)
	return html.unescape(TAGS.sub("", xml))


def rtf_text(content: bytes | str) -> str:
	if isinstance(content, bytes):
		content = content.decode("latin-1")
	return _RtfReader().read(content)


class _RtfReader:
	"""Walks the RTF tokens and keeps the text outside skipped groups and hidden text (`\\v`).
	`\\ucN` sets how many fallback characters follow a `\\uN` character; they are dropped."""

	def __init__(self):
		self.stack = []
		self.skipping = False
		self.hidden = False
		self.fallback = 1
		self.to_drop = 0
		self.out = []

	def read(self, rtf: str) -> str:
		for word, arg, hex_char, symbol, brace, char in RTF_TOKEN.findall(rtf):
			if brace:
				self._brace(brace)
			elif symbol:
				self._symbol(symbol)
			elif word:
				self._word(word.lower(), arg)
			elif hex_char:
				self._emit(bytes.fromhex(hex_char).decode("cp1252", "ignore"))
			elif char:
				self._emit(char)
		return "".join(self.out)

	def _brace(self, brace: str) -> None:
		if brace == "{":
			self.stack.append((self.skipping, self.fallback, self.hidden))
		elif self.stack:
			self.skipping, self.fallback, self.hidden = self.stack.pop()
		self.to_drop = 0

	def _symbol(self, symbol: str) -> None:
		if symbol == "*":
			self.skipping = True
		elif symbol in "\\{}":
			self._emit(symbol)
		elif symbol == "~":
			self._emit(" ")
		elif symbol in "_-":
			self._emit("-" if symbol == "_" else "")

	def _word(self, word: str, arg: str) -> None:
		if word in RTF_SKIPPED:
			self.skipping = True
		elif word == "v":
			self.hidden = arg != "0"
		elif word == "plain":
			self.hidden = False
		elif word == "uc":
			self.fallback = int(arg or 1)
		elif word == "u" and arg:
			code = int(arg)
			code = code + 0x10000 if code < 0 else code
			# A broken file can carry any number: one outside Unicode is dropped.
			self._emit(chr(code) if 0 <= code <= 0x10FFFF else "")
			self.to_drop = self.fallback
		elif word in RTF_CHARACTERS:
			self._emit(RTF_CHARACTERS[word])

	def _emit(self, text: str) -> None:
		if self.to_drop:
			self.to_drop -= 1
			return
		# Hidden text keeps its line breaks, so the lines around it stay apart.
		if not self.skipping and not (self.hidden and not text.isspace()):
			self.out.append(text)
