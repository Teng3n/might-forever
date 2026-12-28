import { discordPostDates, readDiscordPostDates } from "../functions/_shared/discord-post-outs";
import assert from "node:assert/strict";
import test from "node:test";
import { groupPostOuts, nightCoverage, parsePostOuts, postOutRange, resolvePostOuts, teamsByNextRaid, upcomingRaids } from "../src/lib/raidPostOuts";
import { linkRecruit, matchRecruits, parseRecruits, type RaidRecruit } from "../src/lib/raidRecruits";
import { createOfficerSessionCookie } from "../functions/_shared/officer-auth";
import { onRequest } from "../functions/api/officer-raid-planner";
import {
  inheritedTeams, lockoutStart, placeRaider, publicationWeeks, raidColumns, rosterDrafts, rosterGroups, availableRaiders, publicationNights, publicationWindows, teamDates, teamWithPlayer,
  categoryFor, groupAvailableRaiders, type RaidAssignment, type RaidPlan,
} from "../src/lib/raidLockouts";
import type { D1Database } from "../functions/_shared/character-history";

const tank = (characterSlug: string): RaidAssignment => ({
  characterSlug, assignedRole: "Tank", assignedSpec: "Protection", raidGroup: 1, offspecTank: false, offspecHealer: false,
});
const initialPlan = (): RaidPlan => ({
  teams: [
    { id: "team-a", name: "A", locked: false, assignments: [tank("bad-pawsture")] },
    { id: "team-b", name: "B", locked: false, assignments: [tank("tengen-ryn")] },
  ],
  recruits: [], postOuts: [], ignoredPosts: [], lockouts: {}, playerCategories: {},
});

test("two rolling weeks show four boards and eight dates in order, including the year boundary", () => {
  const nights = upcomingRaids(new Date("2026-12-27T17:00:00Z"), 2);
  const columns = raidColumns(nights);
  assert.deepEqual(columns.map(days => days.map(n => n.date)), [
    ["2026-12-27", "2026-12-28", "2026-12-30", "2026-12-31"],
    ["2027-01-03", "2027-01-04", "2027-01-06", "2027-01-07"],
  ]);
  const drafts = rosterDrafts(initialPlan());
  const groups = rosterGroups(nights, new Set(["2026-12-28", "2027-01-07"]), drafts);
  assert.deepEqual(groups.map(g => g.views.length), [1, 2, 1]);
  const boards = groups.flatMap(g => g.views);
  assert.deepEqual(boards.map(b => [b.team.id, b.date, b.lockout]), [
    ["team-a", "2026-12-28", "2026-12-22"], ["team-b", "2026-12-30", "2026-12-29"],
    ["team-a", "2027-01-03", "2026-12-29"], ["team-b", "2027-01-07", "2027-01-05"],
  ]);
  assert.notEqual(boards[0].team, boards[2].team);
  for (const date of ["2026-12-30", "2027-01-03", "2027-01-04"]) {
    const pair = publicationNights(nights, date, new Set());
    assert.deepEqual(pair.map(n => lockoutStart(n.date)), ["2026-12-29", "2026-12-29"]);
    const dates = Object.fromEntries(pair.map(n => [n.teamId, n.date]));
    assert.ok(publicationWindows(nights).some(window => publicationWeeks(window, dates)));
  }
  assert.equal(publicationWeeks(columns[0], { "team-a": "2027-01-03", "team-b": "2027-01-07" }), null);
  assert.deepEqual(publicationWeeks(columns[1], { "team-a": "2027-01-03", "team-b": "2027-01-07" }),
    { "team-a": "2026-12-29", "team-b": "2027-01-05" });
});

