import { call, toast } from "frappe-ui";
import { getCall } from "./call";
import { showError } from "./notify";
import { saveBlob, saveLink } from "./csv";

const API = "next_hire.api.exports.";
export const GET_EXPORT_FIELDS = API + "get_export_fields";
const POLL_MS = 3000;
const MAX_WAIT_MS = 10 * 60 * 1000;

export type ExportList = "candidates" | "jobs" | "offers";
export type ExportFormat = "csv" | "xlsx";
export type ExportField = { key: string; label: string; column: string };
export type ExportFields = { doctype: string; fields: ExportField[] };

type ExportAnswer = {
  id?: string;
  status: "ready" | "running" | "failed" | "missing";
  csv?: string;
  /** An Excel file, in base64. */
  content?: string;
  content_type?: string;
  file_url?: string;
  file_name?: string;
  rows?: number;
  truncated?: boolean;
  error?: string;
};

export async function exportList(
  list: ExportList,
  params: Record<string, unknown>,
  fields: string[],
  format: ExportFormat,
  onBackground: () => void
) {
  let answer = await call<ExportAnswer>(API + "export_list", {
    list_name: list,
    params: JSON.stringify(params),
    fields: JSON.stringify(fields),
    file_format: format,
    page: window.location.pathname + window.location.search,
  });
  if (answer.status === "running") {
    onBackground();
    toast.info(
      "This list is long, so the export is prepared in the background. It downloads when ready, and Notifications tell you too."
    );
    answer = await waitForExport(answer.id!);
  }
  download(answer);
}

/** The link of a "ready" notification (`?export=<id>`) downloads that export again. */
export async function openKeptExport(id: string) {
  try {
    let answer = await getExport(id);
    if (answer.status === "running") answer = await waitForExport(id);
    if (answer.status === "missing") {
      toast.warning(
        "This export is no longer kept. Click Export to make it again."
      );
      return;
    }
    download(answer);
  } catch (error) {
    showError(error, "Could not download the export");
  }
}

function getExport(id: string) {
  return getCall<ExportAnswer>(API + "get_export", { export_id: id });
}

async function waitForExport(id: string): Promise<ExportAnswer> {
  const until = Date.now() + MAX_WAIT_MS;
  for (;;) {
    await new Promise((resolve) => window.setTimeout(resolve, POLL_MS));
    const answer = await getExport(id);
    if (answer.status !== "running") return answer;
    if (Date.now() > until)
      throw new Error(
        "The export is still running. Click Export again in a few minutes to download it."
      );
  }
}

function download(answer: ExportAnswer) {
  if (answer.status === "failed" || answer.status === "missing")
    throw new Error(answer.error || "The export failed. Try again.");
  const name = answer.file_name!;
  if (answer.csv != null) {
    saveBlob(name, new Blob([answer.csv], { type: "text/csv" }));
  } else if (answer.content != null) {
    const bytes = Uint8Array.from(atob(answer.content), (c) => c.charCodeAt(0));
    saveBlob(name, new Blob([bytes], { type: answer.content_type }));
  } else {
    saveLink(name, answer.file_url!);
  }
  if (answer.truncated)
    toast.warning(
      `Exported the first ${answer.rows?.toLocaleString()} rows. Narrow the filters to export the rest.`
    );
}
