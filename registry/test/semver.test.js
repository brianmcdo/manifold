import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseLatest,
  compareSemver,
  isPrerelease,
  isSemver,
  sortVersionsNewestFirst,
} from "../src/semver.js";

const chain = [
  "1.0.0-alpha",
  "1.0.0-alpha.1",
  "1.0.0-alpha.beta",
  "1.0.0-beta",
  "1.0.0-beta.2",
  "1.0.0-beta.11",
  "1.0.0-rc.1",
  "1.0.0",
];

test("semver precedence follows the 2.0.0 chain", () => {
  for (let i = 0; i < chain.length - 1; i += 1) {
    assert.equal(compareSemver(chain[i], chain[i + 1]), -1);
    assert.equal(compareSemver(chain[i + 1], chain[i]), 1);
  }
  assert.equal(compareSemver("1.0.0+build", "1.0.0"), 0);
  assert.equal(compareSemver("1.9.0", "1.10.0"), -1);
});

test("isSemver rejects a leading-zero prerelease and accepts a release", () => {
  assert.equal(isSemver("1.0.0-01"), false);
  assert.equal(isSemver("1.0.0"), true);
  assert.equal(isSemver("1.0.0+01"), true);
  assert.equal(isSemver("1.0.0-alpha."), false);
  assert.equal(isSemver("01.0.0"), false);
  assert.equal(isSemver(`1.0.0-${"a".repeat(260)}`), false);
});

test("isPrerelease ignores build metadata", () => {
  assert.equal(isPrerelease("1.0.0-alpha+build"), true);
  assert.equal(isPrerelease("1.0.0+build"), false);
});

test("chooseLatest drops prereleases unless every record is one", () => {
  const onlyPre = [
    { version: "1.0.0-alpha", created_at: "2026-01-01T00:00:00.000Z" },
    { version: "1.0.0-beta", created_at: "2026-01-02T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(onlyPre).version, "1.0.0-beta");
  const mixed = [
    { version: "1.0.0-alpha", created_at: "2026-01-03T00:00:00.000Z" },
    { version: "1.0.0", created_at: "2026-01-01T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(mixed).version, "1.0.0");
  const minor = [
    { version: "1.9.0", created_at: "2026-01-02T00:00:00.000Z" },
    { version: "1.10.0", created_at: "2026-01-01T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(minor).version, "1.10.0");
});

test("build metadata ties keep the earlier publish as latest and sort the later one first", () => {
  const records = [
    { version: "1.0.0+aaa", created_at: "2026-01-01T00:00:00.000Z" },
    { version: "1.0.0+bbb", created_at: "2026-01-02T00:00:00.000Z" },
  ];
  assert.equal(chooseLatest(records).version, "1.0.0+aaa");
  assert.deepEqual(
    sortVersionsNewestFirst(records).map((record) => record.version),
    ["1.0.0+bbb", "1.0.0+aaa"],
  );
});
