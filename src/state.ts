export interface UpdateState {
  readonly ready: boolean;
  readonly stagedAt: Temporal.Instant | null;
}

export interface StagedDeploymentFile {
  readonly modifiedAt: Temporal.Instant | null;
}

export interface BackendStatus {
  readonly finalizeActiveState: string;
  // null until the backend has finished staging and written its staged-deployment file.
  readonly stagedFile: StagedDeploymentFile | null;
}

export interface SystemdUpdateSnapshot {
  readonly composefs: BackendStatus;
  readonly ostree: BackendStatus;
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

// bootc starts its finalize unit before it pulls the new image, so an active finalize unit
// alone doesn't mean an update is staged. The staged-deployment file is only written once
// staging finishes, and its mtime is when the update became ready.
export function evaluateUpdateState(snapshot: SystemdUpdateSnapshot): UpdateState {
  for (const backend of [snapshot.composefs, snapshot.ostree]) {
    if (backend.finalizeActiveState === "active" && backend.stagedFile !== null) {
      return { ready: true, stagedAt: backend.stagedFile.modifiedAt };
    }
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
