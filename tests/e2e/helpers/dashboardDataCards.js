import {
	bucketStarts,
	formatDays,
	labelOf,
	monthLabel,
	monthStart,
	percentChange,
	pyRound1,
	rangeByDays,
	share,
	shortMonthLabel,
	sortRows,
} from "../pageObjects/dashboardFormat";
import {
	JOB_FIELDS,
	MAX_DEPARTMENT_ROWS,
	canRead,
	closedStatuses,
	deskHires,
	grouped,
	listAll,
	mean,
	openPositions,
	orderedStages,
	postedOf,
	previousOf,
} from "./dashboardData";

// The Desk side of the cards that need more than a count: hires, the hiring plan and the job pipeline.

// ---- Hire cards ----

export const deskHireCards = async (api, range, tz) => {
	const before = previousOf(range);
	const [hires, hiresBefore, jobs] = await Promise.all([
		deskHires(api, range),
		deskHires(api, before),
		listAll(api, "Job Opening", [], JOB_FIELDS),
	]);
	const departmentOf = new Map(jobs.map((job) => [job.name, job.department || null]));
	const hiresPer = new Map();
	const daysPer = new Map();
	for (const hire of hires) {
		const key = departmentOf.get(hire.job) ?? null;
		hiresPer.set(key, (hiresPer.get(key) ?? 0) + 1);
		daysPer.set(key, [...(daysPer.get(key) ?? []), hire.days]);
	}
	const open = openPositions(jobs, tz);

	// Hires by department: at most seven rows, the rest and the hires with no department are "Others".
	const named = [...hiresPer.keys()]
		.filter(Boolean)
		.sort(
			(a, b) => (open.get(b) ?? 0) - (open.get(a) ?? 0) || hiresPer.get(b) - hiresPer.get(a)
		);
	const groups = named.length + (hiresPer.has(null) ? 1 : 0);
	const kept = groups > MAX_DEPARTMENT_ROWS ? named.slice(0, MAX_DEPARTMENT_ROWS - 1) : named;
	const rest = [...hiresPer.keys()].filter((key) => !kept.includes(key));
	const slices = kept.map((key) => ({ label: labelOf(key), hires: hiresPer.get(key) }));
	if (rest.length) {
		slices.push({
			label: "Others",
			hires: rest.reduce((sum, key) => sum + hiresPer.get(key), 0),
		});
	}

	// Average time to hire: a row for every department with a hire or an open position.
	const avg = mean(hires.map((hire) => hire.days));
	const departments = new Set([...daysPer.keys(), ...open.keys()]);
	const rows = [...departments].map((key) => ({
		department: labelOf(key),
		hires: String(hiresPer.get(key) ?? 0),
		openings: String(open.get(key) ?? 0),
		avg: formatDays(mean(daysPer.get(key) ?? [])),
	}));
	const totalDays = hires.reduce((sum, hire) => sum + hire.days, 0);
	const label = rangeByDays(range.days).label.toLowerCase();
	return {
		hiresByDepartment: {
			total: hires.length,
			slices: slices.map((slice) => ({ ...slice, pct: share(slice.hires, hires.length) })),
		},
		timeToHire: rows.length
			? {
					empty: false,
					avg: formatDays(avg),
					change: percentChange(avg, mean(hiresBefore.map((hire) => hire.days))),
					footer: {
						text: `${label[0].toUpperCase()}${label.slice(
							1
						)} · weighted by hires (${new Intl.NumberFormat().format(
							totalDays
						)} days ÷ ${hires.length} hires)`,
						hires: String(hires.length),
						openings: String(
							[...open.values()].reduce((sum, value) => sum + value, 0)
						),
						avg: formatDays(avg),
					},
					rows: sortRows(rows),
			  }
			: { empty: true },
	};
};

// ---- Hiring plan ----

const planMonths = (from, to) => bucketStarts({ from, to, days: 366 }).filter((m) => m <= to);

// The page keeps one decimal (4.5) and drops a trailing zero, so a part of a hire is not rounded up.
const oneDecimal = (value) => value.toLocaleString("en", { maximumFractionDigits: 1 });

