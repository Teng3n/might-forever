import { discordPostDates, readDiscordPostDates } from "../functions/_shared/discord-post-outs";
import assert from "node:assert/strict";
import test from "node:test";
import { groupPostOuts, nightCoverage, parsePostOuts, postOutRange, resolvePostOuts, teamsByNextRaid, upcomingRaids } from "../src/lib/raidPostOuts";
import { createOfficerSessionCookie } from "../functions/_shared/officer-auth";
import { onRequest } from "../functions/api/officer-raid-planner";
import type { D1Database } from "../functions/_shared/character-history";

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

test("officer saves persist nights, including across legacy saves", async () => {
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
  assert.equal((await save(0, [entry])).status, 200);
  assert.equal((await save(1)).status, 200);
  assert.equal((await save(2, ["invalid"])).status, 400);
  const read = async () => (await onRequest({ env, request: new Request(url, { headers: { cookie } }) })).json();
  assert.deepEqual((await read()).plan.postOuts, [entry]);
  assert.equal((await save(2, [])).status, 200);
  assert.deepEqual((await read()).plan.postOuts, []);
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
