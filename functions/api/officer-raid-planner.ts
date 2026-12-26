import {
  hasOfficerPasswordConfig,
  hasValidOfficerSession,
  jsonResponse,
  safeParseJson,
  type OfficerAuthEnv,
} from "../_shared/officer-auth";
import type { D1Database } from "../_shared/character-history";
import { parsePostOuts, type PostOut } from "../../src/lib/raidPostOuts";
import { raidRoles, type RaidRole } from "../../src/lib/raidRoles";

interface RaidPlannerEnv extends OfficerAuthEnv {
  HISTORY_DB?: D1Database;
}

interface PagesContext {
  request: Request;
  env: RaidPlannerEnv;
}

type RaidGroup = 1 | 2 | 3 | 4;

interface RaidAssignment {
  characterSlug: string;
  assignedRole: RaidRole;
  assignedSpec: string;
  offspecTank: boolean;
  offspecHealer: boolean;
  raidGroup: RaidGroup;
}

interface RaidTeam {
  id: "team-a" | "team-b";
  name: string;
  locked: boolean;
  assignments: RaidAssignment[];
}

interface RaidPlan {
  postOuts: PostOut[];
  teams: RaidTeam[];
  ignoredPosts: string[];
}

interface PlanRow {
  version: number;
  plan_json: string;
  updated_at: string;
}

const allowedRoles = new Set<RaidRole>(raidRoles);
const allowedTeamIds = new Set<RaidTeam["id"]>(["team-a", "team-b"]);
const allowedRaidGroups = new Set<RaidGroup>([1, 2, 3, 4]);
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const emptyPlan = (): RaidPlan => ({
  postOuts: [],
  ignoredPosts: [],
  teams: [
    { id: "team-a", name: "Raid Team A", locked: false, assignments: [] },
    { id: "team-b", name: "Raid Team B", locked: false, assignments: [] },
  ],
});

const parseAssignment = (value: unknown): RaidAssignment | null => {
  if (!value || typeof value !== "object") return null;

  const row = value as Record<string, unknown>;
  const characterSlug = typeof row.characterSlug === "string" ? row.characterSlug.trim().toLowerCase() : "";
  const assignedRole = row.assignedRole as RaidRole;
  const assignedSpec = typeof row.assignedSpec === "string" ? row.assignedSpec.trim().slice(0, 64) : "";
  const requestedRaidGroup = typeof row.raidGroup === "number" ? row.raidGroup : 0;
  const raidGroup = allowedRaidGroups.has(requestedRaidGroup as RaidGroup)
    ? (requestedRaidGroup as RaidGroup)
    : 1;

  if (
    !slugPattern.test(characterSlug) ||
    !allowedRoles.has(assignedRole) ||
    !assignedSpec
  ) {
    return null;
  }

  return {
    characterSlug,
    assignedRole,
    assignedSpec,
    offspecTank: row.offspecTank === true,
    offspecHealer: row.offspecHealer === true,
    raidGroup,
  };
};

const parsePlan = (value: unknown): RaidPlan | null => {
  if (!value || typeof value !== "object" || !Array.isArray((value as Record<string, unknown>).teams)) {
    return null;
  }

  const ignoredPosts = (value as Record<string, unknown>).ignoredPosts ?? [];
  if (!Array.isArray(ignoredPosts) || ignoredPosts.length > 5000 ||
      ignoredPosts.some(id => typeof id !== "string" || !/^\d{17,20}(?::20\d{2}-\d{2}-\d{2})?$/.test(id))) return null;

  const rawTeams = (value as { teams: unknown[] }).teams;

  if (rawTeams.length !== 2) return null;

  const teams: RaidTeam[] = [];
  const teamIds = new Set<string>();
  const assignedSlugs = new Set<string>();

  for (const value of rawTeams) {
    if (!value || typeof value !== "object") return null;

    const row = value as Record<string, unknown>;
    const id = row.id as RaidTeam["id"];
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 60) : "";
    const rawAssignments = Array.isArray(row.assignments) ? row.assignments : [];

    if (!allowedTeamIds.has(id) || teamIds.has(id) || !name || rawAssignments.length > 20) return null;

    const assignments: RaidAssignment[] = [];
    const groupCounts = new Map<RaidGroup, number>();

    for (const rawAssignment of rawAssignments) {
      const assignment = parseAssignment(rawAssignment);

      if (!assignment || assignedSlugs.has(assignment.characterSlug)) return null;

      const rawRaidGroup =
        rawAssignment && typeof rawAssignment === "object"
          ? (rawAssignment as Record<string, unknown>).raidGroup
          : undefined;
      if (!allowedRaidGroups.has(rawRaidGroup as RaidGroup)) {
        // Preserve positions from old plans that predate numbered groups.
        const compatibleGroups: RaidGroup[] = (rawAssignment as Record<string, unknown>).subgroup === "B" ? [3, 4] : [1, 2, 3, 4];
        assignment.raidGroup = compatibleGroups.find((group) => (groupCounts.get(group) ?? 0) < 5) ?? 4;
      }

      assignedSlugs.add(assignment.characterSlug);
      const groupCount = (groupCounts.get(assignment.raidGroup) ?? 0) + 1;
      if (groupCount > 5) return null;
      groupCounts.set(assignment.raidGroup, groupCount);
      assignments.push(assignment);
    }

    teamIds.add(id);
    teams.push({ id, name, locked: row.locked === true, assignments });
  }

  return {
    teams: teams.sort((left, right) => left.id.localeCompare(right.id)),
    postOuts: parsePostOuts((value as Record<string, unknown>).postOuts) ?? [],
    ignoredPosts: [...new Set<string>(ignoredPosts)],
  };
};

