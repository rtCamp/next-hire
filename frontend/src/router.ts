import { ref } from "vue";
import {
  createRouter,
  createWebHistory,
  type RouteLocationNormalizedLoaded,
  type RouteMeta,
  type RouteRecordRaw,
} from "vue-router";
import {
  APP_ROUTE,
  DocType,
  FRAPPE_APPOINTMENT,
  type DocTypeName,
} from "./constants";
import { SETUP_PAGES, type SetupPage } from "./data/setup";
import { boot, canRead, hasAppAccess, isGuest, isLoaded } from "./data/boot";
import { showErrorPage } from "./data/error";
import { goToLogin } from "./data/session";
import { openWithDefault } from "./data/layouts";
import { CANDIDATES_LAYOUT } from "./data/candidates";
import { JOBS_LAYOUT } from "./data/jobs";

declare module "vue-router" {
  interface RouteMeta {
    doctype?: DocTypeName;
    title?: string;
    /** "blank" renders the page without the sidebar. */
    layout?: "blank";
    /**
     * The page fills the content area and scrolls its own sections.
     */
    fill?: boolean;
    /** Show the route in the sidebar. */
    nav?: { label: string; icon: string; section?: string };
    /** The sidebar item to mark active on a page that has none, by route name. */
    navParent?: string;
    hrOnly?: boolean;
    /** Shown only while Take Interview Notes is on; otherwise Not found. */
    interviewNotes?: boolean;
    /** A Setup page: the doctype it lists (`pages/setup/index.vue`). */
    setup?: SetupPage;
  }
}

function recordPageRoute(page: SetupPage): RouteRecordRaw {
  return {
    path: `/setup/${page.path}`,
    name: page.name,
    component: () => import("./pages/setup/index.vue"),
    meta: {
      doctype: page.doctype,
      title: page.doctype,
      fill: true,
      setup: page,
      nav: { label: page.doctype, icon: page.icon, section: page.section },
    },
  };
}

const routes: RouteRecordRaw[] = [
  {
    path: "/",
    name: "Home",
    component: () => import("./pages/home/index.vue"),
    meta: { nav: { label: "Home", icon: "lucide-house" } },
  },
  {
    path: "/dashboard",
    name: "Dashboard",
    component: () => import("./pages/dashboard/index.vue"),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      hrOnly: true,
      nav: { label: "Dashboard", icon: "lucide-layout-grid" },
    },
  },
  {
    path: "/jobs",
    name: "Jobs",
    component: () => import("./pages/jobs/index.vue"),
    beforeEnter: openWithDefault(JOBS_LAYOUT),
    meta: {
      doctype: DocType.JOB_OPENING,
      title: "Jobs",
      fill: true,
      nav: { label: "Jobs", icon: "lucide-inbox" },
    },
  },
  {
    path: "/jobs/:name",
    name: "Job",
    component: () => import("./pages/job/index.vue"),
    meta: {
      doctype: DocType.JOB_OPENING,
      title: "Job",
      fill: true,
      navParent: "Jobs",
    },
  },
  {
    path: "/candidates",
    name: "Candidates",
    component: () => import("./pages/candidates/index.vue"),
    beforeEnter: openWithDefault(CANDIDATES_LAYOUT),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      title: "Candidates",
      fill: true,
      nav: { label: "Candidates", icon: "lucide-user-round" },
    },
  },
  {
    path: "/candidates/:name",
    name: "Candidate",
    component: () => import("./pages/candidate/index.vue"),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      title: "Candidate",
      fill: true,
      navParent: "Candidates",
    },
  },
  {
    path: "/calendar",
    name: "Calendar",
    component: () => import("./pages/calendar/index.vue"),
    meta: {
      doctype: DocType.INTERVIEW,
      title: "Calendar",
      fill: true,
      nav: { label: "Calendar", icon: "lucide-calendar" },
    },
  },
  {
    path: "/interview-notes",
    name: "InterviewNotes",
    component: () => import("./pages/interview-notes/index.vue"),
    meta: {
      doctype: DocType.INTERVIEW_NOTES,
      title: DocType.INTERVIEW_NOTES,
      fill: true,
      nav: { label: DocType.INTERVIEW_NOTES, icon: "lucide-notebook-pen" },
      interviewNotes: true,
    },
  },
  {
    path: "/interview-notes/:name",
    name: "InterviewNote",
    component: () => import("./pages/interview-note/index.vue"),
    meta: {
      doctype: DocType.INTERVIEW_NOTES,
      title: DocType.INTERVIEW_NOTES,
      interviewNotes: true,
    },
  },
  {
    path: "/staffing-plans",
    name: "StaffingPlans",
    component: () => import("./pages/staffing-plans/index.vue"),
    meta: {
      doctype: DocType.STAFFING_PLAN,
      title: DocType.STAFFING_PLAN,
      fill: true,
      nav: {
        label: DocType.STAFFING_PLAN,
        icon: "lucide-clipboard-list",
        section: "Planning",
      },
    },
  },
  {
    path: "/job-pipeline",
    name: "JobPipeline",
    component: () => import("./pages/job-pipeline/index.vue"),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      title: "Job pipeline",
      hrOnly: true,
      fill: true,
      nav: {
        label: "Job pipeline",
        icon: "lucide-route",
        section: "Analytics",
      },
    },
  },
  {
    path: "/candidate-source",
    name: "CandidateSource",
    component: () => import("./pages/candidate-source/index.vue"),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      title: "Candidate source",
      hrOnly: true,
      fill: true,
      nav: {
        label: "Candidate source",
        icon: "lucide-git-fork",
        section: "Analytics",
      },
    },
  },
  {
    path: "/time-to-hire",
    name: "TimeToHire",
    component: () => import("./pages/time-to-hire/index.vue"),
    meta: {
      doctype: DocType.JOB_APPLICANT,
      title: "Time to hire",
      hrOnly: true,
      fill: true,
      nav: {
        label: "Time to hire",
        icon: "lucide-timer",
        section: "Analytics",
      },
    },
  },
  ...SETUP_PAGES.map(recordPageRoute),
  {
    path: "/:path(.*)*",
    name: "NotFound",
    component: () => import("./pages/NotFound.vue"),
    meta: { title: "Page not found", layout: "blank" },
  },
];

