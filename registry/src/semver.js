const VERSION_MAX = 256;
const SEMVER_RE =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

export function isSemver(version) {
  if (typeof version !== "string" || version.length === 0 || version.length > VERSION_MAX) {
    return false;
  }
  const match = SEMVER_RE.exec(version);
  if (!match) return false;
  if (match[4] !== undefined) {
    const identifiers = match[4].slice(1).split(".");
    for (const id of identifiers) {
      if (id.length === 0) return false;
      if (/^[0-9]+$/.test(id) && id.length > 1 && id[0] === "0") return false;
    }
  }
  if (match[5] !== undefined) {
    const identifiers = match[5].slice(1).split(".");
    for (const id of identifiers) {
      if (id.length === 0) return false;
    }
  }
  return true;
}

export function isPrerelease(version) {
  const plus = version.indexOf("+");
  const core = plus === -1 ? version : version.slice(0, plus);
  return core.includes("-");
}

function cmpNumeric(a, b) {
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function cmpId(a, b) {
  const aNum = /^[0-9]+$/.test(a);
  const bNum = /^[0-9]+$/.test(b);
  if (aNum && bNum) return cmpNumeric(a, b);
  if (aNum) return -1;
  if (bNum) return 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function parseVersion(version) {
  const plus = version.indexOf("+");
  const noBuild = plus === -1 ? version : version.slice(0, plus);
  const dash = noBuild.indexOf("-");
  const core = dash === -1 ? noBuild : noBuild.slice(0, dash);
  const [major, minor, patch] = core.split(".");
  const pre = dash === -1 ? [] : noBuild.slice(dash + 1).split(".");
  return { major, minor, patch, pre };
}

export function compareSemver(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  let cmp = cmpNumeric(left.major, right.major);
  if (cmp !== 0) return cmp;
  cmp = cmpNumeric(left.minor, right.minor);
  if (cmp !== 0) return cmp;
  cmp = cmpNumeric(left.patch, right.patch);
  if (cmp !== 0) return cmp;
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  const count = Math.min(left.pre.length, right.pre.length);
  for (let i = 0; i < count; i += 1) {
    cmp = cmpId(left.pre[i], right.pre[i]);
    if (cmp !== 0) return cmp;
  }
  if (left.pre.length === right.pre.length) return 0;
  return left.pre.length < right.pre.length ? -1 : 1;
}

export function chooseLatest(records) {
  if (records.length === 0) return null;
  const allPre = records.every((record) => isPrerelease(record.version));
  const eligible = allPre ? records : records.filter((record) => !isPrerelease(record.version));
  let best = eligible[0];
  for (let i = 1; i < eligible.length; i += 1) {
    const cmp = compareSemver(eligible[i].version, best.version);
    if (cmp > 0 || (cmp === 0 && eligible[i].created_at < best.created_at)) {
      best = eligible[i];
    }
  }
  return best;
}

export function sortVersionsNewestFirst(records) {
  return records.slice().sort((a, b) => {
    const cmp = compareSemver(a.version, b.version);
    if (cmp !== 0) return -cmp;
    if (a.created_at === b.created_at) return 0;
    return a.created_at > b.created_at ? -1 : 1;
  });
}
