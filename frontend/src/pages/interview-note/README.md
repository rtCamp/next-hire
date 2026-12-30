# Interview notes page

`/interview-notes/<interview>`: one interview's notes. Opened from the Interview Notes list and from the **Interview notes** button on the candidate's interview cards.

## Endpoints (`next_hire/api/interview_notes.py`)

- `GET get_interview_notes(interview)`: the interview (candidate, job, round, date and time, status, panel) and `notes`: provider, recording link, meeting notes link and text, start and end, transcript lines (`speaker`, `at` in seconds from the start, `text`) and who added the meeting notes text and when. `notes` is None until the transcript is copied. `can_fetch` says whether the interview has a Google Meet link from a connected Google Calendar; `picker` holds Google's file picker settings for HR and the organizer.
- `POST fetch_interview_notes(interview)`: copies the call's transcript and recording link now (Fetch now), or again (Fetch again), with the organizer's Google sign-in. Meeting notes text and comments stay. Returns `status`: saved, waiting (Meet is still making the files) or empty (no transcript and no recording). At most 5 per minute per user and interview.
- `POST save_meeting_notes(interview, html)`: keeps the meeting notes text the browser read from Google Docs, cleaned and sanitized. At most 5 per minute per user and interview.
- `POST update_note(name, content)`, `POST delete_note(name)`: edit or delete a comment and its replies.

## Rules

- Only users who may see the notes open the page: HR staff, the interview's panel and the job's hiring managers. Anyone else gets "Interview notes not found".
- The recording is not stored. A Google Drive link plays in Drive's own player; a viewer without access to the file sees Drive's message, and the page says so under the player.
- Find in transcript filters the lines by text or speaker, and is kept in the URL (`s`). The Moments pane (start, each resume, last words; click to scroll the transcript there) is closed by default; `m=1` opens it.
- The candidate's interview cards show the button when the record exists, or when the interview ended in the last 30 days (Meet keeps transcripts 30 days) and transcripts are on (`utils/interview_notes.notes_states`).
- Meeting notes (for Google Meet, Gemini's notes document): Fetch saves only the document's link. **Show here** opens Google's file picker with just that document; selecting it gives Next Hire `drive.file` access to that one file. The browser reads the document with that short-lived token, which never reaches the server, and `save_meeting_notes` keeps only the notes part (no transcript, survey or help lines, no Google styles), sanitized. Long notes fold under **Show more**; the refresh button loads the document again. Once the file is granted, the picker is skipped: the page reads it with a token kept in memory for its hour, or a new one Google gives without asking. Needs the Google Picker API on in the Cloud project, and the site's address under the OAuth client's Authorized JavaScript origins.
- Only HR staff and the meeting's organizer (the user whose Google Calendar holds the Meet Event) add the meeting notes: the page gets `picker` only for them, and `save_meeting_notes` refuses anyone else. Once added, everyone who may see the page reads them; the section says who added them and when. Others see that HR or the organizer can add them.
- When Fetch finds a new meeting notes document, the organizer gets one in-app notification to add its notes, unless they ran Fetch themselves.
- Take Interview Notes (Settings > Interviews) turns the whole feature on or off. Off, the sidebar item and both pages are hidden (Not found), every endpoint here answers Not found, the candidate's interview cards show no Interview notes button and the fetch job stops; records stay until the retention job deletes them. It is one switch for the site, not per interview round.
- `POST get_feedback_draft(interview)`: drafts the overall comment of the user's evaluation from the transcript and meeting notes with the Match scoring AI setup (Settings > Match scoring), counted against its daily limit. Nothing is saved; the Evaluation modal puts it in Comments for the user to edit and submit. At most 5 per minute per user and interview.