test("partial raid pairs never cross resets and editing the last Sunday leaves earlier nights alone", () => {
  const nights = upcomingRaids(new Date("2026-12-28T07:00:00Z"), 2);
  const drafts = rosterDrafts(initialPlan());
  const selected = new Set(["2027-01-03", "2027-01-10"]);
  const groups = rosterGroups(nights, selected, drafts);
  assert.deepEqual(groups.map(g => g.views.length), [1, 2, 2]);
  const boards = groups.flatMap(g => g.views);
  assert.deepEqual(boards.map(b => b.dates.map(n => n.date)), [
    ["2026-12-28"], ["2026-12-30", "2026-12-31"], ["2027-01-03", "2027-01-04"],
    ["2027-01-06", "2027-01-07"], ["2027-01-10"],
  ]);
  boards[4].team.assignments = [];
  drafts.commit(boards[4].lockout);
  assert.equal(drafts.at(nights[0]).assignments.length, 1);
  assert.equal(drafts.at(nights[4]).assignments.length, 1);
  assert.equal(drafts.at(nights[7]).assignments.length, 0);
  for (const night of nights) {
    const pair = publicationNights(nights, night.date, selected);
    assert.equal(pair.length, 2);
    assert.ok(pair.includes(night));
    assert.ok(publicationWindows(nights).some(column => pair.every(n => column.includes(n))));
  }
  const tuesday = upcomingRaids(new Date("2027-03-09T20:00:00Z"), 2);
  assert.deepEqual(rosterGroups(tuesday, selected, drafts).map(g => g.views.length), [2, 2]);
});

test("the pool excludes both rosters in the selected lockout and only that night's absences", () => {
  const drafts = rosterDrafts(initialPlan());
  const members = ["bad-pawsture", "tengen-ryn", "sub"].map(slug => ({ slug, level: 60 }));
  members.push({ slug: "alt", level: 59 });
  const outs = [{ characterSlug: "sub", date: "2026-12-27" }];
  const pool = (date: string) => availableRaiders(members, drafts.week(lockoutStart(date)), outs, [{ teamId: "team-a", date }], 60).map(m => m.slug);
  drafts.week("2026-12-29")[0].assignments = [];
  assert.deepEqual(pool("2026-12-27"), []);
  assert.deepEqual(pool("2026-12-28"), ["sub"]);
  assert.deepEqual(pool("2026-12-30"), ["bad-pawsture", "sub"]);
});

test("a lockout shares one pool across both schedules, with partial absences and no cross-reset leakage", () => {
  const nights = upcomingRaids(new Date("2026-12-27T19:00:00Z"), 2);
  const drafts = rosterDrafts(initialPlan());
  const roster = ["bad-pawsture", "tengen-ryn", "away", "sub", "free"].map(slug => ({ slug, level: 60 }));
  const outs = [
    ...nights.slice(2, 6).map(night => ({ characterSlug: "away", date: night.date })),
    ...nights.slice(2, 4).map(night => ({ characterSlug: "sub", date: night.date })),
  ];
  const pool = (selected: string[]) => {
    const week = rosterGroups(nights, new Set(selected), drafts)[1];
    return availableRaiders(roster, drafts.week(week.lockout), outs, week.views.flatMap(v => v.dates), 60)
      .map(m => [m.slug, m.missed.map(n => n.date)]);
  };
  const expected = [["sub", ["2026-12-30", "2026-12-31"]], ["free", []]];
  assert.deepEqual(pool([]), expected);
  assert.deepEqual(pool(["2026-12-31", "2027-01-04"]), expected);
  assert.deepEqual(availableRaiders(roster, drafts.week("2026-12-22"), outs, nights.slice(0, 2), 60)
    .map(m => m.slug), ["away", "sub", "free"]);
  drafts.week("2026-12-29")[0].assignments.push(tank("sub"));
  assert.deepEqual(pool([]), [["free", []]]);
});