export const router = createRouter({
  history: createWebHistory(APP_ROUTE),
  routes,
});

/** Routes the user can open, for the sidebar. */
export function navRoutes() {
  return routes.filter((route) => route.meta?.nav && canOpenMeta(route.meta));
}

/** True while a page change takes longer than ROUTE_SPINNER_DELAY_MS. */
export const routeLoading = ref(false);
const ROUTE_SPINNER_DELAY_MS = 150;
let spinnerTimer: ReturnType<typeof setTimeout> | undefined;

function stopRouteSpinner() {
  clearTimeout(spinnerTimer);
  routeLoading.value = false;
}

router.beforeEach(() => {
  clearTimeout(spinnerTimer);
  spinnerTimer = setTimeout(
    () => (routeLoading.value = true),
    ROUTE_SPINNER_DELAY_MS
  );
});
router.afterEach(stopRouteSpinner);

router.onError((error) => {
  stopRouteSpinner();
  showErrorPage(error);
});

router.beforeEach(() => {
  if (!hasAppAccess()) return true;

  // Only the dev server can get here without boot data: the site is down or
  // the API proxy is missing. Never redirect to login here, that loops.
  if (!isLoaded()) {
    throw new Error("Next Hire could not load its boot data from the site.");
  }

  if (isGuest()) {
    goToLogin();
    return false;
  }

  return true;
});

router.beforeEach((to) => {
  const app = to.meta.setup?.app;
  const hidden =
    (app && !installed(app)) ||
    (to.meta.interviewNotes && !boot.interviewNotes);
  if (!hidden) return true;
  return {
    name: "NotFound",
    params: { path: to.path.slice(1).split("/") },
    query: to.query,
    hash: to.hash,
  };
});

function installed(app: NonNullable<SetupPage["app"]>): boolean {
  return app === FRAPPE_APPOINTMENT ? boot.frappeAppointment : true;
}

export function canOpen(route: RouteLocationNormalizedLoaded): boolean {
  return canOpenMeta(route.meta);
}

function canOpenMeta(meta: RouteMeta): boolean {
  if (meta.hrOnly && !boot.hrStaff) return false;
  if (meta.interviewNotes && !boot.interviewNotes) return false;
  return !meta.doctype || canRead(meta.doctype);
}
