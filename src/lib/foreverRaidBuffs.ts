export type ForeverRaidGroup = 1 | 2 | 3 | 4;

export type ForeverRaidBuffPlayer = {
  name: string;
  className: string;
  spec: string;
  group: ForeverRaidGroup;
};

type BuffSource = { className: string; ability: string; specs?: readonly string[] };
type BuffRule = {
  name: string;
  scope: "raid" | "party" | "debuff" | "utility";
  sources: readonly BuffSource[];
  note?: string;
  singleProviderLabel?: string;
  countBlessings?: boolean;
};

const classSource = (className: string, ability: string): BuffSource => ({ className, ability });
const shadowSource = (ability: string): BuffSource => ({ className: "Priest", ability, specs: ["Shadow", "Shadow Magic"] });

// Scope and stacking follow Blizzard's October 15 and November 2 Forever notes and current spell tooltips.
const rules: readonly BuffRule[] = [
  { name: "Mark / Gift of the Wild", scope: "raid", sources: [classSource("Druid", "Mark / Gift of the Wild")] },
  { name: "Fortitude", scope: "raid", sources: [classSource("Priest", "Power Word / Prayer of Fortitude")] },
  { name: "Divine Spirit", scope: "raid", sources: [classSource("Priest", "Divine Spirit / Prayer of Spirit")], note: "Baseline for all Priests in Forever." },
  { name: "Arcane Intellect", scope: "raid", sources: [classSource("Mage", "Arcane Intellect / Arcane Brilliance")] },
  {
    name: "Paladin blessings", scope: "raid", sources: [classSource("Paladin", "Kings, Might or Wisdom")], countBlessings: true,
    note: "Greater Blessings target a class across the raid. Each player can have one blessing from each Paladin. Assign Kings, Might and Wisdom by class.",
  },
  { name: "Battle Shout", scope: "raid", sources: [classSource("Warrior", "Battle Shout")], note: "Melee attack power for nearby raid members." },
  {
    name: "+3% critical strike", scope: "raid",
    sources: [
      { className: "Druid", ability: "Leader of the Pack", specs: ["Feral", "Feral Combat", "Feral Tank", "Feral DPS"] },
      { className: "Druid", ability: "Moonkin Aura", specs: ["Balance", "Moonkin"] },
    ],
    note: "Either aura grants +3% melee, ranged and spell crit within 45 yards. The auras are mutually exclusive. The Druid needs the talent and the corresponding form.",
  },
  {
    name: "Trueshot Aura", scope: "raid", sources: [{ className: "Hunter", ability: "Trueshot Aura", specs: ["Marksmanship"] }],
    note: "Ranged attack power for nearby raid members.",
  },
  { name: "Strength of Earth Totem", scope: "raid", sources: [classSource("Shaman", "Strength of Earth Totem")] },
  {
    name: "Windfury / Grace of Air", scope: "raid", singleProviderLabel: "Choose one totem",
    sources: [classSource("Shaman", "Windfury or Grace of Air Totem")],
    note: "Both totems reach the raid in range. Each Shaman can drop one Air totem, so running both takes two Shamans.",
  },
  { name: "Mana Spring Totem", scope: "party", sources: [classSource("Shaman", "Mana Spring Totem")], note: "Mana regeneration for the Shaman’s party within 30 yards." },
  { name: "Dark Inspiration", scope: "party", sources: [shadowSource("Dark Inspiration")], note: "Shadow Priest talent that grants Spirit to the caster’s party." },
  { name: "Blood Pact", scope: "party", sources: [classSource("Warlock", "Blood Pact")], note: "Party Stamina while the Warlock uses an Imp." },
  {
    name: "Sunder Armor", scope: "debuff", sources: [classSource("Warrior", "Sunder Armor")],
    note: "Keep a Warrior in each 10-player raid when possible so both groups can maintain the armor reduction.",
  },
  {
    name: "Curse of Recklessness", scope: "debuff", singleProviderLabel: "Choose one curse",
    sources: [classSource("Warlock", "Curse of Recklessness")],
    note: "Lowers the target’s armor and prevents it from fleeing or reacting to Fear or Horror. One Curse per Warlock per target, so keeping Recklessness and Elements on the same boss takes two Warlocks.",
  },
  {
    name: "Curse of the Elements", scope: "debuff", singleProviderLabel: "Choose one curse",
    sources: [classSource("Warlock", "Curse of the Elements")],
    note: "Lowers the target’s magic resistances and increases damage taken from all magic schools. One Curse per Warlock per target; Banes use a separate slot.",
  },
  { name: "Healthstones", scope: "utility", sources: [classSource("Warlock", "Create Healthstone")] },
  { name: "Fear Ward", scope: "utility", sources: [classSource("Priest", "Fear Ward")], note: "Single-target fear protection. Baseline for all Priests in Forever." },
  {
    name: "Tranquilizing Shot", scope: "utility",
    sources: [classSource("Hunter", "Tranquilizing Shot")],
    note: "Removes Frenzy on relevant encounters.",
  },
];

