<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button, call, Dialog, Select, Spinner, TextInput, toast } from "frappe-ui";
import { DocType, EMAIL_TEMPLATE } from "../constants";
import { getCall, useCachedCall } from "../data/call";
import { parseDate } from "../data/format";
import { escapeHtml, stripTags } from "../data/html";
import { showError } from "../data/notify";
import type { EmailReply, FullEmail } from "../pages/candidate/utils/api";
import DialogBody from "./DialogBody.vue";
import EmailAddressPicker from "./EmailAddressPicker.vue";
import LinkCombobox from "./LinkCombobox.vue";
import RichTextField from "./RichTextField.vue";

const props = defineProps<{
	applicant: string;
	applicantName: string;
	email: string;
	/** The subject a new email starts with. */
	defaultSubject?: string;
	defaultMessage?: string;
	/** A reply: the email it answers (threaded with it) and whether to reply to all. */
	reply?: EmailReply | null;
	reference?: { doctype: string; name: string } | null;
	attachment?: { printFormat: string; label: string } | null;
	title?: string;
}>();
const emit = defineEmits<{ sent: [] }>();
const open = defineModel<boolean>("open", { default: false });

const CANDIDATE_API = "next_hire.api.candidate.";

type Account = { name: string; email: string; sender: string };
type EmailOptions = { accounts: Account[]; default: string | null };
type Rendered = { subject: string; message: string; sender: string | null };

/** The line between the message and the quoted email, as Desk writes it. */
const SEPARATOR = "<div>---</div>";
/** The most of the quoted email kept, as Desk clips it. */
const QUOTE_LIMIT = 20 * 1024;

const from = ref("");
const template = ref<string | null>(null);
const to = ref<string[]>([]);
const cc = ref<string[]>([]);
const bcc = ref<string[]>([]);
const showCc = ref(false);
const showBcc = ref(false);
// Cc and Bcc toggle, as in Desk; closing one drops its addresses, so nothing hidden is sent.
function toggleCc() {
	if (showCc.value) cc.value = [];
	showCc.value = !showCc.value;
}
function toggleBcc() {
	if (showBcc.value) bcc.value = [];
	showBcc.value = !showBcc.value;
}
const subject = ref("");
const body = ref<string | null>("");
const applying = ref(false);
// Counts template renders: a response that is not the latest, or arrives after the
// dialog was closed and opened again, is dropped.
let renderRequest = 0;
// The user picked From (or a template did): a refreshed default then leaves it alone.
const fromPicked = ref(false);
// The quoted email of a reply, appended after the message.
const quote = ref("");

// The From accounts and the one to start with, loaded when the dialog opens.
const options = useCachedCall<EmailOptions>(
	CANDIDATE_API + "get_email_options",
	() => ({ name: props.applicant }),
	() => open.value
);
const accounts = computed(() => options.data?.accounts ?? []);
const fromOptions = computed(() =>
	accounts.value.map((account) => ({
		label: `${account.name} <${account.email}>`,
		value: account.sender,
	}))
);
const fromLabel = computed(
	() => fromOptions.value.find((option) => option.value === from.value)?.label ?? ""
);

// The whole email a reply answers, for the quote.
const replied = useCachedCall<FullEmail>(
	CANDIDATE_API + "get_email",
	() => ({ name: props.applicant, communication: props.reply?.email.name }),
	() => open.value && Boolean(props.reply)
);

/** Addresses in a "a@x.com, Name <b@y.com>" list, lowercased, each once. */
function addresses(...lists: (string | null | undefined)[]): string[] {
	const found = lists
		.flatMap((list) => (list ?? "").split(/[,;\n]/))
		.map((part) => (part.match(/<([^>]+)>/)?.[1] ?? part).trim().toLowerCase())
		.filter((address) => address.includes("@"));
	return [...new Set(found)];
}
function replySubject(text: string | null): string {
	const subject = (text ?? "").trim();
	return /^re:/i.test(subject) ? subject : `Re: ${subject}`.trim();
}