test("raider categories order only eligible characters and follow them across resets", () => {
  const plan = initialPlan();
  plan.playerCategories = { "bad-pawsture": "main", sub: "backup", healer: "main" };
  const roster = ["new", "sub", "healer", "bad-pawsture"].map(slug => ({ slug, level: 60 }));
  const drafts = rosterDrafts(plan);
  const groups = (date: string) => groupAvailableRaiders(plan, availableRaiders(roster,
    drafts.week(lockoutStart(date)), [{ characterSlug: "healer", date: "2026-12-27" }], [{ teamId: "team-a", date }], 60))
    .map(group => [group.id, group.members.map(member => member.slug)]);
  assert.deepEqual(groups("2026-12-27"), [["backup", ["sub"]], ["unknown", ["new"]]]);
  drafts.week("2026-12-29")[0].assignments = [];
  drafts.commit("2026-12-29");
  assert.deepEqual(groups("2026-12-30"), [
    ["main", ["healer", "bad-pawsture"]], ["backup", ["sub"]], ["unknown", ["new"]],
  ]);
  delete plan.playerCategories.sub;
  assert.equal(categoryFor(plan, "sub"), "unknown");
  assert.deepEqual(groups("2026-12-27"), [["unknown", ["new", "sub"]]]);
});

test("Tuesday reset separates Saturday's next two teams but joins Tuesday's upcoming teams", () => {
  const saturday = upcomingRaids(new Date("2026-12-26T21:00:00Z"));
  const tuesday = upcomingRaids(new Date("2026-12-29T21:00:00Z"));
  assert.deepEqual(publicationWeeks(saturday), { "team-a": "2026-12-22", "team-b": "2026-12-29" });
  assert.deepEqual(publicationWeeks(tuesday), { "team-a": "2026-12-29", "team-b": "2026-12-29" });
  assert.equal(publicationWeeks(tuesday, { "team-a": "2026-12-27", "team-b": "2026-12-30" }), null);
  assert.deepEqual(teamDates("2026-12-29", "team-a"), ["2027-01-03", "2027-01-04"]);
  assert.equal(lockoutStart("2027-03-15"), "2027-03-09");
  assert.equal(lockoutStart("2027-03-16"), "2027-03-16");
});

test("a substitute can cover Wednesday without being removed from the preceding Sunday", () => {
  const plan = initialPlan();
  const drafts = rosterDrafts(plan);
  const first = drafts.week("2026-12-22");
  const second = drafts.week("2026-12-29");
  const bad = first[0].assignments[0];
  assert.equal(placeRaider(second, "team-b", bad, 1, { replace: "tengen-ryn" }), null);
  drafts.commit("2026-12-29");
  assert.equal(teamWithPlayer(first, bad.characterSlug)?.id, "team-a");
  assert.equal(teamWithPlayer(second, bad.characterSlug)?.id, "team-b");
  assert.equal(second[0].assignments.length, 0);
  assert.equal(second[1].assignments.length, 1);
  assert.equal(first[1].assignments[0].characterSlug, "tengen-ryn");
  assert.notEqual(second[1].assignments[0], bad);
  const reloaded = rosterDrafts(JSON.parse(JSON.stringify(plan)));
  assert.equal(reloaded.at({ teamId: "team-a", date: "2026-12-28" }).assignments.length, 1);
  assert.equal(reloaded.at({ teamId: "team-a", date: "2027-01-03" }).assignments.length, 0);
  assert.equal(reloaded.at({ teamId: "team-b", date: "2027-01-06" }).assignments[0].characterSlug, bad.characterSlug);
});

test("an unedited preview inherits changes while explicitly planned resets stay independent", () => {
  const plan = initialPlan();
  const drafts = rosterDrafts(plan);
  drafts.week("2026-12-29");
  drafts.week("2026-12-22")[0].name = "Updated";
  drafts.commit("2026-12-22");
  assert.equal(drafts.week("2026-12-29")[0].name, "Updated");
  drafts.week("2026-12-29")[0].name = "Future";
  drafts.commit("2026-12-29");
  drafts.week("2026-12-22")[0].name = "Earlier";
  drafts.commit("2026-12-22");
  assert.equal(inheritedTeams(plan, "2027-01-05")[0].name, "Future");
});