const readPlan = async (db: D1Database) => {
  const row = await db
    .prepare("SELECT version, plan_json, updated_at FROM officer_raid_plans WHERE id = ?")
    .bind("default")
    .first<PlanRow>();

  if (!row) {
    return { plan: emptyPlan(), version: 0, updatedAt: null };
  }

  try {
    return {
      plan: parsePlan(JSON.parse(row.plan_json)) ?? emptyPlan(),
      version: row.version,
      updatedAt: row.updated_at,
    };
  } catch {
    console.error("[officer-raid-planner] Saved plan JSON is invalid.");
    return { plan: emptyPlan(), version: row.version, updatedAt: row.updated_at };
  }
};

export const onRequest = async ({ request, env }: PagesContext) => {
  if (request.method !== "GET" && request.method !== "PUT") {
    return jsonResponse({ ok: false, message: "Method not allowed." }, 405, { Allow: "GET, PUT" });
  }

  if (!hasOfficerPasswordConfig(env)) {
    console.error("[officer-raid-planner] Officer authentication is not configured.");
    return jsonResponse({ ok: false, message: "Unable to load the raid planner." }, 500);
  }

  if (!(await hasValidOfficerSession(request, env))) {
    return jsonResponse({ ok: false, message: "Officer access required." }, 401);
  }

  if (!env.HISTORY_DB) {
    console.error("[officer-raid-planner] HISTORY_DB is not bound.");
    return jsonResponse({ ok: false, message: "Raid-plan storage is not connected." }, 503);
  }

  if (request.method === "GET") {
    const saved = await readPlan(env.HISTORY_DB);
    return jsonResponse({ ok: true, ...saved });
  }

  const body = await safeParseJson(request);

  if (!body || typeof body !== "object") {
    return jsonResponse({ ok: false, message: "Invalid raid plan." }, 400);
  }

  const record = body as Record<string, unknown>;
  const expectedVersion = typeof record.version === "number" && Number.isInteger(record.version) ? record.version : -1;
  const plan = parsePlan(record.plan);

  if (expectedVersion < 0 || !plan) {
    return jsonResponse({ ok: false, message: "Invalid raid plan." }, 400);
  }

  const planRecord = record.plan as Record<string, unknown>;
  if (Object.hasOwn(planRecord, "postOuts") && !parsePostOuts(planRecord.postOuts)) {
    return jsonResponse({ ok: false, message: "Invalid post-out dates or character names." }, 400);
  }
  if (!Object.hasOwn(planRecord, "ignoredPosts") || !Object.hasOwn(planRecord, "postOuts")) {
    const existing = await readPlan(env.HISTORY_DB);
    if (!Object.hasOwn(planRecord, "ignoredPosts")) plan.ignoredPosts = existing.plan.ignoredPosts;
    if (!Object.hasOwn(planRecord, "postOuts")) plan.postOuts = existing.plan.postOuts;
  }

  const updatedAt = new Date().toISOString();
  const nextVersion = expectedVersion + 1;
  const result = await env.HISTORY_DB.prepare(
    `INSERT INTO officer_raid_plans (id, version, plan_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       version = excluded.version,
       plan_json = excluded.plan_json,
       updated_at = excluded.updated_at
     WHERE officer_raid_plans.version = ?`,
  )
    .bind("default", nextVersion, JSON.stringify(plan), updatedAt, expectedVersion)
    .run();

  if ((result.meta?.changes ?? 0) === 0) {
    const latest = await readPlan(env.HISTORY_DB);
    return jsonResponse(
      {
        ok: false,
        message: "This plan changed in another session. Reload before saving again.",
        version: latest.version,
        updatedAt: latest.updatedAt,
      },
      409,
    );
  }

  return jsonResponse({ ok: true, plan, version: nextVersion, updatedAt });
};