const normalize = (value: string) => value.trim().toLowerCase();
const unknownSpec = (spec: string) => ["", "unknown", "unconfirmed"].includes(normalize(spec));

const findSources = (players: readonly ForeverRaidBuffPlayer[], sources: readonly BuffSource[]) => {
  const providers: string[] = [];
  const potential = new Set<string>();
  const providerNames = new Set<string>();
  for (const player of players) {
    for (const source of sources) {
      if (normalize(player.className) !== normalize(source.className)) continue;
      if (!source.specs || source.specs.some((spec) => normalize(spec) === normalize(player.spec))) {
        providers.push(`${player.name} (${source.ability})`);
        providerNames.add(player.name);
      } else if (unknownSpec(player.spec)) {
        potential.add(player.name);
      }
    }
  }
  return { providers, potential: [...potential], count: providerNames.size };
};

const describeSources = ({ providers, potential }: ReturnType<typeof findSources>) => {
  const parts = [];
  if (providers.length) parts.push(providers.join(", "));
  if (potential.length) parts.push(`Confirm spec: ${potential.join(", ")}`);
  return parts.join(". ") || "No planned source";
};

const findSourceState = (players: readonly ForeverRaidBuffPlayer[], sources: readonly BuffSource[]) => {
  const providers = new Set<string>();
  let potential = false;
  for (const player of players) {
    for (const source of sources) {
      if (normalize(player.className) !== normalize(source.className)) continue;
      if (!source.specs || source.specs.some((spec) => normalize(spec) === normalize(player.spec))) providers.add(player.name);
      else if (unknownSpec(player.spec)) potential = true;
    }
  }
  return { count: providers.size, potential };
};

export const getForeverRaidBuffStates = (players: readonly ForeverRaidBuffPlayer[], groups: readonly ForeverRaidGroup[]) => {
  const active = players.filter((player) => groups.includes(player.group));
  return rules.map((rule) => {
    if (rule.scope === "party") {
      const coverage = groups.map((group) => findSourceState(active.filter((player) => player.group === group), rule.sources));
      const covered = coverage.filter((entry) => entry.count > 0).length;
      const needsSpec = coverage.some((entry) => entry.potential);
      return {
        scope: rule.scope,
        state: groups.length > 0 && covered === groups.length ? "covered" : covered || needsSpec ? "partial" : "missing",
      } as const;
    }

    const sources = findSourceState(active, rule.sources);
    const available = sources.count > 0;
    return {
      scope: rule.scope,
      state: available ? rule.singleProviderLabel && sources.count === 1 ? "partial" : "covered" : sources.potential ? "partial" : "missing",
    } as const;
  });
};

export const getForeverRaidBuffCoverage = (players: readonly ForeverRaidBuffPlayer[], groups: readonly ForeverRaidGroup[]) => {
  const active = players.filter((player) => groups.includes(player.group));
  return rules.map((rule) => {
    const requirement = rule.sources.map((source) => `${source.className} (${source.ability})`).join(" or ");
    if (rule.scope === "party") {
      const coverage = groups.map((group) => ({ group, ...findSources(active.filter((player) => player.group === group), rule.sources) }));
      const covered = coverage.filter((entry) => entry.providers.length > 0).map((entry) => `G${entry.group}`);
      const allCovered = groups.length > 0 && covered.length === groups.length;
      const needsSpec = coverage.some((entry) => entry.potential.length > 0);
      const state = allCovered ? "covered" : covered.length || needsSpec ? "partial" : "missing";
      return {
        name: rule.name, scope: rule.scope, state,
        label: covered.length ? covered.join(", ") : needsSpec ? "Check spec" : "Missing",
        detail: [...coverage.map((entry) => `G${entry.group}: ${describeSources(entry)}`), `Source: ${requirement}`, rule.note].filter(Boolean).join("\n"),
      } as const;
    }

    const sources = findSources(active, rule.sources);
    const available = sources.providers.length > 0;
    const optionLabel = sources.count === 1 ? rule.singleProviderLabel : undefined;
    const state = available ? optionLabel ? "partial" : "covered" : sources.potential.length ? "partial" : "missing";
    const label = available
      ? optionLabel ?? (rule.countBlessings ? `${Math.min(sources.count, 3)} per player` : "Available")
      : sources.potential.length ? "Check spec" : "Missing";
    return {
      name: rule.name, scope: rule.scope, state, label,
      detail: [describeSources(sources), !available && `Source: ${requirement}`, rule.note].filter(Boolean).join("\n"),
    } as const;
  });
};