test("same-week moves and swaps keep a single assignment, and a full group or lock rejects changes", () => {
  const { teams } = initialPlan();
  const player = teams[0].assignments[0];
  teams[1].locked = true;
  assert.ok(placeRaider(teams, "team-b", player, 1));
  teams[1].locked = false;
  assert.equal(placeRaider(teams, "team-b", player, 1, { replace: "tengen-ryn", swap: true }), null);
  assert.equal(teams[0].assignments[0].characterSlug, "tengen-ryn");
  assert.equal(placeRaider(teams, "team-a", player, 2), null);
  assert.equal(teams[1].assignments.length, 0);
  assert.equal(teams[0].assignments.length, 2);
  teams[1].assignments = Array.from({ length: 5 }, (_, i) => tank("tank-" + i));
  assert.ok(placeRaider(teams, "team-b", player, 1));
  assert.equal(teams[0].assignments.length, 2);
});

test("Saturday rolls forward to Sunday, Monday, Wednesday and Thursday", () => {
  assert.deepEqual(upcomingRaids(new Date("2026-12-26T21:00:00Z")), [
    { teamId: "team-a", date: "2026-12-27" },
    { teamId: "team-a", date: "2026-12-28" },
    { teamId: "team-b", date: "2026-12-30" },
    { teamId: "team-b", date: "2026-12-31" },
  ]);
});

test("boards follow the next team without changing the saved order or assignments", () => {
  const teams = [{ id: "team-a" }, { id: "team-b" }] as const;
  const saved = [...teams];
  const order = (now: string) => teamsByNextRaid(saved, upcomingRaids(new Date(now)));
  assert.deepEqual(order("2026-12-29T06:59:59Z"), [teams[0], teams[1]]);
  assert.deepEqual(order("2026-12-29T07:00:00Z"), [teams[1], teams[0]]);
  assert.deepEqual(order("2026-12-31T07:00:00Z"), [teams[1], teams[0]]);
  assert.deepEqual(order("2027-01-01T07:00:00Z"), [teams[0], teams[1]]);
  assert.deepEqual(saved, teams);
  assert.equal(order("2026-12-30T17:00:00Z")[0], teams[1]);
});

test("keep a raid through the end of the night, then advance across the year", () => {
  assert.equal(upcomingRaids(new Date("2026-12-29T06:59:59Z"))[0].date, "2026-12-28");
  assert.deepEqual(upcomingRaids(new Date("2026-12-29T07:00:00Z")).map(night => night.date),
    ["2026-12-30", "2026-12-31", "2027-01-03", "2027-01-04"]);
});

test("Pacific daylight time and mid-pair changes preserve chronological order", () => {
  assert.equal(upcomingRaids(new Date("2027-03-15T05:59:00Z"))[0].date, "2027-03-14");
  assert.deepEqual(upcomingRaids(new Date("2027-03-15T06:00:00Z")).map(night => night.date),
    ["2027-03-15", "2027-03-17", "2027-03-18", "2027-03-21"]);
});

const entry = { characterSlug: "second-tank", date: "2026-12-23" };

test("holiday absences cover inclusive ranges without filling gaps between individual days", () => {
  const dates = postOutRange("tank", "2026-12-28", "2027-01-01")!;
  assert.equal(dates.length, 5);
  assert.deepEqual(groupPostOuts([...dates, { characterSlug: "tank", date: "2026-12-22" }]), [
    { characterSlug: "tank", start: "2026-12-22", end: "2026-12-22" },
    { characterSlug: "tank", start: "2026-12-28", end: "2027-01-01" },
  ]);
  assert.equal(postOutRange("tank", "2026-12-28", "2026-12-22"), null);
});

