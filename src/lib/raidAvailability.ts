export const raidSurveyDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type RaidSurveyDay = (typeof raidSurveyDays)[number];

export type RaidSurveyAvailability = {
  days: Partial<Record<RaidSurveyDay, string>>;
  startTimes: string[];
};

export const raidStartTimeQuestion = "Raid Times";

export const readRaidAvailability = (answerFor: (question: string) => string): RaidSurveyAvailability => {
  const days: RaidSurveyAvailability["days"] = {};
  for (const day of raidSurveyDays) {
    const answer = answerFor(day).trim();
    if (answer) days[day] = answer;
  }
  const startTimes = answerFor(raidStartTimeQuestion).split(",").map((time) => time.trim()).filter(Boolean);
  return { days, startTimes: [...new Set(startTimes)] };
};

const timeOfDay = (value: string) => {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i.exec(value);
  return match ? (Number(match[1]) % 12 + (match[3].toUpperCase() === "PM" ? 12 : 0)) * 60 + Number(match[2] ?? 0) : Infinity;
};

export const getRaidStartTimes = (schedules: readonly (RaidSurveyAvailability | undefined)[]) =>
  [...new Set(schedules.flatMap((schedule) => schedule?.startTimes ?? []))].sort((left, right) =>
    timeOfDay(left) - timeOfDay(right) || left.localeCompare(right),
  );

export const raidAvailabilityLabels = {
  available: "Available",
  sometimes: "Sometimes",
  unavailable: "Unavailable",
  "time-not-selected": "Time not selected",
  unknown: "No answer",
} as const;
type SlotAvailability = keyof typeof raidAvailabilityLabels;

export const getRaidDayAvailability = (schedule: RaidSurveyAvailability | undefined, day: RaidSurveyDay) => {
  switch (schedule?.days[day]?.toLowerCase()) {
    case "available": return "available";
    case "sometimes available": return "sometimes";
    case "unavailable": return "unavailable";
    default: return "unknown";
  }
};

export const getRaidSlotAvailability = (
  schedule: RaidSurveyAvailability | undefined, day: RaidSurveyDay, time: string,
): SlotAvailability => {
  const dayStatus = getRaidDayAvailability(schedule, day);
  if (dayStatus === "unavailable") return dayStatus;
  if (dayStatus === "unknown" || !schedule?.startTimes.length) return "unknown";
  return schedule.startTimes.includes(time) ? dayStatus : "time-not-selected";
};

export const getRaidAvailabilityGrid = (schedules: readonly (RaidSurveyAvailability | undefined)[], times: readonly string[]) =>
  raidSurveyDays.flatMap((day) => times.map((time) => {
    const counts: Record<SlotAvailability, number> = { available: 0, sometimes: 0, unavailable: 0, "time-not-selected": 0, unknown: 0 };
    for (const schedule of schedules) counts[getRaidSlotAvailability(schedule, day, time)] += 1;
    return { day, time, counts };
  }));