// As Desk: a reply to an email the From account (or the team) sent goes to the same
// people (and, for Reply all, keeps its Cc); a reply to anyone else goes to them, with
// Reply all copying the other recipients, without the From account. An email the system
// sent for the team (a stage email) has no sender, so it counts as the team's.
function fillReplyAddresses() {
	const reply = props.reply;
	if (!reply) return;
	const { email, all } = reply;
	const own = addresses(from.value)[0] ?? (email.sent ? addresses(email.sender_email)[0] : null);
	const sender = addresses(email.sender_email);
	if (email.sent || !sender.length || (own && sender[0] === own)) {
		const us = [own, ...sender];
		to.value = addresses(email.recipients).filter((address) => !us.includes(address));
		cc.value = all
			? addresses(email.cc).filter(
					(address) => !us.includes(address) && !to.value.includes(address)
			  )
			: [];
	} else {
		to.value = sender;
		cc.value = all
			? addresses(email.cc, email.recipients).filter(
					(address) => address !== own && !sender.includes(address)
			  )
			: [];
	}
	showCc.value = cc.value.length > 0;
}
function htmlToLines(html: string): string {
	const text = stripTags(
		html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n")
	)
		.replace(/&nbsp;/g, " ")
		.replace(/\n{3,}/g, "\n\n")
		.trim();
	return text
		.split("\n")
		.map((line) => line.trim().replace(/</g, "&lt;").replace(/>/g, "&gt;"))
		.join("<br>");
}