test("only scheduled absences affect available roles, off-specs stay separate", () => {
  const players = [
    { characterSlug: "tank", assignedRole: "Tank" },
    { characterSlug: "second-tank", assignedRole: "Tank" },
    { characterSlug: "backup", assignedRole: "Melee DPS", offspecTank: true },
    { characterSlug: "priest", assignedRole: "Healer" },
  ];
  const posts = [entry, { ...entry, characterSlug: "another-team" }];
  const night = nightCoverage(players, posts, entry.date);
  assert.deepEqual(night.out, [players[1]]);
  assert.deepEqual([night.tanks, night.healers, night.dps], [1, 1, 1]);
  assert.equal(nightCoverage(players, posts, "2026-12-24").tanks, 2);
  assert.equal(nightCoverage(players, [], entry.date).available.length, 4);
  assert.equal(players.length, 4);
});

test("reject malformed dates and slugs, drop Discord text and repeated dates", () => {
  assert.deepEqual(parsePostOuts([{ ...entry, text: "private" }, entry]), [entry]);
  for (const date of ["2026-02-29", "today", "2026-13-01", null]) {
    assert.equal(parsePostOuts([{ ...entry, date }]), null);
  }
  assert.equal(parsePostOuts([{ ...entry, characterSlug: "bad slug" }]), null);
});

const plannerFixture = async () => {
  let stored: unknown = null;
  const env = {
    SYNC_TRIGGER_PASSWORD: "fixture",
    HISTORY_DB: {
      prepare: () => ({
        bind: (_key: string, version: number, plan_json: string, updated_at: string) => ({
          first: async () => stored,
          run: async () => {
            stored = { version, plan_json, updated_at };
            return { meta: { changes: 1 } };
          },
        }),
      }),
    } as unknown as D1Database,
  };
  const url = "https://example.org/api/officer-raid-planner";
  assert.equal((await onRequest({ env, request: new Request(url) })).status, 401);
  const cookie = (await createOfficerSessionCookie(env)).split(";")[0];
  const teams = ["team-a", "team-b"].map(id => ({ id, name: id, assignments: [] }));
  const save = (version: number, postOuts?: unknown) => onRequest({ env, request: new Request(url, {
    method: "PUT", headers: { cookie }, body: JSON.stringify({ version, plan: { teams, postOuts } }),
  }) });
  const read = async () => (await onRequest({ env, request: new Request(url, { headers: { cookie } }) })).json();
  const put = (version: number, plan: unknown) => onRequest({ env, request: new Request(url, {
    method: "PUT", headers: { cookie }, body: JSON.stringify({ version, plan }),
  }) });
  return { read, save, put };
};

const recruit: RaidRecruit = { slug: "recruit-" + "1".repeat(32), name: "Nora North", className: "Warrior", role: "Tank" };
const joined = { name: "Nora North", slug: "nora-north", level: 60, className: "Warrior" };

test("temporary raiders are eligible before joining and match by unique full name, class and level", () => {
  const plan = initialPlan();
  plan.recruits = [recruit];
  const members = [{ ...recruit, recruit: true, level: null }, { ...joined, level: 12 }];
  const nights = upcomingRaids(new Date("2026-12-29T20:00:00Z"));
  assert.deepEqual(availableRaiders(members, plan.teams, [], nights, 60).map(p => p.slug), [recruit.slug]);
  plan.teams[0].assignments.push(tank(recruit.slug));
  plan.lockouts["2026-12-29"] = structuredClone(plan.teams);
  plan.playerCategories[recruit.slug] = "main";
  plan.postOuts = [{ characterSlug: recruit.slug, date: nights[0].date }];
  assert.deepEqual(availableRaiders(members, plan.teams, [], nights, 60), []);
  for (const guild of [[{ ...joined, level: 59 }], [{ ...joined, className: "Mage" }],
    [{ ...joined, name: "Nora West" }], [joined, { ...joined, slug: "other" }]]) {
    assert.deepEqual(matchRecruits(plan, guild), []);
  }
  assert.deepEqual(matchRecruits(plan, [joined]), [joined.name]);
  assert.deepEqual(plan.recruits, []);
  assert.deepEqual(plan.playerCategories, { "nora-north": "main" });
  assert.equal(plan.postOuts[0].characterSlug, joined.slug);
  for (const teams of [plan.teams, ...Object.values(plan.lockouts)]) assert.deepEqual(teams[0].assignments[1], tank(joined.slug));
});

