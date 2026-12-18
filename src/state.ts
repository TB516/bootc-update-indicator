export interface UpdateState {
  readonly ready: boolean;
  readonly stagedAt: Temporal.Instant | null;
}

export interface FinalizeUnitStatus {
  readonly activeState: string;
  readonly activeEnterTimestamp: Temporal.Instant | null;
}

export interface SystemdUpdateSnapshot {
  readonly bootcFinalize: FinalizeUnitStatus;
  readonly ostreeFinalize: FinalizeUnitStatus;
  readonly bootcFetchActiveState: string;
}

export const INITIAL_UPDATE_STATE: UpdateState = {
  ready: false,
  stagedAt: null,
};

export function instantFromMicroseconds(microseconds: number): Temporal.Instant | null {
  if (!Number.isFinite(microseconds) || microseconds <= 0) {
    return null;
  }
  return Temporal.Instant.fromEpochNanoseconds(BigInt(Math.trunc(microseconds)) * 1000n);
}

// bootc starts its finalize unit while bootc-fetch-apply-updates is still pulling, so an
// activating or active fetch suppresses readiness until staging finishes.
export function evaluateUpdateState(snapshot: SystemdUpdateSnapshot): UpdateState {
  if (
    snapshot.bootcFetchActiveState === "activating" ||
    snapshot.bootcFetchActiveState === "active"
  ) {
    return INITIAL_UPDATE_STATE;
  }

  if (snapshot.bootcFinalize.activeState === "active") {
    return {
      ready: true,
      stagedAt: snapshot.bootcFinalize.activeEnterTimestamp,
    };
  }

  if (snapshot.ostreeFinalize.activeState === "active") {
    return {
      ready: true,
      stagedAt: snapshot.ostreeFinalize.activeEnterTimestamp,
    };
  }

  return INITIAL_UPDATE_STATE;
}

export function updateStatesEqual(a: UpdateState, b: UpdateState): boolean {
  if (a.ready !== b.ready) {
    return false;
  }
  if (a.stagedAt === null || b.stagedAt === null) {
    return a.stagedAt === b.stagedAt;
  }
  return a.stagedAt.equals(b.stagedAt);
}

export function formatStagedSubtitle(
  stagedAt: Temporal.Instant | null,
  now: Temporal.Instant = Temporal.Now.instant(),
  timeZone: string = Temporal.Now.timeZoneId(),
): string {
  if (stagedAt === null) {
    return "Applies on next restart";
  }

  if (Temporal.Instant.compare(stagedAt, now) >= 0) {
    return "Downloaded just now";
  }

  const elapsed = stagedAt
    .toZonedDateTimeISO(timeZone)
    .until(now.toZonedDateTimeISO(timeZone), { largestUnit: "day" });

  if (elapsed.days >= 1) {
    return elapsed.days === 1 ? "Downloaded 1 day ago" : `Downloaded ${elapsed.days} days ago`;
  }
  if (elapsed.hours >= 1) {
    return elapsed.hours === 1 ? "Downloaded 1 hour ago" : `Downloaded ${elapsed.hours} hours ago`;
  }
  if (elapsed.minutes >= 1) {
    return elapsed.minutes === 1
      ? "Downloaded 1 minute ago"
      : `Downloaded ${elapsed.minutes} minutes ago`;
  }
  return "Downloaded just now";
}