export const deskPlan = async (api, range) => {
	const months = bucketStarts({ ...range, days: 99 });
	const planned = new Map(months.map((month) => [month, 0]));
	if (await canRead(api, "Staffing Plan")) {
		const plans = await listAll(
			api,
			"Staffing Plan",
			[
				["from_date", "<=", range.to],
				["to_date", ">=", range.from],
				["docstatus", "=", 1],
			],
			["name", "from_date", "to_date"]
		);
		const details = plans.length
			? (
					await api.callApi("/api/method/frappe.client.get_list", {
						params: {
							doctype: "Staffing Plan Detail",
							parent: "Staffing Plan",
							fields: ["parent", "vacancies"],
							filters: [["parent", "in", plans.map((plan) => plan.name)]],
							limit_page_length: 0,
						},
					})
			  ).body.message
			: [];
		for (const plan of plans) {
			const vacancies = details
				.filter((row) => row.parent === plan.name)
				.reduce((sum, row) => sum + Number(row.vacancies || 0), 0);
			const own = planMonths(monthStart(plan.from_date), plan.to_date);
			if (!vacancies) continue;
			for (const month of own) {
				if (planned.has(month))
					planned.set(month, planned.get(month) + vacancies / own.length);
			}
		}
	}
	const joined = await deskHires(api, range);
	const actual = new Map(months.map((month) => [month, 0]));
	joined.forEach((hire) =>
		actual.set(monthStart(hire.joinedOn), (actual.get(monthStart(hire.joinedOn)) ?? 0) + 1)
	);
	const rows = months.map((month) => {
		const plan = pyRound1(planned.get(month));
		return {
			label: shortMonthLabel(month),
			title: `${monthLabel(month)}: ${actual.get(month)} hired of ${oneDecimal(
				plan
			)} planned`,
			ratio: `${actual.get(month)}/${oneDecimal(plan)}`,
		};
	});
	const plannedTotal = pyRound1([...planned.values()].reduce((sum, value) => sum + value, 0));
	const actualTotal = joined.length;
	if (!plannedTotal && !actualTotal) return { empty: true, stats: null, rows: [] };
	return {
		empty: false,
		stats: {
			"Planned hires": oneDecimal(plannedTotal),
			"Actual hires": String(actualTotal),
			Remaining: oneDecimal(Math.max(plannedTotal - actualTotal, 0)),
			Overall: `${actualTotal}/${oneDecimal(plannedTotal)}`,
		},
		rows,
	};
};

// ---- Job pipeline ----

const newestFirst = (a, b) => {
	const [x, y] = [postedOf(a), postedOf(b)];
	return x === y ? (a.name < b.name ? 1 : -1) : x < y ? 1 : -1;
};

export const deskPipeline = async (api, { search = "", department = "", limit = 5 } = {}) => {
	const filters = [["status", "=", "Open"]];
	if (search.trim()) filters.push(["job_title", "like", `%${search.trim()}%`]);
	if (department) filters.push(["department", "=", department]);
	const [jobs, stages, closed] = await Promise.all([
		listAll(api, "Job Opening", filters, JOB_FIELDS),
		orderedStages(api),
		closedStatuses(api),
	]);
	const top = [...jobs].sort(newestFirst).slice(0, limit);
	const groups = top.length
		? await grouped(
				api,
				"Job Applicant",
				["job_title", "status", "custom_nh_stage"],
				[["job_title", "in", top.map((job) => job.name)]],
				"job_title, status, custom_nh_stage"
		  )
		: [];
	const rows = top.map((job) => {
		const own = groups.filter((group) => group.job_title === job.name);
		const sum = (list) => list.reduce((total, group) => total + Number(group.count), 0);
		const active = own.filter((group) => !closed.includes(group.status));
		const perStage = {};
		for (const stage of stages) {
			perStage[stage] = sum(active.filter((group) => group.custom_nh_stage === stage));
		}
		return {
			name: job.name,
			title: job.job_title,
			department: labelOf(job.department),
			applied: sum(own),
			active: sum(active),
			hired: sum(own.filter((group) => group.status === "Accepted")),
			perStage,
		};
	});
	return { total: jobs.length, stages, rows };
};

/** The pipeline as the table writes it, for the stage columns the page shows. */
export const pipelineView = (desk, columns) =>
	desk.rows.map((row) => ({
		title: row.title,
		department: row.department,
		applied: String(row.applied),
		active: String(row.active),
		hired: String(row.hired),
		stages: Object.fromEntries(
			columns.map((stage) => [
				stage,
				row.perStage[stage] ? String(row.perStage[stage]) : "-",
			])
		),
	}));