function deskDateTime(date: Date): string {
	const day = date.getDate();
	const suffix =
		day % 10 === 1 && day !== 11
			? "st"
			: day % 10 === 2 && day !== 12
			? "nd"
			: day % 10 === 3 && day !== 13
			? "rd"
			: "th";
	const month = date.toLocaleDateString("en-US", { month: "long" });
	const hours = date.getHours();
	const time = `${String(hours % 12 || 12).padStart(2, "0")}:${String(
		date.getMinutes()
	).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
	return `${day}${suffix} ${month} ${date.getFullYear()}, ${time}`;
}
function buildQuote(email: FullEmail): string {
	let text = htmlToLines(email.message);
	if (text.length > QUOTE_LIMIT) text = text.slice(0, QUOTE_LIMIT) + "<br>Message clipped";
	const when = deskDateTime(parseDate(email.on));
	const who = email.sender_email || email.sender;
	const line = who ? `On ${when}, ${escapeHtml(who)} wrote:` : `On ${when}:`;
	return `<p></p>${SEPARATOR}<p>${line}</p><blockquote>${text}</blockquote>`;
}
/** The message without the quoted email: what the user wrote. */
function ownPart(html: string | null): string {
	return (html ?? "").split(/<(?:div|p)(?:\s[^>]*)?>---<\/(?:div|p)>/i)[0] ?? "";
}

watch(open, (isOpen) => {
	if (!isOpen) return;
	template.value = null;
	to.value = [props.email];
	cc.value = [];
	bcc.value = [];
	showCc.value = false;
	showBcc.value = false;
	subject.value = props.reply
		? replySubject(props.reply.email.subject)
		: props.defaultSubject ?? "";
	body.value = props.reply ? "" : props.defaultMessage ?? "";
	quote.value = "";
	renderRequest++;
	applying.value = false;
	fromPicked.value = false;
	from.value = options.data?.default ?? "";
	fillReplyAddresses();
});
// The accounts arrive, or a fresh default after a settings change: start with the
// preferred one unless the user picked a From.
watch(
	() => options.data,
	(data) => {
		if (!open.value || fromPicked.value || !data?.default || from.value === data.default)
			return;
		from.value = data.default;
	}
);
watch(from, () => {
	if (open.value) fillReplyAddresses();
});
// The replied email arrives: quote it under the message.
watch(
	() => replied.data,
	(email) => {
		if (!open.value || !props.reply || !email) return;
		quote.value = buildQuote(email);
		body.value = ownPart(body.value) + quote.value;
	}
);

// A template fills the subject and the message (the quote stays), rendered for the
// candidate, and picks its sender's account when it is one of the From accounts.
watch(template, async (name) => {
	if (!name || !open.value) return;
	const request = ++renderRequest;
	applying.value = true;
	try {
		const rendered = await getCall<Rendered>(CANDIDATE_API + "render_email_template", {
			name: props.applicant,
			template: name,
		});
		if (request !== renderRequest || !open.value) return;
		subject.value = rendered.subject || subject.value;
		body.value = rendered.message + quote.value;
		if (rendered.sender) {
			const account = accounts.value.find(
				(item) => item.email.toLowerCase() === rendered.sender?.toLowerCase()
			);
			if (account) {
				from.value = account.sender;
				fromPicked.value = true;
			}
		}
	} catch (error) {
		if (request === renderRequest) showError(error, "Could not apply the template");
	} finally {
		if (request === renderRequest) applying.value = false;
	}
});

const ownText = computed(() => stripTags(ownPart(body.value)).trim());
// Send waits for the From accounts: without them the email would leave from the
// user's own address instead of the account Next Hire Settings names.
const ready = computed(() =>
	Boolean(
		options.data && to.value.length && subject.value.trim() && ownText.value && !applying.value
	)
);

async function send({ close }: { close: () => void }) {
	if (!ready.value) return;
	try {
		await call("frappe.core.doctype.communication.email.make", {
			doctype: props.reference?.doctype ?? DocType.JOB_APPLICANT,
			name: props.reference?.name ?? props.applicant,
			print_format: props.attachment?.printFormat,
			print_letterhead: props.attachment ? 1 : undefined,
			sender: from.value || undefined,
			recipients: to.value.join(", "),
			cc: cc.value.join(", ") || undefined,
			bcc: bcc.value.join(", ") || undefined,
			subject: subject.value.trim(),
			content: body.value,
			send_email: 1,
			in_reply_to: props.reply?.email.name,
		});
		toast.success("Email queued to send");
		emit("sent");
		close();
	} catch (error) {
		showError(error, "Could not send the email");
	}
}

const actions = computed(() => [
	{ label: "Discard", onClick: ({ close }: { close: () => void }) => close() },
	{ label: "Send", variant: "solid" as const, disabled: !ready.value, onClick: send },
]);
</script>

<template>
	<Dialog
		v-model:open="open"
		:title="title ?? (reply ? (reply.all ? 'Reply all' : 'Reply') : `Email ${applicantName}`)"
		:actions="actions"
		size="4xl"
	>
		<DialogBody>
			<div class="flex flex-col divide-y divide-outline-gray-2">
				<div v-if="fromOptions.length" class="flex items-center gap-3 py-2">
					<span class="w-12 shrink-0 text-base text-ink-gray-5">From</span>
					<Select
						v-if="fromOptions.length > 1"
						v-model="from"
						class="flex-1"
						:options="fromOptions"
						@update:model-value="fromPicked = true"
					/>
					<span v-else class="truncate text-base text-ink-gray-8">{{ fromLabel }}</span>
				</div>
				<div class="flex items-center gap-3 py-2">
					<span class="w-12 shrink-0 text-base text-ink-gray-5">To</span>
					<div class="min-w-0 flex-1">
						<EmailAddressPicker v-model="to" :applicant="applicant" class="flex-1" />
					</div>
					<span class="ms-auto flex shrink-0 gap-1 self-start">
						<Button
							:variant="showCc ? 'subtle' : 'ghost'"
							size="sm"
							label="Cc"
							@click="toggleCc"
						/>
						<Button
							:variant="showBcc ? 'subtle' : 'ghost'"
							size="sm"
							label="Bcc"
							@click="toggleBcc"
						/>
					</span>
				</div>
				<div v-if="showCc" class="flex items-center gap-3 py-2">
					<span class="w-12 shrink-0 text-base text-ink-gray-5">Cc</span>
					<div class="min-w-0 flex-1">
						<EmailAddressPicker v-model="cc" :applicant="applicant" class="flex-1" />
					</div>
				</div>
				<div v-if="showBcc" class="flex items-center gap-3 py-2">
					<span class="w-12 shrink-0 text-base text-ink-gray-5">Bcc</span>
					<div class="min-w-0 flex-1">
						<EmailAddressPicker v-model="bcc" :applicant="applicant" class="flex-1" />
					</div>
				</div>
				<div v-if="attachment" class="flex items-center gap-3 py-2">
					<span class="w-12 shrink-0 text-base text-ink-gray-5">Attach</span>
					<span
						class="flex items-center gap-1.5 rounded-4 bg-surface-gray-2 px-2 py-1 text-sm text-ink-gray-8"
					>
						<span
							class="lucide-paperclip size-3.5 text-ink-gray-5"
							aria-hidden="true"
						/>
						{{ attachment.label }}
					</span>
				</div>
				<div class="flex items-center gap-3 py-2">
					<div class="min-w-0 flex-1">
						<TextInput
							v-model="subject"
							variant="ghost"
							placeholder="Subject"
							aria-label="Subject"
						/>
					</div>
					<Spinner
						v-if="applying"
						class="size-4 shrink-0 text-ink-gray-5"
						aria-label="Applying the template"
					/>
					<div class="w-38 shrink-0">
						<LinkCombobox
							v-model="template"
							:doctype="EMAIL_TEMPLATE"
							variant="ghost"
							placeholder="Use template"
							:actions="false"
							:disabled="applying"
						/>
					</div>
				</div>
				<div class="pt-3">
					<RichTextField
						v-model="body"
						label="Message"
						placeholder="Write your message"
						min-height="min-h-48"
						:disabled="applying"
					/>
				</div>
			</div>
		</DialogBody>
	</Dialog>
</template>
