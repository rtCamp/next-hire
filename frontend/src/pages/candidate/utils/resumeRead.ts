import { reactive } from "vue";
import { toast } from "frappe-ui";
import { getCall, refreshAll } from "../../../data/call";
import { showError } from "../../../data/notify";

const POLL_MS = 4000;
const MAX_WAIT_MS = 5 * 60 * 1000;
const GET_READING = "next_hire.api.candidate.get_resume_reading";

export const readingResumes = reactive(new Set<string>());

export function waitForResume(name: string): void {
  if (readingResumes.has(name)) return;
  readingResumes.add(name);
  const until = Date.now() + MAX_WAIT_MS;
  async function poll() {
    try {
      const reading = await getCall<boolean>(GET_READING, { name });
      if (reading && Date.now() < until) {
        window.setTimeout(poll, POLL_MS);
        return;
      }
      readingResumes.delete(name);
      if (reading) {
        toast.warning(
          "The resume is still being read. Refresh the page later to see the match."
        );
        return;
      }
      refreshAll();
      toast.success("Resume read again. The skills and match are up to date.");
    } catch (error) {
      readingResumes.delete(name);
      showError(error, "Could not check the resume read");
    }
  }
  window.setTimeout(poll, POLL_MS);
}
