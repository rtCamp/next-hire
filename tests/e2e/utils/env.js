import path from "path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

/** The site's origin, without a trailing slash. */
export const baseURL = () => (process.env.BASE_URL || "").replace(/\/+$/, "");

export const APP_PATH = "/next-hire";