test("manual linking rejects a duplicate in any saved week without partially changing the plan", () => {
  const plan = initialPlan();
  plan.recruits = [recruit];
  plan.teams[0].assignments.push(tank(recruit.slug));
  plan.lockouts["2026-12-29"] = structuredClone(plan.teams);
  plan.lockouts["2026-12-29"][1].assignments.push(tank(joined.slug));
  const before = structuredClone(plan);
  assert.equal(linkRecruit(plan, recruit.slug, joined), false);
  assert.deepEqual(plan, before);
  assert.equal(linkRecruit(plan, recruit.slug, { ...joined, name: "Another Name", slug: "another-name" }), true);
  assert.equal(plan.teams[0].assignments[1].characterSlug, "another-name");
});

test("officer saves keep recruits, reject invalid or orphaned placeholders and preserve legacy clients", async () => {
  const { read, put, save } = await plannerFixture();
  const plan = initialPlan();
  plan.recruits = [recruit];
  assert.equal((await put(0, plan)).status, 200);
  assert.equal((await save(1)).status, 200);
  assert.deepEqual((await read()).plan.recruits, [recruit]);
  for (const bad of [{ name: "@everyone" }, { role: "Healer" }, { slug: "somebody" }, { className: "other" }]) {
    assert.equal((await put(2, { ...plan, recruits: [{ ...recruit, ...bad }] })).status, 400);
  }
  assert.equal(parseRecruits([recruit, { ...recruit, name: "NORA north", slug: "recruit-" + "2".repeat(32) }]), null);
  plan.teams[0].assignments.push(tank(recruit.slug));
  assert.equal((await put(2, { ...plan, recruits: [] })).status, 400);
  assert.equal((await put(2, plan)).status, 200);
  assert.deepEqual((await read()).plan, plan);
});

test("category saves survive legacy clients, validate entries and allow clearing without creating a lockout", async () => {
  const { read, put, save } = await plannerFixture();
  assert.deepEqual((await read()).plan.playerCategories, {});
  const plan = initialPlan();
  plan.playerCategories = { "bad-pawsture": "main", "sub": "backup" };
  assert.equal((await put(0, plan)).status, 200);
  assert.deepEqual((await read()).plan, plan);
  assert.equal((await save(1)).status, 200);
  assert.deepEqual((await read()).plan.playerCategories, plan.playerCategories);
  for (const playerCategories of [[], null, "main", { "bad slug": "main" }, { sub: "other" }, { sub: 123 }]) {
    assert.equal((await put(2, { ...plan, playerCategories })).status, 400);
  }
  assert.deepEqual((await read()).plan.playerCategories, plan.playerCategories);
  assert.equal((await put(2, { ...plan, playerCategories: {} })).status, 200);
  assert.deepEqual((await read()).plan.playerCategories, {});
});

test("officer saves persist nights, including across legacy saves", async () => {
  const { read, save, put: putPlan } = await plannerFixture();
  assert.equal((await save(0, [entry])).status, 200);
  assert.equal((await save(1)).status, 200);
  assert.equal((await save(2, ["invalid"])).status, 400);
  assert.deepEqual((await read()).plan.postOuts, [entry]);
  assert.equal((await save(2, [])).status, 200);
  assert.deepEqual((await read()).plan.postOuts, []);

  const weekly = initialPlan();
  const put = (version: number) => putPlan(version, weekly);
  weekly.lockouts["2026-12-22"] = structuredClone(weekly.teams);
  const next = weekly.lockouts["2026-12-29"] = structuredClone(weekly.teams);
  next[1].assignments.push(tank("bad-pawsture"));
  assert.equal((await put(3)).status, 400);
  next[0].assignments = [];
  assert.equal((await put(3)).status, 200);
  assert.deepEqual((await read()).plan.lockouts, weekly.lockouts);
  assert.equal((await save(4)).status, 409);
  weekly.lockouts["2026-12-30"] = next;
  assert.equal((await put(4)).status, 400);
});

