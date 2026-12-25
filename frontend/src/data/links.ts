import { DocType, type DocTypeName } from "../constants";
import { canCreate, canRead } from "./boot";
import { candidateRoute } from "./candidates";
import { jobRoute } from "./jobs";
import { SETUP_PAGES, recordRoute } from "./setup";
import { planRoute } from "./staffing";

// Where a linked record opens in Next Hire, for the open button of link fields: a job,
// a candidate, a staffing plan or a Setup record. Other doctypes (User, Employee) have
// no page of their own, so their links show no button.

export function appRoute(doctype: string, name: string): object | null {
  if (doctype === DocType.JOB_OPENING)
    return canRead(DocType.JOB_OPENING) ? jobRoute(name) : null;
  if (doctype === DocType.JOB_APPLICANT) return candidateRoute(name);
  if (doctype === DocType.STAFFING_PLAN) return planRoute(name);
  const page = SETUP_PAGES.find((item) => item.doctype === doctype);
  return page ? recordRoute(page.name, name) : null;
}

/** A Setup record the user may create from a link field, in the record dialog. */
export function creatableInApp(doctype: string): DocTypeName | null {
  const page = SETUP_PAGES.find((item) => item.doctype === doctype);
  return page && canCreate(page.doctype) ? page.doctype : null;
}

/** "Create a new Branch": the label of the link field's create option. */
export function createLabel(doctype: string): string {
  return `Create a new ${doctype}`;
}
