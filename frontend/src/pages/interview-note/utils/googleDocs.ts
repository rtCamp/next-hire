/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Reads the call's meeting notes document (Gemini's, for Google Meet) in the browser with a one-file Google grant. Google's picker
 * shows only that document; selecting it gives Next Hire `drive.file` access to it and nothing
 * else. The token stays in this page's memory and never reaches the server.
 */
const GIS = "https://accounts.google.com/gsi/client";
const GAPI = "https://apis.google.com/js/api.js";
const DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_API = "https://www.googleapis.com/drive/v3";

export type PickerSettings = { client_id: string; app_id: string };

declare global {
  interface Window {
    google?: any;
    gapi?: any;
  }
}

export function docId(link: string): string | null {
  return link.match(/\/document\/d\/([\w-]+)/)?.[1] ?? null;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () =>
      reject(new Error("Could not load Google's sign-in."));
    document.head.appendChild(script);
  });
}

// The token, kept in this page's memory until shortly before Google expires it.
let cached: { token: string; until: number } | null = null;
const EARLY_MS = 60_000;

async function accessToken(clientId: string): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  await loadScript(GIS);
  return new Promise((resolve, reject) => {
    window.google.accounts.oauth2
      .initTokenClient({
        client_id: clientId,
        scope: DRIVE_FILE,
        callback: (answer: any) => {
          if (answer.error)
            return reject(new Error(answer.error_description || answer.error));
          cached = {
            token: answer.access_token,
            until: Date.now() + Number(answer.expires_in) * 1000 - EARLY_MS,
          };
          resolve(answer.access_token);
        },
        error_callback: (error: any) =>
          reject(new Error(error.message || "Google sign-in was closed.")),
      })
      .requestAccessToken({ prompt: "" });
  });
}

async function pick(
  token: string,
  settings: PickerSettings,
  file: string
): Promise<string | null> {
  await loadScript(GAPI);
  await new Promise<void>((resolve) =>
    window.gapi.load("picker", { callback: resolve })
  );
  const picker = window.google.picker;
  return new Promise((resolve) => {
    const view = new picker.DocsView(picker.ViewId.DOCUMENTS)
      .setFileIds(file)
      .setMode(picker.DocsViewMode.LIST);
    new picker.PickerBuilder()
      .setAppId(settings.app_id)
      .setOAuthToken(token)
      .addView(view)
      .enableFeature(picker.Feature.NAV_HIDDEN)
      .setTitle("Select the meeting notes to show them in Next Hire")
      .setCallback((data: any) => {
        if (data.action === picker.Action.PICKED)
          resolve(data.docs?.[0]?.id ?? null);
        else if (data.action === picker.Action.CANCEL) resolve(null);
      })
      .build()
      .setVisible(true);
  });
}

function exportHtml(file: string, token: string): Promise<Response> {
  return fetch(`${DRIVE_API}/files/${file}/export?mimeType=text/html`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function readGoogleDoc(
  link: string,
  settings: PickerSettings
): Promise<string | null> {
  const file = docId(link);
  if (!file) throw new Error("This is not a Google Docs link.");
  const token = await accessToken(settings.client_id);
  let response = await exportHtml(file, token);
  if (response.status === 403 || response.status === 404) {
    const picked = await pick(token, settings, file);
    if (!picked) return null;
    if (picked !== file)
      throw new Error("Select the meeting notes of this call.");
    response = await exportHtml(file, token);
  }
  if (response.status === 401) cached = null;
  if (!response.ok) throw new Error("Google did not give the document.");
  return response.text();
}