test("Discord dates cover shorthand, Pacific time and holiday rollover", () => {
  const time = "2026-12-20T00:12:19Z";
  const days = discordPostDates("gone next week for xmas 12/23 -29th", time);
  assert.equal(days.length, 7);
  assert.deepEqual(days.slice(4, 6), ["2026-12-27", "2026-12-28"]);
  assert.deepEqual(discordPostDates("12-28-26 to 01-01-27", time).slice(-2), ["2026-12-31", "2027-01-01"]);
  assert.deepEqual(discordPostDates("tonight", time), ["2026-12-19"]);
  assert.deepEqual(discordPostDates("12/23 and 12/25", time), ["2026-12-23", "2026-12-25"]);
  assert.deepEqual(discordPostDates("can actually make it 12/23", time), []);
  assert.deepEqual(discordPostDates("out 2/30", time), []);
  assert.equal(readDiscordPostDates("1583587917048057907", time, null, "12/22/26"), null);
  assert.deepEqual(readDiscordPostDates("1583587917048057907", time, time, "12/24/26"), ["2026-12-24"]);
});

test("drop finished Discord dates without hiding manual corrections or reopening old reviews", () => {
  const player = { characterName: "Rage Beard", characterSlug: "rage-beard" };
  const post = { names: ["Rage Beard"], timestamp: "2026-12-26T18:00:00Z", hidden: false, url: "" };
  const same = { ...post, id: "same", dates: discordPostDates("same", post.timestamp) };
  const manual = [{ characterSlug: player.characterSlug, date: "2026-12-30" }];
  const result = resolvePostOuts([player], [
    { ...post, id: "ended", dates: ["2026-12-27", "2026-12-28"] },
    { ...post, id: "partial", dates: ["2026-12-28", "2026-12-31"] },
    { ...same, id: "old", timestamp: "2026-12-15T18:00:00Z" },
    { ...same, id: "old-ignored", timestamp: "2026-12-15T18:00:00Z" },
    same,
  ], manual, ["old-ignored"], "2026-12-28", "2026-12-30");
  assert.deepEqual(result.matched.map(({ id, dates }) => [id, dates]), [["partial", ["2026-12-31"]], ["same", []]]);
  assert.deepEqual(result.entries.map(entry => entry.date), ["2026-12-30", "2026-12-31"]);
  assert.deepEqual([...result.pending], ["rage-beard"]);
  assert.deepEqual(resolvePostOuts([player], [same], manual, ["same"], "2026-12-28").entries, manual);
});

test("post-outs follow the player, respect exceptions and disappear when Discord posts are deleted", () => {
  const player = { characterName: "Star Light", characterSlug: "star-light" };
  const post = { id: "1580000000000000000", names: ["Star.Light"], timestamp: "2026-12-20T03:00:00Z",
    dates: ["2026-12-27", "2026-12-28"], hidden: false, url: "" };
  const resolve = (posts = [post], ignored: string[] = []) =>
    resolvePostOuts([player], posts, [], ignored, "2026-12-23");
  assert.equal(resolve().entries.length, 2);
  assert.equal(resolve([post, { ...post, id: "1580000000000000001" }]).entries.length, 2);
  assert.equal(resolve([], []).entries.length, 0);
  assert.equal(resolve([post], [post.id]).entries.length, 0);
  assert.deepEqual(resolve([post], [post.id + ":2026-12-27"]).entries.map(row => row.date), ["2026-12-28"]);
  const hidden = resolve([{ ...post, dates: [], hidden: true }]);
  assert.equal(hidden.entries.length, 0);
  assert.ok(hidden.pending.has(player.characterSlug));
  assert.equal(resolve([{ ...post, names: ["StarLightExtra"] }]).entries.length, 0);
  assert.equal(resolvePostOuts([player, { characterName: "Star Dust", characterSlug: "star-dust" }],
    [{ ...post, names: ["Star"] }], [], []).entries.length, 0);
});
